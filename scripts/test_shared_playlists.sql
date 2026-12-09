-- Run on a disposable PostgreSQL database after SADIFY_PRODUCTION_FIX.sql and migrations 012–014.
BEGIN;
INSERT INTO auth.users(id) VALUES
  ('10000000-0000-0000-0000-000000000001'), ('10000000-0000-0000-0000-000000000002'),
  ('10000000-0000-0000-0000-000000000003'), ('10000000-0000-0000-0000-000000000004');

INSERT INTO public.users(id, email, mobile_number, display_name, role, status, is_active)
VALUES
  ('10000000-0000-0000-0000-000000000001', 'admin@local.invalid', '7000000000', 'Admin', 'admin', 'approved', true),
  ('10000000-0000-0000-0000-000000000002', 'member@local.invalid', '7000000001', 'Member', 'user', 'approved', true),
  ('10000000-0000-0000-0000-000000000003', 'pending@local.invalid', '7000000002', 'Pending', 'admin', 'pending', true),
  ('10000000-0000-0000-0000-000000000004', 'inactive@local.invalid', '7000000003', 'Inactive', 'admin', 'approved', false);

-- Synthetic catalogue fixtures only. Production reservation and deletion triggers are untouched.
ALTER TABLE public.songs DISABLE TRIGGER USER;
INSERT INTO public.songs(id, title, audio_r2_key, file_size_bytes, file_hash, uploaded_by) VALUES
 ('20000000-0000-0000-0000-000000000001', 'First audio', 'audio/shared-fixture-1', 10, repeat('a',64), '10000000-0000-0000-0000-000000000001'),
 ('20000000-0000-0000-0000-000000000002', 'Second audio', 'audio/shared-fixture-2', 20, repeat('b',64), '10000000-0000-0000-0000-000000000001');
ALTER TABLE public.songs ENABLE TRIGGER USER;
INSERT INTO public.playlists(id, user_id, name) VALUES ('30000000-0000-0000-0000-000000000009', '10000000-0000-0000-0000-000000000001', 'Private personal playlist');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
INSERT INTO public.shared_playlists(id, name, language, category)
  VALUES ('30000000-0000-0000-0000-000000000001', 'Motivational Hits', 'Hindi', 'Motivational');

DO $$
DECLARE target uuid := '30000000-0000-0000-0000-000000000001';
DECLARE first_track uuid := '20000000-0000-0000-0000-000000000001';
DECLARE second_track uuid := '20000000-0000-0000-0000-000000000002';
BEGIN
  PERFORM public.sadify_write_shared_tracks(target, ARRAY[first_track,first_track]);
  PERFORM public.sadify_write_shared_tracks(target, ARRAY[first_track,second_track]);
  IF (SELECT song_ids FROM public.sadify_list_shared_playlists() WHERE id=target) IS DISTINCT FROM ARRAY[first_track,second_track] THEN
    RAISE EXCEPTION 'Ordered idempotent append failed';
  END IF;
  BEGIN
    PERFORM public.sadify_write_shared_tracks(target, ARRAY[first_track], 1);
    RAISE EXCEPTION 'Stale reorder was accepted';
  EXCEPTION WHEN serialization_failure THEN NULL;
  END;
  PERFORM public.sadify_write_shared_tracks(target, ARRAY[second_track,first_track], 2);
  IF (SELECT song_ids FROM public.sadify_list_shared_playlists() WHERE id=target) IS DISTINCT FROM ARRAY[second_track,first_track] THEN
    RAISE EXCEPTION 'Reorder failed';
  END IF;
END $$;

SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',true);
DO $$
BEGIN
  IF (SELECT count(*) FROM public.sadify_list_shared_playlists()) <> 1 THEN RAISE EXCEPTION 'Member cannot read shared list'; END IF;
  IF EXISTS (SELECT 1 FROM public.playlists WHERE id='30000000-0000-0000-0000-000000000009') THEN RAISE EXCEPTION 'Private playlist exposed'; END IF;
  UPDATE public.shared_playlists SET name='Blocked';
  IF FOUND THEN RAISE EXCEPTION 'Member could rename'; END IF;
  DELETE FROM public.shared_playlists;
  IF FOUND THEN RAISE EXCEPTION 'Member could delete'; END IF;
  BEGIN
    INSERT INTO public.shared_playlists(name) VALUES ('Blocked');
    RAISE EXCEPTION 'Member could create';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.sadify_write_shared_tracks('30000000-0000-0000-0000-000000000001', ARRAY[]::uuid[], 3);
    RAISE EXCEPTION 'Member could edit tracks';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

DO $$
DECLARE identity text;
BEGIN
  FOREACH identity IN ARRAY ARRAY['10000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000004'] LOOP
    PERFORM set_config('request.jwt.claim.sub',identity,true);
    IF EXISTS (SELECT 1 FROM public.sadify_list_shared_playlists()) THEN RAISE EXCEPTION 'Unapproved or inactive user read shared lists'; END IF;
    BEGIN
      PERFORM public.sadify_write_shared_tracks('30000000-0000-0000-0000-000000000001', ARRAY[]::uuid[]);
      RAISE EXCEPTION 'Unapproved or inactive admin wrote shared tracks';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;
END $$;

SELECT set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true);
UPDATE public.shared_playlists SET cover_song_id='20000000-0000-0000-0000-000000000001', description='Fixture';
DELETE FROM public.shared_playlists WHERE id='30000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.shared_playlist_songs) THEN RAISE EXCEPTION 'Membership did not cascade'; END IF;
  IF (SELECT count(*) FROM public.songs WHERE id::text LIKE '20000000-%') <> 2 THEN RAISE EXCEPTION 'Catalogue songs deleted'; END IF;
END $$;
ROLLBACK;
