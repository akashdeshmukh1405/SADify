-- ============================================================================
-- SADify Safe Idempotent Production Schema Repair Script
-- File: SADIFY_PRODUCTION_FIX.sql
--
-- Security, Compatibility & Preservation Guarantees:
--   - Does NOT reset database, drop tables, delete existing rows, or disable RLS.
--   - Contains NO hardcoded admin emails, phone numbers, passwords, or secrets;
--     never auto-reactivates admins or clears must_change_password flags.
--   - Preserves existing users, songs, playlists, analytics & admin accounts.
--   - Enforces the 15-approved-user limit and 5,000-song catalogue limit.
--   - Sets storage safety cap to 9,800,000,000 bytes (9.8 decimal GB), updates
--     storage_config + fallback values, adds cover_size_bytes accounting, and
--     adds r2_upload_reservations to track pending/orphaned R2 objects.
--   - Restricts public.users SELECT RLS strictly to auth.uid() = id OR
--     public.is_active_admin(), removing conflicting legacy policies safely.
--   - Locks anonymous login/availability RPCs (lookup_email_by_identifier and
--     check_registration_availability) to service_role only, paired with
--     DB-backed auth_rate_limits for rate-limited server authentication.
--   - Prevents concurrent password reset unique-key errors via advisory lock +
--     ON CONFLICT DO NOTHING, without exposing existence/PII to anon callers.
--   - Grants permissions exclusively on SADify-named tables (never wildcard).
--   - Keeps email OTP completely removed.
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Schema access for API roles (table/function access governed below + via RLS)
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- ============================================================================
-- 1. public.users (Columns, Constraints, Indexes, Non-Destructive Repair)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT UNIQUE NOT NULL,
  mobile_number TEXT,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  status TEXT NOT NULL DEFAULT 'pending',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  password_reset_requested_at TIMESTAMPTZ,
  temp_password_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS mobile_number TEXT,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS password_reset_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS temp_password_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Normalize users_status_check constraint idempotently without modifying existing data
ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_status_check;

ALTER TABLE public.users
  ADD CONSTRAINT users_status_check CHECK (status IN ('pending', 'approved', 'rejected'));

-- Apply NOT NULL and UNIQUE index on mobile_number safely without failing on legacy rows
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.users WHERE mobile_number IS NULL OR TRIM(mobile_number) = ''
  ) THEN
    ALTER TABLE public.users ALTER COLUMN mobile_number SET NOT NULL;
  ELSE
    RAISE NOTICE 'SADify: Left public.users.mobile_number nullable due to existing NULL/blank rows.';
  END IF;
END
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM (
      SELECT mobile_number
      FROM public.users
      WHERE mobile_number IS NOT NULL AND TRIM(mobile_number) <> ''
      GROUP BY mobile_number
      HAVING COUNT(*) > 1
    ) dup
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_mobile_number_unique
      ON public.users (mobile_number)
      WHERE mobile_number IS NOT NULL AND TRIM(mobile_number) <> '';
  ELSE
    RAISE NOTICE 'SADify: Skipped idx_users_mobile_number_unique due to duplicate non-empty mobile_number values.';
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_users_status_created_at
  ON public.users (status, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_users_password_reset_requested
  ON public.users (password_reset_requested_at DESC)
  WHERE password_reset_requested_at IS NOT NULL;

-- Enforce maximum 15 approved users hard cap (remove any 100-user cap triggers)
DROP TRIGGER IF EXISTS trg_enforce_max_100_users ON public.users;
DROP TRIGGER IF EXISTS trg_enforce_max_15_users ON public.users;
DROP FUNCTION IF EXISTS public.enforce_max_100_users();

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

CREATE TRIGGER trg_enforce_max_15_users
  BEFORE INSERT OR UPDATE OF status ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_max_15_users();

-- ============================================================================
-- 2. Storage Configuration (9,800,000,000 bytes / 9.8 GB & 5,000 Songs),
--    Songs Catalogue (+ cover_size_bytes), & R2 Orphan Tracking
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.storage_config (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  max_storage_bytes BIGINT NOT NULL DEFAULT 9800000000,
  warning_threshold_pct INT NOT NULL DEFAULT 80 CHECK (warning_threshold_pct BETWEEN 1 AND 100),
  max_songs_limit INT NOT NULL DEFAULT 5000 CHECK (max_songs_limit > 0)
);

ALTER TABLE public.storage_config
  ALTER COLUMN max_storage_bytes SET DEFAULT 9800000000;

INSERT INTO public.storage_config (id, max_storage_bytes, warning_threshold_pct, max_songs_limit)
VALUES (1, 9800000000, 80, 5000)
ON CONFLICT (id) DO UPDATE
SET
  max_storage_bytes = 9800000000,
  max_songs_limit = 5000;

CREATE TABLE IF NOT EXISTS public.songs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  artist TEXT NOT NULL DEFAULT 'Unknown Artist',
  album TEXT DEFAULT 'Single',
  language TEXT NOT NULL DEFAULT 'Hindi',
  genre TEXT DEFAULT 'General',
  duration_seconds INT NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
  audio_r2_key TEXT UNIQUE NOT NULL,
  cover_r2_key TEXT,
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0),
  cover_size_bytes BIGINT NOT NULL DEFAULT 0 CHECK (cover_size_bytes >= 0),
  file_hash TEXT UNIQUE NOT NULL,
  uploaded_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.songs
  ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'Hindi',
  ADD COLUMN IF NOT EXISTS cover_size_bytes BIGINT NOT NULL DEFAULT 0 CHECK (cover_size_bytes >= 0);

CREATE INDEX IF NOT EXISTS idx_songs_created_at_desc
  ON public.songs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_songs_genre
  ON public.songs (genre);

CREATE INDEX IF NOT EXISTS idx_songs_language
  ON public.songs (language);

