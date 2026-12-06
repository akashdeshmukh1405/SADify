# SADify Pre-Deployment Test & Audit Report

**Audit Date:** 2026-12-05  
**Scope:** End-to-end pre-deployment audit, bug fixing, and verification across offline Web/PWA functionality, background playback architecture, Sound Studio DSP, authentication, Admin Dashboard analytics, music player features, storage/performance, security hygiene, cross-browser behavior, and build readiness.

> [!IMPORTANT]
> **Reporting Policy:** Every result below reflects only checks actually executed or code directly inspected in this workspace. Hardware-only tests (physical Android APK installation, physical lock-screen/Bluetooth/call interruptions, iOS Safari PWA) and live 5,000-song / 10 GB load runs were **not** available in this Windows/browser environment and are explicitly marked **`NOT TESTED`**.

---

## Executive Summary & Verdict

| Domain | Status | Summary |
| :--- | :--- | :--- |
| **1. Offline Web / PWA Functionality** | **PASS (Web/PWA E2E)** | Service Worker (`public/sw.js` -> `dist/sw.js`), 7-day bounded offline auth cache, IndexedDB binary persistence, offline UI indicator banner, offline playback & playlist playback, reload while offline (`0` R2/catalogue calls), and auto-reconnect sync all passed in Headless Chrome & Microsoft Edge. |
| **2. Background Playback** | **PARTIAL (Code Verified / Hardware `NOT TESTED`)** | Android Media3 `PlaybackService.kt` (`MediaSessionService`, `WAKE_MODE_NETWORK`, `setAudioAttributes(..., true)`, `setHandleAudioBecomingNoisy(true)`, `onTaskRemoved` flush) verified by code inspection. Physical lock-screen/call/Bluetooth hardware tests `NOT TESTED`. |
| **3. Sound Studio, Vibe Modes & Lo-Fi** | **PASS (Web DSP E2E)** | Bottom mini-player `Equalizer` button, real-time processing without restarting playback, `Lo-Fi Classic` speed/DSP activation, `Reset to Default`, and `0` network calls while offline verified in E2E. Android `SadifySoundStudioProcessor.kt` DSP `NOT TESTED` on hardware. |
| **4. Authentication & User Management** | **PASS (Mocked E2E) / RLS `PARTIAL`** | Generic non-enumerating Forgot Password notice, Email/Mobile + Password login, `>7-day` offline auth cache rejection verified in E2E. Unauthenticated Supabase access blocked (`HTTP 401` on `get-stream-url`, zero rows leaked). Authenticated live RLS Tests 2–5 skipped (test credentials not set in `.env`). Note: user cap is **100 approved users** (`003_100_users_and_otp.sql`), not 15. |
| **5. Admin Dashboard & Analytics** | **PASS (Mocked E2E)** | Live User Analytics (`Online/Listening`, `Offline Listening`, `Combined Lifetime Listening`, `Total App Usage`), Pending Approvals, Song Requests, R2 Storage Quota (`9.8 GB` / `5,000` songs), Password Reset Requests, and offline-queued analytics replay (`p_is_offline_sync: true`) verified. |
| **6. Music Player & Add to Playlist** | **PASS (Web Player E2E)** | Play, pause, resume, seek slider, skip next, repeat cycle (`off` -> `all`), MiniPlayer / Expanded Now Playing / Three-dot `"Add to Playlist"` modal, multi-playlist selection, inline playlist creation, duplicate prevention, song reordering, toast feedback, offline playlist sync (`14/14` Admin + Member E2E), Favorites/Downloads/Search navigation verified. |
| **7. Storage & Performance (10 GB / 5,000 Songs)** | **PARTIAL (Architecture Verified / Scale `NOT TESTED`)** | Client-side SHA-256 deduplication, server-paginated `fetchAdminCataloguePage`, batched cover signing, and `MAX_SONGS_LIMIT = 5000` / `9.8 GB` quota guards verified in code. Live 5,000-song / 10 GB stress benchmark `NOT TESTED`. |
| **8. Security Audit** | **PASS (Static & Anon Live) / Auth RLS `NOT TESTED`** | Static secret scan across `src/`, `supabase/functions/`, `.github/` found zero hardcoded secret keys. Staged `supabase/.temp/` files were unstaged (`git reset HEAD -- supabase/.temp`). `verify_security_and_limits.mjs` Test 1 passed (`HTTP 401`, no table leaks). |
| **9. Cross-Platform Compatibility** | **PASS (Chrome & Edge) / Mobile Hardware `NOT TESTED`** | Verified in Headless Google Chrome (`1440x900` & `375x812`) and Microsoft Edge (`375x812`): SW activation, offline reload, zero horizontal overflow, zero uncaught console/page errors. Android & iOS physical hardware `NOT TESTED`. |
| **10. Production Build & Lint Readiness** | **PARTIAL (`tsc`, `vite build`, `cap sync` PASS / `oxlint` & Gradle `NOT COMPLETED`)** | `tsc --noEmit -p tsconfig.app.json`, `tsc --noEmit -p tsconfig.node.json`, `npm run build` (`tsc -b && vite build`), and `npx cap sync android` exited `0`. `oxlint` hung on directory traversal in this Windows shell sandbox (`--threads=1 src/main.tsx` exited `0` in `11ms`). Android SDK / release keystore absent on host. |

