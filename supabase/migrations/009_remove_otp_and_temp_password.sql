-- ============================================================================
-- SADify Migration 009: Remove Email OTP Gate & Add Temp Password Workflow
-- Idempotent migration script (preserves all existing users, songs & analytics)
-- ============================================================================

-- 1. Add mandatory password change flag & in-app Admin password reset request timestamp
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS password_reset_requested_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_users_password_reset_requested
  ON public.users (password_reset_requested_at DESC)
  WHERE password_reset_requested_at IS NOT NULL;

-- 2. Restore registration INSERT RLS policy without the Email OTP confirmation gate.
--    New registrations still strictly require role = 'user' and status = 'pending'.
DROP POLICY IF EXISTS "users_insert_self_pending" ON public.users;
CREATE POLICY "users_insert_self_pending"
  ON public.users
  FOR INSERT
  WITH CHECK (
    auth.uid() = id
    AND role = 'user'
    AND status = 'pending'
    AND is_active = TRUE
    AND must_change_password = FALSE
    AND password_reset_requested_at IS NULL
  );

-- 3. Remove obsolete email OTP confirmation helper from Migration 007
DROP FUNCTION IF EXISTS public.is_auth_email_confirmed(UUID);

-- 4. Allow a user who forgot their password to notify the Admin in-app without
--    sending any email/OTP or exposing whether an account exists.
CREATE OR REPLACE FUNCTION public.request_admin_password_reset(identifier TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  cleaned TEXT := LOWER(TRIM(COALESCE(identifier, '')));
  digits TEXT := REGEXP_REPLACE(TRIM(COALESCE(identifier, '')), '[^0-9]', '', 'g');
BEGIN
  IF cleaned = '' THEN
    RETURN;
  END IF;

  IF LENGTH(digits) = 12 AND LEFT(digits, 2) = '91' THEN
    digits := RIGHT(digits, 10);
  END IF;

  UPDATE public.users u
  SET password_reset_requested_at = NOW()
  WHERE u.status = 'approved'
    AND u.is_active = TRUE
    AND u.role <> 'admin'
    AND (
      u.password_reset_requested_at IS NULL
      OR u.password_reset_requested_at < (NOW() - INTERVAL '5 minutes')
    )
    AND (
      LOWER(u.email) = cleaned
      OR (LENGTH(digits) = 10 AND u.mobile_number = digits)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.request_admin_password_reset(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.request_admin_password_reset(TEXT) TO anon, authenticated;
