-- Apply after 012_atomic_bulk_import.sql and before enabling the updated deletion function.
BEGIN;

-- Keep tombstones after completion: an older in-flight DELETE can still retry.
CREATE TABLE IF NOT EXISTS public.r2_object_deletions (
  object_key text PRIMARY KEY CHECK (object_key ~ '^(audio|covers)/.+' AND octet_length(object_key) <= 1024),
  claimed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  deleted_at timestamptz
);
ALTER TABLE public.r2_object_deletions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.r2_object_deletions FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX IF NOT EXISTS sadify_pending_r2_deletions
  ON public.r2_object_deletions (claimed_at, object_key) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS sadify_pending_r2_cover
  ON public.r2_upload_reservations (cover_r2_key) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS sadify_song_r2_cover ON public.songs (cover_r2_key);
CREATE INDEX IF NOT EXISTS sadify_playlist_r2_cover ON public.playlists (cover_r2_key);

CREATE OR REPLACE FUNCTION public.guard_sadify_deletion_keys()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  audio_key text;
BEGIN
  PERFORM public.lock_sadify_import_quota();
  IF TG_TABLE_NAME <> 'playlists' THEN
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

DROP TRIGGER IF EXISTS sadify_00_guard_deletion_keys ON public.r2_upload_reservations;
CREATE TRIGGER sadify_00_guard_deletion_keys
BEFORE INSERT OR UPDATE OF audio_r2_key, cover_r2_key ON public.r2_upload_reservations
FOR EACH ROW EXECUTE FUNCTION public.guard_sadify_deletion_keys();

DROP TRIGGER IF EXISTS sadify_00_guard_deletion_keys ON public.songs;
CREATE TRIGGER sadify_00_guard_deletion_keys
BEFORE INSERT OR UPDATE OF audio_r2_key, cover_r2_key ON public.songs
FOR EACH ROW EXECUTE FUNCTION public.guard_sadify_deletion_keys();

DROP TRIGGER IF EXISTS sadify_00_guard_deletion_keys ON public.playlists;
CREATE TRIGGER sadify_00_guard_deletion_keys
BEFORE INSERT OR UPDATE OF cover_r2_key ON public.playlists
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
  -- URLs expire at least five minutes before the reservation. Add ten more
  -- minutes to cover the supported client's 14-minute upload timeout.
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

CREATE OR REPLACE FUNCTION public.complete_sadify_r2_deletions(p_keys text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  IF p_keys IS NULL OR cardinality(p_keys) > 100 THEN
    RAISE EXCEPTION 'Expected at most 100 completed object keys' USING ERRCODE = '22023';
  END IF;
  PERFORM public.lock_sadify_import_quota();
  UPDATE public.r2_object_deletions
  SET deleted_at = clock_timestamp()
  WHERE object_key = ANY(p_keys) AND deleted_at IS NULL;

  -- Keep the reservation charged until all of its media has been removed.
  UPDATE public.r2_upload_reservations r
  SET status = 'cleaned'
  WHERE r.status = 'pending' AND r.expires_at <= clock_timestamp() - interval '10 minutes'
    AND (r.audio_r2_key = ANY(p_keys) OR r.cover_r2_key = ANY(p_keys))
    AND EXISTS (SELECT 1 FROM public.r2_object_deletions d WHERE d.object_key = r.audio_r2_key AND d.deleted_at IS NOT NULL)
    AND (r.cover_r2_key IS NULL OR EXISTS (
      SELECT 1 FROM public.r2_object_deletions d WHERE d.object_key = r.cover_r2_key AND d.deleted_at IS NOT NULL
    ));
END;
$fn$;

REVOKE ALL ON FUNCTION public.guard_sadify_deletion_keys() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.claim_sadify_r2_deletions(text[], boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_sadify_r2_deletions(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_sadify_r2_deletions(text[], boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_sadify_r2_deletions(text[]) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