DROP INDEX IF EXISTS public.idx_songs_fts;
CREATE INDEX IF NOT EXISTS idx_songs_fts
  ON public.songs
  USING GIN (
    to_tsvector(
      'english',
      COALESCE(title, '') || ' ' ||
      COALESCE(artist, '') || ' ' ||
      COALESCE(album, '') || ' ' ||
      COALESCE(language, '') || ' ' ||
      COALESCE(genre, '')
    )
  );

-- Tracks pending presigned R2 uploads so incomplete uploads/covers can be audited & cleaned
CREATE TABLE IF NOT EXISTS public.r2_upload_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  audio_r2_key TEXT UNIQUE NOT NULL,
  cover_r2_key TEXT,
  reserved_audio_bytes BIGINT NOT NULL DEFAULT 0 CHECK (reserved_audio_bytes >= 0),
  reserved_cover_bytes BIGINT NOT NULL DEFAULT 0 CHECK (reserved_cover_bytes >= 0),
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'committed', 'cleaned')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '20 minutes')
);

CREATE INDEX IF NOT EXISTS idx_r2_upload_reservations_status_exp
  ON public.r2_upload_reservations (status, expires_at);

CREATE OR REPLACE FUNCTION public.enforce_storage_limits()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  cfg_max_bytes BIGINT;
  cfg_max_songs INT;
  current_count BIGINT;
  current_bytes BIGINT;
  incoming_bytes BIGINT;
BEGIN
  LOCK TABLE public.songs IN SHARE ROW EXCLUSIVE MODE;

  SELECT max_storage_bytes, max_songs_limit
    INTO cfg_max_bytes, cfg_max_songs
    FROM public.storage_config
   WHERE id = 1;

  cfg_max_bytes := COALESCE(cfg_max_bytes, 9800000000);
  cfg_max_songs := COALESCE(cfg_max_songs, 5000);
  incoming_bytes := COALESCE(NEW.file_size_bytes, 0) + GREATEST(0, COALESCE(NEW.cover_size_bytes, 0));

  SELECT COUNT(*), COALESCE(SUM(file_size_bytes + GREATEST(0, COALESCE(cover_size_bytes, 0))), 0)
    INTO current_count, current_bytes
    FROM public.songs;

  IF current_count >= cfg_max_songs THEN
    RAISE EXCEPTION 'SADify catalogue song limit (% songs) reached', cfg_max_songs;
  END IF;

  IF current_bytes + incoming_bytes > cfg_max_bytes THEN
    RAISE EXCEPTION 'SADify storage limit (% bytes) exceeded', cfg_max_bytes;
  END IF;

  UPDATE public.r2_upload_reservations
     SET status = 'committed'
   WHERE audio_r2_key = NEW.audio_r2_key
     AND status = 'pending';

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_storage_limits ON public.songs;
CREATE TRIGGER trg_enforce_storage_limits
  BEFORE INSERT ON public.songs
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_storage_limits();

-- ============================================================================
-- 3. Playlists, Favorites, Recently Played, Song Requests & Sound Studio
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.playlists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  cover_r2_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_playlists_user_created_desc
  ON public.playlists (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.playlist_songs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  playlist_id UUID NOT NULL REFERENCES public.playlists(id) ON DELETE CASCADE,
  song_id UUID NOT NULL REFERENCES public.songs(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  position INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (playlist_id, song_id)
);

CREATE INDEX IF NOT EXISTS idx_playlist_songs_user_created_desc
  ON public.playlist_songs (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_playlist_songs_playlist_pos
  ON public.playlist_songs (playlist_id, position, created_at);

CREATE TABLE IF NOT EXISTS public.favorites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  song_id UUID NOT NULL REFERENCES public.songs(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, song_id)
);

CREATE INDEX IF NOT EXISTS idx_favorites_user_created_desc
  ON public.favorites (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.recently_played (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  song_id UUID NOT NULL REFERENCES public.songs(id) ON DELETE CASCADE,
  played_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_recently_played_user_played_desc
  ON public.recently_played (user_id, played_at DESC);

CREATE TABLE IF NOT EXISTS public.song_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  song_title TEXT NOT NULL,
  artist_name TEXT,
  language TEXT DEFAULT 'Hindi',
  user_note TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'added', 'declined')),
  expected_by TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '4 days'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_song_requests_status
  ON public.song_requests (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_song_requests_user
  ON public.song_requests (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.user_sound_preferences (
  user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  settings JSONB NOT NULL DEFAULT '{}'::JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 4. Password Reset Requests Audit Table (Never Stores Passwords/Hashes)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.password_reset_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  submitted_identifier TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'completed', 'declined', 'expired')),
  temp_password_expires_at TIMESTAMPTZ,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  admin_note TEXT,
  CONSTRAINT password_reset_requests_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE
);

-- Ensure exact FK constraint name used by PostgREST join (`users!password_reset_requests_user_id_fkey`)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON c.conrelid = t.oid
    JOIN pg_namespace n ON t.relnamespace = n.oid
    WHERE n.nspname = 'public'
      AND t.relname = 'password_reset_requests'
      AND c.conname = 'password_reset_requests_user_id_fkey'
  ) THEN
    ALTER TABLE public.password_reset_requests
      ADD CONSTRAINT password_reset_requests_user_id_fkey
      FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_pwd_reset_requests_status_req
  ON public.password_reset_requests (status, requested_at DESC);

CREATE INDEX IF NOT EXISTS idx_pwd_reset_requests_user_req
  ON public.password_reset_requests (user_id, requested_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pwd_reset_one_pending_per_user
  ON public.password_reset_requests (user_id)
  WHERE status = 'pending';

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
  )
ON CONFLICT (user_id) WHERE status = 'pending' DO NOTHING;

