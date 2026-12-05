-- ============================================================================
-- SADify Phase 3: Initial PostgreSQL Schema, Triggers, RPC & Strict RLS
-- Idempotent migration script
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Authorized Users Profile Table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 2. Storage Configuration (Single Row)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.storage_config (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  max_storage_bytes BIGINT NOT NULL DEFAULT 10522669875, -- 9.8 GB safety cap
  warning_threshold_pct INT NOT NULL DEFAULT 80 CHECK (warning_threshold_pct BETWEEN 1 AND 100),
  max_songs_limit INT NOT NULL DEFAULT 5000 CHECK (max_songs_limit > 0)
);

INSERT INTO public.storage_config (id, max_storage_bytes, warning_threshold_pct, max_songs_limit)
VALUES (1, 10522669875, 80, 5000)
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 3. Shared Songs Catalogue
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.songs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  artist TEXT NOT NULL DEFAULT 'Unknown Artist',
  album TEXT DEFAULT 'Single',
  genre TEXT DEFAULT 'General',
  duration_seconds INT NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
  audio_r2_key TEXT UNIQUE NOT NULL,
  cover_r2_key TEXT,
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0),
  file_hash TEXT UNIQUE NOT NULL,
  uploaded_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_songs_fts
  ON public.songs
  USING GIN (
    to_tsvector(
      'english',
      COALESCE(title, '') || ' ' || COALESCE(artist, '') || ' ' || COALESCE(album, '')
    )
  );

CREATE INDEX IF NOT EXISTS idx_songs_created_at_desc
  ON public.songs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_songs_genre
  ON public.songs (genre);

-- ----------------------------------------------------------------------------
-- 4. User-Isolated Playlists, Playlist Songs, Favorites & Recently Played
-- ----------------------------------------------------------------------------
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

-- ----------------------------------------------------------------------------
-- 5. Hard Cap Triggers (15 Users & Storage / Song Count Limits)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_max_15_users()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  user_count INT;
BEGIN
  LOCK TABLE public.users IN SHARE ROW EXCLUSIVE MODE;
  SELECT COUNT(*) INTO user_count FROM public.users;

  IF user_count >= 15 THEN
    RAISE EXCEPTION 'SADify strictly enforces a maximum limit of 15 authorized users';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_max_15_users ON public.users;
CREATE TRIGGER trg_enforce_max_15_users
  BEFORE INSERT ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_max_15_users();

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
BEGIN
  LOCK TABLE public.songs IN SHARE ROW EXCLUSIVE MODE;

  SELECT max_storage_bytes, max_songs_limit
    INTO cfg_max_bytes, cfg_max_songs
    FROM public.storage_config
   WHERE id = 1;

  cfg_max_bytes := COALESCE(cfg_max_bytes, 10522669875);
  cfg_max_songs := COALESCE(cfg_max_songs, 5000);

  SELECT COUNT(*), COALESCE(SUM(file_size_bytes), 0)
    INTO current_count, current_bytes
    FROM public.songs;

  IF current_count >= cfg_max_songs THEN
    RAISE EXCEPTION 'SADify catalogue song limit (% songs) reached', cfg_max_songs;
  END IF;

  IF current_bytes + NEW.file_size_bytes > cfg_max_bytes THEN
    RAISE EXCEPTION 'SADify storage limit (% bytes) exceeded', cfg_max_bytes;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_storage_limits ON public.songs;
CREATE TRIGGER trg_enforce_storage_limits
  BEFORE INSERT ON public.songs
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_storage_limits();

-- ----------------------------------------------------------------------------
-- 6. RLS Helper Functions (Avoids recursive RLS evaluation on public.users)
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
      AND is_active = TRUE
  );
$$;

-- ----------------------------------------------------------------------------
-- 7. Storage Stats RPC
-- ----------------------------------------------------------------------------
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

  SELECT COUNT(*), COALESCE(SUM(file_size_bytes), 0)
    INTO v_total_songs, v_total_bytes
    FROM public.songs;

  SELECT sc.max_storage_bytes, sc.max_songs_limit, sc.warning_threshold_pct
    INTO v_max_bytes, v_max_songs, v_warn_pct
    FROM public.storage_config sc
   WHERE sc.id = 1;

  v_max_bytes := COALESCE(v_max_bytes, 10522669875);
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

-- ----------------------------------------------------------------------------
-- 8. Row Level Security (All 7 Tables)
-- ----------------------------------------------------------------------------
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.songs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.playlists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.playlist_songs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.favorites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recently_played ENABLE ROW LEVEL SECURITY;

-- public.users policies
DROP POLICY IF EXISTS "users_select_active" ON public.users;
CREATE POLICY "users_select_active"
  ON public.users
  FOR SELECT
  USING (auth.uid() = id OR public.is_active_user());

DROP POLICY IF EXISTS "users_update_admin" ON public.users;
CREATE POLICY "users_update_admin"
  ON public.users
  FOR UPDATE
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

-- public.storage_config policies
DROP POLICY IF EXISTS "storage_config_select_active" ON public.storage_config;
CREATE POLICY "storage_config_select_active"
  ON public.storage_config
  FOR SELECT
  USING (public.is_active_user());

DROP POLICY IF EXISTS "storage_config_update_admin" ON public.storage_config;
CREATE POLICY "storage_config_update_admin"
  ON public.storage_config
  FOR UPDATE
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

-- public.songs policies
DROP POLICY IF EXISTS "songs_select_active" ON public.songs;
CREATE POLICY "songs_select_active"
  ON public.songs
  FOR SELECT
  USING (public.is_active_user());

DROP POLICY IF EXISTS "songs_insert_admin" ON public.songs;
CREATE POLICY "songs_insert_admin"
  ON public.songs
  FOR INSERT
  WITH CHECK (public.is_active_admin());

DROP POLICY IF EXISTS "songs_update_admin" ON public.songs;
CREATE POLICY "songs_update_admin"
  ON public.songs
  FOR UPDATE
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

DROP POLICY IF EXISTS "songs_delete_admin" ON public.songs;
CREATE POLICY "songs_delete_admin"
  ON public.songs
  FOR DELETE
  USING (public.is_active_admin());

-- public.playlists policies (strict owner isolation)
DROP POLICY IF EXISTS "playlists_owner_all" ON public.playlists;
CREATE POLICY "playlists_owner_all"
  ON public.playlists
  FOR ALL
  USING (auth.uid() = user_id AND public.is_active_user())
  WITH CHECK (auth.uid() = user_id AND public.is_active_user());

-- public.playlist_songs policies (strict owner isolation)
DROP POLICY IF EXISTS "playlist_songs_owner_all" ON public.playlist_songs;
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

-- public.favorites policies (strict owner isolation)
DROP POLICY IF EXISTS "favorites_owner_all" ON public.favorites;
CREATE POLICY "favorites_owner_all"
  ON public.favorites
  FOR ALL
  USING (auth.uid() = user_id AND public.is_active_user())
  WITH CHECK (auth.uid() = user_id AND public.is_active_user());

-- public.recently_played policies (strict owner isolation)
DROP POLICY IF EXISTS "recently_played_owner_all" ON public.recently_played;
CREATE POLICY "recently_played_owner_all"
  ON public.recently_played
  FOR ALL
  USING (auth.uid() = user_id AND public.is_active_user())
  WITH CHECK (auth.uid() = user_id AND public.is_active_user());
