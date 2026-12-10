# SADify — Future Update, Migration & Recovery Guide

## 1. Future APK Release & Automatic Update Procedure (`v1.0.8+`)

Because `v1.0.6+` and `v1.0.7` include the corrected `SadifyUpdatesPlugin.java` (`readPositiveWholeLong` supporting `Integer`/`Long` in `download()` and `install()`), users on `v1.0.6` or `v1.0.7` will receive higher versions automatically in-app.

### Build & Sign Steps
1. **Bump version in `D:\Sadify\android\app\build.gradle`:**
   - Increment `versionCode` by at least `+1` (must exceed the highest published `version_code`, `8` for live `v1.0.7`).
   - Increment `versionName` (`"1.0.8"`, etc., format `X.Y.Z`).
2. **Run verification & build:**
   ```powershell
   cd D:\Sadify
   npx tsc --noEmit
   npm run build
   npx cap sync android
   D:\Sadify\android\gradlew.bat -p D:\Sadify\android :app:testDebugUnitTest assembleRelease --no-daemon
   ```
3. **Sign using the original keystore (`%USERPROFILE%\SADify-signing\sadify-release.p12` — NEVER regenerate):**
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File "D:\Sadify\scripts\sign_android_release.ps1" -VersionName "1.0.8"
   powershell -NoProfile -ExecutionPolicy Bypass -File "D:\Sadify\scripts\new_sadify_release_proof.ps1" -Apk "D:\Sadify\SADify-v1.0.8.apk" -Output "D:\Sadify\SADify-v1.0.8.release-proof.json"
   node --experimental-vm-modules D:\Sadify\scripts\test_app_releases.cjs D:\Sadify\SADify-v1.0.8.apk D:\Sadify\SADify-v1.0.8.release-proof.json
   ```
4. **Stage Private Preview First (Recommended):**
   - Open `https://sadify.vercel.app/` -> **Admin -> App Updates** -> upload the new APK + `.release-proof.json` -> click **Save draft**.
   - Select your test account in **Controlled preview tester** -> **Save preview tester**.
   - Open SADify on your physical Android phone -> verify the automatic popup, `Update Now`, progress, Android installer confirmation, and app launch.
5. **Publish Globally:**
   - Leave **Require this update while online** unchecked unless a security fix is mandatory.
   - Click **Publish** on the tested draft (automatically clears `preview_user_id` and makes the release available to approved active users).
   - Once verified, optionally clean up superseded unpublished drafts using **Clean up APK**.

> **Note:** On Android, users must grant "Install unknown apps" permission once for SADify (`REQUEST_INSTALL_PACKAGES`) and tap **Update** on Android's system package installer confirmation dialog. Silent background installation is not permitted on standard non-root Android devices.

---

## 2. Web & Edge Function Updates Without an APK Release

- **UI / Theme / Bug Fixes for Web (`https://sadify.vercel.app`):** Push changes to `main` (`github.com/akashdeshmukh1405/SADify.git`); Vercel auto-deploys from `main`.
- **Supabase Edge Functions:** Deploy individually only if modified (`supabase functions deploy <slug> --project-ref evqpgfsuzwmdkfkgjzhp`).
- **Dynamic Theme & Trending Updates:** Controlled dynamically from PostgreSQL (`app_settings`, `trending_songs`) without requiring a new APK release.

---

## 3. Database Backup & Recovery Procedure (`D:\SADify_Backup`)

**Always create and verify a fresh backup before any schema migration:**

1. **Create Backup (interactive hidden DB password prompt):**
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File "D:\SADify_Backup\run_sadify_backup.ps1"
   ```
2. **Verify Backup Integrity Locally (PostgreSQL 17):**
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File "D:\SADify_Backup\verify_backup_locally.ps1" -BackupDir "D:\SADify_Backup\sadify_prod_backup_<timestamp>"
   ```
   Confirm `PASS: SHA-256 checksums for 8 files` and `PASS: local restore verification completed.`
3. **Test New SQL Migrations Locally First:**
   - Restore the verified backup into a disposable local PostgreSQL 17 cluster, apply the new migration twice to confirm idempotency, and run RLS/functional checks before touching `evqpgfsuzwmdkfkgjzhp`.
4. **Apply Migration to Production:**
   ```powershell
   supabase db query --remote=evqpgfsuzwmdkfkgjzhp --yes -f supabase/migrations/<next_migration>.sql
   ```
5. **Disaster Recovery:** Use the verified `sadify_public_full.dump` (via `pg_restore`) or `sadify_public_full.sql` and `sadify_auth_data.sql` from `D:\SADify_Backup\sadify_prod_backup_<timestamp>` after verifying `SHA256SUMS.txt`. Never modify or delete `D:\SADify_Backup` scripts or `%USERPROFILE%\SADify-signing\sadify-release.p12`.
