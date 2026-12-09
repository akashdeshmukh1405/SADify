-- Migration 016: Atomic upload reservation recovery & shared playlist custom cover support
-- Safe, additive, and idempotent. Apply after 012, 013, 014, and 015.
BEGIN;

-- 1. Allow a file_hash to be re-reserved once a prior pending row has been retired.
-- Retired rows remain status = 'pending' until R2 object cleanup completes so their
-- reserved bytes continue counting toward the 9.8 GB storage cap.
DROP INDEX IF EXISTS public.sadify_pending_upload_hash;
CREATE UNIQUE INDEX sadify_pending_upload_hash
  ON public.r2_upload_reservations (file_hash)
  WHERE status = 'pending' AND retired_at IS NULL;

-- 2. Shared playlist custom cover support (optional uploaded artwork alongside cover_song_id).
ALTER TABLE public.shared_playlists
  ADD COLUMN IF NOT EXISTS cover_r2_key text;
ALTER TABLE public.shared_playlists
  ADD COLUMN IF NOT EXISTS cover_size_bytes bigint NOT NULL DEFAULT 0;

ALTER TABLE public.shared_playlists
  DROP CONSTRAINT IF EXISTS shared_playlists_cover_r2_key_check;
ALTER TABLE public.shared_playlists
  ADD CONSTRAINT shared_playlists_cover_r2_key_check
  CHECK (cover_r2_key IS NULL OR (cover_r2_key ~ '^covers/[0-9a-f-]{36}\.jpg$' AND octet_length(cover_r2_key) <= 1024));

ALTER TABLE public.shared_playlists
  DROP CONSTRAINT IF EXISTS shared_playlists_cover_size_bytes_check;
ALTER TABLE public.shared_playlists
  ADD CONSTRAINT shared_playlists_cover_size_bytes_check
  CHECK (cover_size_bytes >= 0 AND cover_size_bytes <= 5242880 AND (cover_r2_key IS NULL) = (cover_size_bytes = 0));

CREATE INDEX IF NOT EXISTS sadify_shared_playlist_r2_cover
  ON public.shared_playlists (cover_r2_key)
  WHERE cover_r2_key IS NOT NULL;

GRANT UPDATE (cover_r2_key, cover_size_bytes) ON public.shared_playlists TO authenticated;

-- 3. Protect shared playlist custom covers from deletion tombstones and cleanup sweeps.
CREATE OR REPLACE FUNCTION public.guard_sadify_deletion_keys()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  audio_key text;
BEGIN
  PERFORM public.lock_sadify_import_quota();
  IF TG_TABLE_NAME IN ('playlists', 'shared_playlists') THEN
    audio_key := NULL;
  ELSE
    audio_key := NEW.audio_r2_key;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.r2_object_deletions d
    WHERE d.object_key IN (audio_key, NEW.cover_r2_key)
  ) THEN
    RAISE EXCEPTION 'R2 object key is reserved for deletion' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS sadify_00_guard_deletion_keys ON public.shared_playlists;
CREATE TRIGGER sadify_00_guard_deletion_keys
BEFORE INSERT OR UPDATE OF cover_r2_key ON public.shared_playlists
FOR EACH ROW EXECUTE FUNCTION public.guard_sadify_deletion_keys();

