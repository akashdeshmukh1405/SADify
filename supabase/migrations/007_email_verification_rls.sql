-- ============================================================================
-- SADify Migration 007: Server-Side Email OTP Verification Gate Before Pending Row
-- Idempotent migration script (preserves all existing approved accounts)
-- ============================================================================

-- Helper verifying that Supabase Auth actually confirmed the user's email via OTP
CREATE OR REPLACE FUNCTION public.is_auth_email_confirmed(uid UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM auth.users u
    WHERE u.id = uid
      AND u.email_confirmed_at IS NOT NULL
  );
$$;

REVOKE ALL ON FUNCTION public.is_auth_email_confirmed(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_auth_email_confirmed(UUID) TO authenticated;

-- Tighten registration INSERT policy: block creating a pending profile until email OTP is verified
DROP POLICY IF EXISTS "users_insert_self_pending" ON public.users;
CREATE POLICY "users_insert_self_pending"
  ON public.users
  FOR INSERT
  WITH CHECK (
    auth.uid() = id
    AND role = 'user'
    AND status = 'pending'
    AND public.is_auth_email_confirmed(auth.uid())
  );

-- Pre-signup duplicate check without exposing any user rows
CREATE OR REPLACE FUNCTION public.check_registration_availability(
  check_email TEXT,
  check_mobile TEXT
)
RETURNS TABLE (
  email_taken BOOLEAN,
  mobile_taken BOOLEAN
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  cleaned_email TEXT := LOWER(TRIM(COALESCE(check_email, '')));
  digits TEXT := REGEXP_REPLACE(TRIM(COALESCE(check_mobile, '')), '[^0-9]', '', 'g');
BEGIN
  IF LENGTH(digits) = 12 AND LEFT(digits, 2) = '91' THEN
    digits := RIGHT(digits, 10);
  END IF;

  RETURN QUERY
  SELECT
    EXISTS (SELECT 1 FROM public.users u WHERE LOWER(u.email) = cleaned_email),
    EXISTS (SELECT 1 FROM public.users u WHERE LENGTH(digits) = 10 AND u.mobile_number = digits);
END;
$$;

REVOKE ALL ON FUNCTION public.check_registration_availability(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_registration_availability(TEXT, TEXT) TO anon, authenticated;