### Final Deployment Verdict

**`NOT READY FOR DEPLOYMENT`** *(for simultaneous Production Web + Android APK release right now)*

- **Web/PWA Readiness:** All Web/PWA offline, Service Worker, reconnect, Sound Studio, Add to Playlist, and build blockers discovered during this audit are **fixed and verified (`18/18` pre-deployment E2E + `14/14` Add to Playlist Admin & Member E2E passed, `tsc` + `vite build` passed)**. Web deployment to Vercel is viable once you run `npm run lint` in your local terminal and verify authenticated Supabase RLS checks (`Tests 2–5`) with real test credentials.
- **Blocking Reasons Against Immediate Full Release Verdict:**
  1. **Android SDK & Release Keystore Absent on Host:** `ANDROID_HOME`, `android/local.properties`, `android/keystore.properties`, and `adb` were not present on this machine, so Android APK compilation (`./gradlew assembleRelease`) and physical-device hardware playback/storage tests could not be run (`NOT TESTED`).
  2. **Authenticated Live RLS & Edge Function Suite Skipped:** `scripts/verify_security_and_limits.mjs` Tests 2–5 were skipped because `TEST_ADMIN_*` / `TEST_USER_*` environment variables are not configured in `.env`.
  3. **Full-Tree `oxlint` Blocked in Sandbox Shell:** `oxlint` deadlocked when scanning `src/` in this Windows environment and must be run cleanly outside the sandbox before tagging a release.

---

## Bugs Found & Fixed During This Audit