-- ============================================================================
-- 5. User Activity Analytics Tables & Auth Rate-Limiting Ledger
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.user_activity_summary (
  user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  last_login_at TIMESTAMPTZ,
  last_active_at TIMESTAMPTZ,
  current_session_started_at TIMESTAMPTZ,
  current_session_seconds INT NOT NULL DEFAULT 0 CHECK (current_session_seconds >= 0),
  lifetime_app_seconds BIGINT NOT NULL DEFAULT 0 CHECK (lifetime_app_seconds >= 0),
  lifetime_listening_seconds BIGINT NOT NULL DEFAULT 0 CHECK (lifetime_listening_seconds >= 0),
  lifetime_online_listening_seconds BIGINT NOT NULL DEFAULT 0 CHECK (lifetime_online_listening_seconds >= 0),
  lifetime_offline_listening_seconds BIGINT NOT NULL DEFAULT 0 CHECK (lifetime_offline_listening_seconds >= 0),
  total_songs_played BIGINT NOT NULL DEFAULT 0 CHECK (total_songs_played >= 0),
  platform TEXT CHECK (platform IN ('Android', 'Web', 'iOS')),
  active_state TEXT NOT NULL DEFAULT 'offline' CHECK (active_state IN ('online', 'listening', 'idle', 'offline')),
  active_device_id TEXT,
  current_song_id UUID REFERENCES public.songs(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.user_activity_summary
  ADD COLUMN IF NOT EXISTS lifetime_online_listening_seconds BIGINT NOT NULL DEFAULT 0 CHECK (lifetime_online_listening_seconds >= 0),
  ADD COLUMN IF NOT EXISTS lifetime_offline_listening_seconds BIGINT NOT NULL DEFAULT 0 CHECK (lifetime_offline_listening_seconds >= 0);

UPDATE public.user_activity_summary
SET lifetime_online_listening_seconds = lifetime_listening_seconds
WHERE lifetime_online_listening_seconds = 0
  AND lifetime_offline_listening_seconds = 0
  AND lifetime_listening_seconds > 0;

CREATE TABLE IF NOT EXISTS public.user_activity_daily (
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  activity_date DATE NOT NULL,
  app_usage_seconds INT NOT NULL DEFAULT 0 CHECK (app_usage_seconds >= 0),
  listening_seconds INT NOT NULL DEFAULT 0 CHECK (listening_seconds >= 0),
  online_listening_seconds INT NOT NULL DEFAULT 0 CHECK (online_listening_seconds >= 0),
  offline_listening_seconds INT NOT NULL DEFAULT 0 CHECK (offline_listening_seconds >= 0),
  songs_played INT NOT NULL DEFAULT 0 CHECK (songs_played >= 0),
  platform TEXT CHECK (platform IN ('Android', 'Web', 'iOS')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, activity_date)
);

ALTER TABLE public.user_activity_daily
  ADD COLUMN IF NOT EXISTS online_listening_seconds INT NOT NULL DEFAULT 0 CHECK (online_listening_seconds >= 0),
  ADD COLUMN IF NOT EXISTS offline_listening_seconds INT NOT NULL DEFAULT 0 CHECK (offline_listening_seconds >= 0);

UPDATE public.user_activity_daily
SET online_listening_seconds = listening_seconds
WHERE online_listening_seconds = 0
  AND offline_listening_seconds = 0
  AND listening_seconds > 0;

CREATE INDEX IF NOT EXISTS idx_user_activity_daily_date
  ON public.user_activity_daily (activity_date DESC, user_id);

CREATE TABLE IF NOT EXISTS public.user_activity_sessions (
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('Android', 'Web', 'iOS')),
  session_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  active_state TEXT NOT NULL DEFAULT 'online' CHECK (active_state IN ('online', 'listening', 'idle', 'offline')),
  current_song_id UUID REFERENCES public.songs(id) ON DELETE SET NULL,
  PRIMARY KEY (user_id, device_id)
);

CREATE INDEX IF NOT EXISTS idx_user_activity_sessions_heartbeat
  ON public.user_activity_sessions (last_heartbeat_at DESC);

CREATE TABLE IF NOT EXISTS public.user_activity_batches (
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, batch_id)
);

CREATE INDEX IF NOT EXISTS idx_user_activity_batches_processed
  ON public.user_activity_batches (processed_at);

