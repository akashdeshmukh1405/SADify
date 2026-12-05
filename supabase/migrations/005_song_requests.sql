-- ============================================================================
-- SADify Migration 005: User Song Requests System (4-Day Admin Action Window)
-- Idempotent migration script
-- ============================================================================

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

ALTER TABLE public.song_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "song_requests_insert_own" ON public.song_requests;
DROP POLICY IF EXISTS "song_requests_select_own" ON public.song_requests;
DROP POLICY IF EXISTS "song_requests_select_admin" ON public.song_requests;
DROP POLICY IF EXISTS "song_requests_update_admin" ON public.song_requests;
DROP POLICY IF EXISTS "song_requests_delete_admin" ON public.song_requests;

-- Active approved users can submit song requests for themselves
CREATE POLICY "song_requests_insert_own"
  ON public.song_requests
  FOR INSERT
  WITH CHECK (
    auth.uid() = user_id
    AND public.is_active_user()
  );

-- Active users can view their own requests; Admins can view all requests
CREATE POLICY "song_requests_select_own"
  ON public.song_requests
  FOR SELECT
  USING (
    (auth.uid() = user_id AND public.is_active_user())
    OR public.is_active_admin()
  );

-- Only active Admins can resolve or update song requests
CREATE POLICY "song_requests_update_admin"
  ON public.song_requests
  FOR UPDATE
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

-- Only active Admins can delete song requests
CREATE POLICY "song_requests_delete_admin"
  ON public.song_requests
  FOR DELETE
  USING (public.is_active_admin());
