-- Migration 019: Allow admins to replace an explicitly retired unpublished draft (same version_code) after Clean up APK removes its prior R2 object.
-- Never allows reusing any previously published, active draft, uploading, or deleting release version_code.
BEGIN;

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
    ON CONFLICT (version_code) DO UPDATE SET
      id = excluded.id,
      version_name = excluded.version_name,
      min_sdk = excluded.min_sdk,
      apk_key = excluded.apk_key,
      apk_size = excluded.apk_size,
      sha256 = excluded.sha256,
      notes = excluded.notes,
      mandatory = false,
      preview_user_id = NULL,
      status = 'uploading',
      created_at = now()
      WHERE current.status = 'retired' AND current.published_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'APK version already used' USING ERRCODE='23505'; END IF;
END;
$fn$;

REVOKE ALL ON FUNCTION public.sadify_reserve_release(uuid,integer,text,integer,bigint,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sadify_reserve_release(uuid,integer,text,integer,bigint,text,text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
