-- Run on a disposable PostgreSQL database after SADIFY_PRODUCTION_FIX.sql and migrations 012-018.
BEGIN;

INSERT INTO auth.users(id) VALUES
  ('10000000-0000-0000-0000-000000000001'),
  ('10000000-0000-0000-0000-000000000002'),
  ('10000000-0000-0000-0000-000000000003'),
  ('10000000-0000-0000-0000-000000000004'),
  ('10000000-0000-0000-0000-000000000005')
ON CONFLICT DO NOTHING;

INSERT INTO public.users(id, email, mobile_number, display_name, role, status, is_active) VALUES
  ('10000000-0000-0000-0000-000000000001', 'admin@local.invalid', '7000000000', 'Admin', 'admin', 'approved', true),
  ('10000000-0000-0000-0000-000000000002', 'member1@local.invalid', '7000000001', 'Member One', 'user', 'approved', true),
  ('10000000-0000-0000-0000-000000000003', 'member2@local.invalid', '7000000002', 'Member Two', 'user', 'approved', true),
  ('10000000-0000-0000-0000-000000000004', 'pending@local.invalid', '7000000003', 'Pending', 'user', 'pending', true),
  ('10000000-0000-0000-0000-000000000005', 'suspended@local.invalid', '7000000004', 'Suspended', 'user', 'approved', false)
ON CONFLICT DO NOTHING;

ALTER TABLE public.songs DISABLE TRIGGER USER;
INSERT INTO public.songs(id, title, artist, audio_r2_key, file_size_bytes, file_hash, uploaded_by) VALUES
  ('20000000-0000-0000-0000-000000000001', 'Song A', 'Artist A', 'audio/t-a.mp3', 100, repeat('1',64), '10000000-0000-0000-0000-000000000001'),
  ('20000000-0000-0000-0000-000000000002', 'Song B', 'Artist B', 'audio/t-b.mp3', 200, repeat('2',64), '10000000-0000-0000-0000-000000000001'),
  ('20000000-0000-0000-0000-000000000003', 'Song C', 'Artist C', 'audio/t-c.mp3', 300, repeat('3',64), '10000000-0000-0000-0000-000000000001')
ON CONFLICT DO NOTHING;
ALTER TABLE public.songs ENABLE TRIGGER USER;

-- 1. Test Theme System RLS, Global Default, User Override, and Original Restoration
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', true);

DO $$
DECLARE st record;
BEGIN
  SELECT * INTO st FROM public.sadify_get_theme_state();
  IF st.global_theme <> 'emerald' OR st.user_mode <> 'global' THEN
    RAISE EXCEPTION 'Initial theme state invalid: %', st;
  END IF;

  PERFORM public.sadify_set_global_theme('ocean');
  SELECT * INTO st FROM public.sadify_get_theme_state();
  IF st.global_theme <> 'ocean' THEN RAISE EXCEPTION 'Admin failed to set global theme'; END IF;
END $$;

-- Non-admin user follows global theme ('ocean') until custom override
SELECT set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000002', true);
DO $$
DECLARE st record;
BEGIN
  SELECT * INTO st FROM public.sadify_get_theme_state();
  IF st.global_theme <> 'ocean' OR st.user_mode <> 'global' THEN
    RAISE EXCEPTION 'Member did not inherit global theme: %', st;
  END IF;

  BEGIN
    PERFORM public.sadify_set_global_theme('amoled');
    RAISE EXCEPTION 'Member was able to mutate global theme';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  PERFORM public.sadify_set_user_theme('custom', 'purple');
  SELECT * INTO st FROM public.sadify_get_theme_state();
  IF st.user_mode <> 'custom' OR st.user_theme <> 'purple' OR st.global_theme <> 'ocean' THEN
    RAISE EXCEPTION 'User custom override failed: %', st;
  END IF;
END $$;

-- Admin changes global theme -> member2 (following global) gets 'amoled'; member1 keeps 'purple'
SELECT set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', true);
SELECT public.sadify_set_global_theme('amoled');

