-- Migration 017: Controlled release preview targeting for safe pre-publication testing.
-- Safe, additive, and idempotent. Apply after 015_app_releases.sql.
BEGIN;

ALTER TABLE public.app_releases
  ADD COLUMN IF NOT EXISTS preview_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS sadify_app_releases_preview_user
  ON public.app_releases (preview_user_id, version_code DESC)
  WHERE status = 'draft' AND preview_user_id IS NOT NULL;

REVOKE SELECT ON public.app_releases FROM PUBLIC, anon, authenticated;
GRANT SELECT (id,version_code,version_name,min_sdk,apk_size,sha256,notes,mandatory,status,published_at,preview_user_id)
  ON public.app_releases TO authenticated;

DROP POLICY IF EXISTS sadify_release_read ON public.app_releases;
CREATE POLICY sadify_release_read ON public.app_releases FOR SELECT TO authenticated
  USING (
    (status = 'published' AND public.is_active_user())
    OR (status = 'draft' AND preview_user_id = auth.uid() AND public.is_active_user())
    OR public.is_active_admin()
  );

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
    UPDATE public.app_releases SET status='published', published_at=now(), mandatory=p_mandatory, preview_user_id=NULL WHERE id=p_id RETURNING * INTO r;
  ELSIF p_action = 'withdraw' AND r.status = 'published' THEN
    UPDATE public.app_releases SET status='withdrawn', preview_user_id=NULL WHERE id=p_id RETURNING * INTO r;
  ELSIF p_action = 'claim' AND (r.status IN ('draft','withdrawn','deleting') OR
      (r.status='uploading' AND r.created_at < now() - interval '1 hour')) THEN
    UPDATE public.app_releases SET status='deleting', preview_user_id=NULL WHERE id=p_id RETURNING * INTO r;
  ELSIF p_action = 'retire' AND r.status IN ('deleting','retired') THEN
    UPDATE public.app_releases SET status='retired', preview_user_id=NULL WHERE id=p_id RETURNING * INTO r;
  ELSE
    RAISE EXCEPTION 'Release cannot change state from its current status' USING ERRCODE='23514';
  END IF;
  RETURN r;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.sadify_set_release_preview(p_id uuid, p_preview_user_id uuid DEFAULT NULL)
RETURNS public.app_releases LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE r public.app_releases;
BEGIN
  PERFORM public.lock_sadify_import_quota();
  SELECT * INTO STRICT r FROM public.app_releases WHERE id = p_id FOR UPDATE;
  IF r.status <> 'draft' THEN
    RAISE EXCEPTION 'Only draft releases can target a preview tester' USING ERRCODE='23514';
  END IF;
  IF p_preview_user_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.users
    WHERE id = p_preview_user_id AND status = 'approved' AND is_active AND NOT must_change_password
  ) THEN
    RAISE EXCEPTION 'Preview target must be an active approved user' USING ERRCODE='23514';
  END IF;
  UPDATE public.app_releases SET preview_user_id = p_preview_user_id WHERE id = p_id RETURNING * INTO r;
  RETURN r;
END;
$fn$;

REVOKE ALL ON FUNCTION public.sadify_release_transition(uuid,text,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sadify_release_transition(uuid,text,boolean) TO service_role;
REVOKE ALL ON FUNCTION public.sadify_set_release_preview(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sadify_set_release_preview(uuid,uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
