-- Apply only after testing against a staging copy of SADIFY_PRODUCTION_FIX.sql.
BEGIN;

ALTER TABLE public.songs ADD COLUMN IF NOT EXISTS import_metadata jsonb;
ALTER TABLE public.r2_upload_reservations ADD COLUMN IF NOT EXISTS file_hash text;
ALTER TABLE public.r2_upload_reservations ADD COLUMN IF NOT EXISTS attempt_id uuid;
ALTER TABLE public.r2_upload_reservations ADD COLUMN IF NOT EXISTS retired_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS sadify_pending_upload_hash
  ON public.r2_upload_reservations (file_hash)
  WHERE status = 'pending' AND file_hash IS NOT NULL;

-- Reservation changes go through the service role so client RLS cannot bypass accounting.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.r2_upload_reservations FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_sadify_import_capacity(p_user uuid DEFAULT NULL)
RETURNS TABLE (total_songs bigint, total_bytes bigint, pending_songs bigint, pending_bytes bigint,
               max_songs integer, max_bytes bigint, resumable_attempts uuid[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  SELECT catalogue.count, catalogue.bytes, pending.count, pending.bytes,
         least(5000, coalesce(config.max_songs_limit, 5000)),
         least(9800000000::bigint, coalesce(config.max_storage_bytes, 9800000000::bigint)),
         coalesce(pending.resumable, ARRAY[]::uuid[])
  FROM (SELECT count(*) count, coalesce(sum(file_size_bytes + coalesce(cover_size_bytes, 0)), 0)::bigint bytes FROM public.songs) catalogue
  CROSS JOIN (SELECT count(*) FILTER (WHERE retired_at IS NULL) count, coalesce(sum(reserved_audio_bytes + reserved_cover_bytes), 0)::bigint bytes,
              array_agg(attempt_id) FILTER (WHERE retired_at IS NULL AND created_by = p_user AND expires_at > statement_timestamp() + interval '5 minutes') resumable
              FROM public.r2_upload_reservations WHERE status = 'pending') pending
  LEFT JOIN public.storage_config config ON config.id = 1;
$fn$;

-- Reserve, commit, retire, and select cleanup candidates under one transaction lock.
CREATE OR REPLACE FUNCTION public.lock_sadify_import_quota()
RETURNS void LANGUAGE plpgsql SET search_path = ''
AS $fn$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'SADify quota operations require READ COMMITTED' USING ERRCODE = '25000';
  END IF;
  PERFORM pg_advisory_xact_lock(72118, 9840);
END;
$fn$;

CREATE OR REPLACE FUNCTION public.reserve_sadify_import(
  p_user uuid, p_attempt uuid, p_hash text, p_audio text, p_cover text, p_audio_bytes bigint, p_cover_bytes bigint
)
RETURNS TABLE (audio_key text, cover_key text, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  existing public.r2_upload_reservations%ROWTYPE;
  capacity record;
  expiry timestamptz;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user AND role = 'admin'
                 AND status = 'approved' AND is_active AND NOT must_change_password) THEN
    RAISE EXCEPTION 'Active approved admin required' USING ERRCODE = '42501';
  END IF;
  IF p_attempt IS NULL OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$'
     OR p_audio IS NULL OR p_audio !~ '^audio/[0-9a-f-]{36}\.[a-z0-9]{1,12}$'
     OR (p_cover IS NOT NULL AND p_cover !~ '^covers/[0-9a-f-]{36}\.jpg$')
     OR p_audio_bytes IS NULL OR p_audio_bytes NOT BETWEEN 1 AND 104857600
     OR p_cover_bytes IS NULL OR p_cover_bytes NOT BETWEEN 0 AND 5242880
     OR (p_cover IS NULL) <> (p_cover_bytes = 0) THEN
    RAISE EXCEPTION 'Invalid reservation' USING ERRCODE = '22023';
  END IF;

  PERFORM public.lock_sadify_import_quota();
  IF EXISTS (SELECT 1 FROM public.songs WHERE file_hash = p_hash) THEN
    RAISE EXCEPTION 'Identical file is already in the catalogue' USING ERRCODE = '23505';
  END IF;
  SELECT * INTO existing FROM public.r2_upload_reservations
    WHERE file_hash = p_hash AND status = 'pending';
  IF FOUND THEN
    IF existing.created_by = p_user AND existing.attempt_id = p_attempt AND existing.reserved_audio_bytes = p_audio_bytes
       AND existing.reserved_cover_bytes = p_cover_bytes
       AND existing.expires_at > clock_timestamp() + interval '5 minutes' THEN
      RETURN QUERY SELECT existing.audio_r2_key, existing.cover_r2_key, existing.expires_at;
      RETURN;
    END IF;
    RAISE EXCEPTION 'An identical file already has a pending reservation' USING ERRCODE = '55P03';
  END IF;

  SELECT * INTO capacity FROM public.get_sadify_import_capacity(NULL);
  IF capacity.total_songs + capacity.pending_songs + 1 > capacity.max_songs
     OR capacity.total_bytes + capacity.pending_bytes + p_audio_bytes + p_cover_bytes > capacity.max_bytes THEN
    RAISE EXCEPTION 'Import would exceed catalogue or storage quota' USING ERRCODE = '23514';
  END IF;
  expiry := clock_timestamp() + interval '20 minutes';
  INSERT INTO public.r2_upload_reservations
    (audio_r2_key, cover_r2_key, reserved_audio_bytes, reserved_cover_bytes, created_by, attempt_id, file_hash, expires_at)
    VALUES (p_audio, p_cover, p_audio_bytes, p_cover_bytes, p_user, p_attempt, p_hash, expiry);
  RETURN QUERY SELECT p_audio, p_cover, expiry;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.check_sadify_import_reservation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF ROW(NEW.audio_r2_key, NEW.cover_r2_key, NEW.file_size_bytes, NEW.cover_size_bytes, NEW.file_hash, NEW.uploaded_by)
       IS DISTINCT FROM ROW(OLD.audio_r2_key, OLD.cover_r2_key, OLD.file_size_bytes, OLD.cover_size_bytes, OLD.file_hash, OLD.uploaded_by) THEN
      RAISE EXCEPTION 'Uploaded media fields are immutable' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.r2_upload_reservations r
    WHERE r.status = 'pending' AND r.retired_at IS NULL AND r.expires_at > clock_timestamp()
      AND r.created_by = auth.uid() AND r.created_by = NEW.uploaded_by
      AND r.file_hash = NEW.file_hash AND r.audio_r2_key = NEW.audio_r2_key
      AND r.cover_r2_key IS NOT DISTINCT FROM NEW.cover_r2_key
      AND r.reserved_audio_bytes = NEW.file_size_bytes AND r.reserved_cover_bytes = NEW.cover_size_bytes
  ) THEN
    RAISE EXCEPTION 'Matching current upload reservation required' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS sadify_require_import_reservation ON public.songs;
CREATE TRIGGER sadify_require_import_reservation BEFORE INSERT OR UPDATE ON public.songs
FOR EACH ROW EXECUTE FUNCTION public.check_sadify_import_reservation();

-- Replace the old BEFORE INSERT lock upgrade and reservation mutation. An
-- ON CONFLICT DO NOTHING insert must not consume its reservation.
DROP TRIGGER IF EXISTS trg_enforce_storage_limits ON public.songs;

CREATE OR REPLACE FUNCTION public.start_sadify_catalogue_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.lock_sadify_import_quota();
  RETURN NULL;
END;
$fn$;
DROP TRIGGER IF EXISTS sadify_start_catalogue_write ON public.songs;
CREATE TRIGGER sadify_start_catalogue_write BEFORE INSERT OR DELETE ON public.songs
FOR EACH STATEMENT EXECUTE FUNCTION public.start_sadify_catalogue_write();

CREATE OR REPLACE FUNCTION public.finish_sadify_catalogue_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.r2_upload_reservations SET status = 'committed'
     WHERE audio_r2_key = NEW.audio_r2_key AND status = 'pending' AND retired_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Upload reservation disappeared during catalogue insertion' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- A deleted song frees a catalogue slot, but its bytes remain charged until
  -- the objects have been removed and any outstanding signed URL has expired.
  INSERT INTO public.r2_upload_reservations
    (audio_r2_key, cover_r2_key, reserved_audio_bytes, reserved_cover_bytes, expires_at, retired_at)
  VALUES (OLD.audio_r2_key, OLD.cover_r2_key, OLD.file_size_bytes, coalesce(OLD.cover_size_bytes, 0),
          clock_timestamp() + interval '20 minutes', clock_timestamp())
  ON CONFLICT (audio_r2_key) DO UPDATE SET
    status = 'pending', file_hash = NULL, attempt_id = NULL,
    cover_r2_key = excluded.cover_r2_key,
    reserved_audio_bytes = excluded.reserved_audio_bytes, reserved_cover_bytes = excluded.reserved_cover_bytes,
    retired_at = excluded.retired_at;
  RETURN OLD;
END;
$fn$;
DROP TRIGGER IF EXISTS sadify_finish_catalogue_write ON public.songs;
CREATE TRIGGER sadify_finish_catalogue_write AFTER INSERT OR DELETE ON public.songs
FOR EACH ROW EXECUTE FUNCTION public.finish_sadify_catalogue_write();

-- Waiting for the catalogue lock prevents cleanup from seeing an expired
-- reservation whose successful catalogue insert has yet to commit.
CREATE OR REPLACE FUNCTION public.get_sadify_cleanup_candidates()
RETURNS TABLE (audio_r2_key text, cover_r2_key text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  PERFORM public.lock_sadify_import_quota();
  RETURN QUERY
    SELECT r.audio_r2_key, r.cover_r2_key FROM public.r2_upload_reservations r
    WHERE r.status = 'pending' AND r.expires_at <= clock_timestamp()
    ORDER BY r.expires_at, r.id LIMIT 500;
END;
$fn$;
REVOKE ALL ON FUNCTION public.lock_sadify_import_quota() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.start_sadify_catalogue_write() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_sadify_catalogue_write() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_sadify_cleanup_candidates() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_sadify_cleanup_candidates() TO service_role;

REVOKE ALL ON FUNCTION public.get_sadify_import_capacity(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_sadify_import(uuid, uuid, text, text, text, bigint, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_sadify_import_reservation() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_sadify_import_capacity(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_sadify_import(uuid, uuid, text, text, text, bigint, bigint) TO service_role;
CREATE OR REPLACE FUNCTION public.check_sadify_playlist_cover()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  IF NEW.cover_r2_key IS NULL OR (TG_OP = 'UPDATE' AND NEW.cover_r2_key IS NOT DISTINCT FROM OLD.cover_r2_key) THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.songs WHERE cover_r2_key = NEW.cover_r2_key) THEN
    RAISE EXCEPTION 'Playlist cover must reference catalogue artwork' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$fn$;
DROP TRIGGER IF EXISTS sadify_check_playlist_cover ON public.playlists;
CREATE TRIGGER sadify_check_playlist_cover BEFORE INSERT OR UPDATE OF cover_r2_key ON public.playlists
FOR EACH ROW EXECUTE FUNCTION public.check_sadify_playlist_cover();
REVOKE ALL ON FUNCTION public.check_sadify_playlist_cover() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