CREATE TABLE IF NOT EXISTS public.song_play_stats (
  song_id UUID PRIMARY KEY REFERENCES public.songs(id) ON DELETE CASCADE,
  play_count BIGINT NOT NULL DEFAULT 0 CHECK (play_count >= 0),
  total_listening_seconds BIGINT NOT NULL DEFAULT 0 CHECK (total_listening_seconds >= 0),
  last_played_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Server-only sliding-window auth rate limit table (RLS enabled, 0 client policies)
CREATE TABLE IF NOT EXISTS public.auth_rate_limits (
  scope_key TEXT PRIMARY KEY,
  attempt_count INT NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  blocked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 6. Pre-Verified RLS Helper Functions (Preserved via CREATE OR REPLACE so
--    existing RLS policy dependencies stay intact without DROP CASCADE)
-- ============================================================================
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

REVOKE ALL ON FUNCTION public.is_active_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_user() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_active_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_admin() TO authenticated, service_role;

-- ============================================================================
-- 7. RPC Functions (Verified Signatures, Return Types & Strict Execute Grants)
-- ============================================================================

-- 7a. Rate-limit helper RPC (service_role ONLY — tracks hashed IP/identifier buckets)
CREATE OR REPLACE FUNCTION public.check_and_record_auth_attempt(
  p_scope_key TEXT,
  p_max_attempts INT DEFAULT 10,
  p_window_seconds INT DEFAULT 900,
  p_reset BOOLEAN DEFAULT FALSE
)
RETURNS TABLE (
  allowed BOOLEAN,
  remaining_attempts INT,
  retry_after_seconds INT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_key TEXT := LEFT(TRIM(COALESCE(p_scope_key, '')), 180);
  v_max INT := GREATEST(1, LEAST(100, COALESCE(p_max_attempts, 10)));
  v_win INT := GREATEST(30, LEAST(86400, COALESCE(p_window_seconds, 900)));
  v_now TIMESTAMPTZ := NOW();
  v_row public.auth_rate_limits%ROWTYPE;
BEGIN
  IF v_key = '' THEN
    RETURN QUERY SELECT FALSE, 0, v_win;
    RETURN;
  END IF;

  IF COALESCE(p_reset, FALSE) THEN
    DELETE FROM public.auth_rate_limits WHERE scope_key = v_key;
    RETURN QUERY SELECT TRUE, v_max, 0;
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('sadify_rl:' || v_key));

  INSERT INTO public.auth_rate_limits (scope_key, attempt_count, window_started_at, blocked_until, updated_at)
  VALUES (v_key, 1, v_now, NULL, v_now)
  ON CONFLICT (scope_key) DO UPDATE
  SET
    attempt_count = CASE
      WHEN public.auth_rate_limits.blocked_until IS NOT NULL AND public.auth_rate_limits.blocked_until > v_now
        THEN public.auth_rate_limits.attempt_count + 1
      WHEN public.auth_rate_limits.window_started_at < (v_now - MAKE_INTERVAL(secs => v_win))
        THEN 1
      ELSE public.auth_rate_limits.attempt_count + 1
    END,
    window_started_at = CASE
      WHEN public.auth_rate_limits.blocked_until IS NOT NULL AND public.auth_rate_limits.blocked_until > v_now
        THEN public.auth_rate_limits.window_started_at
      WHEN public.auth_rate_limits.window_started_at < (v_now - MAKE_INTERVAL(secs => v_win))
        THEN v_now
      ELSE public.auth_rate_limits.window_started_at
    END,
    blocked_until = CASE
      WHEN public.auth_rate_limits.blocked_until IS NOT NULL AND public.auth_rate_limits.blocked_until > v_now
        THEN public.auth_rate_limits.blocked_until
      WHEN public.auth_rate_limits.window_started_at >= (v_now - MAKE_INTERVAL(secs => v_win))
           AND public.auth_rate_limits.attempt_count + 1 > v_max
        THEN v_now + MAKE_INTERVAL(secs => v_win)
      ELSE NULL
    END,
    updated_at = v_now
  RETURNING * INTO v_row;

  -- Prune stale rate-limit records periodically (> 7 days)
  DELETE FROM public.auth_rate_limits WHERE updated_at < (v_now - INTERVAL '7 days');

  IF v_row.blocked_until IS NOT NULL AND v_row.blocked_until > v_now THEN
    RETURN QUERY
    SELECT
      FALSE,
      0,
      GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_row.blocked_until - v_now)))::INT);
    RETURN;
  END IF;

  RETURN QUERY
  SELECT TRUE, GREATEST(0, v_max - v_row.attempt_count), 0;
END;
$$;

