BEGIN;
INSERT INTO auth.users(id) VALUES ('51000000-0000-0000-0000-000000000001'),('51000000-0000-0000-0000-000000000002');
INSERT INTO public.users(id,email,mobile_number,display_name,role,status,is_active) VALUES
 ('51000000-0000-0000-0000-000000000001','release-admin@fixture.invalid','7010000001','Admin Fixture','admin','approved',true),
 ('51000000-0000-0000-0000-000000000002','release-member@fixture.invalid','7010000002','Member Fixture','user','approved',true);

SET LOCAL ROLE service_role;
DO $$
DECLARE a uuid := '52000000-0000-0000-0000-000000000001';
DECLARE b uuid := '52000000-0000-0000-0000-000000000002';
DECLARE c uuid := '52000000-0000-0000-0000-000000000003';
BEGIN
  BEGIN
    PERFORM public.sadify_reserve_release(c,3,'1.0.2',26,10,repeat('a',64),'obsolete');
    RAISE EXCEPTION 'Old release reserve succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  PERFORM public.sadify_reserve_release(a,4,'1.0.3',26,200,repeat('a',64),'fixture');
  PERFORM public.sadify_reserve_release(b,5,'1.0.4',26,300,repeat('b',64),'fixture');
  IF (SELECT total_bytes FROM public.get_sadify_import_capacity(NULL)) <> 500 OR
     (SELECT total_songs FROM public.get_sadify_import_capacity(NULL)) <> 0 THEN
    RAISE EXCEPTION 'APK accounting did not share the existing byte budget';
  END IF;
  BEGIN
    PERFORM public.sadify_reserve_release(c,5,'1.0.4',26,100,repeat('b',64),'duplicate');
    RAISE EXCEPTION 'Duplicate version reserve succeeded';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.sadify_release_transition(a,'claim');
    RAISE EXCEPTION 'Active release upload was claimed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  PERFORM public.sadify_release_transition(a,'ready');
  PERFORM public.sadify_release_transition(b,'ready');
  PERFORM public.sadify_release_transition(b,'publish',true);
  BEGIN
    PERFORM public.sadify_release_transition(a,'publish');
    RAISE EXCEPTION 'Publishing older build succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.sadify_release_transition(b,'claim');
    RAISE EXCEPTION 'Published release was claimed';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','51000000-0000-0000-0000-000000000002',true);
DO $$
BEGIN
  IF (SELECT array_agg(version_code) FROM public.app_releases) IS DISTINCT FROM ARRAY[5] THEN RAISE EXCEPTION 'Member draft isolation failed'; END IF;
  BEGIN
    PERFORM apk_key FROM public.app_releases LIMIT 1;
    RAISE EXCEPTION 'Member read internal object key';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.sadify_release_transition('52000000-0000-0000-0000-000000000001','publish');
    RAISE EXCEPTION 'Member published a release';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF (SELECT total_bytes FROM public.get_storage_stats()) <> 500 THEN RAISE EXCEPTION 'Storage display omitted APK bytes'; END IF;
END $$;

SET LOCAL ROLE service_role;
SELECT public.sadify_release_transition('52000000-0000-0000-0000-000000000001','claim');
SELECT public.sadify_release_transition('52000000-0000-0000-0000-000000000001','retire');
DO $$ BEGIN
  IF (SELECT total_bytes FROM public.get_sadify_import_capacity(NULL)) <> 300 THEN RAISE EXCEPTION 'Retired APK still counted'; END IF;
END $$;
ROLLBACK;
