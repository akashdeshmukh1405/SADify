# SADify v1.0.4 â€” Production Correction & Curated Playlists Report

Generated: 2026-12-09 (after taking over `main` at commit `4ff9b75`).
**Production status:** No production SQL, Edge Function deploys, R2 cleanup, GitHub pushes, Vercel deploys, or APK publications were executed automatically. All production actions below await your explicit approval.

---

## 1. Root Cause of the Missing Playlist Destination Selector

Inspection of [UploadSongsScreen.tsx](file:///D:/Sadify/src/pages/UploadSongsScreen.tsx), [BulkUploader.tsx](file:///D:/Sadify/src/components/admin/BulkUploader.tsx), and [SmartBulkImport.tsx](file:///D:/Sadify/src/components/admin/SmartBulkImport.tsx) confirmed the exact cause:

- Before files were selected (`rows.length === 0`), `SmartBulkImport.tsx` rendered **only** the `Language` and `Category` dropdowns (`lines 575â€“594`). No playlist selector existed anywhere in the DOM at initial render.
- Even after files were selected (`rows.length > 0`), the entire playlist selector was buried near the bottom inside a collapsed `<details><summary>Add to a playlist</summary>...</details>` disclosure (`lines 758â€“776`), lacked prominent destination mode selection (**No Playlist / Create New SADify Playlist / Add to Existing SADify Playlist**), lacked description/cover/language/category inputs for new shared playlists, and lacked searchable existing-playlist cards with song counts.
- Additionally, when scanning a folder containing songs already in the catalogue, duplicate tracks were marked `selected: false` with `includeExisting` defaulting to `false`, preventing automatic reuse of existing catalogue song IDs into the chosen SADify playlist.

---

## 2. Root Cause of HTTP 409 (`Code: RESERVED`) Errors

Confirmed by inspecting [012_atomic_bulk_import.sql](file:///D:/Sadify/supabase/migrations/012_atomic_bulk_import.sql), [013_r2_deletion_claims.sql](file:///D:/Sadify/supabase/migrations/013_r2_deletion_claims.sql), [get-upload-url/index.ts](file:///D:/Sadify/supabase/functions/get-upload-url/index.ts), and **read-only inspection of the verified production backup** (`D:\SADify_Backup\sadify_prod_backup_20261209_195854_219\sadify_public_full.sql`):

1. **Exact Backup Evidence (`2026-12-09 19:58:54` snapshot, read-only):**
   - `r2_upload_reservations` contained **3** `status = 'pending'`, `retired_at IS NULL` rows from `2026-12-06 12:24:25..27+00` whose `expires_at` (`2026-12-06 12:44:25..27+00`) had expired over 3 days earlier:
     - `b9df7a7e-286d-4f4a-8ed8-96ae5a78d50a` (`file_hash: d948143dbdca767cfbb60866fbda5e3ad8689b51d7aba0f986dd2b70ca2a5126`, `5,066,720` audio + `61,162` cover bytes)
     - `aff9bc36-b48d-4165-9583-e8ece645f7fc` (`file_hash: ab558c71dca86e07445d96c08fa9b1dd82fbd8f52cdb271aeed768344931ebc8`, `4,714,387` audio + `58,935` cover bytes)
     - `d3716a34-9ec1-44af-820b-98aefb01facb` (`file_hash: 4e8c9bd0854d2c77eee5d3f2f6fcc29afd0b737b3620507ce3711b0e83ead6f4`, `3,769,646` audio + `87,368` cover bytes)
   - None of those 3 `file_hash` values or their `audio_r2_key` values existed in `public.songs`.
2. **Code Root Cause:**
   - The partial unique index `sadify_pending_upload_hash` covered `(file_hash) WHERE status = 'pending'` without `AND retired_at IS NULL`.
   - `reserve_sadify_import()` queried `WHERE file_hash = p_hash AND status = 'pending'` and ONLY permitted resume when `created_by = p_user`, `attempt_id = p_attempt`, exact byte counts matched, **and** `expires_at > clock_timestamp() + interval '5 minutes'`.
   - Once any reservation expired OR the admin retried from a new upload batch/page reload (`new crypto.randomUUID()` `attempt_id`), `reserve_sadify_import()` unconditionally raised SQLSTATE `55P03` -> HTTP `409` `Code: RESERVED`, even after the 20-minute window expired!
   - Furthermore, `claim_sadify_r2_deletions()` (`013`) intentionally waits until `expires_at <= clock_timestamp() - interval '10 minutes'` (30 minutes after creation) and only runs if `Clean abandoned uploads` is manually clicked and completes cleanly.

---

## 3. Details of the Implemented Fixes

1. **Migration 016 ([016_reservation_recovery_and_shared_covers.sql](file:///D:/Sadify/supabase/migrations/016_reservation_recovery_and_shared_covers.sql)):**
   - Recreates `sadify_pending_upload_hash` as `UNIQUE (file_hash) WHERE status = 'pending' AND retired_at IS NULL`.
   - Replaces `reserve_sadify_import(...)` (adding `p_replace_own_pending boolean DEFAULT false`):
     - Keeps existing fast-path resume when active same-attempt keys remain valid (`> 5m`).
     - Automatically retires expired rows (`expires_at <= clock_timestamp()`), expiring/changed-artwork same-attempt rows (`created_by = p_user AND attempt_id = p_attempt`), and explicit same-admin retries (`p_replace_own_pending AND created_by = p_user`) by setting `retired_at = coalesce(retired_at, clock_timestamp()), file_hash = NULL, attempt_id = NULL` **without** freeing quota prematurely (`status` stays `'pending'` until `delete-r2-objects` confirms R2 removal).
     - Preserves atomic locking (`lock_sadify_import_quota()`), active concurrency protection against other admins/tabs, 5,000-song limit, and `9,800,000,000`-byte cap.
   - Adds `get_sadify_pending_hash_status(p_user, p_hash)` (service-role only) to indicate `can_recover_own` safely without leaking identity.
   - Adds optional custom cover image support (`shared_playlists.cover_r2_key`, `cover_size_bytes`), protects `shared_playlists.cover_r2_key` via `guard_sadify_deletion_keys` + `claim_sadify_r2_deletions`, includes `cover_size_bytes` in `get_sadify_import_capacity()` and `get_storage_stats()`, grants `UPDATE (cover_r2_key, cover_size_bytes)` to `authenticated` (gated by `is_active_admin()` RLS), and updates `sadify_list_shared_playlists()`.
2. **Edge Functions:**
   - [get-upload-url/index.ts](file:///D:/Sadify/supabase/functions/get-upload-url/index.ts): Adds `action: 'get_shared_cover_upload_url'` (admin-only, atomic capacity check), forwards `replaceOwnPending` -> `p_replace_own_pending`, and returns `canRecoverOwn` + guidance on `55P03` `RESERVED`.
   - [delete-r2-objects/index.ts](file:///D:/Sadify/supabase/functions/delete-r2-objects/index.ts): Bounded loop (`up to 10 passes`) on `claim_sadify_r2_deletions(null)` so large backlogs of retired/expired reservations clear in one sweep.
   - [get-stream-url/index.ts](file:///D:/Sadify/supabase/functions/get-stream-url/index.ts): Authorizes `shared_playlists.cover_r2_key` alongside `songs` and `playlists` covers for active approved users.
3. **Upload Songs UI & Duplicate Reuse ([SmartBulkImport.tsx](file:///D:/Sadify/src/components/admin/SmartBulkImport.tsx), [smartImport.ts](file:///D:/Sadify/src/lib/smartImport.ts), [storageService.ts](file:///D:/Sadify/src/lib/storageService.ts)):**
   - Always prominently renders **1. Language**, **2. Category**, and **3. SADify Playlist Destination** (`No Playlist`, `Create New SADify Playlist` with auto-suggested editable folder name + description + optional cover image + language + category, and `Add to Existing SADify Playlist` with searchable list showing name/language/category/song count) above `Add songs`.
   - Automatically enables reusing matching existing catalogue song IDs into the selected playlist without re-uploading audio; skips tracks already present in the target playlist without error.
   - Displays all 7 separate counters (**Total selected**, **Newly uploaded**, **Existing reused**, **Added to playlist**, **Already in playlist**, **Failed**, **Pending**) alongside batch/transferred/remaining bytes, speed, ETA, and percentage.
   - Enhances **Failed Songs** with `HTTP` status badge, `Code` badge, `Destination` label, `RESERVED` recovery hint, browser local-file reselection note on refresh, CSV export columns for HTTP status & error code, and automatic `replaceOwnPending` recovery on `Retry` / `Retry All Failed`.
4. **Shared Playlists, All Songs Filters, and Global Search ([SharedPlaylists.tsx](file:///D:/Sadify/src/components/playlists/SharedPlaylists.tsx), [sharedPlaylists.ts](file:///D:/Sadify/src/lib/sharedPlaylists.ts), [AllSongsScreen.tsx](file:///D:/Sadify/src/pages/AllSongsScreen.tsx), [SearchScreen.tsx](file:///D:/Sadify/src/pages/SearchScreen.tsx)):**
   - Separates empty catalogue state (`No SADify Playlists created yet`) from filter-mismatch (`No matching shared playlists.`).
   - Adds Language and Category filters inside `Add from catalogue` and custom cover image upload/removal inside `SharedEditor` (cleaning up replaced/deleted custom covers safely).
   - Preserves deletion safety (removing a shared playlist deletes only the playlist & membership rows, leaving catalogue songs, personal playlists, favorites, offline downloads, and R2 media intact).
   - Adds live **Song title / Artist / Album** text filtering inside `AllSongsScreen.tsx` alongside Language and Category chips.
   - Updates `SearchScreen.tsx` with `All | Songs | Playlists` scope tabs (defaulting to `All`) so Global Search simultaneously displays separated **SADify Playlists**, **My Playlists** (private to the logged-in user), and **Songs** results with direct `Play`, `Download`, `Favorite`, and `Add to Playlist` actions.
5. **Android v1.0.4 Build Config ([build.gradle](file:///D:/Sadify/android/app/build.gradle)):**
   - Incremented `versionCode` to `5` and `versionName` to `"1.0.4"` (`applicationId "com.sadify.app"`).

---

## 4. Complete Changed-File List

**Modified:**
- `D:\Sadify\android\app\build.gradle`
- `D:\Sadify\src\components\admin\SmartBulkImport.tsx`
- `D:\Sadify\src\components\playlists\SharedPlaylists.tsx`
- `D:\Sadify\src\lib\sharedPlaylists.ts`
- `D:\Sadify\src\lib\smartImport.ts`
- `D:\Sadify\src\lib\storageService.ts`
- `D:\Sadify\src\pages\AllSongsScreen.tsx`
- `D:\Sadify\src\pages\SearchScreen.tsx`
- `D:\Sadify\supabase\functions\delete-r2-objects\index.ts`
- `D:\Sadify\supabase\functions\get-stream-url\index.ts`
- `D:\Sadify\supabase\functions\get-upload-url\index.ts`
- `D:\Sadify\scripts\test_edge_import.cjs`
- `D:\Sadify\scripts\test_ui_redesign.cjs`

**Created:**
- `D:\Sadify\supabase\migrations\016_reservation_recovery_and_shared_covers.sql`
- `D:\Sadify\SADIFY_V1.0.4_CORRECTION_REPORT.md`

**Preserved Untouched:**
- `D:\Sadify\SADify-v1.0.0.apk` through `D:\Sadify\SADify-v1.0.3.apk`
- `D:\Sadify\SADify-v1.0.3.release-proof.json`
- `D:\SADify_Backup\sadify_prod_backup_20261209_195854_219`

---

## 5. Database Migration Requirements

Apply **1 migration** in Supabase SQL Editor on project `evqpgfsuzwmdkfkgjzhp` (after verifying migrations `012`â€“`015` are already applied):

- File: [016_reservation_recovery_and_shared_covers.sql](file:///D:/Sadify/supabase/migrations/016_reservation_recovery_and_shared_covers.sql)
- Verified idempotent when run twice on PostgreSQL 17.12.

---

## 6. Edge Function Deployment Requirements

Deploy the **3 updated Edge Functions** to project `evqpgfsuzwmdkfkgjzhp` after applying Migration `016`:

1. `get-upload-url` (`verify_jwt: true`)
2. `delete-r2-objects` (`verify_jwt: true`)
3. `get-stream-url` (`verify_jwt: true`)

(`manage-users` and `app-releases` were unchanged.)

---

## 7. Actual Production Read-Only Verification Results

- `npx supabase projects list` / `npx supabase functions list` confirmed linked project `evqpgfsuzwmdkfkgjzhp` (`SADify`, Postgres `17.12`, active functions: `get-upload-url` v2, `get-stream-url` v2, `manage-users` v2, `delete-r2-objects` v2, `app-releases` v1).
- Read-only inspection of the verified production backup (`2026-12-09 19:58:54`, `sadify_public_full.sql`) confirmed `374` catalogue songs, `528` reservation rows, and **exactly 3 expired `pending` reservations with `file_hash` values** from `2026-12-06 12:24` (`expires_at: 2026-12-06 12:44`), explaining `"No matching shared playlists"` (0 rows in pre-014 backup / empty shared catalogue before admin playlist creation) and the 3 HTTP `409 RESERVED` failures.
- **Not run against live production:** Live authenticated REST/RPC write queries or live Cloudflare R2 uploads were NOT executed against production per production safety restrictions.

---

## 8. Local Integration Test Results (Real PostgreSQL 17.12 + Build Tools)

1. **Production Backup Restore + Migration 014, 015, and Double 016 (`PostgreSQL 17.12` disposable local cluster):** **PASS**
   - Restored `local_prerequisites.sql`, `sadify_auth_data.sql`, `sadify_public_full.sql`, then executed `014_shared_playlists.sql`, `015_app_releases.sql`, and `016_reservation_recovery_and_shared_covers.sql` **twice** for idempotency.
   - `test_016.sql`: **PASS** â€” recovered all **3 real Dec 6 expired `file_hash` reservations** from the backup snapshot with new `attempt_id`s without deleting quota prematurely; confirmed active different-attempt reservations return `55P03`; confirmed another admin cannot hijack active reservations; confirmed explicit `p_replace_own_pending = true` recovery works; confirmed shared playlist custom covers are counted in `get_sadify_import_capacity()`, protected by `claim_sadify_r2_deletions()`, and returned by `sadify_list_shared_playlists()`.
2. **Clean Full Schema (`SADIFY_PRODUCTION_FIX.sql` + `012`â€“`016` x2 on `PostgreSQL 17.12`):** **PASS**
   - `scripts/test_shared_playlists.sql`: **PASS** (member isolation, personal playlist privacy, stale revision serialization rejection, admin reorder/delete without deleting catalogue songs).
   - `scripts/test_app_releases.sql`: **PASS**.
3. **TypeScript, Lint, Vite Production Build & Capacitor Sync (re-run after final edit):**
   - `npx tsc --noEmit`: **PASS** (`exit 0`)
   - `node node_modules/oxlint/bin/oxlint` on all 7 modified frontend files: **PASS** (`0` errors, `1` pre-existing warning in `SharedPlaylists.tsx` line 66 `set-state-in-effect`)
   - `npm run build` (`tsc -b && vite build`): **PASS** (`dist/assets/index-Dvnek7A0.js`, `4.30s`)
   - `npx cap sync android`: **PASS** (`0.203s`)
4. **Android Gradle Builds (`D:\DeveloperTools\Android\Sdk` & `D:\DeveloperTools\Gradle`):**
   - `.\gradlew.bat assembleDebug assembleRelease --no-daemon`: **PASS** (`BUILD SUCCESSFUL in 1m 54s`)
   - `aapt2.exe dump badging`: Both `app-debug.apk` (`9,219,186` bytes) and `app-release-unsigned.apk` (`3,289,183` bytes) verified as `package: name='com.sadify.app' versionCode='5' versionName='1.0.4'`.

---

## 9. Mocked Test Results

Re-run after the final code edit using synthetic/mocked Supabase & R2 clients:
- `node scripts/test_smart_import.cjs`: **PASS** (10â€“1000 synthetic MP3 scans, 100-song batch overrides, 150 mixed-language inserts, queue recovery & ordering)
- `node scripts/test_upload_progress.cjs`: **PASS** (XHR artwork/audio byte progress, 99%->100% commit gating, error redaction, CSV export, ambiguous save reconciliation)
- `node --experimental-vm-modules scripts/test_edge_import.cjs`: **PASS** (**77 mocked HTTP status assertions**, including `get_shared_cover_upload_url`, `RESERVED` + `canRecoverOwn`, `replaceOwnPending`, `shared_playlists` cover streaming, claim-based R2 deletions, and config checks)
- `node --experimental-vm-modules scripts/test_app_releases.cjs`: **PASS**
- `node scripts/test_bulk_delete.cjs`: **PASS**
- `SADIFY_CAPTURE_TEST_UI=1 node scripts/test_ui_redesign.cjs` (headless Chromium at `320px`, `375px`, `412px`, `768px`, `1024px`, `1440px` with mocked backend/XHR): **PASS** (all assertions covering visible Option A/B/C destination selector before upload, Create New SADify Playlist, Existing Playlist + duplicate reuse, Failed Songs persistence/destination/retry, Admin Playlist Management search/filter/reorder/delete without catalogue deletion, Member SADify Playlists + Detail `Download All` / retry / personal copy, Global Search separated sections, All Songs sorting & filtering, safe-area inset checks).

---

## 10. Android Emulator Test Results

- **Target:** `Medium_Phone_API_37.0` (`Android 17`, `D:\DeveloperTools\Android\AVD`).
- Installed `android\app\build\outputs\apk\debug\app-debug.apk` (`com.sadify.app`, `versionCode 5`, `versionName 1.0.4`) via `adb install -r`: **PASS**.
- Launched `com.sadify.app/.MainActivity`: app started and stayed alive (`PID 2078`), `0` fatal exceptions in `logcat`, and captured launch verification screenshot (`sadify-emulator-v1.0.4.png`).
- **Not run in emulator:** Interactive authenticated end-to-end song upload/playback inside the Android WebView (requires live approved credentials and production API access).

---

## 11. Screenshots

Captured during Chromium fixture runs and Android API 37 emulator launch (saved to conversation artifacts directory `C:\Users\deshm\.gemini\antigravity\brain\d6d3d752-d90c-49c5-a9a2-00421f9fc2e6\`):

- Upload Songs page (Language, Category & prominent 3-option SADify Playlist Destination): `sadify-upload-page.png`
- Create New SADify Playlist workflow: `sadify-upload-create-new.png`
- Add to Existing SADify Playlist selector: `sadify-upload-existing-playlist.png`
- Upload progress with 7 counters & reused/playlist tracking: `sadify-upload-progress-reused.png`
- Failed Songs recovery panel (with HTTP status, Error code, Playlist destination, CSV/Copy/Retry): `sadify-failed-songs-recovery.png`
- Admin Curated Playlist Management: `sadify-shared-admin.png`
- User SADify Playlists (mobile 320px): `sadify-shared-mobile.png`
- Shared Playlist Detail page: `sadify-shared-detail.png`
- Global Search (separated SADify Playlists + My Playlists + Songs): `sadify-global-search.png`
- Android API 37 Emulator v1.0.4 launch screen: `sadify-emulator-v1.0.4.png`

---

## 12. Signed APK Verification Results

- `D:\Sadify\android\app\build\outputs\apk\release\app-release-unsigned.apk` (`3,289,183` bytes, `versionCode=5`, `versionName=1.0.4`) is built and R8-minified.
- **Not signed yet:** No `android\keystore.properties` file is stored in the workspace; `%USERPROFILE%\SADify-signing\sadify-release.p12` requires your private keystore password entered directly in your own PowerShell terminal.
- **User signing command (run locally in PowerShell after review):**
  ```powershell
  .\scripts\sign_android_release.ps1 -VersionName 1.0.4
  ```
  Verify output creates `D:\Sadify\SADify-v1.0.4.apk` and passes `apksigner verify --verbose --print-certs` matching SHA-256 fingerprint `e95449d2870418a2561e37bbc8f4b5012f25788a0a208238327b7c72402cebd9`.

---

## 13. Release Proof Verification Results

- **Not generated yet** (depends on signed `D:\Sadify\SADify-v1.0.4.apk` above).
- **User proof command (run locally in PowerShell after signing):**
  ```powershell
  .\scripts\new_sadify_release_proof.ps1 -Apk D:\Sadify\SADify-v1.0.4.apk -Output D:\Sadify\SADify-v1.0.4.release-proof.json
  ```
  Then verify locally with:
  ```powershell
  node --experimental-vm-modules scripts/test_app_releases.cjs D:\Sadify\SADify-v1.0.4.apk D:\Sadify\SADify-v1.0.4.release-proof.json
  ```

---

## 14. Remaining Physical-Device Testing

After signing `v1.0.4` and deploying DB/Edge Functions/Vercel:
1. Install signed `SADify-v1.0.3.apk` (if not already installed) and test **in-app update** from `v1.0.3` -> `v1.0.4` (`versionCode 4 -> 5`) via draft + verified proof upload in Admin Dashboard.
2. Upload the 44-song Hindi Romantic folder (`41` existing + `3` recovered tracks) into `Hindi Romantic Hits` using **Create New SADify Playlist**, verify all `44` tracks join `Hindi Romantic Hits` with zero duplicate R2 audio files.
3. Verify approved member user sees `Hindi Romantic Hits` under **SADify Playlists**, can **Play All**, **Shuffle**, **Download All**, add songs to **My Playlists**, play downloaded songs offline with Wi-Fi/mobile data disabled, and lock/background Media3 controls continue working.
4. Verify Android three-button and gesture navigation insets on physical device hardware.

---

## 15. Exact Production Rollout Instructions (Upon Approval)

1. Confirm `git status` and ensure no `.apk`, `.release-proof.json`, `.p12`, `.env`, or backups are staged.
2. In Supabase SQL Editor (`evqpgfsuzwmdkfkgjzhp`), execute the full contents of `supabase/migrations/016_reservation_recovery_and_shared_covers.sql`.
3. Deploy updated Edge Functions:
   ```powershell
   npx supabase functions deploy get-upload-url --project-ref evqpgfsuzwmdkfkgjzhp
   npx supabase functions deploy delete-r2-objects --project-ref evqpgfsuzwmdkfkgjzhp
   npx supabase functions deploy get-stream-url --project-ref evqpgfsuzwmdkfkgjzhp
   ```
4. Commit source changes to `main` and push to GitHub so Vercel builds and deploys the updated web app (`https://sadify.vercel.app`).
5. Sign `SADify-v1.0.4.apk` and generate `SADify-v1.0.4.release-proof.json` locally, upload as a draft release in Admin Dashboard -> **App Updates**, verify with your test device, and only then publish.

---

## 16. Safe Recovery Instructions for the Three Failed Songs

1. After applying Migration `016` and deploying the updated `get-upload-url` + `delete-r2-objects` Edge Functions + Vercel frontend:
2. Open **Upload Songs**:
   - **1. Language:** `Hindi`
   - **2. Category:** `Romantic`
   - **3. SADify Playlist Destination:** Choose **Create New SADify Playlist** (`Hindi Romantic Hits`) â€” or **Add to Existing SADify Playlist** if already created.
3. Select the 44-song folder (containing the 41 already-uploaded tracks + *Aapka Kya Hoga (Dhanno)*, *Tum Hi Ho Bandhu (From "Cocktail")*, and the third track).
4. Click **Upload All**:
   - The 41 existing songs will be reused automatically without re-uploading R2 audio.
   - Because the Dec 6 `r2_upload_reservations` rows are expired (`expires_at <= clock_timestamp()`), `reserve_sadify_import()` automatically retires their `file_hash` locks on the server and reserves fresh keys for all 3 missing songs without returning HTTP `409 RESERVED`.
   - Once those 3 finish uploading, all 44 tracks are attached to `Hindi Romantic Hits`.
5. Afterward, optionally click **Clean abandoned uploads** once in Upload Songs to purge any old orphaned/retired R2 keys and reclaim their temporary reserved quota.

---

## 17. Rollback Instructions

- **Frontend / Vercel:** Roll back to previous commit `4ff9b75` on Vercel dashboard or redeploy `4ff9b75`.
- **Database:** Keep Migration `016` installed if rolled back temporarily â€” all changes in `016` are backwards-compatible with existing v1.0.3 calls (`p_replace_own_pending` defaults to `false`, and `cover_r2_key` is nullable with default `cover_size_bytes = 0`).
- **Android APK:** If a rollback is needed for installed `v1.0.4` devices, publish an emergency build of prior behavior with `versionCode > 5` signed with the same permanent `sadify-release.p12` certificate.

---

## 18. Remaining Blockers or Untested Functionality

- **Blocked on explicit approval:** Production SQL execution (`016`), Edge Function deployments (`get-upload-url`, `delete-r2-objects`, `get-stream-url`), GitHub push, Vercel deployment, and live R2 cleanup.
- **Requires local user interaction:** Running `sign_android_release.ps1` and `new_sadify_release_proof.ps1` with the private keystore password to produce signed `D:\Sadify\SADify-v1.0.4.apk` and `D:\Sadify\SADify-v1.0.4.release-proof.json`.
- **Untested on real live hardware/network:** Live Supabase + R2 end-to-end 44-song bulk upload recovery, live v1.0.3 -> v1.0.4 in-app APK updater install confirmation, physical Android Media3 offline background playback after `Download All`, and iPhone/iPad Safari PWA testing.
