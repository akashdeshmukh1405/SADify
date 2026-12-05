# SADify Phase 10 — Multi-User & Real-Device QA Verification Matrix

**App:** SADify (`com.sadify.app` v1.0.0)  
**Target Group:** Up to 100 Approved Members (Akash Deshmukh [Admin] + Approved Group Devices)  
**Pre-flight Script:** `node scripts/verify_security_and_limits.mjs`

---

## Test Device Roster

| Device ID | Member | Role | Android Version / OEM | Battery Optimization | Sign-Off |
| :--- | :--- | :--- | :--- | :--- | :--- |
| DEV-01 | Akash Deshmukh | Admin | | Unrestricted | [ ] |
| DEV-02 | Approved Member A | User | | Unrestricted | [ ] |
| DEV-03 | Approved Member B | User | | Unrestricted | [ ] |
| DEV-04..100 | Approved Group Members | User | | Unrestricted | [ ] |

---

## 1. Access Control & Governance

| ID | Test Case | Expected Result | Devices | Status | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| AC-01 | Public registration & approval queue | Register tab submits `status = 'pending'`; pending user is blocked on login until Akash clicks **Accept** in `AdminDashboard` | DEV-01, DEV-02 | [ ] PASS / FAIL | |
| AC-02 | Email ID or Mobile Number login | Approved member & Admin can sign in via either Email ID or 10-digit Mobile Number (`lookup_email_by_identifier`) | DEV-01, DEV-02 | [ ] PASS / FAIL | |
| AC-03 | 100-User approved hard cap | `AdminDashboard` disables **Accept** at `100 / 100`; DB trigger `enforce_max_100_users` rejects 101st approved row | DEV-01 | [ ] PASS / FAIL | |
| AC-04 | Non-admin UI & RLS restriction | Approved members do not see Admin tab; `songs` write & `get-upload-url` / `manage-users` return `403` | DEV-02, DEV-03 | [ ] PASS / FAIL | |
| AC-05 | Deactivated user mid-session kickout | Toggling `Suspended` on DEV-01 forces immediate sign-out on DEV-02 on next API/stream/foreground resume | DEV-01, DEV-02 | [ ] PASS / FAIL | |

---

## 2. Library, Catalogue & Storage Quota

| ID | Test Case | Expected Result | Devices | Status | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| LS-01 | 5,000-song pagination & search | `AllSongsScreen` loads batches smoothly; `AdminDashboard` paginates & filters by genre/query | DEV-01, DEV-02 | [ ] PASS / FAIL | |
| LS-02 | Duplicate SHA-256 rejection | Re-uploading existing MP3 flags `Duplicate Skipped` locally and `409 Conflict` from `get-upload-url` | DEV-01 | [ ] PASS / FAIL | |
| LS-03 | 80% storage warning banner | `StorageMeter` displays amber warning alert at `>= 80%` (`>= 7.84 GB`) | DEV-01 | [ ] PASS / FAIL | |
| LS-04 | 100% storage upload lock | Upload button disabled at `9.80 GB` / `5,000` songs; DB trigger `enforce_storage_limits` blocks overflow | DEV-01 | [ ] PASS / FAIL | |
| LS-05 | Song edit & R2 deletion cleanup | Editing metadata updates `public.songs`; deleting removes DB row, purges R2 audio/cover via `delete-r2-objects`, and updates meter | DEV-01 | [ ] PASS / FAIL | |

---

## 3. Background & Hardware Audio (Media3 + MediaSession)

| ID | Test Case | Expected Result | Devices | Status | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| BH-01 | OEM battery optimization whitelist | Profile → **Fix Background Playback** opens Android settings; returning shows `Unrestricted Active` green badge | All OEMs | [ ] PASS / FAIL | |
| BH-02 | Screen-locked continuous playback | Streaming R2 track with display off runs continuously for 15+ minutes (`WAKE_MODE_NETWORK`) | DEV-01, DEV-02, DEV-03 | [ ] PASS / FAIL | |
| BH-03 | App switching (WhatsApp / IG / YT) | Playback continues when switching apps; WhatsApp voice note / YouTube video ducks/pauses cleanly (`handleAudioFocus`) | DEV-02, DEV-03 | [ ] PASS / FAIL | |
| BH-04 | Lock-screen media card controls | Shows title, artist, album art, Play/Pause, Next, Previous, and seek bar; UI syncs on return (`appStateChange`) | DEV-01, DEV-02 | [ ] PASS / FAIL | |
| BH-05 | Notification shade controls | Tapping notification opens `MainActivity`; swiping app away while paused stops `PlaybackService` cleanly | DEV-02 | [ ] PASS / FAIL | |
| BH-06 | Bluetooth & wired headset controls | Play/Pause/Next hardware buttons work; disconnecting Bluetooth or unplugging wired earphones pauses immediately (`setHandleAudioBecomingNoisy`) | DEV-01, DEV-03 | [ ] PASS / FAIL | |
| BH-07 | HTTP Range scrubbing | Seeking forward/backward in `FullPlayerModal` and lock screen resolves instant `206 Partial Content` jumps | DEV-02 | [ ] PASS / FAIL | |
| BH-08 | Airplane-mode drop & reconnect | Dropping network shows `"Offline or unstable connection — tap to retry"` banner without crashing; tapping **Retry** online resumes playback | DEV-02 | [ ] PASS / FAIL | |

---

## 4. Concurrent Multi-User Playback & Data Isolation

| ID | Test Case | Expected Result | Devices | Status | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| CM-01 | Simultaneous independent streaming | Akash, Member A, and Member B stream different R2 tracks concurrently with independent queues & seek positions | DEV-01, DEV-02, DEV-03 | [ ] PASS / FAIL | |
| CM-02 | Isolated favorites & playlists | Favorites, personal playlists, and 10s-debounced `recently_played` remain strictly scoped per `auth.uid()` | DEV-01, DEV-02, DEV-03 | [ ] PASS / FAIL | |
| CM-03 | System Health Check diagnostics | `AdminDashboard` → **Run System Health Check** reports green status for Auth/RLS, Slots, Storage, Edge Functions & `Native Media3 Active` | DEV-01 | [ ] PASS / FAIL | |

---

## Release Sign-Off
- **QA Lead / Admin:** Akash — Date: `____-__-__` — Decision: `[ ] APPROVED FOR GROUP ROLLOUT`