1. **[CRITICAL] Missing Web/PWA Service Worker for Offline App Shell**
   - **Root Cause:** `public/manifest.json` and `index.html` declared PWA metadata, but there was no Service Worker file, no SW registration in `src/main.tsx`, no Vite build asset pre-cache injection, and no `no-cache` header for `/sw.js` in `vercel.json`. Reopening the Web app offline would fail with `ERR_INTERNET_DISCONNECTED`.
   - **Fix Implemented:**
     - Added [public/sw.js](file:///d:/Sadify/public/sw.js) with deterministic shell + hashed build-asset pre-caching, offline navigation fallback to `/index.html`, and strict bypass of cross-origin Supabase/Cloudflare R2 URLs, `/functions/`, `/api/`, and `Range` requests.
     - Updated [vite.config.ts](file:///d:/Sadify/vite.config.ts) (`sadifyServiceWorkerPrecachePlugin`) to stamp `dist/sw.js` automatically with every emitted `/assets/*` file and a content-hash version ID on build.
     - Registered `/sw.js` for non-native web production builds in [src/main.tsx](file:///d:/Sadify/src/main.tsx).
     - Added `Cache-Control: no-cache, no-store, must-revalidate` for `/sw.js` in [vercel.json](file:///d:/Sadify/vercel.json).

2. **[CRITICAL] Unbounded Offline Authentication Cache Window**
   - **Root Cause:** `readCachedApprovedProfile()` in [src/context/AuthContext.tsx](file:///d:/Sadify/src/context/AuthContext.tsx) trusted `sadify_cached_approved_profile_v1` indefinitely with no expiration timestamp, meaning a suspended or deactivated user could keep offline access forever until online revalidation.
   - **Fix Implemented:** Added `cachedAt` timestamp and `OFFLINE_AUTH_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000` (7 days). Stale/missing timestamps clear the cache immediately and require online login.

3. **[HIGH] Online Reconnect Auth Race Condition (`syncInFlightRef`)**
   - **Root Cause:** Found live during Headless Chrome E2E Testing (Test 13): when internet connectivity returned (`online` event), `revalidateCurrentSession` could collide with a non-forced in-flight `syncInFlightRef` promise or offline guard inside `syncProfileForUser`, leaving `isOfflineSession = true` indefinitely and blocking offline listening analytics replay.
   - **Fix Implemented:** Added `{ forceOnline?: boolean }` support and unique `Symbol` promise identity tracking on `syncInFlightRef` in [src/context/AuthContext.tsx](file:///d:/Sadify/src/context/AuthContext.tsx) so `online` revalidation always supersedes stale/offline sync checks cleanly and resets `isOfflineSession` + triggers `activityTracker` queue flush.

4. **[HIGH] Network Requests Triggered While Offline (Sound Preferences & Recently Played)**
   - **Root Cause:** Caught during E2E offline network isolation testing (Tests 7 & 8): `fetchRemoteSoundSettings`, `pushRemoteSoundSettings` in [src/lib/soundStudio.ts](file:///d:/Sadify/src/lib/soundStudio.ts) and `recordRecentlyPlayed` in [src/context/LibraryContext.tsx](file:///d:/Sadify/src/context/LibraryContext.tsx) attempted Supabase REST calls even when `navigator.onLine === false`.
   - **Fix Implemented:** Added explicit `navigator.onLine === false` guards so offline Sound Studio adjustments stay local (`localStorage`) and offline song playback makes zero Supabase/R2 requests.

5. **[HIGH] Missing Global Offline Indicator Banner, Auto-Reconnect Library Sync & Graceful Offline Controls**
   - **Root Cause:** Users had no persistent global offline/reconnect status bar across screens, `LibraryContext` did not automatically re-sync when connectivity returned, and online-only actions (`Request a Song`, `Admin Dashboard` refresh/upload, `UploadSongsScreen`) did not show offline guards.
   - **Fix Implemented:**
     - Created [src/hooks/useNetworkStatus.ts](file:///d:/Sadify/src/hooks/useNetworkStatus.ts) and [src/components/common/NetworkStatusBanner.tsx](file:///d:/Sadify/src/components/common/NetworkStatusBanner.tsx), mounted in [src/components/layout/AppShell.tsx](file:///d:/Sadify/src/components/layout/AppShell.tsx).
     - Added automatic `'online'` event `refreshLibrary()` trigger and `loadOfflineSnapshot()` helper in [src/context/LibraryContext.tsx](file:///d:/Sadify/src/context/LibraryContext.tsx).
     - Added offline banners and disabled states to [src/components/songs/RequestSongBox.tsx](file:///d:/Sadify/src/components/songs/RequestSongBox.tsx), [src/pages/AdminDashboard.tsx](file:///d:/Sadify/src/pages/AdminDashboard.tsx), and [src/pages/UploadSongsScreen.tsx](file:///d:/Sadify/src/pages/UploadSongsScreen.tsx).

6. **[SECURITY / GIT HYGIENE] Temporary Supabase CLI Files Staged in Git Index**
   - **Root Cause:** `git status` showed `supabase/.temp/*` staged despite being listed in `.gitignore`.
   - **Fix Implemented:** Executed `git reset HEAD -- supabase/.temp` so `.gitignore` excludes them cleanly before any future commit.

---

## Detailed Verification Results

### A. Build, TypeScript, Sync & Security Script Results (Post-Final-Edit Run)

| Check | Command | Result | Notes |
| :--- | :--- | :--- | :--- |
| Dependency Security Audit | `npm audit` | **PASS** (`exit 0`) | `found 0 vulnerabilities` |
| TypeScript App Check | `npx tsc --noEmit -p tsconfig.app.json` | **PASS** (`exit 0`) | 0 errors |
| TypeScript Node Check | `npx tsc --noEmit -p tsconfig.node.json` | **PASS** (`exit 0`) | Covers updated [vite.config.ts](file:///d:/Sadify/vite.config.ts) |
| Production Bundle Build | `npm run build` (`tsc -b && vite build`) | **PASS** (`exit 0`, `3.09s`) | Generated `dist/` (`dist/assets/index-BrBQw1kr.js` 434.03 kB) + stamped `dist/sw.js` |
| Capacitor Android Sync | `npx cap sync android` | **PASS** (`exit 0`, `0.239s`) | Synced updated `dist/` & `@capacitor/app@9.0.2` to Android `assets/public` |
| Live Anon Security Audit | `node scripts/verify_security_and_limits.mjs` | **PASS (Test 1) / SKIPPED (Tests 2–5)** | Unauthenticated table reads leaked `0` rows; `get-stream-url` returned `HTTP 401`. Tests 2–5 skipped (no `TEST_*` creds in `.env`) |
| Single-File Lint | `.\node_modules\.bin\oxlint.cmd --threads=1 src/main.tsx` | **PASS** (`11ms`) | `0 warnings, 0 errors` |
| Full-Directory Lint | `npm run lint` / `oxlint src/` | **BLOCKED / NOT COMPLETED** | Hung indefinitely when scanning multi-file `src/` in this Windows shell sandbox |
| Android Debug APK Build | `cd android && .\gradlew.bat assembleDebug` | **NOT COMPLETED / BLOCKED ON HOST** | Wrapper timed out fetching `gradle-9.8.2-all.zip` (`SocketTimeoutException: Read timed out`) and Android SDK (`ANDROID_HOME`) + `adb` are absent on this host |
| Android Release APK Build | `cd android && .\gradlew.bat assembleRelease` | **NOT TESTED** | Android SDK (`ANDROID_HOME`) and `android/keystore.properties` absent on host |

---

### B. Automated Browser E2E Verification (`vite preview` + Real IndexedDB + Real `sw.js` + CDP Offline Emulation)

Ran against production bundle `http://localhost:4173/` (`dist/`) with CDP `Network.emulateNetworkConditions({ offline: true/false })` and CDP `Fetch.enable` intercepting external Supabase & R2 endpoints (same-origin app shell requests un-mocked, served directly by `dist/sw.js` when offline): **18 passed, 0 failed** (re-verified post-final edit).

1. **PWA Service Worker Active & Pre-Cached:** **PASS** — SW activated (`sadify-shell-6726b0b11ffb`), cached 14 shell + hashed bundle URLs including `/index.html`.
2. **Auth — Forgot Password Generic Notice:** **PASS** — Rendered generic confirmation without revealing account existence.
3. **Auth — Online Login & 7-Day Cache Write:** **PASS** — Signed in and stored `sadify_cached_approved_profile_v1` with `cachedAt` timestamp.
4. **Offline Storage & Interrupted Download Cleanup:** **PASS** — Tracks 1 & 2 stored persistently in IndexedDB `sadify_offline_db` (`records` + `blobs`); simulated R2 500 failure on Track 3 displayed `Retry` button with zero corrupt record/blob left in IDB.
5. **Downloads Screen Listing:** **PASS** — Downloaded tracks listed accurately on `DownloadsScreen`.
6. **Offline Indicator Banner:** **PASS** — Rendered `[data-testid="network-status-banner"][data-status="offline"]` immediately on disconnect.
7. **Complete App Reload Offline:** **PASS** — `Page.reload()` under `offline: true` loaded full app shell via Service Worker, restored bounded offline session, displayed tracks & offline banner, and made zero catalogue/R2 requests.
8. **Offline Playback Controls:** **PASS** — Played downloaded WAV blob offline, verified `Equalizer` button precedes `Queue & Player`, sought (`>= 5s`), paused, resumed, toggled `Repeat mode: off` -> `all`, skipped to next track, and recorded `0` external requests.
9. **Offline Playlist Playback:** **PASS** — `Offline Chill Mix` showed `2/2 offline` and started playback with `0` external requests.
10. **Sound Studio & Advanced Lo-Fi Offline:** **PASS** — Switched to `Lo-Fi` tab while track kept playing, applied `Lo-Fi Classic` (`playbackRate = 0.95`), clicked `Reset to Default` (`playbackRate = 1.0`), `0` external requests.
11. **Graceful Offline Disable Guards:** **PASS** — Song Request form disabled submit with `"Reconnect to Request Song"`.
12. **Security — >7-Day Offline Cache Rejection:** **PASS** — Backdating `cachedAt` by 8 days blocked offline reload cleanly back to `LoginScreen`.
13. **Auto-Reconnect & Offline Listening Analytics Sync:** **PASS** — Re-enabling network cleared offline session, displayed `"Back online — library, account verification, and listening analytics synced."`, replayed queued offline listening batch (`p_is_offline_sync: true`, `p_offline_listening_delta_seconds: 30`, original `p_activity_date`), and drained `sadify_offline_activity_queue_v1_<userId>` to `0`.
14. **Admin Dashboard Analytics & Resets:** **PASS** — Rendered `Live User Analytics`, `Offline Listening`, `Pending Approval` (`1`), and `Password Reset Requests` sections cleanly.
15. **Delete Download Cleanup:** **PASS** — Two-tap remove deleted Track 1 metadata and binary blob from IndexedDB (`blobCount` `2` -> `1`).
16. **Chrome Responsive Mobile (`375x812`):** **PASS** — `scrollWidth <= innerWidth` (`true`).
17. **Chrome Runtime Errors:** **PASS** — `consoleErrors=0`, `pageErrors=0`.
18. **Microsoft Edge Cross-Browser Check:** **PASS** — SW activated, `375x812` zero overflow, offline `Page.reload()` rendered app shell cleanly.

> **Important E2E Caveat:** Tests 2–15 mocked external Supabase (`*.supabase.co`) and Cloudflare R2 (`mock-r2.sadify.test`) responses at the browser network boundary via CDP `Fetch.enable` so production data remained untouched; same-origin PWA Service Worker caching, IndexedDB storage, Web Audio DSP, UI state transitions, and offline blocking ran against real built production code.

---

### B2. "Add to Playlist" & Offline Playlist Synchronization Verification (Admin + Normal User)

Ran against built production bundle `http://localhost:4173/` (`dist/`) for both **Admin** and **Normal User** accounts with stateful owner-isolated RLS simulation via CDP `Fetch.enable` and real browser offline/reconnect transitions: **14 passed, 0 failed** (`8` Admin checks + `6` Member checks).

- **Implementation Files Added / Updated:**
  - [src/lib/playlistOfflineQueue.ts](file:///d:/Sadify/src/lib/playlistOfflineQueue.ts) — Persistent per-user offline playlist snapshot & mutation queue (`create`, `rename`, `delete`, `addSongs`, `removeSong`, `reorder`) with `flushInFlightByUser` singleton lock preventing duplicate playlist creation on reconnect.
  - [src/lib/database.ts](file:///d:/Sadify/src/lib/database.ts) — Added `reorderPlaylistSongsInDb` and owner-scoped `userId` filtering on playlist mutations using existing `playlists` / `playlist_songs` tables.
  - [src/context/LibraryContext.tsx](file:///d:/Sadify/src/context/LibraryContext.tsx) — Wired `reorderPlaylistSongs`, `addSongToPlaylists`, `pendingPlaylistSyncCount`, `playlistsRef` stale-closure guard, and pre-fetch `flushOfflinePlaylistOps` sync in `refreshLibrary()`.
  - [src/context/PlaylistModalContext.tsx](file:///d:/Sadify/src/context/PlaylistModalContext.tsx) & [src/components/playlists/AddToPlaylistModal.tsx](file:///d:/Sadify/src/components/playlists/AddToPlaylistModal.tsx) — Shared multi-select playlist modal, inline `"Create New Playlist & Add Song"` flow, duplicate `"Added"` badge/lock, owner-only filtering, offline mode sync banner, and global emerald toast (`[data-testid="playlist-toast"]`).
  - [src/components/layout/MiniPlayer.tsx](file:///d:/Sadify/src/components/layout/MiniPlayer.tsx), [src/components/player/FullPlayerModal.tsx](file:///d:/Sadify/src/components/player/FullPlayerModal.tsx), [src/components/common/SongRow.tsx](file:///d:/Sadify/src/components/common/SongRow.tsx), [src/pages/PlaylistsScreen.tsx](file:///d:/Sadify/src/pages/PlaylistsScreen.tsx), and [src/App.tsx](file:///d:/Sadify/src/App.tsx) — Added bottom player, expanded player, and three-dot menu `"Add to Playlist"` triggers plus playlist song drag-and-drop & up/down reorder controls without interrupting audio playback.

- **Verified Cases (Both Admin & Normal User Accounts):**
  1. **MiniPlayer `"Add to playlist"` trigger (`PASS` — Admin & Member):** Opened modal while playback continued, listed only owned playlists (hid cross-user private playlist), showed `"Added"` badge for existing song membership.
  2. **Create Playlist in Modal & Immediate Add (`PASS` — Admin & Member):** Created playlist inline, immediately added current track, showed success toast, audio kept playing.
  3. **Expanded Now Playing `"Add to Playlist"` & Multi-Select (`PASS` — Admin & Member):** Selected 2 playlists simultaneously, added song with toast, confirmed **no automatic download** into IndexedDB and `0` R2 upload calls (`uploadCalls: 0`).
  4. **Three-Dot Menu & Duplicate Prevention (`PASS` — Admin & Member):** SongRow three-dot menu opened shared modal; playlists already containing the song remained disabled with `"Added"`.
  5. **Playlist Management — Reorder, Remove, Rename, Delete (`PASS` — Admin & Member):** Reordered Track 2 to position 1 via Move Up control, removed track, renamed playlist, deleted playlist.
  6. **Offline Playlist Creation, Reload Persistence & Downloaded Playback (`PASS` — Admin):** Created `"Offline Vault Mix"` + added downloaded song while `offline: true`, reloaded completely offline (`Page.reload()`), confirmed persistence + pending-sync badge, and played downloaded song offline with `0` R2/stream calls.
  7. **Auto-Sync Without Duplicates on Reconnect (`PASS` — Admin):** Re-enabled internet; `flushOfflinePlaylistOps` replayed queued `createPlaylist` + `upsertPlaylistSongs` exactly once (`remainingOps: 0`, `Offline Vault Mix` synced cleanly).
  8. **Responsive `375x812` & Runtime Errors (`PASS` — Admin & Member):** Zero horizontal overflow and zero uncaught console/page errors.

---

### B3. Native Android Download Architecture & Batch UI Verification (`4/4` Simulated Bridge + Web CORS Guard)

Ran against `http://localhost:4173/` (`dist/`) after upgrading the native Android offline engine (`SadifyOfflineDatabase.kt`, `SadifyDownloadService.kt`, `SadifyAudioPlugin.kt`, `AndroidManifest.xml`, `offlineStorage.ts`, `DownloadContext.tsx`, `nativeAudioBridge.ts`, `DownloadsScreen.tsx`, `AllSongsScreen.tsx`, `R2_SETUP.md`):

1. **Browser R2 CORS Failure Guard (`PASS`):** Simulated missing `Access-Control-Allow-Origin` on Cloudflare R2; confirmed browser surfaces explicit CORS/R2 diagnostic error and stores `0` records/blobs in IndexedDB (synthetic sine-wave fallback removed from production).
2. **AllSongs Multi-Select Batch Download + DownloadsScreen Queue & Retry (`PASS`):** Clicked `Select`, picked 3 tracks, triggered `Download Selected (3)`, verified Downloads Queue panel, simulated server error on Track 3, clicked `Retry`, and confirmed clean completion.
3. **Simulated Native Android SQLite + Foreground Service Bridge (`PASS`):** Mocked `window.androidBridge` + `Capacitor.PluginHeaders` (`SadifyAudio`); confirmed `Private Android App Storage` banner, `0` IndexedDB rows, `null` legacy `sadify_offline_tracks_v2` `localStorage` entry, and automatic `get-stream-url` refresh retry (`song2AutoRefreshRetries: 2`) on `needsUrlRefresh: true`.
4. **Simulated Native Android Offline Reload, `file://` Playback & Sound Studio Native DSP (`PASS`):** Reloaded under simulated Airplane Mode (`navigator.onLine === false` + external HTTPS blocked), started offline track via `SadifyAudio.loadAndPlay` (`file:///data/user/0/com.sadify.app/files/sadify_offline/...`), pushed `Lo-Fi Chill` config via `SadifyAudio.setSoundStudioConfig`, and recorded `0` `get-stream-url` or non-auth external calls.

---

### B4. Root Cause of Mobile Browser Download Failure (`https://sadify.vercel.app`) & Native Android System Architecture

1. **Mobile Browser Download Failure Root Cause:**
   - [R2_SETUP.md](file:///d:/Sadify/R2_SETUP.md) omitted `"https://sadify.vercel.app"` from `AllowedOrigins` and omitted `"Range"` / `"Accept-Ranges"` from CORS headers, causing browser `fetch(presignedR2Url)` calls on `https://sadify.vercel.app` to fail immediately with CORS errors (`TypeError: Failed to fetch`), alongside mobile browser IndexedDB/Blob quota eviction limits.
   - Furthermore, [DownloadContext.tsx](file:///d:/Sadify/src/context/DownloadContext.tsx) previously fell back to a synthesized sine-wave WAV URL in production whenever `resolvedUrl` was empty. That fallback is now strictly restricted to `!isSupabaseConfigured && import.meta.env.DEV`.
2. **Native Android Offline Download & Playback Architecture:**
   - **Browser vs. Native Separation:** Browser/PWA builds continue using IndexedDB (`sadify_offline_db`) via [offlineStorage.ts](file:///d:/Sadify/src/lib/offlineStorage.ts); native Android builds (`Capacitor.isNativePlatform()`) route exclusively through `SadifyAudio` Kotlin plugins without touching IndexedDB or `localStorage`.
   - **Persistent SQLite Index ([SadifyOfflineDatabase.kt](file:///d:/Sadify/android/app/src/main/java/com/sadify/app/audio/SadifyOfflineDatabase.kt)):** Stores per-user track metadata, file paths (`filesDir/sadify_offline/<userId>/<songId>.<ext>`), content hash, expected/actual byte sizes, and queue/download status in `sadify_offline_store.db`. Verifies intact non-empty files on load, detects duplicate `song_id` / `file_hash` tracks, and recovers interrupted downloads on service startup.
   - **Background Foreground Service ([SadifyDownloadService.kt](file:///d:/Sadify/android/app/src/main/java/com/sadify/app/audio/SadifyDownloadService.kt)):** Declared in [AndroidManifest.xml](file:///d:/Sadify/android/app/src/main/AndroidManifest.xml) with `FOREGROUND_SERVICE_DATA_SYNC`. Manages a persistent FIFO queue independent of WebView lifecycle, posts progress notifications, performs `StatFs` storage prechecks (25 MB safety margin), supports HTTP `Range` `.part` resume (`HTTP 206`), signals `needsUrlRefresh: true` on `HTTP 401`/`403` for silent signed-URL renewal, rejects HTML error payloads & mismatched sizes, and atomically commits `.part` -> final audio + optional cover image.
   - **Local-First Offline Media3 Playback ([nativeAudioBridge.ts](file:///d:/Sadify/src/lib/nativeAudioBridge.ts), [PlaybackService.kt](file:///d:/Sadify/android/app/src/main/java/com/sadify/app/audio/PlaybackService.kt)):** `resolveAndPatchTrack`, `handleNativeError`, and `retryCurrentTrack` resolve private local `file://` URIs before any remote `get-stream-url` call, while `PlaybackService.kt` routes local/online audio through `SadifySoundStudioProcessor` (10-band EQ, Vibe Modes, Lo-Fi, 8D, Reverb) and buffers offline listening buckets monotonically for reconnect sync.

---

### C. Policy Note: 15-User vs 100-User Cap

- Section 4 of the audit checklist references a 15-user limit, whereas migration [003_100_users_and_otp.sql](file:///d:/Sadify/supabase/migrations/003_100_users_and_otp.sql), [src/data/mockData.ts](file:///d:/Sadify/src/data/mockData.ts) (`MAX_AUTHORIZED_USERS = 100`), and [supabase/functions/manage-users/index.ts](file:///d:/Sadify/supabase/functions/manage-users/index.ts) enforce **100 approved users**. No limit change was made; confirm this matches your intended quota before deployment.

---

## Checks Marked `NOT TESTED` & Required Manual Device Tests

Before releasing to all members and shipping an Android APK, perform these manual checks outside this sandbox:

1. **Full Local Lint Run:** Run `npm run lint` (`oxlint`) cleanly in your local PowerShell/CMD terminal to confirm zero warnings/errors across the full tree.
2. **Apply Updated Cloudflare R2 CORS Policy:** Apply the updated JSON in [R2_SETUP.md](file:///d:/Sadify/R2_SETUP.md) (including `"https://sadify.vercel.app"` and `"Range"` headers) in the Cloudflare Dashboard -> R2 Bucket Settings so mobile & desktop browsers can fetch signed audio directly.
3. **Live Authenticated RLS & Quota Suite:** Populate temporary `TEST_ADMIN_EMAIL`, `TEST_ADMIN_PASSWORD`, `TEST_USER_EMAIL`, and `TEST_USER_PASSWORD` in `.env` (or environment), run `node scripts/verify_security_and_limits.mjs`, and verify Tests 2–5 pass against your live Supabase + R2 deployment.
4. **Android APK Build (`NOT TESTED` Here) & 17-Point Physical Device Verification Matrix (ALL `NOT TESTED`):**
   - Install Android Studio / Android SDK (`ANDROID_HOME`), add `android/local.properties`, and optionally configure `android/keystore.properties` (never commit keystores).
   - Build APK locally: `cd android && .\gradlew.bat assembleDebug` (expected output: `android/app/build/outputs/apk/debug/app-debug.apk`) or `.\gradlew.bat assembleRelease`, then install on a real Android phone (`adb install -r android/app/build/outputs/apk/debug/app-debug.apk`) and verify all 17 scenarios (`NOT TESTED` until executed on physical hardware):
     1. Install debug/release APK cleanly on Android device.
     2. Sign in online, verify Home/All Songs catalogue loads via Supabase + signed R2 URLs.
     3. Download 10+ songs via individual buttons & multi-select batch download; verify real `0%` -> `100%` progress & background Foreground Service notification while screen is locked or app is backgrounded.
     4. Interrupt Wi-Fi mid-download, reconnect, and verify `.part` HTTP Range resume finishes cleanly without corrupting the file or leaving 0-byte stubs.
     5. Verify duplicate download prevention (`Already Downloaded` badge & zero duplicate SQLite/disk files).
     6. Verify Downloads Screen displays `Private Android App Storage` usage and clean empty/queue/completed states.
     7. Enable full **Airplane Mode** (Wi-Fi + mobile data OFF), verify Offline Indicator Banner appears immediately.
     8. Force-close SADify from Android Recent Apps while in Airplane Mode, reopen offline, and confirm bounded 7-day offline session + `sadify_offline_store.db` tracks & offline playlists load intact.
     9. Play downloaded songs + offline playlists while in Airplane Mode; verify seek, pause, resume, next/previous, shuffle, and repeat (`off` / `one` / `all`) with zero network dependency.
     10. Lock phone screen, press physical hardware power button, switch apps; verify Android Media3 notification controls, artwork, and unbroken background playback.
     11. Test incoming phone call audio-focus pause/duck & resume, plus Bluetooth/wired headset disconnect (`ACTION_AUDIO_BECOMING_NOISY` auto-pause).
     12. Adjust Equalizer presets, Vibe Modes, and Lo-Fi settings inside Sound Studio while offline and locked; verify real-time `SadifySoundStudioProcessor` DSP audio effect changes without restarting playback.
     13. Check Device Gallery / Files / Music apps to confirm private `filesDir/sadify_offline/` audio files are NOT exposed publicly.
     14. Delete downloaded songs in DownloadsScreen and verify storage freed cleanly from both disk and SQLite.
     15. Test low-storage precheck & failed-download Retry/Dismiss UI paths.
     16. Re-enable Wi-Fi/mobile data, trigger pull/online reconnect, and confirm queued offline listening analytics (`offline_listening_seconds`) + offline playlist mutations sync cleanly to Admin `Live User Analytics` without duplicates.
     17. Reboot the Android device while still offline, open SADify offline, and confirm downloaded songs still play offline from persistent app storage.
5. **iOS / iPad Safari PWA Test (`NOT TESTED`):** Install to Home Screen on iPhone/iPad, verify offline shell reload (`sw.js`), Web Audio Sound Studio playback, and Safari IndexedDB persistence.
6. **High-Volume Scale Sanity Check (`NOT TESTED`):** Verify `supabase/migrations/001`–`011` and Edge Functions (`get-stream-url`, `get-upload-url`, `delete-r2-objects`, `manage-users`) are deployed on Supabase, and monitor initial bulk uploads toward your 5,000-song / 9.8 GB budget.
