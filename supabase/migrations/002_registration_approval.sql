-- ============================================================================
-- SADify Migration 002: Public Registration + Admin Approval + Email/Mobile Login
-- Idempotent migration script
-- ============================================================================

-- 1. Extend public.users with mobile_number and approval status
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS mobile_number TEXT,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending';

-- Ensure any pre-existing admin account (e.g. Akash) is marked approved before constraints
UPDATE public.users
SET
  status = 'approved',
  mobile_number = COALESCE(NULLIF(mobile_number, ''), '7498538728')
WHERE email = 'deshmukhakash137@gmail.com';

-- Add status CHECK constraint idempotently
ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_status_check;

ALTER TABLE public.users
  ADD CONSTRAINT users_status_check CHECK (status IN ('pending', 'approved', 'rejected'));

-- Ensure mobile_number is NOT NULL and UNIQUE (10-digit Indian mobile number)
ALTER TABLE public.users
  ALTER COLUMN mobile_number SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_mobile_number_unique
  ON public.users (mobile_number);

CREATE INDEX IF NOT EXISTS idx_users_status_created_at
  ON public.users (status, created_at ASC);

-- ----------------------------------------------------------------------------
-- 2. Update 15-User Hard Cap Trigger to Count Approved Users Only
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_max_15_users()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  approved_count INT;
BEGIN
  IF NEW.status = 'approved' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'approved') THEN
    LOCK TABLE public.users IN SHARE ROW EXCLUSIVE MODE;
    SELECT COUNT(*) INTO approved_count
      FROM public.users
     WHERE status = 'approved';

    IF approved_count >= 15 THEN
      RAISE EXCEPTION 'SADify strictly enforces a maximum limit of 15 approved users';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_max_15_users ON public.users;
CREATE TRIGGER trg_enforce_max_15_users
  BEFORE INSERT OR UPDATE OF status ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_max_15_users();

-- ----------------------------------------------------------------------------
-- 3. Update RLS Helper Functions to Require status = 'approved' AND is_active = TRUE
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users
    WHERE id = auth.uid()
      AND status = 'approved'
      AND is_active = TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.is_active_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users
    WHERE id = auth.uid()
      AND role = 'admin'
      AND status = 'approved'
      AND is_active = TRUE
  );
$$;

-- ----------------------------------------------------------------------------
-- 4. Email or Mobile Number Lookup RPC for Login
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lookup_email_by_identifier(identifier TEXT)
RETURNS TABLE (
  email TEXT,
  status TEXT,
  is_active BOOLEAN
)
LANGUAGE plpgsql
STABLE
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

  RETURN QUERY
  SELECT u.email, u.status, u.is_active
  FROM public.users u
  WHERE LOWER(u.email) = cleaned
     OR (LENGTH(digits) = 10 AND u.mobile_number = digits)
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.lookup_email_by_identifier(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_email_by_identifier(TEXT) TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. Update public.users RLS Policies for Public Registration & Admin Approval
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "users_select_active" ON public.users;
DROP POLICY IF EXISTS "users_insert_self_pending" ON public.users;
DROP POLICY IF EXISTS "users_update_admin" ON public.users;
DROP POLICY IF EXISTS "users_delete_admin" ON public.users;

CREATE POLICY "users_select_active"
  ON public.users
  FOR SELECT
  USING (auth.uid() = id OR public.is_active_user() OR public.is_active_admin());

CREATE POLICY "users_insert_self_pending"
  ON public.users
  FOR INSERT
  WITH CHECK (
    auth.uid() = id
    AND role = 'user'
    AND status = 'pending'
  );

CREATE POLICY "users_update_admin"
  ON public.users
  FOR UPDATE
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

CREATE POLICY "users_delete_admin"
  ON public.users
  FOR DELETE
  USING (public.is_active_admin());
