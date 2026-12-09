BEGIN;

CREATE TABLE IF NOT EXISTS public.app_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_code integer NOT NULL UNIQUE CHECK (version_code > 0),
  version_name text NOT NULL CHECK (version_name ~ '^[0-9]+\.[0-9]+\.[0-9]+$' AND length(version_name) <= 48),
  min_sdk integer NOT NULL CHECK (min_sdk BETWEEN 26 AND 100),
  apk_key text NOT NULL UNIQUE CHECK (apk_key ~ '^releases/[a-f0-9-]{36}\.apk$'),
  apk_size bigint NOT NULL CHECK (apk_size BETWEEN 1 AND 16777216),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  notes text NOT NULL CHECK (length(notes) <= 5000),
  mandatory boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading','draft','published','withdrawn','deleting','retired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

ALTER TABLE public.app_releases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_releases FROM PUBLIC, anon, authenticated;
GRANT SELECT (id,version_code,version_name,min_sdk,apk_size,sha256,notes,mandatory,status,published_at)
  ON public.app_releases TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.app_releases TO service_role;
DROP POLICY IF EXISTS sadify_release_read ON public.app_releases;
CREATE POLICY sadify_release_read ON public.app_releases FOR SELECT TO authenticated
  USING ((status = 'published' AND public.is_active_user()) OR public.is_active_admin());

-- Include reserved, retained, and deleting APK bytes. Only confirmed object deletion releases quota.
CREATE OR REPLACE FUNCTION public.get_sadify_import_capacity(p_user uuid DEFAULT NULL)
RETURNS TABLE (total_songs bigint, total_bytes bigint, pending_songs bigint, pending_bytes bigint,
               max_songs integer, max_bytes bigint, resumable_attempts uuid[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  SELECT catalogue.count, catalogue.bytes + releases.bytes, pending.count, pending.bytes,
         least(5000, coalesce(config.max_songs_limit, 5000)),
         least(9800000000::bigint, coalesce(config.max_storage_bytes, 9800000000::bigint)),
         coalesce(pending.resumable, ARRAY[]::uuid[])
  FROM (SELECT count(*) count, coalesce(sum(file_size_bytes + coalesce(cover_size_bytes, 0)), 0)::bigint bytes FROM public.songs) catalogue
  CROSS JOIN (SELECT coalesce(sum(apk_size), 0)::bigint bytes FROM public.app_releases WHERE status <> 'retired') releases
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

  SELECT v_total_bytes + COALESCE(SUM(apk_size),0)
    INTO v_total_bytes
    FROM public.app_releases WHERE status <> 'retired';

  SELECT sc.max_storage_bytes, sc.max_songs_limit, sc.warning_threshold_pct
    INTO v_max_bytes, v_max_songs, v_warn_pct
    FROM public.storage_config sc
   WHERE sc.id = 1;

  v_max_bytes := COALESCE(v_max_bytes, 9800000000);
  v_max_songs := COALESCE(v_max_songs, 5000);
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

REVOKE ALL ON FUNCTION public.get_storage_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_storage_stats() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.sadify_reserve_release(
  p_id uuid, p_code integer, p_name text, p_sdk integer, p_size bigint, p_hash text, p_notes text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE cap record;
BEGIN
  PERFORM public.lock_sadify_import_quota();
  SELECT * INTO STRICT cap FROM public.get_sadify_import_capacity(NULL);
  IF cap.total_bytes + cap.pending_bytes + p_size > cap.max_bytes THEN
    RAISE EXCEPTION 'Storage quota exceeded' USING ERRCODE='23514';
  END IF;
  IF p_code <= 3 OR EXISTS (SELECT 1 FROM public.app_releases WHERE published_at IS NOT NULL AND version_code >= p_code) THEN
    RAISE EXCEPTION 'Release version must be higher than previously published versions' USING ERRCODE='23514';
  END IF;
  INSERT INTO public.app_releases AS current(id,version_code,version_name,min_sdk,apk_key,apk_size,sha256,notes)
    VALUES (p_id,p_code,p_name,p_sdk,'releases/' || p_id || '.apk',p_size,p_hash,p_notes)
    ON CONFLICT (version_code) DO UPDATE SET id=excluded.id, apk_key=excluded.apk_key, notes=excluded.notes,
      status='uploading', created_at=now()
      WHERE current.status='retired' AND current.published_at IS NULL AND current.sha256=excluded.sha256
        AND current.apk_size=excluded.apk_size AND current.version_name=excluded.version_name AND current.min_sdk=excluded.min_sdk;
  IF NOT FOUND THEN RAISE EXCEPTION 'APK version already used' USING ERRCODE='23505'; END IF;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.sadify_release_transition(p_id uuid, p_action text, p_mandatory boolean DEFAULT false)
RETURNS public.app_releases LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE r public.app_releases;
BEGIN
  PERFORM public.lock_sadify_import_quota();
  SELECT * INTO STRICT r FROM public.app_releases WHERE id = p_id FOR UPDATE;
  IF p_action = 'ready' AND r.status = 'uploading' THEN
    UPDATE public.app_releases SET status='draft' WHERE id=p_id RETURNING * INTO r;
  ELSIF p_action = 'publish' AND r.status = 'draft' THEN
    IF EXISTS (SELECT 1 FROM public.app_releases WHERE published_at IS NOT NULL AND version_code >= r.version_code) THEN
      RAISE EXCEPTION 'Release version would downgrade publication' USING ERRCODE='23514';
    END IF;
    UPDATE public.app_releases SET status='published', published_at=now(), mandatory=p_mandatory WHERE id=p_id RETURNING * INTO r;
  ELSIF p_action = 'withdraw' AND r.status = 'published' THEN
    UPDATE public.app_releases SET status='withdrawn' WHERE id=p_id RETURNING * INTO r;
  ELSIF p_action = 'claim' AND (r.status IN ('draft','withdrawn','deleting') OR
      (r.status='uploading' AND r.created_at < now() - interval '1 hour')) THEN
    UPDATE public.app_releases SET status='deleting' WHERE id=p_id RETURNING * INTO r;
  ELSIF p_action = 'retire' AND r.status IN ('deleting','retired') THEN
    UPDATE public.app_releases SET status='retired' WHERE id=p_id RETURNING * INTO r;
  ELSE
    RAISE EXCEPTION 'Release cannot change state from its current status' USING ERRCODE='23514';
  END IF;
  RETURN r;
END;
$fn$;

CREATE TABLE IF NOT EXISTS public.app_installed_versions (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  version_code integer NOT NULL CHECK (version_code > 0),
  version_name text NOT NULL CHECK (length(version_name) BETWEEN 1 AND 48),
  reported_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_installed_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_installed_versions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.app_installed_versions TO service_role;
GRANT SELECT ON public.app_installed_versions TO authenticated;
DROP POLICY IF EXISTS sadify_installed_admin_read ON public.app_installed_versions;
CREATE POLICY sadify_installed_admin_read ON public.app_installed_versions FOR SELECT TO authenticated
  USING (public.is_active_admin());

REVOKE ALL ON FUNCTION public.sadify_reserve_release(uuid,integer,text,integer,bigint,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sadify_release_transition(uuid,text,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sadify_reserve_release(uuid,integer,text,integer,bigint,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.sadify_release_transition(uuid,text,boolean) TO service_role;
COMMIT;
