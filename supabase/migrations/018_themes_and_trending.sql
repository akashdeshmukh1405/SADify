-- Migration 018: Dynamic Colour Theme System + Dynamic Trending Songs, Popup, Canonical Playlist & Analytics
-- Safe, additive, and idempotent. Apply after 016_reservation_recovery_and_shared_covers.sql and 017_controlled_release_preview.sql.
BEGIN;

-- ============================================================================
-- 1. Dynamic Colour Theme System
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.app_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  global_theme text NOT NULL DEFAULT 'emerald'
    CHECK (global_theme IN ('emerald', 'ocean', 'purple', 'rose', 'sunset', 'amoled')),
  theme_updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL
);

INSERT INTO public.app_settings (id, global_theme)
VALUES (1, 'emerald')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.user_theme_preferences (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  theme_mode text NOT NULL DEFAULT 'global' CHECK (theme_mode IN ('global', 'custom')),
  custom_theme text NOT NULL DEFAULT 'emerald'
    CHECK (custom_theme IN ('emerald', 'ocean', 'purple', 'rose', 'sunset', 'amoled')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_theme_preferences ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.app_settings, public.user_theme_preferences FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_settings TO authenticated;
GRANT UPDATE (global_theme, theme_updated_at, updated_by) ON public.app_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_theme_preferences TO authenticated;

DROP POLICY IF EXISTS sadify_app_settings_read ON public.app_settings;
CREATE POLICY sadify_app_settings_read ON public.app_settings
  FOR SELECT TO authenticated
  USING (public.is_active_user() OR public.is_active_admin());

DROP POLICY IF EXISTS sadify_app_settings_admin_update ON public.app_settings;
CREATE POLICY sadify_app_settings_admin_update ON public.app_settings
  FOR UPDATE TO authenticated
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

DROP POLICY IF EXISTS sadify_user_theme_owner ON public.user_theme_preferences;
CREATE POLICY sadify_user_theme_owner ON public.user_theme_preferences
  FOR ALL TO authenticated
  USING (auth.uid() = user_id AND (public.is_active_user() OR public.is_active_admin()))
  WITH CHECK (auth.uid() = user_id AND (public.is_active_user() OR public.is_active_admin()));

CREATE OR REPLACE FUNCTION public.sadify_get_theme_state()
RETURNS TABLE (
  global_theme text,
  theme_updated_at timestamptz,
  user_mode text,
  user_theme text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_global_theme text := 'emerald';
  v_updated timestamptz := now();
  v_mode text := 'global';
  v_user_theme text := 'emerald';
BEGIN
  IF v_uid IS NULL OR NOT (public.is_active_user() OR public.is_active_admin()) THEN
    RAISE EXCEPTION 'Approved active user required' USING ERRCODE = '42501';
  END IF;

  SELECT s.global_theme, s.theme_updated_at
    INTO v_global_theme, v_updated
    FROM public.app_settings s
   WHERE s.id = 1;

  SELECT p.theme_mode, p.custom_theme
    INTO v_mode, v_user_theme
    FROM public.user_theme_preferences p
   WHERE p.user_id = v_uid;

  IF NOT FOUND THEN
    v_mode := 'global';
    v_user_theme := COALESCE(v_global_theme, 'emerald');
  END IF;

  RETURN QUERY SELECT
    COALESCE(v_global_theme, 'emerald'),
    COALESCE(v_updated, now()),
    COALESCE(v_mode, 'global'),
    COALESCE(v_user_theme, 'emerald');
END;
$fn$;

CREATE OR REPLACE FUNCTION public.sadify_set_global_theme(p_theme text)
RETURNS TABLE (
  global_theme text,
  theme_updated_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'An active administrator is required' USING ERRCODE = '42501';
  END IF;
  IF p_theme IS NULL OR p_theme NOT IN ('emerald', 'ocean', 'purple', 'rose', 'sunset', 'amoled') THEN
    RAISE EXCEPTION 'Unsupported theme preset' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.app_settings (id, global_theme, theme_updated_at, updated_by)
  VALUES (1, p_theme, clock_timestamp(), v_uid)
  ON CONFLICT (id) DO UPDATE
    SET global_theme = EXCLUDED.global_theme,
        theme_updated_at = EXCLUDED.theme_updated_at,
        updated_by = EXCLUDED.updated_by;

  RETURN QUERY SELECT s.global_theme, s.theme_updated_at FROM public.app_settings s WHERE s.id = 1;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.sadify_set_user_theme(p_mode text, p_theme text)
RETURNS TABLE (
  user_mode text,
  user_theme text
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR NOT (public.is_active_user() OR public.is_active_admin()) THEN
    RAISE EXCEPTION 'Approved active user required' USING ERRCODE = '42501';
  END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('global', 'custom') THEN
    RAISE EXCEPTION 'Invalid theme mode' USING ERRCODE = '22023';
  END IF;
  IF p_theme IS NULL OR p_theme NOT IN ('emerald', 'ocean', 'purple', 'rose', 'sunset', 'amoled') THEN
    RAISE EXCEPTION 'Unsupported theme preset' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.user_theme_preferences (user_id, theme_mode, custom_theme, updated_at)
  VALUES (v_uid, p_mode, p_theme, clock_timestamp())
  ON CONFLICT (user_id) DO UPDATE
    SET theme_mode = EXCLUDED.theme_mode,
        custom_theme = EXCLUDED.custom_theme,
        updated_at = EXCLUDED.updated_at;

  RETURN QUERY SELECT p.theme_mode, p.custom_theme FROM public.user_theme_preferences p WHERE p.user_id = v_uid;
END;
$fn$;

-- ============================================================================
-- 2. Dynamic Trending Songs & Canonical "SADify Trending" Shared Playlist
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.trending_songs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  song_id uuid NOT NULL REFERENCES public.songs(id) ON DELETE CASCADE,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  announcement_message text NOT NULL DEFAULT '' CHECK (char_length(announcement_message) <= 500),
  duration_days numeric(8,2) NOT NULL DEFAULT 3 CHECK (duration_days > 0 AND duration_days <= 365),
  starts_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  removed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (expires_at > starts_at)
);

CREATE INDEX IF NOT EXISTS sadify_trending_active_idx
  ON public.trending_songs (starts_at DESC, expires_at DESC, created_at DESC)
  WHERE removed_at IS NULL;

CREATE INDEX IF NOT EXISTS sadify_trending_song_idx
  ON public.trending_songs (song_id, expires_at DESC)
  WHERE removed_at IS NULL;

CREATE TABLE IF NOT EXISTS public.trending_impressions (
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  announcement_fingerprint text NOT NULL CHECK (char_length(announcement_fingerprint) BETWEEN 1 AND 512),
  trending_id uuid NOT NULL REFERENCES public.trending_songs(id) ON DELETE CASCADE,
  seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, announcement_fingerprint, trending_id)
);

CREATE INDEX IF NOT EXISTS sadify_trending_impressions_tid_idx
  ON public.trending_impressions (trending_id);

CREATE TABLE IF NOT EXISTS public.trending_song_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trending_id uuid NOT NULL REFERENCES public.trending_songs(id) ON DELETE CASCADE,
  song_id uuid NOT NULL REFERENCES public.songs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('play', 'download_completed')),
  event_key text NOT NULL CHECK (char_length(event_key) BETWEEN 1 AND 160),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (trending_id, user_id, event_type, event_key)
);

CREATE INDEX IF NOT EXISTS sadify_trending_events_tid_idx
  ON public.trending_song_events (trending_id, event_type, user_id);

ALTER TABLE public.trending_songs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trending_impressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trending_song_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.trending_songs, public.trending_impressions, public.trending_song_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.trending_songs TO authenticated;
GRANT SELECT ON public.trending_impressions, public.trending_song_events TO authenticated;

DROP POLICY IF EXISTS sadify_trending_read ON public.trending_songs;
CREATE POLICY sadify_trending_read ON public.trending_songs
  FOR SELECT TO authenticated
  USING (
    (
      (public.is_active_user() OR public.is_active_admin())
      AND removed_at IS NULL
      AND starts_at <= clock_timestamp()
      AND expires_at > clock_timestamp()
    )
    OR public.is_active_admin()
  );

DROP POLICY IF EXISTS sadify_trending_impressions_read ON public.trending_impressions;
CREATE POLICY sadify_trending_impressions_read ON public.trending_impressions
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.is_active_admin());

