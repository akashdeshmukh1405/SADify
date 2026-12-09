# SADify — Automatic In-App Update System Verification Report

Generated: 2026-12-09  
Branch: `main` (`e8859d5` base + local updater improvements ready for review)  
**Production status:** No production SQL, Edge Function deploys, GitHub pushes, Vercel deploys, or global APK release publications were executed without approval.

---

## 1. Confirmed Root Cause of Missing Automatic Update Popup

1. **Unpublished Release in `public.app_releases`:**
   - [SADify-v1.0.4.apk](file:///D:/Sadify/SADify-v1.0.4.apk) (`3,339,230` bytes, `versionCode: 5`) and [SADify-v1.0.4.release-proof.json](file:///D:/Sadify/SADify-v1.0.4.release-proof.json) (`655` bytes) exist locally and pass signature/proof checks, but have **not yet been uploaded or published** to production `public.app_releases`. When no row with `status = 'published'` and `version_code > installedCode` exists, `app-releases` returns `{ release: null }`, so no popup can appear.
2. **Older APKs (`v1.0.0`, `v1.0.1`, `v1.0.2`) Bundle Static `dist/` Without Updater:**
   - [capacitor.config.ts](file:///D:/Sadify/capacitor.config.ts) packages `webDir: 'dist'` inside each APK instead of loading `https://sadify.vercel.app` remotely.
   - `AppUpdateProvider` and `SadifyUpdatesPlugin` were introduced in `v1.0.3` (`4ff9b75`, `versionCode: 4`). Devices still running `v1.0.0` (`versionCode: 1`), `v1.0.1` (`versionCode: 2`), or `v1.0.2` (`versionCode: 3`) cannot show the new interface or an automatic update popup from a Vercel deployment alone.
3. **Updater Bugs Fixed in Existing `AppUpdateProvider` / `appReleases.ts` / `app-releases`:**
   - **24-hour suppression on `Later`:** `AppUpdateProvider.tsx` previously stored `sadify-update-dismissed:<versionCode>` in `localStorage`, suppressing the automatic popup for **24 hours across fresh launches**. Fixed to **session-only memory** (`sessionDismissed` ref), so `Later` avoids nagging during the active session while **re-showing automatically on the next fresh app launch**.
   - **Offline-to-online reconnect:** `AppUpdateProvider.tsx` now includes `online` and `isOfflineSession` in its startup effect dependencies so apps opened offline check for updates automatically when internet returns.
   - **Popup UI & Progress ETA:** Added `<SadifyBrand />` logo, clear **Current version** / **Latest version** / **Download size** / **What's New** cards, **Update Now** and **Later** buttons, and real-time download **rate (`KB/s` or `MB/s`) + ETA (`Xs left` / `Xm Ys left`)**.
   - **No Controlled Release Preview Mechanism:** Added `preview_user_id` targeting on `draft` releases ([017_controlled_release_preview.sql](file:///D:/Sadify/supabase/migrations/017_controlled_release_preview.sql), [app-releases/index.ts](file:///D:/Sadify/supabase/functions/app-releases/index.ts), [ReleaseManagement.tsx](file:///D:/Sadify/src/components/admin/ReleaseManagement.tsx)) so admins can test an unpublished `draft` release on a single approved account without exposing it to all 15 users.

---

## 2. Installed & Candidate APK Versions

- **Previous updater-enabled APK:** [SADify-v1.0.3.apk](file:///D:/Sadify/SADify-v1.0.3.apk) (`3,335,134` bytes, `versionCode: 4`, `versionName: "1.0.3"`, preserved untouched).
- **Existing signed v1.0.4 candidate:** [SADify-v1.0.4.apk](file:///D:/Sadify/SADify-v1.0.4.apk) (`3,339,230` bytes, `versionCode: 5`, `versionName: "1.0.4"`, preserved untouched) + [SADify-v1.0.4.release-proof.json](file:///D:/Sadify/SADify-v1.0.4.release-proof.json) (`655` bytes). Certificate SHA-256 verified as `e95449d2870418a2561e37bbc8f4b5012f25788a0a208238327b7c72402cebd9` (matches `v1.0.3`).
- **Next unused version prepared for updated updater source ([build.gradle](file:///D:/Sadify/android/app/build.gradle)):** `versionCode: 6`, `versionName: "1.0.5"` (`app-debug.apk`: `9,220,122` bytes; `app-release-unsigned.apk`: `3,289,975` bytes; release signing awaits private keystore password if deploying `v1.0.5`).

---

## 3. Changed Files (7 Files)

- [017_controlled_release_preview.sql](file:///D:/Sadify/supabase/migrations/017_controlled_release_preview.sql) — Adds `app_releases.preview_user_id`, strict RLS read policy for targeted draft preview only, and `sadify_set_release_preview()` RPC (cleared automatically on publish/withdraw/cleanup).
- [app-releases/index.ts](file:///D:/Sadify/supabase/functions/app-releases/index.ts) — Serves `draft` updates only to `preview_user_id = caller.userId` alongside `status = 'published'`, adds admin `set_preview` action, and returns active approved accounts for admin tester selection.
- [appReleases.ts](file:///D:/Sadify/src/lib/appReleases.ts) — Adds `preview_user_id`, `displayTransferRate`, and `displayEta`.
- [AppUpdateProvider.tsx](file:///D:/Sadify/src/components/updates/AppUpdateProvider.tsx) — Session-only `Later` dismissal, offline->online re-check trigger, SADify logo, version/size/notes card, and download progress + ETA UI.
- [ReleaseManagement.tsx](file:///D:/Sadify/src/components/admin/ReleaseManagement.tsx) — Adds Controlled Preview Tester selector on `draft` releases.
- [test_app_releases.cjs](file:///D:/Sadify/scripts/test_app_releases.cjs) — Adds `set_preview` authorization/validation test coverage.
- [build.gradle](file:///D:/Sadify/android/app/build.gradle) — Bumps `versionCode` to `6` and `versionName` to `"1.0.5"`.

---

## 4. Verification Breakdown (Actual vs Local vs Mocked vs Emulator vs Pending)

### A. Actual Production API / Artifact Checks
- **PASS (Local Signed v1.0.4 Artifacts):** `apksigner.bat verify --verbose --print-certs D:\Sadify\SADify-v1.0.4.apk` verified `e95449d2870418a2561e37bbc8f4b5012f25788a0a208238327b7c72402cebd9` (matches `v1.0.3`).
- **PASS (Proof Validation against Edge Handler):** `node --experimental-vm-modules scripts/test_app_releases.cjs D:\Sadify\SADify-v1.0.4.apk D:\Sadify\SADify-v1.0.4.release-proof.json` verified `SADify-v1.0.4.apk` + `SADify-v1.0.4.release-proof.json` acceptance, checksum, package, and tampered-payload rejection.
- **NOT EXECUTED ON PRODUCTION (Awaiting Approval):** Deploying `017` + `app-releases`, uploading `SADify-v1.0.4.apk` draft, setting preview target, or publishing globally.

### B. Local PostgreSQL 17.12 Integration Tests
- **PASS:** Applied `SADIFY_PRODUCTION_FIX.sql` + `012`–`016` + `017_controlled_release_preview.sql` **twice** idempotently on a disposable `PostgreSQL 17.12` instance.
- **PASS (`test_017.sql`):** Confirmed `preview_user_id` allows only the targeted approved active user to read the `draft`, blocks non-targeted approved members under RLS, rejects pending users, and clears `preview_user_id` automatically on `publish`.
- **PASS (`test_app_releases.sql`):** Passed.

### C. TypeScript, Lint, Build, and Android Gradle
- **PASS:** `npx tsc --noEmit` (`0` errors)
- **PASS:** `node node_modules/oxlint/bin/oxlint` on modified updater TS/TSX files (`0` errors, `4` React-compiler warnings)
- **PASS:** `npm run build` (`vite v8.4.1`, `4.36s`), `npx cap sync android` (`0.217s`)
- **PASS:** `./gradlew assembleDebug assembleRelease --no-daemon` (`BUILD SUCCESSFUL in 1m 52s` for `v1.0.5` `versionCode 6`)

### D. Mocked Browser / Edge Tests & Automatic Popup Screenshots
- **PASS (`node --experimental-vm-modules scripts/test_app_releases.cjs`):** Draft, `set_preview`, publish, withdraw, cleanup, auth, and `shouldOfferUpdate` checks.
- **PASS (`node scripts/test_ui_redesign.cjs`):** Existing UI regressions at `320px`–`1440px`.
- **PASS (Headless Chromium Updater E2E with mocked `SadifyUpdates` native bridge + mocked Supabase):** Confirmed automatic startup `Update Available` popup without opening Profile/Settings, **Later** session suppression + re-prompt on fresh page reload, **Update Now** download progress + `MB/s` + `ETA`, **Cancel** + **Retry**, and `SadifyUpdates.install()` invocation.
  - Captured screenshots in conversation artifacts (`C:\Users\deshm\.gemini\antigravity\brain\d6d3d752-d90c-49c5-a9a2-00421f9fc2e6\`):
    - `sadify-update-popup.png`
    - `sadify-update-progress.png`

### E. Android Emulator Results (Distinguished Clearly)
- **Attempt 1 (`test_emulator_upgrade.cjs`, earlier run):** Successfully installed signed `SADify-v1.0.3.apk` (`versionCode: 4`, `versionName: "1.0.3"`, `uid: 10236`) via `adb install`, then `adb shell am start` hit transient `adb.exe: device offline` and was cleaned up.
- **Bounded Resume Check (Step 4):** After `adb kill-server` / `adb start-server`, `adb devices` showed no attached emulator (`EMULATOR_UNAVAILABLE`), so retries were stopped cleanly as requested.
- **Distinction:** Even when ADB runs `adb install -r`, that only tests **package-over-package APK replacement via ADB**, **not** the full live **in-app R2 signed URL download (`SadifyUpdatesPlugin.download`) + `Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES` permission flow + Android system Package Installer confirmation (`ACTION_INSTALL_PACKAGE`)**.

---

## 5. Older APK Compatibility (`v1.0.0`, `v1.0.1`, `v1.0.2`)

- APKs built prior to `v1.0.3` do **not** include `SadifyUpdatesPlugin` or `AppUpdateProvider`. They will not show an automatic update popup regardless of Vercel or Supabase updates.
- **Upgrade path for old users:** Send those users the latest signed APK (`SADify-v1.0.4.apk` or signed `SADify-v1.0.5.apk`) once manually. Installing over `v1.0.0`–`v1.0.2` uses the **same package (`com.sadify.app`) and signing certificate (`e95449...`)**, preserving offline downloads, auth state, playlists, Sound Studio preferences, and favorites without uninstalling. Every release after that will trigger the automatic in-app popup.

---

## 6. Next Steps (Awaiting Your Approval)

1. **Choose target release version to publish first:**
   - **Fastest option (keeps already-signed `SADify-v1.0.4.apk`):** Deploy Migration `017` + Edge Function `app-releases` + GitHub/Vercel `main` first, upload existing `SADify-v1.0.4.apk` + `SADify-v1.0.4.release-proof.json` as `draft`, test privately on your `v1.0.3` device using the **Controlled Preview Tester** dropdown, then click **Publish** globally.
   - **Recommended full fix (includes next-launch `Later` fix + ETA + reconnect recheck on Android too):** First sign `v1.0.5` (`versionCode 6`) privately in PowerShell (`.\scripts\sign_android_release.ps1 -VersionName 1.0.5` & `.\scripts\new_sadify_release_proof.ps1`), then run the same controlled preview test on your `v1.0.3` phone -> auto-updates to `v1.0.5`, then publish globally.
2. **Physical Device Controlled E2E Checklist:**
   1. Confirm `SADify v1.0.3` (`versionCode 4`) is installed and logged in as your approved test account (with favorites/downloads/Equalizer preset saved).
   2. Upload draft release + set **Controlled Preview Tester** to your test account (do NOT publish yet).
   3. Force-close & freshly launch `v1.0.3`: verify **Update Available** pops up automatically without opening Profile/Settings.
   4. Tap **Later** (verify no popup repeats during session), force-close and relaunch (in `v1.0.5+` verify it re-prompts; note `v1.0.3` uses 24h `localStorage` until updated).
   5. Tap **Update Now**, test **Cancel** and **Retry**, observe progress `%` / MB / speed, grant "Allow from this source" if prompted, confirm Android system installer -> **Open**.
   6. Verify installed version shows updated release (`1.0.4` / `1.0.5`), `SADify Playlists` (including your 44-song playlist) loads and plays, saved user data/downloads remain intact, and relaunching no longer shows the update popup.
   7. Only after physical device verification passes, click **Publish** in Admin Dashboard -> **App Updates**.

---

## 7. Blockers / Untested Live Items

- **Requires your explicit approval:** Production SQL execution (`017_controlled_release_preview.sql`), `app-releases` Edge Function deployment, GitHub push (`main`), Vercel deployment, and uploading/publishing the release in production.
- **Untested live on physical Android hardware:** End-to-end R2 presigned APK download inside `SadifyUpdatesPlugin`, Android OS "Allow from this source" + Package Installer confirmation dialog, live `v1.0.3 -> v1.0.4/v1.0.5` automatic popup on cold start, offline/background resume check against live Supabase, and verifying post-update playback of the live 44-song production SADify playlist on phone hardware.