SELECT set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000002', true);
DO $$
DECLARE st record;
BEGIN
  SELECT * INTO st FROM public.sadify_get_theme_state();
  IF st.user_mode <> 'custom' OR st.user_theme <> 'purple' OR st.global_theme <> 'amoled' THEN
    RAISE EXCEPTION 'Custom override did not survive global theme change';
  END IF;
END $$;

SELECT set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000003', true);
DO $$
DECLARE st record;
BEGIN
  SELECT * INTO st FROM public.sadify_get_theme_state();
  IF st.user_mode <> 'global' OR st.global_theme <> 'amoled' THEN
    RAISE EXCEPTION 'Member2 did not follow global theme automatically';
  END IF;
END $$;

-- Pending and suspended users blocked from themes and trending
SELECT set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000004', true);
DO $$
BEGIN
  BEGIN
    PERFORM public.sadify_get_theme_state();
    RAISE EXCEPTION 'Pending user read theme state';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

SELECT set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000005', true);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.app_settings) THEN
    RAISE EXCEPTION 'Suspended user read app_settings';
  END IF;
END $$;

-- 2. Test Trending Songs: Active, Scheduled, Automatic Expiry, Canonical Playlist, Duplicate Prevention & Analytics
SELECT set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', true);
DO $$
DECLARE
  a_id uuid := '20000000-0000-0000-0000-000000000001';
  b_id uuid := '20000000-0000-0000-0000-000000000002';
  c_id uuid := '20000000-0000-0000-0000-000000000003';
  t_a uuid;
  t_b uuid;
  t_c uuid;
  cnt integer;
  pl_songs uuid[];
BEGIN
  -- Publish Song A now for 3 days, plus duplicate song A in same array -> 1 row only
  SELECT id INTO t_a FROM public.sadify_upsert_trending_songs(ARRAY[a_id, a_id], 3, NULL, 'Hot hit A') LIMIT 1;
  -- Re-upserting active Song A updates instead of creating duplicate row
  PERFORM public.sadify_upsert_trending_songs(ARRAY[a_id], 7, NULL, 'Updated hit A');
  SELECT count(*) INTO cnt FROM public.trending_songs WHERE song_id = a_id AND removed_at IS NULL;
  IF cnt <> 1 THEN RAISE EXCEPTION 'Duplicate trending row created for Song A: %', cnt; END IF;

  -- Publish Song B active, Song C scheduled in future (+2 days)
  SELECT id INTO t_b FROM public.sadify_upsert_trending_songs(ARRAY[b_id], 3, NULL, 'Hit B') LIMIT 1;
  SELECT id INTO t_c FROM public.sadify_upsert_trending_songs(ARRAY[c_id], 5, clock_timestamp() + interval '2 days', 'Scheduled C') LIMIT 1;

  -- Canonical SADify Trending playlist must contain ONLY active Song A & Song B (not future Song C)
  SELECT song_ids INTO pl_songs FROM public.sadify_list_shared_playlists() WHERE system_key = 'sadify_trending';
  IF cardinality(pl_songs) <> 2 OR NOT (a_id = ANY(pl_songs)) OR NOT (b_id = ANY(pl_songs)) OR (c_id = ANY(pl_songs)) THEN
    RAISE EXCEPTION 'Canonical SADify Trending playlist membership invalid: %', pl_songs;
  END IF;

  -- Canonical playlist cannot be deleted or manually overwritten
  DELETE FROM public.shared_playlists WHERE system_key = 'sadify_trending';
  IF NOT EXISTS (SELECT 1 FROM public.shared_playlists WHERE system_key = 'sadify_trending') THEN
    RAISE EXCEPTION 'System playlist was deleted';
  END IF;
  BEGIN
    PERFORM public.sadify_write_shared_tracks('5ad1f400-0000-4000-8000-000000000001'::uuid, ARRAY[c_id]);
    RAISE EXCEPTION 'System playlist tracks could be manually overwritten';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Simulate Song A expiring in the past -> automatically excluded without scheduler
  PERFORM public.sadify_update_trending_song(t_a, clock_timestamp() - interval '4 days', clock_timestamp() - interval '1 hour', NULL, NULL, false);
  SELECT song_ids INTO pl_songs FROM public.sadify_list_shared_playlists() WHERE system_key = 'sadify_trending';
  IF pl_songs IS DISTINCT FROM ARRAY[b_id] THEN
    RAISE EXCEPTION 'Expired Song A still in SADify Trending: %', pl_songs;
  END IF;

  -- Song A remains in main catalogue
  IF NOT EXISTS (SELECT 1 FROM public.songs WHERE id = a_id) THEN
    RAISE EXCEPTION 'Song A deleted after trending expiry';
  END IF;

  -- Remove Song B manually -> excluded without deleting Song B
  PERFORM public.sadify_update_trending_song(t_b, NULL, NULL, NULL, NULL, true);
  SELECT song_ids INTO pl_songs FROM public.sadify_list_shared_playlists() WHERE system_key = 'sadify_trending';
  IF cardinality(pl_songs) <> 0 THEN
    RAISE EXCEPTION 'Removed Song B still in SADify Trending: %', pl_songs;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.songs WHERE id = b_id) THEN
    RAISE EXCEPTION 'Song B deleted after trending removal';
  END IF;

  -- Re-activate Song B and test impressions + play + download_completed deduplication
  PERFORM public.sadify_update_trending_song(t_b, clock_timestamp() - interval '1 minute', clock_timestamp() + interval '2 days', NULL, 'Back again', false);
