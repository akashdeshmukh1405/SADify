-- ============================================================================
-- SADify Migration 008: Separate Online vs Offline Listening & Historical Sync
-- Idempotent migration script
-- ============================================================================

ALTER TABLE public.user_activity_summary
  ADD COLUMN IF NOT EXISTS lifetime_online_listening_seconds BIGINT NOT NULL DEFAULT 0 CHECK (lifetime_online_listening_seconds >= 0),
  ADD COLUMN IF NOT EXISTS lifetime_offline_listening_seconds BIGINT NOT NULL DEFAULT 0 CHECK (lifetime_offline_listening_seconds >= 0);

-- Backfill existing summary rows idempotently so combined lifetime remains consistent
UPDATE public.user_activity_summary
SET lifetime_online_listening_seconds = lifetime_listening_seconds
WHERE lifetime_online_listening_seconds = 0
  AND lifetime_offline_listening_seconds = 0
  AND lifetime_listening_seconds > 0;

ALTER TABLE public.user_activity_daily
  ADD COLUMN IF NOT EXISTS online_listening_seconds INT NOT NULL DEFAULT 0 CHECK (online_listening_seconds >= 0),
  ADD COLUMN IF NOT EXISTS offline_listening_seconds INT NOT NULL DEFAULT 0 CHECK (offline_listening_seconds >= 0);

UPDATE public.user_activity_daily
SET online_listening_seconds = listening_seconds
WHERE online_listening_seconds = 0
  AND offline_listening_seconds = 0
  AND listening_seconds > 0;

-- Drop 12-arg signature before creating extended 15-arg signature cleanly (or overload cleanly)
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

  -- Support both split online/offline params and fallback legacy listening delta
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

  -- Idempotency guard: prevent duplicate analytics records & double counting on retry/reconnect
  INSERT INTO public.user_activity_batches (user_id, batch_id, processed_at)
  VALUES (v_uid, v_batch, v_now)
  ON CONFLICT (user_id, batch_id) DO NOTHING;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('accepted', FALSE, 'duplicate', TRUE);
  END IF;

  -- Prune idempotency markers older than 30 days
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

  -- Preserve original listening date in daily rollup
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

  -- Upsert lifetime summary preserving historical last_active_at for offline syncs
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

  -- Aggregate per-song play counts & listening seconds (preserving original last_played_at)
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

REVOKE ALL ON FUNCTION public.record_activity_heartbeat(TEXT, TEXT, TEXT, TEXT, DATE, INT, INT, INT, UUID, JSONB, BOOLEAN, BOOLEAN, INT, INT, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_activity_heartbeat(TEXT, TEXT, TEXT, TEXT, DATE, INT, INT, INT, UUID, JSONB, BOOLEAN, BOOLEAN, INT, INT, TIMESTAMPTZ) TO authenticated;