DROP POLICY IF EXISTS sadify_trending_events_read ON public.trending_song_events;
CREATE POLICY sadify_trending_events_read ON public.trending_song_events
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.is_active_admin());

-- Add canonical system flags to shared_playlists cleanly
ALTER TABLE public.shared_playlists
  ADD COLUMN IF NOT EXISTS is_system boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS system_key text;

CREATE UNIQUE INDEX IF NOT EXISTS sadify_shared_system_key_uniq
  ON public.shared_playlists (system_key)
  WHERE system_key IS NOT NULL;

INSERT INTO public.shared_playlists (id, name, description, language, category, is_system, system_key)
VALUES (
  '5ad1f400-0000-4000-8000-000000000001'::uuid,
  'SADify Trending',
  'Automatically updated with currently trending songs selected by SADify.',
  'Mixed',
  'General',
  true,
  'sadify_trending'
)
ON CONFLICT (system_key) WHERE system_key IS NOT NULL DO UPDATE
  SET is_system = true,
      name = 'SADify Trending';

-- Guard system playlists from deletion, spoofing, or direct track overwrite
DROP POLICY IF EXISTS shared_insert ON public.shared_playlists;
CREATE POLICY shared_insert ON public.shared_playlists
  FOR INSERT TO authenticated
  WITH CHECK (public.is_active_admin() AND revision = 0 AND NOT is_system AND system_key IS NULL);

