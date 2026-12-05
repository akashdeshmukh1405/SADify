-- ============================================================================
-- SADify Migration 011: Secure Admin-Assisted Password Reset Audit, Expiry,
--                       Rate Limiting & Backend must_change_password Gate
-- Idempotent migration (preserves all users, songs, analytics & Sound Studio)
-- ============================================================================

-- 1. Extend public.users with expiring temporary credential timestamp
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS password_reset_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS temp_password_expires_at TIMESTAMPTZ;

-- 2. Password Reset Requests audit & lifecycle table
--    CRITICAL: Never store plaintext passwords, hashes, or temporary passwords in this table.
CREATE TABLE IF NOT EXISTS public.password_reset_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  submitted_identifier TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'completed', 'declined', 'expired')),
  temp_password_expires_at TIMESTAMPTZ,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  admin_note TEXT
);

CREATE INDEX IF NOT EXISTS idx_pwd_reset_requests_status_req
  ON public.password_reset_requests (status, requested_at DESC);

CREATE INDEX IF NOT EXISTS idx_pwd_reset_requests_user_req
  ON public.password_reset_requests (user_id, requested_at DESC);

-- Prevent duplicate active pending reset requests per user at DB level
CREATE UNIQUE INDEX IF NOT EXISTS idx_pwd_reset_one_pending_per_user
  ON public.password_reset_requests (user_id)
  WHERE status = 'pending';

ALTER TABLE public.password_reset_requests ENABLE ROW LEVEL SECURITY;

-- Restrict visibility & updates solely to approved, active Admins without pending reset
DROP POLICY IF EXISTS "pwd_reset_select_admin" ON public.password_reset_requests;
CREATE POLICY "pwd_reset_select_admin"
  ON public.password_reset_requests
  FOR SELECT
  USING (public.is_active_admin());

DROP POLICY IF EXISTS "pwd_reset_update_admin" ON public.password_reset_requests;
CREATE POLICY "pwd_reset_update_admin"
  ON public.password_reset_requests
  FOR UPDATE
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

-- Keep users_insert_self_pending strict for new public registrations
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
    AND temp_password_expires_at IS NULL
  );

-- Backfill any pre-existing password_reset_requested_at flags cleanly into the audit table once
INSERT INTO public.password_reset_requests (user_id, submitted_identifier, status, requested_at)
SELECT u.id, u.email, 'pending', u.password_reset_requested_at
FROM public.users u
WHERE u.password_reset_requested_at IS NOT NULL
  AND u.status = 'approved'
  AND u.is_active = TRUE
  AND u.role <> 'admin'
  AND NOT EXISTS (
    SELECT 1 FROM public.password_reset_requests pr
    WHERE pr.user_id = u.id AND pr.status = 'pending'
  );

-- 3. Enforce must_change_password = FALSE inside backend RLS helper functions
--    Note: users_select_active still permits auth.uid() = id so a user signing in with a temp
--    password can read their own profile and be directed to Set Your New Password, while all
--    protected catalogue, playlist, favorite, analytics, song-request & admin operations remain blocked.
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
      AND must_change_password = FALSE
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
      AND must_change_password = FALSE
  );
$$;

-- 4. Update Forgot Password submission RPC with duplicate request protection, 15-minute cooldown
--    rate limiting, and zero account-existence enumeration.
CREATE OR REPLACE FUNCTION public.request_admin_password_reset(identifier TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  cleaned TEXT := LOWER(TRIM(COALESCE(identifier, '')));
  digits TEXT := REGEXP_REPLACE(TRIM(COALESCE(identifier, '')), '[^0-9]', '', 'g');
  v_user_id UUID;
BEGIN
  IF cleaned = '' OR LENGTH(cleaned) > 160 THEN
    RETURN;
  END IF;

  IF LENGTH(digits) = 12 AND LEFT(digits, 2) = '91' THEN
    digits := RIGHT(digits, 10);
  END IF;

  SELECT u.id
    INTO v_user_id
    FROM public.users u
   WHERE u.status = 'approved'
     AND u.is_active = TRUE
     AND u.role <> 'admin'
     AND (
       LOWER(u.email) = cleaned
       OR (LENGTH(digits) = 10 AND u.mobile_number = digits)
     )
   LIMIT 1;

  -- Silently exit when unknown, pending, rejected, inactive, or admin account
  IF v_user_id IS NULL THEN
    RETURN;
  END IF;

  -- Expire any previous approved temporary credentials whose expiry timestamp passed
  UPDATE public.password_reset_requests
     SET status = 'expired'
   WHERE user_id = v_user_id
     AND status = 'approved'
     AND temp_password_expires_at IS NOT NULL
     AND temp_password_expires_at < NOW();

  -- Duplicate protection: at most 1 pending request per user
  IF EXISTS (
    SELECT 1
      FROM public.password_reset_requests
     WHERE user_id = v_user_id
       AND status = 'pending'
  ) THEN
    RETURN;
  END IF;

  -- Rate limiting: max 1 reset request per user within 15 minutes
  IF EXISTS (
    SELECT 1
      FROM public.password_reset_requests
     WHERE user_id = v_user_id
       AND requested_at > (NOW() - INTERVAL '15 minutes')
  ) THEN
    RETURN;
  END IF;

  INSERT INTO public.password_reset_requests (
    user_id,
    submitted_identifier,
    status,
    requested_at
  )
  VALUES (
    v_user_id,
    LEFT(cleaned, 120),
    'pending',
    NOW()
  );

  UPDATE public.users
     SET password_reset_requested_at = NOW()
   WHERE id = v_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.request_admin_password_reset(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.request_admin_password_reset(TEXT) TO anon, authenticated;