REVOKE ALL ON FUNCTION public.check_and_record_auth_attempt(TEXT, INT, INT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_record_auth_attempt(TEXT, INT, INT, BOOLEAN) TO service_role;

-- 7b. Login Email/Mobile lookup RPC — RESTRICTED TO service_role ONLY!
--     Prevents anonymous email/mobile enumeration & PII exposure via PostgREST.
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

REVOKE ALL ON FUNCTION public.lookup_email_by_identifier(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lookup_email_by_identifier(TEXT) TO service_role;

-- 7c. Pre-signup availability check RPC — RESTRICTED TO service_role ONLY!
--     Invoked through rate-limited Edge Function flow; blocks unauthenticated enumeration.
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

REVOKE ALL ON FUNCTION public.check_registration_availability(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_registration_availability(TEXT, TEXT) TO service_role;

-- 7d. Admin-assisted password reset request RPC
--     Race-safe (per-user advisory lock + ON CONFLICT DO NOTHING prevents 23505 errors),
--     returns VOID unconditionally so anon callers never receive existence/PII hints.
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
  v_inserted_id UUID;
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

  IF v_user_id IS NULL THEN
    RETURN;
  END IF;

  -- Serialize concurrent requests for the same user inside this transaction
  PERFORM pg_advisory_xact_lock(hashtext('sadify_pwd_reset:' || v_user_id::TEXT));

  UPDATE public.password_reset_requests
     SET status = 'expired'
   WHERE user_id = v_user_id
     AND status = 'approved'
     AND temp_password_expires_at IS NOT NULL
     AND temp_password_expires_at < NOW();

  IF EXISTS (
    SELECT 1
      FROM public.password_reset_requests
     WHERE user_id = v_user_id
       AND status = 'pending'
  ) THEN
    RETURN;
  END IF;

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
  )
  ON CONFLICT (user_id) WHERE status = 'pending' DO NOTHING
  RETURNING id INTO v_inserted_id;

  IF v_inserted_id IS NOT NULL THEN
    UPDATE public.users
       SET password_reset_requested_at = NOW()
     WHERE id = v_user_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.request_admin_password_reset(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.request_admin_password_reset(TEXT) TO anon, authenticated, service_role;

-- 7e. Storage & Song Quota Stats RPC (Accounts for cover_size_bytes & 9,800,000,000 byte cap)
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
AS $$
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
$$;

REVOKE ALL ON FUNCTION public.get_storage_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_storage_stats() TO authenticated, service_role;

-- 7f. Live Activity & Offline Listening Sync RPC (15-arg 008 signature; drops stale 12-arg)
DROP FUNCTION IF EXISTS public.record_activity_heartbeat(TEXT, TEXT, TEXT, TEXT, DATE, INT, INT, INT, UUID, JSONB, BOOLEAN, BOOLEAN);

CREATE OR REPLACE FUNCTION public.record_activity_heartbeat(
  p_batch_id TEXT,
  p_device_id TEXT,
  p_platform TEXT,
  p_active_state TEXT,
  p_activity_date DATE DEFAULT CURRENT_DATE,
  p_app_delta_seconds INT DEFAULT 0,
  p_listening_delta_seconds INT DEFAULT 0,
  p_songs_played_delta INT DEFAULT 0,
  p_current_song_id UUID DEFAULT NULL,
  p_song_plays JSONB DEFAULT '[]'::JSONB,
  p_is_login BOOLEAN DEFAULT FALSE,
  p_is_offline_sync BOOLEAN DEFAULT FALSE,
  p_online_listening_delta_seconds INT DEFAULT 0,
  p_offline_listening_delta_seconds INT DEFAULT 0,
  p_recorded_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_platform TEXT;
  v_state TEXT;
  v_batch TEXT := TRIM(COALESCE(p_batch_id, ''));
  v_device TEXT := LEFT(TRIM(COALESCE(p_device_id, 'default-device')), 120);
  v_app_delta INT := GREATEST(0, LEAST(28800, COALESCE(p_app_delta_seconds, 0)));
  v_online_listen INT := GREATEST(0, LEAST(28800, COALESCE(p_online_listening_delta_seconds, 0)));
  v_offline_listen INT := GREATEST(0, LEAST(28800, COALESCE(p_offline_listening_delta_seconds, 0)));
  v_listen_delta INT;
  v_songs_delta INT := GREATEST(0, LEAST(100, COALESCE(p_songs_played_delta, 0)));
  v_date DATE := LEAST(CURRENT_DATE + 1, GREATEST(CURRENT_DATE - 90, COALESCE(p_activity_date, CURRENT_DATE)));
  v_now TIMESTAMPTZ := NOW();
  v_event_time TIMESTAMPTZ := LEAST(v_now, GREATEST(v_now - INTERVAL '90 days', COALESCE(p_recorded_at, v_now)));
  v_prev_hb TIMESTAMPTZ;
  v_session_start TIMESTAMPTZ;
  v_session_secs INT := 0;
  v_valid_song_id UUID := NULL;
  v_elem JSONB;
  v_elem_song_id UUID;
  v_elem_plays INT;
  v_elem_listen INT;
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_user() THEN
    RAISE EXCEPTION 'Unauthorized: approved active user required';
  END IF;

  IF v_batch = '' THEN
    RAISE EXCEPTION 'p_batch_id is required';
  END IF;

  IF v_online_listen = 0 AND v_offline_listen = 0 AND COALESCE(p_listening_delta_seconds, 0) > 0 THEN
    IF COALESCE(p_is_offline_sync, FALSE) THEN
      v_offline_listen := LEAST(28800, p_listening_delta_seconds);
    ELSE
      v_online_listen := LEAST(28800, p_listening_delta_seconds);
    END IF;
  END IF;
  v_listen_delta := v_online_listen + v_offline_listen;

  v_platform := CASE
    WHEN p_platform IN ('Android', 'Web', 'iOS') THEN p_platform
    ELSE 'Web'
  END;

  v_state := CASE
    WHEN p_active_state IN ('online', 'listening', 'idle', 'offline') THEN p_active_state
    ELSE 'online'
  END;

  INSERT INTO public.user_activity_batches (user_id, batch_id, processed_at)
  VALUES (v_uid, v_batch, v_now)
  ON CONFLICT (user_id, batch_id) DO NOTHING;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('accepted', FALSE, 'duplicate', TRUE);
  END IF;

  DELETE FROM public.user_activity_batches
  WHERE user_id = v_uid
    AND processed_at < (v_now - INTERVAL '30 days');

  IF p_current_song_id IS NOT NULL THEN
    SELECT id INTO v_valid_song_id FROM public.songs WHERE id = p_current_song_id;
  END IF;

  IF NOT COALESCE(p_is_offline_sync, FALSE) THEN
    SELECT last_heartbeat_at, session_started_at
      INTO v_prev_hb, v_session_start
      FROM public.user_activity_sessions
     WHERE user_id = v_uid AND device_id = v_device;

    IF v_prev_hb IS NULL OR v_prev_hb < (v_now - INTERVAL '180 seconds') OR COALESCE(p_is_login, FALSE) THEN
      v_session_start := v_now;
    END IF;

    INSERT INTO public.user_activity_sessions (
      user_id, device_id, platform, session_started_at, last_heartbeat_at, active_state, current_song_id
    )
    VALUES (
      v_uid, v_device, v_platform, v_session_start, v_now, v_state, v_valid_song_id
    )
    ON CONFLICT (user_id, device_id) DO UPDATE
    SET
      platform = EXCLUDED.platform,
      session_started_at = v_session_start,
      last_heartbeat_at = v_now,
      active_state = EXCLUDED.active_state,
      current_song_id = EXCLUDED.current_song_id;

    v_session_secs := CASE
      WHEN v_state = 'offline' THEN 0
      ELSE GREATEST(0, EXTRACT(EPOCH FROM (v_now - v_session_start))::INT)
    END;
  END IF;

  INSERT INTO public.user_activity_daily (
    user_id,
    activity_date,
    app_usage_seconds,
    listening_seconds,
    online_listening_seconds,
    offline_listening_seconds,
    songs_played,
    platform,
    updated_at
  )
  VALUES (
    v_uid,
    v_date,
    v_app_delta,
    v_listen_delta,
    v_online_listen,
    v_offline_listen,
    v_songs_delta,
    v_platform,
    v_now
  )
  ON CONFLICT (user_id, activity_date) DO UPDATE
  SET
    app_usage_seconds = LEAST(86400, public.user_activity_daily.app_usage_seconds + EXCLUDED.app_usage_seconds),
    listening_seconds = LEAST(86400, public.user_activity_daily.listening_seconds + EXCLUDED.listening_seconds),
    online_listening_seconds = LEAST(86400, public.user_activity_daily.online_listening_seconds + EXCLUDED.online_listening_seconds),
    offline_listening_seconds = LEAST(86400, public.user_activity_daily.offline_listening_seconds + EXCLUDED.offline_listening_seconds),
    songs_played = public.user_activity_daily.songs_played + EXCLUDED.songs_played,
    platform = COALESCE(EXCLUDED.platform, public.user_activity_daily.platform),
    updated_at = v_now;

  INSERT INTO public.user_activity_summary (
    user_id,
    last_login_at,
    last_active_at,
    current_session_started_at,
    current_session_seconds,
    lifetime_app_seconds,
    lifetime_listening_seconds,
    lifetime_online_listening_seconds,
    lifetime_offline_listening_seconds,
    total_songs_played,
    platform,
    active_state,
    active_device_id,
    current_song_id,
    updated_at
  )
  VALUES (
    v_uid,
    CASE WHEN COALESCE(p_is_login, FALSE) THEN v_now ELSE NULL END,
    CASE WHEN NOT COALESCE(p_is_offline_sync, FALSE) OR v_app_delta > 0 OR v_listen_delta > 0 THEN v_event_time ELSE NULL END,
    v_session_start,
    v_session_secs,
    v_app_delta,
    v_listen_delta,
    v_online_listen,
    v_offline_listen,
    v_songs_delta,
    v_platform,
    CASE WHEN COALESCE(p_is_offline_sync, FALSE) THEN 'offline' ELSE v_state END,
    v_device,
    v_valid_song_id,
    v_now
  )
  ON CONFLICT (user_id) DO UPDATE
  SET
    last_login_at = CASE
      WHEN COALESCE(p_is_login, FALSE) THEN v_now
      ELSE COALESCE(public.user_activity_summary.last_login_at, v_now)
    END,
    last_active_at = CASE
      WHEN NOT COALESCE(p_is_offline_sync, FALSE) AND (v_state IN ('online', 'listening') OR v_app_delta > 0 OR v_listen_delta > 0)
        THEN GREATEST(COALESCE(public.user_activity_summary.last_active_at, v_event_time), v_event_time)
      WHEN COALESCE(p_is_offline_sync, FALSE) AND (v_app_delta > 0 OR v_listen_delta > 0)
        THEN GREATEST(COALESCE(public.user_activity_summary.last_active_at, v_event_time), v_event_time)
      ELSE public.user_activity_summary.last_active_at
    END,
    current_session_started_at = COALESCE(v_session_start, public.user_activity_summary.current_session_started_at),
    current_session_seconds = CASE
      WHEN COALESCE(p_is_offline_sync, FALSE) THEN public.user_activity_summary.current_session_seconds
      ELSE v_session_secs
    END,
    lifetime_app_seconds = public.user_activity_summary.lifetime_app_seconds + v_app_delta,
    lifetime_listening_seconds = public.user_activity_summary.lifetime_listening_seconds + v_listen_delta,
    lifetime_online_listening_seconds = public.user_activity_summary.lifetime_online_listening_seconds + v_online_listen,
    lifetime_offline_listening_seconds = public.user_activity_summary.lifetime_offline_listening_seconds + v_offline_listen,
    total_songs_played = public.user_activity_summary.total_songs_played + v_songs_delta,
    platform = COALESCE(EXCLUDED.platform, public.user_activity_summary.platform),
    active_state = CASE
      WHEN COALESCE(p_is_offline_sync, FALSE) THEN public.user_activity_summary.active_state
      ELSE EXCLUDED.active_state
    END,
    active_device_id = CASE
      WHEN COALESCE(p_is_offline_sync, FALSE) THEN public.user_activity_summary.active_device_id
      ELSE EXCLUDED.active_device_id
    END,
    current_song_id = CASE
      WHEN COALESCE(p_is_offline_sync, FALSE) THEN public.user_activity_summary.current_song_id
      ELSE EXCLUDED.current_song_id
    END,
    updated_at = v_now;

  IF jsonb_typeof(p_song_plays) = 'array' THEN
    FOR v_elem IN SELECT * FROM jsonb_array_elements(p_song_plays)
    LOOP
      BEGIN
        v_elem_song_id := NULLIF(v_elem->>'song_id', '')::UUID;
      EXCEPTION WHEN OTHERS THEN
        v_elem_song_id := NULL;
      END;

      IF v_elem_song_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.songs s WHERE s.id = v_elem_song_id) THEN
        v_elem_plays := GREATEST(0, LEAST(50, COALESCE((v_elem->>'play_count')::INT, 0)));
        v_elem_listen := GREATEST(0, LEAST(28800, COALESCE((v_elem->>'listening_seconds')::INT, 0)));

        IF v_elem_plays > 0 OR v_elem_listen > 0 THEN
          INSERT INTO public.song_play_stats (song_id, play_count, total_listening_seconds, last_played_at)
          VALUES (v_elem_song_id, v_elem_plays, v_elem_listen, v_event_time)
          ON CONFLICT (song_id) DO UPDATE
          SET
            play_count = public.song_play_stats.play_count + EXCLUDED.play_count,
            total_listening_seconds = public.song_play_stats.total_listening_seconds + EXCLUDED.total_listening_seconds,
            last_played_at = GREATEST(public.song_play_stats.last_played_at, v_event_time);
        END IF;
      END IF;
    END LOOP;
  END IF;

  RETURN jsonb_build_object('accepted', TRUE, 'duplicate', FALSE);
END;
$$;

REVOKE ALL ON FUNCTION public.record_activity_heartbeat(TEXT, TEXT, TEXT, TEXT, DATE, INT, INT, INT, UUID, JSONB, BOOLEAN, BOOLEAN, INT, INT, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_activity_heartbeat(TEXT, TEXT, TEXT, TEXT, DATE, INT, INT, INT, UUID, JSONB, BOOLEAN, BOOLEAN, INT, INT, TIMESTAMPTZ) TO authenticated, service_role;

-- 7g. Mark device offline cleanly
CREATE OR REPLACE FUNCTION public.mark_user_offline(p_device_id TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_device TEXT := LEFT(TRIM(COALESCE(p_device_id, 'default-device')), 120);
  v_any_other_online BOOLEAN;
BEGIN
  IF v_uid IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.user_activity_sessions
     SET active_state = 'offline',
         current_song_id = NULL
   WHERE user_id = v_uid
     AND device_id = v_device;

  SELECT EXISTS (
    SELECT 1
    FROM public.user_activity_sessions
    WHERE user_id = v_uid
      AND device_id <> v_device
      AND active_state IN ('online', 'listening')
      AND last_heartbeat_at >= (NOW() - INTERVAL '180 seconds')
  ) INTO v_any_other_online;

  IF NOT v_any_other_online THEN
    UPDATE public.user_activity_summary
       SET active_state = 'offline',
           current_session_seconds = 0,
           current_song_id = NULL,
           updated_at = NOW()
     WHERE user_id = v_uid;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_user_offline(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_user_offline(TEXT) TO authenticated, service_role;

-- Cleanly drop obsolete email OTP helper (removed in Migration 009)
DROP FUNCTION IF EXISTS public.is_auth_email_confirmed(UUID);

-- ============================================================================
-- 8. Remove Conflicting Legacy RLS Policies & Enforce Clean RLS (All 17 Tables)
-- ============================================================================
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.songs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.r2_upload_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.playlists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.playlist_songs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.favorites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recently_played ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.song_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_sound_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.password_reset_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_activity_summary ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_activity_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_activity_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_activity_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.song_play_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_rate_limits ENABLE ROW LEVEL SECURITY;

-- Safely inspect and remove any conflicting/legacy RLS policies on SADify tables only
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'users',
        'storage_config',
        'songs',
        'r2_upload_reservations',
        'playlists',
        'playlist_songs',
        'favorites',
        'recently_played',
        'song_requests',
        'user_sound_preferences',
        'password_reset_requests',
        'user_activity_summary',
        'user_activity_daily',
        'user_activity_sessions',
        'user_activity_batches',
        'song_play_stats',
        'auth_rate_limits'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', pol.policyname, pol.schemaname, pol.tablename);
  END LOOP;
END
$$;

-- public.users: strictly user's own profile OR active approved admin (never all users)
CREATE POLICY "users_select_own_or_admin"
  ON public.users
  FOR SELECT
  USING (auth.uid() = id OR public.is_active_admin());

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

CREATE POLICY "users_update_admin"
  ON public.users
  FOR UPDATE
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

CREATE POLICY "users_delete_admin"
  ON public.users
  FOR DELETE
  USING (public.is_active_admin());

-- public.storage_config
CREATE POLICY "storage_config_select_active"
  ON public.storage_config
  FOR SELECT
  USING (public.is_active_user());

CREATE POLICY "storage_config_update_admin"
  ON public.storage_config
  FOR UPDATE
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

-- public.songs
CREATE POLICY "songs_select_active"
  ON public.songs
  FOR SELECT
  USING (public.is_active_user());

CREATE POLICY "songs_insert_admin"
  ON public.songs
  FOR INSERT
  WITH CHECK (public.is_active_admin());

CREATE POLICY "songs_update_admin"
  ON public.songs
  FOR UPDATE
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

CREATE POLICY "songs_delete_admin"
  ON public.songs
  FOR DELETE
  USING (public.is_active_admin());

-- public.r2_upload_reservations (admin-only inspection/cleanup)
CREATE POLICY "r2_upload_reservations_admin_all"
  ON public.r2_upload_reservations
  FOR ALL
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

-- public.playlists
CREATE POLICY "playlists_owner_all"
  ON public.playlists
  FOR ALL
  USING (auth.uid() = user_id AND public.is_active_user())
  WITH CHECK (auth.uid() = user_id AND public.is_active_user());

-- public.playlist_songs
CREATE POLICY "playlist_songs_owner_all"
  ON public.playlist_songs
  FOR ALL
  USING (
    auth.uid() = user_id
    AND public.is_active_user()
    AND EXISTS (
      SELECT 1 FROM public.playlists p
      WHERE p.id = playlist_id AND p.user_id = auth.uid()
    )
  )
  WITH CHECK (
    auth.uid() = user_id
    AND public.is_active_user()
    AND EXISTS (
      SELECT 1 FROM public.playlists p
      WHERE p.id = playlist_id AND p.user_id = auth.uid()
    )
  );

-- public.favorites
CREATE POLICY "favorites_owner_all"
  ON public.favorites
  FOR ALL
  USING (auth.uid() = user_id AND public.is_active_user())
  WITH CHECK (auth.uid() = user_id AND public.is_active_user());

-- public.recently_played
CREATE POLICY "recently_played_owner_all"
  ON public.recently_played
  FOR ALL
  USING (auth.uid() = user_id AND public.is_active_user())
  WITH CHECK (auth.uid() = user_id AND public.is_active_user());

-- public.song_requests
CREATE POLICY "song_requests_insert_own"
  ON public.song_requests
  FOR INSERT
  WITH CHECK (auth.uid() = user_id AND public.is_active_user());

CREATE POLICY "song_requests_select_own"
  ON public.song_requests
  FOR SELECT
  USING ((auth.uid() = user_id AND public.is_active_user()) OR public.is_active_admin());

CREATE POLICY "song_requests_update_admin"
  ON public.song_requests
  FOR UPDATE
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

CREATE POLICY "song_requests_delete_admin"
  ON public.song_requests
  FOR DELETE
  USING (public.is_active_admin());

-- public.user_sound_preferences
CREATE POLICY "sound_preferences_owner_select"
  ON public.user_sound_preferences
  FOR SELECT
  USING (auth.uid() = user_id AND public.is_active_user());

CREATE POLICY "sound_preferences_owner_upsert"
  ON public.user_sound_preferences
  FOR INSERT
  WITH CHECK (auth.uid() = user_id AND public.is_active_user());

CREATE POLICY "sound_preferences_owner_update"
  ON public.user_sound_preferences
  FOR UPDATE
  USING (auth.uid() = user_id AND public.is_active_user())
  WITH CHECK (auth.uid() = user_id AND public.is_active_user());

CREATE POLICY "sound_preferences_owner_delete"
  ON public.user_sound_preferences
  FOR DELETE
  USING (auth.uid() = user_id AND public.is_active_user());

-- public.password_reset_requests (Admin-only via RLS)
CREATE POLICY "pwd_reset_select_admin"
  ON public.password_reset_requests
  FOR SELECT
  USING (public.is_active_admin());

CREATE POLICY "pwd_reset_update_admin"
  ON public.password_reset_requests
  FOR UPDATE
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

-- Analytics tables (SELECT gated by RLS; mutations via SECURITY DEFINER RPC)
CREATE POLICY "activity_summary_select"
  ON public.user_activity_summary
  FOR SELECT
  USING ((auth.uid() = user_id AND public.is_active_user()) OR public.is_active_admin());

CREATE POLICY "activity_daily_select"
  ON public.user_activity_daily
  FOR SELECT
  USING ((auth.uid() = user_id AND public.is_active_user()) OR public.is_active_admin());

CREATE POLICY "activity_sessions_select"
  ON public.user_activity_sessions
  FOR SELECT
  USING ((auth.uid() = user_id AND public.is_active_user()) OR public.is_active_admin());

CREATE POLICY "activity_batches_select"
  ON public.user_activity_batches
  FOR SELECT
  USING ((auth.uid() = user_id AND public.is_active_user()) OR public.is_active_admin());

CREATE POLICY "song_play_stats_select"
  ON public.song_play_stats
  FOR SELECT
  USING (public.is_active_user() OR public.is_active_admin());

-- ============================================================================
-- 9. Strict Grants Restricted ONLY to SADify-Specific Tables (No Wildcard)
-- ============================================================================
REVOKE ALL ON TABLE
  public.users,
  public.storage_config,
  public.songs,
  public.r2_upload_reservations,
  public.playlists,
  public.playlist_songs,
  public.favorites,
  public.recently_played,
  public.song_requests,
  public.user_sound_preferences,
  public.password_reset_requests,
  public.user_activity_summary,
  public.user_activity_daily,
  public.user_activity_sessions,
  public.user_activity_batches,
  public.song_play_stats,
  public.auth_rate_limits
FROM PUBLIC, anon;

-- auth_rate_limits has zero client grants (service_role / SECURITY DEFINER RPC only)
REVOKE ALL ON TABLE public.auth_rate_limits FROM authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.users,
  public.songs,
  public.playlists,
  public.playlist_songs,
  public.favorites,
  public.recently_played,
  public.song_requests,
  public.user_sound_preferences
TO authenticated;

GRANT SELECT, UPDATE ON TABLE public.storage_config TO authenticated;
GRANT SELECT, UPDATE ON TABLE public.password_reset_requests TO authenticated;
GRANT SELECT, DELETE ON TABLE public.r2_upload_reservations TO authenticated;
GRANT SELECT ON TABLE
  public.user_activity_summary,
  public.user_activity_daily,
  public.user_activity_sessions,
  public.user_activity_batches,
  public.song_play_stats
TO authenticated;

-- Explicit table grants restricted ONLY to SADify tables for service_role
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.users,
  public.storage_config,
  public.songs,
  public.r2_upload_reservations,
  public.playlists,
  public.playlist_songs,
  public.favorites,
  public.recently_played,
  public.song_requests,
  public.user_sound_preferences,
  public.password_reset_requests,
  public.user_activity_summary,
  public.user_activity_daily,
  public.user_activity_sessions,
  public.user_activity_batches,
  public.song_play_stats,
  public.auth_rate_limits
TO service_role;

-- Refresh PostgREST schema cache cleanly
NOTIFY pgrst, 'reload schema';

COMMIT;

-- ============================================================================
-- Post-Execution Read-Only Sanity Check
-- ============================================================================
SELECT
  (SELECT COUNT(*) FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users'
      AND column_name IN ('mobile_number','status','must_change_password','password_reset_requested_at','temp_password_expires_at')) AS users_expected_cols_of_5,
  (SELECT COUNT(*) FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'songs'
      AND column_name IN ('language','cover_size_bytes')) AS songs_expected_cols_of_2,
  (SELECT max_storage_bytes FROM public.storage_config WHERE id = 1) AS storage_cap_bytes_9800000000,
  (SELECT max_songs_limit FROM public.storage_config WHERE id = 1) AS max_songs_5000,
  (SELECT COUNT(*) FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name IN ('password_reset_requests','song_requests','user_sound_preferences','user_activity_summary','user_activity_daily','user_activity_sessions','user_activity_batches','song_play_stats','auth_rate_limits','r2_upload_reservations')) AS feature_tables_of_10,
  (SELECT COUNT(*) FROM pg_proc p
    JOIN pg_namespace n ON p.pronamespace = n.oid
    WHERE n.nspname = 'public'
      AND p.proname IN ('record_activity_heartbeat','mark_user_offline','get_storage_stats','lookup_email_by_identifier','check_registration_availability','request_admin_password_reset','check_and_record_auth_attempt','is_active_user','is_active_admin','enforce_max_15_users')) AS expected_rpcs_of_10;