DROP POLICY IF EXISTS shared_delete ON public.shared_playlists;
CREATE POLICY shared_delete ON public.shared_playlists
  FOR DELETE TO authenticated
  USING (public.is_active_admin() AND NOT is_system);

CREATE OR REPLACE FUNCTION public.guard_sadify_system_playlist()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
BEGIN
  IF OLD.is_system THEN
    NEW.is_system := true;
    NEW.system_key := OLD.system_key;
    IF NEW.system_key = 'sadify_trending' THEN
      NEW.name := 'SADify Trending';
    END IF;
  ELSIF NEW.is_system OR NEW.system_key IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot promote user playlist to system playlist' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_guard_sadify_system_playlist ON public.shared_playlists;
CREATE TRIGGER trg_guard_sadify_system_playlist
  BEFORE UPDATE ON public.shared_playlists
  FOR EACH ROW EXECUTE FUNCTION public.guard_sadify_system_playlist();

-- Prevent manual shared track edits on system-managed playlists
CREATE OR REPLACE FUNCTION public.sadify_write_shared_tracks(p_playlist uuid, p_songs uuid[], p_revision integer DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE current_revision integer;
DECLARE v_is_system boolean;
DECLARE offset_position integer := 0;
BEGIN
  IF NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'An active administrator is required' USING ERRCODE = '42501';
  END IF;
  IF coalesce(cardinality(p_songs), 0) > 5000 THEN
    RAISE EXCEPTION 'A playlist can reference at most 5000 songs' USING ERRCODE = '22023';
  END IF;

  SELECT p.revision, p.is_system INTO current_revision, v_is_system FROM public.shared_playlists p WHERE p.id = p_playlist FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shared playlist no longer exists' USING ERRCODE = 'P0002';
  END IF;
  IF v_is_system THEN
    RAISE EXCEPTION 'SADify Trending tracks are managed automatically' USING ERRCODE = '42501';
  END IF;
  IF p_revision IS NOT NULL AND p_revision <> current_revision THEN
    RAISE EXCEPTION 'Playlist changed. Reopen it before saving your edits.' USING ERRCODE = '40001';
  END IF;
  IF p_revision IS NOT NULL THEN
    DELETE FROM public.shared_playlist_songs WHERE playlist_id = p_playlist;
  ELSE
    SELECT coalesce(max(position) + 1, 0) INTO offset_position FROM public.shared_playlist_songs WHERE playlist_id = p_playlist;
  END IF;
  INSERT INTO public.shared_playlist_songs (playlist_id, song_id, position)
  SELECT p_playlist, input.song_id, offset_position + (row_number() OVER (ORDER BY min(input.ordinality)))::integer - 1
    FROM unnest(p_songs) WITH ORDINALITY AS input(song_id, ordinality)
    JOIN public.songs s ON s.id = input.song_id
    GROUP BY input.song_id
    ORDER BY min(input.ordinality)
  ON CONFLICT (playlist_id, song_id) DO NOTHING;

  IF FOUND OR p_revision IS NOT NULL THEN
    UPDATE public.shared_playlists SET revision = revision + 1 WHERE id = p_playlist;
  END IF;
END;
$fn$;

-- Update sadify_list_shared_playlists to populate SADify Trending dynamically by server time
DROP FUNCTION IF EXISTS public.sadify_list_shared_playlists();
CREATE OR REPLACE FUNCTION public.sadify_list_shared_playlists()
RETURNS TABLE (
  id uuid,
  name text,
  description text,
  language text,
  category text,
  cover_song_id uuid,
  cover_r2_key text,
  cover_size_bytes bigint,
  revision integer,
  is_system boolean,
  system_key text,
  song_ids uuid[]
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $fn$
  SELECT p.id, p.name, p.description, p.language, p.category, p.cover_song_id,
         p.cover_r2_key, p.cover_size_bytes, p.revision, p.is_system, p.system_key,
         CASE
           WHEN p.system_key = 'sadify_trending' THEN
             ARRAY(
               SELECT t.song_id
               FROM public.trending_songs t
               WHERE t.removed_at IS NULL
                 AND t.starts_at <= clock_timestamp()
                 AND t.expires_at > clock_timestamp()
               ORDER BY t.starts_at DESC, t.created_at DESC, t.id DESC
             )
           ELSE
             ARRAY(
               SELECT m.song_id
               FROM public.shared_playlist_songs m
               WHERE m.playlist_id = p.id
               ORDER BY m.position, m.song_id
             )
         END
  FROM public.shared_playlists p
  ORDER BY p.is_system DESC, lower(p.name), p.id;
$fn$;

-- ============================================================================
-- 3. Trending Management, Active Listing & Analytics RPCs
-- ============================================================================

CREATE OR REPLACE FUNCTION public.sadify_upsert_trending_songs(
  p_song_ids uuid[],
  p_duration_days numeric DEFAULT 3,
  p_starts_at timestamptz DEFAULT NULL,
  p_announcement_message text DEFAULT ''
)
RETURNS SETOF public.trending_songs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_start timestamptz := COALESCE(p_starts_at, v_now);
  v_expire timestamptz;
  v_msg text := LEFT(COALESCE(btrim(p_announcement_message), ''), 500);
  v_song_id uuid;
  v_existing public.trending_songs%ROWTYPE;
  v_result public.trending_songs%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'An active administrator is required' USING ERRCODE = '42501';
  END IF;
  IF p_duration_days IS NULL OR p_duration_days <= 0 OR p_duration_days > 365 THEN
    RAISE EXCEPTION 'Trending duration must be between 0 and 365 days' USING ERRCODE = '22023';
  END IF;
  IF coalesce(cardinality(p_song_ids), 0) = 0 OR cardinality(p_song_ids) > 200 THEN
    RAISE EXCEPTION 'Select between 1 and 200 songs per trending batch' USING ERRCODE = '22023';
  END IF;

  v_expire := v_start + make_interval(secs => (p_duration_days::double precision * 86400.0));
  PERFORM public.lock_sadify_import_quota();

  FOR v_song_id IN
    SELECT DISTINCT s.id
    FROM unnest(p_song_ids) WITH ORDINALITY AS u(id, ord)
    JOIN public.songs s ON s.id = u.id
  LOOP
    SELECT * INTO v_existing
      FROM public.trending_songs t
     WHERE t.song_id = v_song_id
       AND t.removed_at IS NULL
       AND t.expires_at > v_now
     ORDER BY t.starts_at DESC, t.created_at DESC
     LIMIT 1
     FOR UPDATE;

    IF FOUND THEN
      UPDATE public.trending_songs
         SET starts_at = v_start,
             expires_at = v_expire,
             duration_days = round(p_duration_days::numeric, 2),
             announcement_message = CASE WHEN v_msg <> '' THEN v_msg ELSE announcement_message END,
             updated_at = v_now
       WHERE id = v_existing.id
       RETURNING * INTO v_result;
      RETURN NEXT v_result;
    ELSE
      INSERT INTO public.trending_songs (
        song_id, created_by, announcement_message, duration_days, starts_at, expires_at, created_at, updated_at
      )
      VALUES (
        v_song_id, v_uid, v_msg, round(p_duration_days::numeric, 2), v_start, v_expire, v_now, v_now
      )
      RETURNING * INTO v_result;
      RETURN NEXT v_result;
    END IF;
  END LOOP;
  RETURN;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.sadify_update_trending_song(
  p_trending_id uuid,
  p_starts_at timestamptz DEFAULT NULL,
  p_expires_at timestamptz DEFAULT NULL,
  p_duration_days numeric DEFAULT NULL,
  p_announcement_message text DEFAULT NULL,
  p_remove boolean DEFAULT false
)
RETURNS public.trending_songs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_row public.trending_songs%ROWTYPE;
  v_next_start timestamptz;
  v_next_expire timestamptz;
  v_next_days numeric(8,2);
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'An active administrator is required' USING ERRCODE = '42501';
  END IF;

  PERFORM public.lock_sadify_import_quota();
  SELECT * INTO STRICT v_row FROM public.trending_songs WHERE id = p_trending_id FOR UPDATE;

  IF p_remove THEN
    UPDATE public.trending_songs
       SET removed_at = COALESCE(removed_at, v_now),
           updated_at = v_now
     WHERE id = p_trending_id
     RETURNING * INTO v_row;
    RETURN v_row;
  END IF;

  v_next_start := COALESCE(p_starts_at, v_row.starts_at);
  IF p_expires_at IS NOT NULL THEN
    v_next_expire := p_expires_at;
    v_next_days := LEAST(365, GREATEST(0.01, round((EXTRACT(EPOCH FROM (v_next_expire - v_next_start)) / 86400.0)::numeric, 2)));
  ELSIF p_duration_days IS NOT NULL THEN
    IF p_duration_days <= 0 OR p_duration_days > 365 THEN
      RAISE EXCEPTION 'Trending duration must be between 0 and 365 days' USING ERRCODE = '22023';
    END IF;
    v_next_days := round(p_duration_days::numeric, 2);
    v_next_expire := v_next_start + make_interval(secs => (p_duration_days::double precision * 86400.0));
  ELSE
    v_next_expire := v_row.expires_at;
    v_next_days := v_row.duration_days;
  END IF;

  IF v_next_expire <= v_next_start THEN
    RAISE EXCEPTION 'Expiry timestamp must be after publication timestamp' USING ERRCODE = '22023';
  END IF;

  UPDATE public.trending_songs
     SET starts_at = v_next_start,
         expires_at = v_next_expire,
         duration_days = v_next_days,
         announcement_message = CASE WHEN p_announcement_message IS NULL THEN announcement_message ELSE LEFT(btrim(p_announcement_message), 500) END,
         removed_at = NULL,
         updated_at = v_now
   WHERE id = p_trending_id
   RETURNING * INTO v_row;
  RETURN v_row;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.sadify_get_active_trending()
RETURNS TABLE (
  trending_id uuid,
  song_id uuid,
  announcement_message text,
  duration_days numeric,
  starts_at timestamptz,
  expires_at timestamptz,
  trending_playlist_id uuid,
  server_now timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
  SELECT t.id AS trending_id,
         t.song_id,
         t.announcement_message,
         t.duration_days,
         t.starts_at,
         t.expires_at,
         (SELECT sp.id FROM public.shared_playlists sp WHERE sp.system_key = 'sadify_trending' LIMIT 1) AS trending_playlist_id,
         clock_timestamp() AS server_now
  FROM public.trending_songs t
  WHERE (public.is_active_user() OR public.is_active_admin())
    AND t.removed_at IS NULL
    AND t.starts_at <= clock_timestamp()
    AND t.expires_at > clock_timestamp()
  ORDER BY t.starts_at DESC, t.created_at DESC, t.id DESC;
$fn$;

CREATE OR REPLACE FUNCTION public.sadify_record_trending_impressions(
  p_trending_ids uuid[],
  p_fingerprint text
)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_fp text := LEFT(COALESCE(btrim(p_fingerprint), ''), 512);
  v_now timestamptz := clock_timestamp();
  v_inserted integer := 0;
BEGIN
  IF v_uid IS NULL OR NOT (public.is_active_user() OR public.is_active_admin()) THEN
    RAISE EXCEPTION 'Approved active user required' USING ERRCODE = '42501';
  END IF;
  IF v_fp = '' OR coalesce(cardinality(p_trending_ids), 0) = 0 THEN
    RETURN 0;
  END IF;

  INSERT INTO public.trending_impressions (user_id, announcement_fingerprint, trending_id, seen_at)
  SELECT v_uid, v_fp, t.id, v_now
  FROM unnest(p_trending_ids) AS inp(id)
  JOIN public.trending_songs t ON t.id = inp.id
  WHERE t.removed_at IS NULL
    AND t.starts_at <= v_now
    AND t.expires_at > v_now
  ON CONFLICT (user_id, announcement_fingerprint, trending_id) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.sadify_record_trending_event(
  p_song_id uuid,
  p_event_type text,
  p_event_key text
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_tid uuid;
  v_key text := LEFT(COALESCE(btrim(p_event_key), ''), 160);
BEGIN
  IF v_uid IS NULL OR NOT (public.is_active_user() OR public.is_active_admin()) THEN
    RAISE EXCEPTION 'Approved active user required' USING ERRCODE = '42501';
  END IF;
  IF p_song_id IS NULL OR v_key = '' OR p_event_type NOT IN ('play', 'download_completed') THEN
    RETURN false;
  END IF;

  SELECT t.id INTO v_tid
  FROM public.trending_songs t
  WHERE t.song_id = p_song_id
    AND t.removed_at IS NULL
    AND t.starts_at <= v_now
    AND t.expires_at > v_now
  ORDER BY t.starts_at DESC, t.created_at DESC
  LIMIT 1;

  IF v_tid IS NULL THEN
    RETURN false;
  END IF;

  INSERT INTO public.trending_song_events (trending_id, song_id, user_id, event_type, event_key, occurred_at)
  VALUES (v_tid, p_song_id, v_uid, p_event_type, v_key, v_now)
  ON CONFLICT (trending_id, user_id, event_type, event_key) DO NOTHING;

  RETURN true;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.sadify_get_trending_analytics()
RETURNS TABLE (
  trending_id uuid,
  song_id uuid,
  title text,
  artist text,
  album text,
  language text,
  genre text,
  cover_r2_key text,
  duration_seconds integer,
  announcement_message text,
  duration_days numeric,
  starts_at timestamptz,
  expires_at timestamptz,
  removed_at timestamptz,
  created_at timestamptz,
  status text,
  plays_count bigint,
  unique_listeners bigint,
  downloads_count bigint,
  impressions_count bigint
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
DECLARE
  v_now timestamptz := clock_timestamp();
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'An active administrator is required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    t.id AS trending_id,
    t.song_id,
    s.title,
    s.artist,
    s.album,
    s.language,
    s.genre,
    s.cover_r2_key,
    s.duration_seconds,
    t.announcement_message,
    t.duration_days,
    t.starts_at,
    t.expires_at,
    t.removed_at,
    t.created_at,
    CASE
      WHEN t.removed_at IS NOT NULL THEN 'removed'
      WHEN t.starts_at > v_now THEN 'scheduled'
      WHEN t.expires_at > v_now THEN 'active'
      ELSE 'expired'
    END AS status,
    COALESCE((SELECT count(*) FROM public.trending_song_events e WHERE e.trending_id = t.id AND e.event_type = 'play'), 0)::bigint AS plays_count,
    COALESCE((SELECT count(DISTINCT e.user_id) FROM public.trending_song_events e WHERE e.trending_id = t.id AND e.event_type = 'play'), 0)::bigint AS unique_listeners,
    COALESCE((SELECT count(*) FROM public.trending_song_events e WHERE e.trending_id = t.id AND e.event_type = 'download_completed'), 0)::bigint AS downloads_count,
    COALESCE((SELECT count(*) FROM public.trending_impressions i WHERE i.trending_id = t.id), 0)::bigint AS impressions_count
  FROM public.trending_songs t
  JOIN public.songs s ON s.id = t.song_id
  ORDER BY
    CASE
      WHEN t.removed_at IS NULL AND t.starts_at <= v_now AND t.expires_at > v_now THEN 0
      WHEN t.removed_at IS NULL AND t.starts_at > v_now THEN 1
      WHEN t.removed_at IS NULL AND t.expires_at <= v_now THEN 2
      ELSE 3
    END,
    t.starts_at DESC,
    t.created_at DESC;
END;
$fn$;

-- Privileges
REVOKE ALL ON FUNCTION public.guard_sadify_system_playlist() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.sadify_get_theme_state() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sadify_get_theme_state() TO authenticated;
REVOKE ALL ON FUNCTION public.sadify_set_global_theme(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sadify_set_global_theme(text) TO authenticated;
REVOKE ALL ON FUNCTION public.sadify_set_user_theme(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sadify_set_user_theme(text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.sadify_list_shared_playlists() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sadify_list_shared_playlists() TO authenticated;
REVOKE ALL ON FUNCTION public.sadify_write_shared_tracks(uuid, uuid[], integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sadify_write_shared_tracks(uuid, uuid[], integer) TO authenticated;

REVOKE ALL ON FUNCTION public.sadify_upsert_trending_songs(uuid[], numeric, timestamptz, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sadify_upsert_trending_songs(uuid[], numeric, timestamptz, text) TO authenticated;
REVOKE ALL ON FUNCTION public.sadify_update_trending_song(uuid, timestamptz, timestamptz, numeric, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sadify_update_trending_song(uuid, timestamptz, timestamptz, numeric, text, boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.sadify_get_active_trending() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sadify_get_active_trending() TO authenticated;
REVOKE ALL ON FUNCTION public.sadify_record_trending_impressions(uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sadify_record_trending_impressions(uuid[], text) TO authenticated;
REVOKE ALL ON FUNCTION public.sadify_record_trending_event(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sadify_record_trending_event(uuid, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.sadify_get_trending_analytics() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sadify_get_trending_analytics() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
