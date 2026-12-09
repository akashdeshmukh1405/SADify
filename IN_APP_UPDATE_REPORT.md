# SADify v1.0.3 in-app updates

The Android client reads the installed version through the native bridge and checks at approved-account startup, on foreground with a two-minute throttle, and from Profile. Optional dismissal lasts 24 hours. Android downloads use an expiring R2 URL and show actual transferred bytes and average speed. The native bridge checks size, SHA-256, package ID, version code and name, minimum Android SDK, and the signer. It uses a dedicated content URI and Android's installer with user confirmation. The first installation may require Allow from this source and a second tap on Install. Downloads retry from the beginning with a fresh URL.

The admin panel separates draft upload from publication and offers optional or mandatory updates, history, withdrawal, cleanup, and last reported versions. Release proof binds the verified APK bytes and metadata to the existing release key. The Edge Function uses the pinned public key, verifies that proof and the APK digest, and writes only under releases/. Migration 015 charges APK reservations and files against the existing byte cap without counting them as songs. Members cannot mutate release state or read private object keys. Version reporting is client-reported and used for display.

## Release

- Signed APK: SADify-v1.0.3.apk, 3,335,134 bytes, com.sadify.app, code 4.
- SHA-256: 85AE9A317017C666ADCFF3A1741FB81D4B72345F9CE4ED3B03A84483EB15A2DB.
- apksigner verified v2 and v3 with the existing release signer. Prior signed APK hashes matched.
- A detached release proof is required for admin upload. The signing helper keeps the password in the local console. The verified v1.0.3 proof is SADify-v1.0.3.release-proof.json (655 bytes), SHA-256 952EEC9D81FED581F82AC8261156C038184DF1123F15C4E3F36D69E0A970380A. The actual Edge upload handler accepted the exact APK and proof as a draft with local mocks for R2 and the database.

## Verification

- PASS PostgreSQL 17.12. Applied 014 and 015 locally against the production-fix schema, reapplied 015, and verified release-byte accounting, member restrictions, version ordering, and published-file protection.
- PASS mocked release API checks for unauthorized operations, availability, short-lived signing, wrong package proof, wrong signer, version mismatch, and tampering. Optional snooze logic passed.
- PASS Chromium admin layout, curated playlists, Failed Songs, personal playlists, and playback fixture regressions. The 72 existing mocked Edge assertions passed.
- PASS TypeScript, production build, Capacitor sync, and Android debug and optimized release builds.
- PASS Signed v1.0.2 to v1.0.3 in-place upgrade on Android API 37. The app data directory, first-install timestamp and notification grant were retained. The sign-in screen rendered after cold launch.
- NOT TESTED Final v1.0.3 emulator navigation in both modes after this release build. The browser safe-area regression passed.
- NOT TESTED real R2 download interruption, URL expiry or refresh, low storage, Android package installer confirmation for an in-app update, or a physical-device upgrade with active login and offline media.

## Rollout after approval

1. Confirm production has migrations 012 and 013. Apply 014 and then 015, as separate scripts, using the approved Supabase SQL workflow. Verify the tables and RPCs and the 9.8 GB cap before deploying the client.
2. From the explicitly verified linked Supabase project, deploy only the new function using `supabase functions deploy app-releases`. The function uses the existing R2 environment and Supabase service credentials. Its public signer pin is in the function source. Preserve JWT verification and the private bucket.
3. Deploy the frontend only after the function is verified. In Admin > App Updates, choose the verified APK and its matching proof, enter notes, and save a draft. Verify size and SHA-256. Publish only when separately approved.
4. v1.0.3 is the bootstrap release for this updater. Users on v1.0.2 and earlier install it as a normal signed upgrade. For future builds, generate a matching upload proof in a trusted local console using `scripts/new_sadify_release_proof.ps1` in an interactive PowerShell console. Pass the signed APK as -Apk and a new output path as -Output. Add -CheckOnly for a password-free preflight.
5. To halt distribution, withdraw the affected release and retain the additive database tables. Existing signed clients require a higher version code and the same key to replace an installed version. The cleanup action accepts withdrawn or draft files and expired upload attempts. Previously published codes remain reserved.

## Controlled test procedure

Use an approved staging Supabase project and an isolated private test bucket. Apply 014 and 015 there. Start with signed v1.0.3 on a test Android phone containing a disposable approved login, playlists, favorites and downloads. Wait for a legitimate newer signed build and publish it only in staging. Exercise no-update and update offers, snooze, foreground throttling, expiry and retry, low storage, cancellation, installer confirmation, and offline startup. Compare account state, downloads and playback after upgrade. Test checksum, package and signer mismatches through isolated fixtures while keeping production publication empty.

## Changed files

- Native updater: android/app/src/main/java/com/sadify/app/SadifyUpdatesPlugin.java, UpdateFileProvider.java and MainActivity.java, AndroidManifest.xml, res/xml/update_paths.xml, and android/app/build.gradle.
- Client and admin: src/lib/appReleases.ts, src/components/updates/AppUpdateProvider.tsx, src/components/admin/ReleaseManagement.tsx, src/App.tsx, src/pages/ProfileScreen.tsx, and src/pages/AdminDashboard.tsx.
- Backend: supabase/migrations/015_app_releases.sql, supabase/functions/app-releases/index.ts and releaseTrust.ts, and supabase/config.jsonc.
- Proof and tests: scripts/SignReleaseProof.java, scripts/new_sadify_release_proof.ps1, scripts/test_app_releases.cjs, scripts/test_app_releases.sql, and scripts/test_ui_redesign.cjs.

[App Updates admin screen from Chromium fixtures](node_modules/.cache/sadify-app-updates-admin.png)
