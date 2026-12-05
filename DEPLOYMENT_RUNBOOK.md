# SADify Production Deployment & Rollout Runbook

Single-page operational guide for **Akash (Admin)** to deploy, distribute, and maintain **SADify** (`com.sadify.app`) for up to 100 approved members.

---

## 1. Pre-Flight Environment Checklist
- **Supabase Project (`SUPABASE_SETUP.md`):**
  - [ ] Public signups are **enabled** under **Authentication → Sign In / Providers** and **Confirm email** is turned **OFF** (no Email OTP or SMTP required).
  - [ ] All nine SQL migrations (`001_initial_schema.sql` through `009_remove_otp_and_temp_password.sql`) executed in order; RLS verified enabled on all tables (`users`, `storage_config`, `songs`, `playlists`, `playlist_songs`, `favorites`, `recently_played`, `song_requests`, `user_activity_summary`, `user_activity_daily`, `user_activity_sessions`, `user_activity_batches`, `song_play_stats`).
  - [ ] Akash's sole Admin account (`deshmukhakash137@gmail.com` / `7498538728`) bootstrapped with `role = 'admin'`, `status = 'approved'`, `is_active = TRUE`, and strong private password.
  - [ ] Edge Function `manage-users` deployed (includes `reset_password` temporary flag & `complete_mandatory_password_change`).
- **Cloudflare R2 (`R2_SETUP.md`):**
  - [ ] Private bucket `sadify-media` created with **Public Access disabled**.
  - [ ] CORS policy configured for `http://localhost`, `https://localhost`, `http://localhost:5173`, `capacitor://localhost`, and your deployed Vercel domain (`GET`, `PUT`, `HEAD`; `ExposeHeaders: ["ETag", "Content-Length", "Content-Range"]`).
  - [ ] Edge Function secrets set (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`).
  - [ ] Edge Functions `get-upload-url`, `get-stream-url`, and `delete-r2-objects` deployed.
- **Verification & Keep-Alive:**
  - [ ] Automated security check passes: `node scripts/verify_security_and_limits.mjs`.
  - [ ] GitHub Actions secrets (`SUPABASE_URL`, `SUPABASE_ANON_KEY`) added so `.github/workflows/keepalive.yml` pings REST every 5 days.

---

## 2. Building & Distributing `SADify-v1.0.0.apk`
1. Build and sync (`BUILD_APK.md`):
   ```bash
   npm run build
   npx cap sync android
   cd android && ./gradlew assembleRelease
   ```
2. Rename `android/app/build/outputs/apk/release/app-release.apk` → `SADify-v1.0.0.apk` and verify with `apksigner verify --print-certs SADify-v1.0.0.apk`.
3. Share `SADify-v1.0.0.apk` privately with your group. Each member opens the **Register** tab to submit their Full Name, Email ID, 10-digit Mobile Number, and Password, then Akash clicks **Accept** in **Admin Dashboard → Pending Approval Requests**.
4. **Member First-Launch Instructions:**
   - Tap the downloaded `.apk` and allow **Install unknown apps** for their browser/Files app when prompted by Android.
   - Open SADify, grant Notification permission (Android 13+ lock-screen media card), and open **Profile → Fix Background Playback / Allow Unrestricted Battery** to set battery optimization to **Unrestricted**.

---

## 3. Routine Maintenance & Operations
- **Monitor Storage Quota (9.80 GB / 5,000 Songs):**
  - Check **Admin Dashboard → R2 Storage Quota** regularly. An amber warning appears at `>= 80%` (`7.84 GB`); uploads lock automatically at `100%`.
  - To free space, delete tracks from **Admin Dashboard → Manage Catalogue** (deletes both the `public.songs` row and the R2 audio/cover objects via `delete-r2-objects`).
- **Member Access Control (100 Approved Slot Limit):**
  - Approve or decline new sign-ups under **Admin Dashboard → Pending Approval Requests** (**Accept** / **Reject**).
  - Suspend a member anytime via **Admin Dashboard → Approved Members → Active/Suspended** (kicks active sessions out automatically).
  - Issue temporary passwords for forgotten logins via the **Key** icon next to any member (`manage-users` `reset_password`), forcing a permanent password change on their next login.
- **Key & Secret Rotation:**
  - **R2 API Keys:** Generate a new Object Read & Write token in Cloudflare R2, update via `npx supabase secrets set R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=...`, then revoke the old token. Presigned URLs expire automatically (`2h` audio, `6h` covers, `15m` upload).
  - **Supabase Anon Key / Service Role Key:** Rotate in **Supabase → Project Settings → API**; update `.env` and rebuild the APK if `VITE_SUPABASE_ANON_KEY` changes.
- **Health Check:** Run **Admin Dashboard → Run System Health Check** after any backend or secret update.