END $$;

-- Member 1 records impressions, plays (idempotent), and completed download (idempotent)
SELECT set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000002', true);
DO $$
DECLARE
  b_id uuid := '20000000-0000-0000-0000-000000000002';
  tid uuid;
  cnt integer;
BEGIN
  SELECT trending_id INTO tid FROM public.sadify_get_active_trending() WHERE song_id = b_id LIMIT 1;
  IF tid IS NULL THEN RAISE EXCEPTION 'Active trending missing for member'; END IF;

  SELECT public.sadify_record_trending_impressions(ARRAY[tid], 'fp-1') INTO cnt;
  IF cnt <> 1 THEN RAISE EXCEPTION 'First impression failed'; END IF;
  SELECT public.sadify_record_trending_impressions(ARRAY[tid], 'fp-1') INTO cnt;
  IF cnt <> 0 THEN RAISE EXCEPTION 'Duplicate impression counted'; END IF;

  IF NOT public.sadify_record_trending_event(b_id, 'play', 'sess-1') THEN RAISE EXCEPTION 'Play event rejected'; END IF;
  PERFORM public.sadify_record_trending_event(b_id, 'play', 'sess-1'); -- duplicate key ignored
  PERFORM public.sadify_record_trending_event(b_id, 'download_completed', 'dl-1');
  PERFORM public.sadify_record_trending_event(b_id, 'download_completed', 'dl-1'); -- duplicate ignored

  BEGIN
    PERFORM public.sadify_upsert_trending_songs(ARRAY[b_id], 3, NULL, 'Hack');
    RAISE EXCEPTION 'Non-admin created trending song';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    PERFORM public.sadify_get_trending_analytics();
    RAISE EXCEPTION 'Non-admin read trending analytics';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

-- Member 2 also plays Song B -> unique_listeners should become 2, plays_count = 2, downloads_count = 1, impressions_count = 1
SELECT set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000003', true);
SELECT public.sadify_record_trending_event('20000000-0000-0000-0000-000000000002'::uuid, 'play', 'sess-2');

SELECT set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', true);
DO $$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM public.sadify_get_trending_analytics() WHERE song_id = '20000000-0000-0000-0000-000000000002';
  IF r.plays_count <> 2 OR r.unique_listeners <> 2 OR r.downloads_count <> 1 OR r.impressions_count <> 1 OR r.status <> 'active' THEN
    RAISE EXCEPTION 'Unexpected analytics for Song B: %', r;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sadify_get_trending_analytics() WHERE song_id = '20000000-0000-0000-0000-000000000001' AND status = 'expired') THEN
    RAISE EXCEPTION 'Expired status missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sadify_get_trending_analytics() WHERE song_id = '20000000-0000-0000-0000-000000000003' AND status = 'scheduled') THEN
    RAISE EXCEPTION 'Scheduled status missing';
  END IF;
END $$;

ROLLBACK;
