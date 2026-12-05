# SADify Pre-Release QA & Real-Device Testing Checklist

Run the automated security verification script (`node scripts/verify_security_and_limits.mjs`) and complete every physical-device test below before distributing the Android APK to your 15-member group.

---

## 1. Access Control, Limits & Admin Governance
- [ ] **Public Registration + Pending Approval:** Submitting the **Register** form creates a `pending` row; attempting to log in before approval shows *"Your registration is pending Admin approval from Akash."*
- [ ] **Email ID or Mobile Number Login:** Approved users and Akash (`deshmukhakash137@gmail.com` or `7498538728`) can sign in using either Email ID or 10-digit Mobile Number.
- [ ] **100-User Approved Cap:** Verify `AdminDashboard` displays `X / 100 Approved Members`, disables **Accept** at `100`, and `enforce_max_100_users` rejects a 101st approved user at the database layer.
- [ ] **Deactivated User Mid-Session Kickout:** While Member A is signed in on Phone B, Akash clicks **Suspended** (`is_active = false`) in `AdminDashboard` on Phone A. Verify Phone B immediately signs Member A out on their next API/stream action or foreground resume with *"Access suspended or unauthorized. Contact Akash."*
- [ ] **Admin-Only Upload & Catalogue Edits:** Signed in as a `user`, verify the `Admin` bottom tab is hidden, direct navigation to `AdminDashboard`/`UploadSongsScreen` redirects to `HomeDashboard`, and `get-upload-url` / `manage-users` / `delete-r2-objects` return `403 Forbidden`.
- [ ] **5,000-Song Pagination & Search:** Confirm `AllSongsScreen` loads batches up to `5,000` rows, `AdminDashboard` paginates (`Prev` / `Next`) and filters by genre/search cleanly.
- [ ] **80% Storage Warning & 100% Upload Lock:** Verify `StorageMeter` shows the amber warning banner at `>= 80%` (`7.84 GB`) and disables uploads at `100%` (`9.80 GB` or `5,000` songs), backed by the `enforce_storage_limits` trigger.
- [ ] **Duplicate SHA-256 Prevention:** Re-selecting an already-uploaded MP3 flags `Duplicate Skipped` in `BulkUploader` and returns `409 Conflict` from `get-upload-url`.

---

## 2. Multi-Device Independent Playback & Library Isolation
- [ ] **Simultaneous Independent Playback (2+ Phones):** Play Track A on Akash's phone and Track B on Member A's phone simultaneously from private R2 presigned URLs without interference.
- [ ] **Per-User Library Isolation:** Confirm each member's Favorites, Playlists, and Recently Played history remain isolated from other accounts.
- [ ] **10-Second Play History Debounce:** Skipping rapidly (< 10 seconds) does **not** record a track in `recently_played`; listening continuously for >= 10 seconds records it and surfaces it in the latest 10 on `HomeDashboard`.

---

## 3. Native Android Media3 Background & Hardware Controls
- [ ] **Screen-Off Playback:** Start streaming an R2 track, press the Android power button to lock the screen, and confirm audio plays uninterrupted for 10+ minutes (`WAKE_MODE_NETWORK` + Foreground Service).
- [ ] **WhatsApp / Instagram Background Switching:** Background SADify into WhatsApp, Instagram, and Chrome; verify audio continues playing cleanly. Return to SADify and confirm `MiniPlayer` / `FullPlayerModal` syncs immediately with native state.
- [ ] **Audio Focus Duck/Pause:** Play a WhatsApp voice note or receive a phone call while streaming; verify SADify pauses/ducks cleanly (`handleAudioFocus = true`).
- [ ] **Wired / Bluetooth Disconnect (`ACTION_AUDIO_BECOMING_NOISY`):** Unplug wired earphones or power off Bluetooth earbuds; verify playback pauses immediately instead of blasting through the phone speaker.
- [ ] **Lock-Screen Media Controls:** Verify song title, artist, album artwork, Play/Pause, Next, Previous, and seek bar render on the Android lock screen and respond accurately.
- [ ] **Notification Shade Controls:** Verify tapping the persistent Media3 notification card returns directly to SADify `MainActivity`, and swiping the app away while **paused** dismisses the notification cleanly (`onTaskRemoved`).
- [ ] **Bluetooth Headset / Car Controls:** Test Play/Pause and Next/Previous hardware buttons on Bluetooth headphones or car stereo.
- [ ] **HTTP Range Seeking:** Scrub forward and backward along the seek bar in `FullPlayerModal` and on the Android lock screen; confirm instant `206 Partial Content` seeking without restarting the track.

---

## 4. Network Resilience & Keep-Alive
- [ ] **Airplane Mode / Network Drop Interruption:** Enable Airplane Mode mid-stream (after buffered window expires); verify the app does **not** crash and instead shows the non-blocking `"Offline or unstable connection — tap to retry"` banner with a working **Retry** button once connectivity returns.
- [ ] **In-App System Health Check:** Open `AdminDashboard` → **Run System Health Check** and confirm green status for Supabase Auth/RLS, user slots, storage meter, Edge Functions, and `Native Media3 Active` on Android.
- [ ] **Supabase Keep-Alive Workflow:** Verify `.github/workflows/keepalive.yml` has `SUPABASE_URL` and `SUPABASE_ANON_KEY` configured in GitHub Actions Secrets and succeeds via manual `workflow_dispatch`.
