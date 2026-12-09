# SADify v1.0.2 — Admin Curated Playlists

## Implementation

- Smart Bulk Import supports Auto Detect and Mixed without overwriting per-song classifications. It can upload without a playlist, retain the personal playlist workflow, create a shared playlist with the folder name suggested, or add tracks to an existing shared playlist.
- The import queue remembers the shared destination and tracks already attached. Only saved catalogue songs and explicitly selected catalogue duplicates become playlist members. Failed files remain in Failed Songs and attach to the same destination after a successful retry.
- The admin dashboard supports creating playlists from the catalogue, editing metadata, assigning song artwork, multi-selecting tracks, reordering, and deleting with confirmation. The shared playlist tables store membership and a cover song reference. Deleting a playlist leaves catalogue songs, personal playlists, and R2 media in place.
- Approved users can browse SADify Playlists alongside My Playlists and find shared and their own personal playlists in global Search. The detail view uses the existing queue, per-song controls, personal playlists, and account-isolated download store. Download All estimates transfer size, asks for confirmation, shows progress and failures, and retries incomplete songs. Downloaded tracks remain accessible through Downloads.
- The database serializes membership changes on the playlist row. A unique pair prevents duplicate membership, appends can be replayed safely, and ordered replacements reject stale revisions. RLS and database function grants enforce access independently of the UI.

## Production procedure after approval

1. Confirm the target is the SADify production Supabase project and that migrations 012 and 013 and the current approval helpers are present. Review the existing backup status. Keep backups and secrets outside the repository.
2. In the target project's SQL Editor, run the complete contents of [014_shared_playlists.sql](supabase/migrations/014_shared_playlists.sql) as a single script. It runs in a transaction. Apply that file by itself. There are no Edge Function changes to deploy.
3. Verify the migration by running the following read-only query and checking that all four columns resolve. Then use an approved test admin and approved member to verify shared read and admin management in a staging or approved production smoke test.

   ```sql
   SELECT to_regclass('public.shared_playlists') AS playlists,
          to_regclass('public.shared_playlist_songs') AS memberships,
          to_regprocedure('public.sadify_list_shared_playlists()') AS list_rpc,
          to_regprocedure('public.sadify_write_shared_tracks(uuid,uuid[],integer)') AS write_rpc;
   ```

4. Deploy the frontend only after the database verification. Release the Android build from this same source after device testing. Keep `com.sadify.app` and the existing permanent release key. The release uses version code 3, following the known signed releases with version codes 1 and 2. Use a distinct output path for the new signed APK and verify it against the public signer fingerprint of the previously distributed release.
5. To roll back, redeploy the prior frontend, halt distribution of the new APK, and retain the additive tables so curated data stays recoverable. If a released APK must be rolled back for existing installations, rebuild the prior app behavior with a higher version code and the same signer. Keep migration 014 installed until those clients are retired. Schema removal, if ever needed, requires a separate reviewed change after exporting the two shared playlist tables.

## Verification

- **PASS** PostgreSQL 17.12 on a disposable database built from the production-fix SQL and migrations 012–013. Migration 014 applied twice. Approved-member read, personal-playlist privacy, blocked member writes, pending and inactive admin denial, idempotent append, reorder, stale revision rejection, and deletion preserving catalogue songs passed. Two overlapping connections appended to the same playlist without duplicating membership.
- **PASS** Chromium fixtures for optional playlist destinations, partial upload plus retry, catalogue duplicate reuse, global playlist search, admin creation and reorder, deletion, personal copy, and failed-download retry. Browser geometry verified the safe-area separation between the page, mini-player, and tabs without production credentials. Existing Failed Songs and library regressions passed.
- **PASS** TypeScript, frontend production build, Capacitor sync, Android debug build, and optimized unsigned release build. The combined debug build passed a Home-to-Search touch check in three-button and gesture modes on Android API 37. The WebView and Search target ended at the measured Android navigation boundary in both modes.
- **PASS** Smart Bulk Import and upload progress regressions and 72 mocked Edge Function status assertions.
- **NOT TESTED** Live Supabase/R2 integration for the new feature, physical-device offline playback after restart, and iPhone/iPad Safari PWA. Chromium uses mocked download storage for the shared-playlist UI scenarios.

## Signed release

[SADify-v1.0.2.apk](SADify-v1.0.2.apk) is 3,326,886 bytes. The application ID is `com.sadify.app`, the version code is `3`, and the SHA-256 is `D006CD0F3E6D3EF931CB2562274FF13AE7131A7F1F91D141BA339D0B78CBC40B`.

- **PASS** apksigner verified v2 and v3 signatures with the same certificate as v1.0.1.
- **PASS** Android API 37 accepted an in-place update from signed v1.0.1, retained the app ID, data directory, original install timestamp and notification permission, and rendered the sign-in screen after cold launch.
- **PASS** The signed v1.0.0 and v1.0.1 APKs matched their pre-build SHA-256 checksums.
- **NOT TESTED** Signed-build preservation of a populated personal library, active login session, or offline downloads on a physical device. The emulator used a signed-out test profile.

## Browser fixture screenshots

- [Mobile shared playlist list](node_modules/.cache/sadify-shared-mobile.png)
- [Desktop shared playlist detail](node_modules/.cache/sadify-shared-detail.png)
- [Admin playlist management](node_modules/.cache/sadify-shared-admin.png)

## Changed files

- Database and SQL regression — `supabase/migrations/014_shared_playlists.sql`, `scripts/test_shared_playlists.sql`.
- Shared playlist UI and database client — `src/components/playlists/SharedPlaylists.tsx`, `src/lib/sharedPlaylists.ts`.
- Entry points — `src/pages/AdminDashboard.tsx`, `src/pages/PlaylistsScreen.tsx`, `src/pages/SearchScreen.tsx`.
- Import and download integration — `src/components/admin/SmartBulkImport.tsx`, `src/lib/smartImport.ts`, `src/context/DownloadContext.tsx`.
- Android version metadata — `android/app/build.gradle`.
- Browser regression — `scripts/test_ui_redesign.cjs`.