CREATE OR REPLACE FUNCTION public.claim_sadify_r2_deletions(p_keys text[], p_observed boolean DEFAULT false)
RETURNS TABLE (object_key text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  drain_before timestamptz;
BEGIN
  IF cardinality(p_keys) > 100 THEN
    RAISE EXCEPTION 'At most 100 object keys can be claimed' USING ERRCODE = '22023';
  END IF;
  PERFORM public.lock_sadify_import_quota();
  drain_before := clock_timestamp() - interval '10 minutes';

  RETURN QUERY
    WITH candidate AS (
      SELECT unnest(p_keys) AS key WHERE p_keys IS NOT NULL
      UNION
      SELECT d.object_key FROM public.r2_object_deletions d
      WHERE p_keys IS NULL AND d.deleted_at IS NULL
      UNION
      SELECT v.key
      FROM public.r2_upload_reservations r
      CROSS JOIN LATERAL (VALUES (r.audio_r2_key), (r.cover_r2_key)) v(key)
      WHERE p_keys IS NULL AND r.status = 'pending' AND r.expires_at <= drain_before
    ),
    eligible AS (
      SELECT c.key FROM candidate c
      LEFT JOIN public.r2_object_deletions d ON d.object_key = c.key
      WHERE c.key ~ '^(audio|covers)/.+' AND octet_length(c.key) <= 1024
        AND (d.deleted_at IS NULL OR p_observed)
        AND NOT EXISTS (SELECT 1 FROM public.songs s WHERE c.key IN (s.audio_r2_key, s.cover_r2_key))
        AND NOT EXISTS (SELECT 1 FROM public.playlists p WHERE c.key = p.cover_r2_key)
        AND NOT EXISTS (SELECT 1 FROM public.shared_playlists sp WHERE c.key = sp.cover_r2_key)
        AND NOT EXISTS (
          SELECT 1 FROM public.r2_upload_reservations r
          WHERE r.status = 'pending' AND r.expires_at > drain_before
            AND c.key IN (r.audio_r2_key, r.cover_r2_key)
        )
      ORDER BY d.claimed_at NULLS LAST, c.key
      LIMIT 500
    )
    INSERT INTO public.r2_object_deletions AS d (object_key)
      SELECT e.key FROM eligible e
    ON CONFLICT ON CONSTRAINT r2_object_deletions_pkey
      DO UPDATE SET deleted_at = NULL
    RETURNING d.object_key;
END;
$fn$;

-- 4. Include shared playlist cover bytes in storage and import capacity accounting.
CREATE OR REPLACE FUNCTION public.get_sadify_import_capacity(p_user uuid DEFAULT NULL)
RETURNS TABLE (total_songs bigint, total_bytes bigint, pending_songs bigint, pending_bytes bigint,
               max_songs integer, max_bytes bigint, resumable_attempts uuid[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  SELECT catalogue.count, catalogue.bytes + releases.bytes + shared_covers.bytes, pending.count, pending.bytes,
         least(5000, coalesce(config.max_songs_limit, 5000)),
         least(9800000000::bigint, coalesce(config.max_storage_bytes, 9800000000::bigint)),
         coalesce(pending.resumable, ARRAY[]::uuid[])
  FROM (SELECT count(*) count, coalesce(sum(file_size_bytes + coalesce(cover_size_bytes, 0)), 0)::bigint bytes FROM public.songs) catalogue
  CROSS JOIN (SELECT coalesce(sum(apk_size), 0)::bigint bytes FROM public.app_releases WHERE status <> 'retired') releases
  CROSS JOIN (SELECT coalesce(sum(cover_size_bytes), 0)::bigint bytes FROM public.shared_playlists WHERE cover_r2_key IS NOT NULL) shared_covers
  CROSS JOIN (SELECT count(*) FILTER (WHERE retired_at IS NULL) count, coalesce(sum(reserved_audio_bytes + reserved_cover_bytes), 0)::bigint bytes,
              array_agg(attempt_id) FILTER (WHERE retired_at IS NULL AND created_by = p_user AND expires_at > statement_timestamp() + interval '5 minutes') resumable
              FROM public.r2_upload_reservations WHERE status = 'pending') pending
  LEFT JOIN public.storage_config config ON config.id = 1;
$fn$;

CREATE OR REPLACE FUNCTION public.get_storage_stats()
RETURNS TABLE (
  total_songs BIGINT,
  total_bytes BIGINT,
  max_storage_bytes BIGINT,
  max_songs_limit INT,
  usage_percentage NUMERIC,
  is_warning BOOLEAN
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $stats$
DECLARE
  v_total_songs BIGINT;
  v_total_bytes BIGINT;
  v_max_bytes BIGINT;
  v_max_songs INT;
  v_warn_pct INT;
  v_usage_pct NUMERIC;
BEGIN
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT
    COUNT(*),
    COALESCE(SUM(file_size_bytes + GREATEST(0, COALESCE(cover_size_bytes, 0))), 0)
    INTO v_total_songs, v_total_bytes
    FROM public.songs;

  SELECT v_total_bytes + COALESCE(SUM(apk_size), 0)
    INTO v_total_bytes
    FROM public.app_releases WHERE status <> 'retired';

  SELECT v_total_bytes + COALESCE(SUM(cover_size_bytes), 0)
    INTO v_total_bytes
    FROM public.shared_playlists WHERE cover_r2_key IS NOT NULL;

  SELECT sc.max_storage_bytes, sc.max_songs_limit, sc.warning_threshold_pct
    INTO v_max_bytes, v_max_songs, v_warn_pct
    FROM public.storage_config sc
   WHERE sc.id = 1;

  v_max_bytes := LEAST(9800000000::BIGINT, COALESCE(v_max_bytes, 9800000000::BIGINT));
  v_max_songs := LEAST(5000, COALESCE(v_max_songs, 5000));
  v_warn_pct := COALESCE(v_warn_pct, 80);

  v_usage_pct := ROUND((v_total_bytes::NUMERIC / NULLIF(v_max_bytes, 0)) * 100, 1);
  v_usage_pct := COALESCE(v_usage_pct, 0);

  RETURN QUERY
  SELECT
    v_total_songs,
    v_total_bytes,
    v_max_bytes,
    v_max_songs,
    v_usage_pct,
    (v_usage_pct >= v_warn_pct);
END;
$stats$;

-- 5. Recoverable atomic upload reservation.
-- Automatically retires expired reservations for the same file_hash, retries expiring/changed-cover
-- same-attempt reservations, and optionally replaces an active same-user reservation on explicit retry.
DROP FUNCTION IF EXISTS public.reserve_sadify_import(uuid, uuid, text, text, text, bigint, bigint);
DROP FUNCTION IF EXISTS public.reserve_sadify_import(uuid, uuid, text, text, text, bigint, bigint, boolean);
CREATE OR REPLACE FUNCTION public.reserve_sadify_import(
  p_user uuid,
  p_attempt uuid,
  p_hash text,
  p_audio text,
  p_cover text,
  p_audio_bytes bigint,
  p_cover_bytes bigint,
  p_replace_own_pending boolean DEFAULT false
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

  SELECT * INTO existing
    FROM public.r2_upload_reservations
   WHERE file_hash = p_hash AND status = 'pending' AND retired_at IS NULL
   FOR UPDATE;

  IF FOUND THEN
    IF existing.created_by = p_user
       AND existing.attempt_id = p_attempt
       AND existing.reserved_audio_bytes = p_audio_bytes
       AND existing.reserved_cover_bytes = p_cover_bytes
       AND existing.expires_at > clock_timestamp() + interval '5 minutes' THEN
      RETURN QUERY SELECT existing.audio_r2_key, existing.cover_r2_key, existing.expires_at;
      RETURN;
    END IF;

    IF existing.expires_at <= clock_timestamp()
       OR (existing.created_by = p_user AND existing.attempt_id = p_attempt)
       OR (coalesce(p_replace_own_pending, false) AND existing.created_by = p_user) THEN
      UPDATE public.r2_upload_reservations
         SET retired_at = coalesce(retired_at, clock_timestamp()),
             file_hash = NULL,
             attempt_id = NULL
       WHERE id = existing.id;
    ELSE
      RAISE EXCEPTION 'An identical file already has a pending reservation' USING ERRCODE = '55P03';
    END IF;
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

CREATE OR REPLACE FUNCTION public.get_sadify_pending_hash_status(p_user uuid, p_hash text)
RETURNS TABLE (can_recover_own boolean, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  SELECT (r.created_by = p_user), r.expires_at
  FROM public.r2_upload_reservations r
  WHERE r.file_hash = p_hash AND r.status = 'pending' AND r.retired_at IS NULL
  LIMIT 1;
$fn$;

-- 6. Include cover_r2_key & cover_size_bytes in sadify_list_shared_playlists.
DROP FUNCTION IF EXISTS public.sadify_list_shared_playlists();
CREATE OR REPLACE FUNCTION public.sadify_list_shared_playlists()
RETURNS TABLE (
  id uuid,
  name text,
  description text,
  language text,
  category text,
  cover_song_id uuid,
  cover_r2_key text,
  cover_size_bytes bigint,
  revision integer,
  song_ids uuid[]
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $fn$
  SELECT p.id, p.name, p.description, p.language, p.category, p.cover_song_id,
         p.cover_r2_key, p.cover_size_bytes, p.revision,
         ARRAY(
           SELECT m.song_id FROM public.shared_playlist_songs m
           WHERE m.playlist_id = p.id
           ORDER BY m.position, m.song_id
         )
  FROM public.shared_playlists p
  ORDER BY lower(p.name), p.id;
$fn$;

-- Privileges
REVOKE ALL ON FUNCTION public.guard_sadify_deletion_keys() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.claim_sadify_r2_deletions(text[], boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_sadify_r2_deletions(text[], boolean) TO service_role;
REVOKE ALL ON FUNCTION public.get_sadify_import_capacity(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_sadify_import_capacity(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.get_storage_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_storage_stats() TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.reserve_sadify_import(uuid, uuid, text, text, text, bigint, bigint, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_sadify_import(uuid, uuid, text, text, text, bigint, bigint, boolean) TO service_role;
REVOKE ALL ON FUNCTION public.get_sadify_pending_hash_status(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_sadify_pending_hash_status(uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.sadify_list_shared_playlists() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sadify_list_shared_playlists() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
