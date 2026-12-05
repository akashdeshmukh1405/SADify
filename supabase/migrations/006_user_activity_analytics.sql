-- ============================================================================
-- SADify Migration 006: Live User Activity & Listening Analytics (Free-Tier Optimized)
-- Idempotent migration script
-- ============================================================================

-- 1. One-row-per-user summary (lifetime totals, current status & session info)
CREATE TABLE IF NOT EXISTS public.user_activity_summary (
  user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  last_login_at TIMESTAMPTZ,
  last_active_at TIMESTAMPTZ,
  current_session_started_at TIMESTAMPTZ,
  current_session_seconds INT NOT NULL DEFAULT 0 CHECK (current_session_seconds >= 0),
  lifetime_app_seconds BIGINT NOT NULL DEFAULT 0 CHECK (lifetime_app_seconds >= 0),
  lifetime_listening_seconds BIGINT NOT NULL DEFAULT 0 CHECK (lifetime_listening_seconds >= 0),
  total_songs_played BIGINT NOT NULL DEFAULT 0 CHECK (total_songs_played >= 0),
  platform TEXT CHECK (platform IN ('Android', 'Web', 'iOS')),
  active_state TEXT NOT NULL DEFAULT 'offline' CHECK (active_state IN ('online', 'listening', 'idle', 'offline')),
  active_device_id TEXT,
  current_song_id UUID REFERENCES public.songs(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Daily aggregated usage & listening per user (tiny storage footprint)
CREATE TABLE IF NOT EXISTS public.user_activity_daily (
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  activity_date DATE NOT NULL,
  app_usage_seconds INT NOT NULL DEFAULT 0 CHECK (app_usage_seconds >= 0),
  listening_seconds INT NOT NULL DEFAULT 0 CHECK (listening_seconds >= 0),
  songs_played INT NOT NULL DEFAULT 0 CHECK (songs_played >= 0),
  platform TEXT CHECK (platform IN ('Android', 'Web', 'iOS')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, activity_date)
);

CREATE INDEX IF NOT EXISTS idx_user_activity_daily_date
  ON public.user_activity_daily (activity_date DESC, user_id);

-- 3. Active device sessions per user (handles multi-device & stale session detection)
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

-- 4. Idempotency ledger to prevent duplicate records during offline/retry sync
CREATE TABLE IF NOT EXISTS public.user_activity_batches (
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, batch_id)
);

CREATE INDEX IF NOT EXISTS idx_user_activity_batches_processed
  ON public.user_activity_batches (processed_at);

-- 5. Aggregated play counts & listening seconds per song (powers Most Played Songs)
CREATE TABLE IF NOT EXISTS public.song_play_stats (
  song_id UUID PRIMARY KEY REFERENCES public.songs(id) ON DELETE CASCADE,
  play_count BIGINT NOT NULL DEFAULT 0 CHECK (play_count >= 0),
  total_listening_seconds BIGINT NOT NULL DEFAULT 0 CHECK (total_listening_seconds >= 0),
  last_played_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- Row Level Security (Admins view all; users view own; mutations via RPC only)
-- ----------------------------------------------------------------------------
ALTER TABLE public.user_activity_summary ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_activity_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_activity_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_activity_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.song_play_stats ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "activity_summary_select" ON public.user_activity_summary;
CREATE POLICY "activity_summary_select"
  ON public.user_activity_summary
  FOR SELECT
  USING ((auth.uid() = user_id AND public.is_active_user()) OR public.is_active_admin());

DROP POLICY IF EXISTS "activity_daily_select" ON public.user_activity_daily;
CREATE POLICY "activity_daily_select"
  ON public.user_activity_daily
  FOR SELECT
  USING ((auth.uid() = user_id AND public.is_active_user()) OR public.is_active_admin());

DROP POLICY IF EXISTS "activity_sessions_select" ON public.user_activity_sessions;
CREATE POLICY "activity_sessions_select"
  ON public.user_activity_sessions
  FOR SELECT
  USING ((auth.uid() = user_id AND public.is_active_user()) OR public.is_active_admin());

DROP POLICY IF EXISTS "activity_batches_select" ON public.user_activity_batches;
CREATE POLICY "activity_batches_select"
  ON public.user_activity_batches
  FOR SELECT
  USING ((auth.uid() = user_id AND public.is_active_user()) OR public.is_active_admin());

DROP POLICY IF EXISTS "song_play_stats_select" ON public.song_play_stats;
CREATE POLICY "song_play_stats_select"
  ON public.song_play_stats
  FOR SELECT
  USING (public.is_active_user() OR public.is_active_admin());

-- ----------------------------------------------------------------------------
-- Server-Validated Activity Heartbeat & Offline Sync RPC
-- ----------------------------------------------------------------------------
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
  p_is_offline_sync BOOLEAN DEFAULT FALSE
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
  v_app_delta INT := GREATEST(0, LEAST(7200, COALESCE(p_app_delta_seconds, 0)));
  v_listen_delta INT := GREATEST(0, LEAST(7200, COALESCE(p_listening_delta_seconds, 0)));
  v_songs_delta INT := GREATEST(0, LEAST(50, COALESCE(p_songs_played_delta, 0)));
  v_date DATE := LEAST(CURRENT_DATE + 1, GREATEST(CURRENT_DATE - 30, COALESCE(p_activity_date, CURRENT_DATE)));
  v_now TIMESTAMPTZ := NOW();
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

  v_platform := CASE
    WHEN p_platform IN ('Android', 'Web', 'iOS') THEN p_platform
    ELSE 'Web'
  END;

  v_state := CASE
    WHEN p_active_state IN ('online', 'listening', 'idle', 'offline') THEN p_active_state
    ELSE 'online'
  END;

  -- Idempotency guard: prevent duplicate analytics records on retry/reconnect
  INSERT INTO public.user_activity_batches (user_id, batch_id, processed_at)
  VALUES (v_uid, v_batch, v_now)
  ON CONFLICT (user_id, batch_id) DO NOTHING;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('accepted', FALSE, 'duplicate', TRUE);
  END IF;

  -- Prune old idempotency markers (>14 days) to keep free-tier storage tiny
  DELETE FROM public.user_activity_batches
  WHERE user_id = v_uid
    AND processed_at < (v_now - INTERVAL '14 days');

  -- Validate current_song_id if provided
  IF p_current_song_id IS NOT NULL THEN
    SELECT id INTO v_valid_song_id FROM public.songs WHERE id = p_current_song_id;
  END IF;

  -- Update live session state (unless replaying historical offline sync only)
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

  -- Aggregate into daily bucket (at most 1 row per user per day)
  INSERT INTO public.user_activity_daily (
    user_id, activity_date, app_usage_seconds, listening_seconds, songs_played, platform, updated_at
  )
  VALUES (
    v_uid, v_date, v_app_delta, v_listen_delta, v_songs_delta, v_platform, v_now
  )
  ON CONFLICT (user_id, activity_date) DO UPDATE
  SET
    app_usage_seconds = LEAST(86400, public.user_activity_daily.app_usage_seconds + EXCLUDED.app_usage_seconds),
    listening_seconds = LEAST(86400, public.user_activity_daily.listening_seconds + EXCLUDED.listening_seconds),
    songs_played = public.user_activity_daily.songs_played + EXCLUDED.songs_played,
    platform = COALESCE(EXCLUDED.platform, public.user_activity_daily.platform),
    updated_at = v_now;

  -- Upsert user lifetime & current summary row
  INSERT INTO public.user_activity_summary (
    user_id,
    last_login_at,
    last_active_at,
    current_session_started_at,
    current_session_seconds,
    lifetime_app_seconds,
    lifetime_listening_seconds,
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
    CASE WHEN NOT COALESCE(p_is_offline_sync, FALSE) OR v_app_delta > 0 OR v_listen_delta > 0 THEN v_now ELSE NULL END,
    v_session_start,
    v_session_secs,
    v_app_delta,
    v_listen_delta,
    v_songs_delta,
    v_platform,
    CASE WHEN COALESCE(p_is_offline_sync, FALSE) THEN 'online' ELSE v_state END,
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
        THEN v_now
      WHEN COALESCE(p_is_offline_sync, FALSE) AND (v_app_delta > 0 OR v_listen_delta > 0)
        THEN GREATEST(COALESCE(public.user_activity_summary.last_active_at, v_now), v_now)
      ELSE public.user_activity_summary.last_active_at
    END,
    current_session_started_at = COALESCE(v_session_start, public.user_activity_summary.current_session_started_at),
    current_session_seconds = CASE
      WHEN COALESCE(p_is_offline_sync, FALSE) THEN public.user_activity_summary.current_session_seconds
      ELSE v_session_secs
    END,
    lifetime_app_seconds = public.user_activity_summary.lifetime_app_seconds + v_app_delta,
    lifetime_listening_seconds = public.user_activity_summary.lifetime_listening_seconds + v_listen_delta,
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

  -- Aggregate per-song play counts & listening seconds
  IF jsonb_typeof(p_song_plays) = 'array' THEN
    FOR v_elem IN SELECT * FROM jsonb_array_elements(p_song_plays)
    LOOP
      BEGIN
        v_elem_song_id := NULLIF(v_elem->>'song_id', '')::UUID;
      EXCEPTION WHEN OTHERS THEN
        v_elem_song_id := NULL;
      END;

      IF v_elem_song_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.songs s WHERE s.id = v_elem_song_id) THEN
        v_elem_plays := GREATEST(0, LEAST(20, COALESCE((v_elem->>'play_count')::INT, 0)));
        v_elem_listen := GREATEST(0, LEAST(7200, COALESCE((v_elem->>'listening_seconds')::INT, 0)));

        IF v_elem_plays > 0 OR v_elem_listen > 0 THEN
          INSERT INTO public.song_play_stats (song_id, play_count, total_listening_seconds, last_played_at)
          VALUES (v_elem_song_id, v_elem_plays, v_elem_listen, v_now)
          ON CONFLICT (song_id) DO UPDATE
          SET
            play_count = public.song_play_stats.play_count + EXCLUDED.play_count,
            total_listening_seconds = public.song_play_stats.total_listening_seconds + EXCLUDED.total_listening_seconds,
            last_played_at = v_now;
        END IF;
      END IF;
    END LOOP;
  END IF;

  RETURN jsonb_build_object('accepted', TRUE, 'duplicate', FALSE);
END;
$$;

REVOKE ALL ON FUNCTION public.record_activity_heartbeat(TEXT, TEXT, TEXT, TEXT, DATE, INT, INT, INT, UUID, JSONB, BOOLEAN, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_activity_heartbeat(TEXT, TEXT, TEXT, TEXT, DATE, INT, INT, INT, UUID, JSONB, BOOLEAN, BOOLEAN) TO authenticated;

-- Mark device session offline cleanly on logout or shutdown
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

REVOKE ALL ON FUNCTION public.mark_user_offline(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_user_offline(TEXT) TO authenticated;
