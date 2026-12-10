# SADify v1.0.6 Release & Diagnostic Report

**Date:** 2026-12-10  
**Application:** SADify (`com.sadify.app`)  
**Target Version:** `1.0.6` (`versionCode: 7`)  
**Supabase Project:** `evqpgfsuzwmdkfkgjzhp`  
**Website:** `https://sadify.vercel.app`  
**Staged Signed APK SHA-256:** `89b84f2bb44373948ea3e71e16beeb48bd7c5b1f29d5de8f93322da7ab04c50f` (`3,359,710` bytes)  
**Signer Certificate SHA-256:** `e95449d2870418a2561e37bbc8f4b5012f25788a0a208238327b7c72402cebd9`  
**Controlled Private Draft ID:** `5c61780e-6976-4b2b-9290-83aebebc138a` (`status = 'draft'`, `preview_user_id = 'ac3f5d59-4870-41b9-b15e-87222e198f47'` [`Akash Deshmukh`])

---

## 1. Root Cause of `v1.0.5 -> v1.0.6` `"Invalid release metadata."` Update Error

### Confirmed Technical Root Cause
1. In the installed `v1.0.5` APK (`assets/public/assets/index-N-KWtU3L.js`), `AppUpdateProvider` invokes `SadifyUpdates.download({ url, size: release.apk_size, sha256: release.sha256, versionCode: release.version_code, versionName: release.version_name })` with `size = 3359710` and `versionCode = 7`.
2. Across the Capacitor WebView bridge, `org.json.JSONObject` parses all JSON integers fitting in 32 bits (`<= 2,147,483,647`) as **`java.lang.Integer`**, not `java.lang.Long`.
3. In `SadifyUpdatesPlugin.java` (`v1.0.5`, and prior to our latest source patch, `v1.0.6` as well), `download()` calls:
   - `Long size = call.getLong("size");`
   - `Long expectedCode = call.getLong("versionCode");`
   And `install()` calls:
   - `Long code = call.getLong("versionCode");`
4. Capacitor 9.1.0's `PluginCall.getLong(String name, Long defaultValue)` (`PluginCall.java` lines 190–200) checks **strictly** `if (value instanceof Long) return (Long) value; return defaultValue;`. Because `value` is `java.lang.Integer` (`3359710` and `7`), **`call.getLong("size")` and `call.getLong("versionCode")` both return `null`**.
5. Consequently `size == null || ... || expectedCode == null` at `SadifyUpdatesPlugin.java` rejects immediately with `"Invalid release metadata."`.

### Why a Backward-Compatible Server-Side Fix for `v1.0.5` Is Technically Impossible
- Sending `apk_size` or `version_code` as strings (`"7"`) creates `java.lang.String` (still not `instanceof Long`, so `PluginCall.getLong` still returns `null`, and JS `shouldOfferUpdate` rejects `Number.isInteger("7")`).
- Sending values `> 2,147,483,647` fails `app-releases` server-side `int()` validation (`<= 2147483647`), fails `size <= MAX_BYTES` (`16 MiB`), and fails native `verifyArchive` (`code(archive) != expectedCode`, since the APK manifest `versionCode` is `7`).
- `v1.0.5` loads its web UI from bundled `assets/public/assets/index-N-KWtU3L.js` inside the APK, so website changes do not alter the `SadifyUpdates.download()` call inside `v1.0.5`.

### Source Fix Implemented & Verified (`SadifyUpdatesPlugin.java`)
- Added `SadifyUpdatesPlugin.readPositiveWholeLong(Object raw)` supporting `Integer`, `Long`, and finite whole-number `Number` values cleanly without weakening range, checksum, package ID, or signing checks.
- Added `SadifyUpdatesPlugin.normalizeSha256(...)`, `isValidReleaseMetadata(...)`, `isValidAuthorizedUrl(...)`, and updated `download()` and `install()` in `android/app/src/main/java/com/sadify/app/SadifyUpdatesPlugin.java`.
- Added JUnit coverage in `android/app/src/test/java/com/sadify/app/SadifyUpdatesPluginTest.kt` testing production `v1.0.6` integers (`3359710`, `7`), SHA-256 normalization, R2 URL checks, and rejection of invalid inputs (`2/2` passed).

> **Important Deployment Note:** The currently staged `v1.0.6` draft APK (`89b84f2b...`, preserved unchanged as requested) lets you immediately test all audio DSP fixes, dynamic themes, and trending songs by downloading `SADify-v1.0.6.apk` from `https://sadify.vercel.app/` (mobile Chrome -> `"Download Android APK"`) and installing over `v1.0.5` without uninstalling. However, because `89b84f2b...` was compiled right before this `SadifyUpdatesPlugin.java` patch, you will want to rebuild/re-sign `v1.0.6` (or `v1.0.7`) after confirming audio quality so future in-app `v1.0.6 -> v1.0.7` updates execute cleanly too.

---

## 2. Audio Quality Root Cause, Fixes & Objective Signal Verification

### Root Causes in `v1.0.5`
1. **Unbypassed nonlinear waveshaper in `Original` mode:** `SadifySoundStudioProcessor.kt` applied `0.85f * tanh(l / 0.85f)` even when all sliders were flat (`Original`), distorting `-0.26 dBFS` signals at `15.9262% THD` (`maxSampleDiff = 9090`). `src/lib/webAudioStudio.ts` also applied a `-1.2 dB` (`knee = 0, ratio = 20`) limiter in neutral `Original` mode.
2. **Vinyl crackle impulse spikes:** `microPop = 0.016f` (`SadifySoundStudioProcessor.kt`) and `0.35` spikes (`webAudioStudio.ts`) injected single-sample impulses heard as static/"kar-kar" scratches.
3. **Switching pops & crossfade steps:** Unreset Biquad state when toggling `setLowShelf`/`setHighShelf`, instant coefficient snaps (`maxSwitchJump = 16527`), and coarse `120 ms` crossfade jumps (`PlaybackService.kt`).
4. **Excessive stacked boost & un-damped reverb:** Stacked pre-EQ AGC (up to `2.2x`) + Bass Boost + EQ + Loudness + un-damped Schroeder comb (`reverbFeedback = 0.89`) clipped against `0.85`.

### Fixes Implemented
- True bit-transparent bypass in `Original` / neutral state (`SadifySoundStudioProcessor.kt`, `webAudioStudio.ts`).
- `15 ms` twin-bank crossfaded Biquad EQ/shelves, zero audio-thread heap allocations, post-EQ headroom staging, C1 soft-knee limiter (`0.92f` to `0.975f`), and sample-rate-scaled damped Schroeder reverb.
- Smooth dual-pole vinyl warmth with zero impulse spikes.
- Per-sample crossfade interpolation, `DefaultLoadControl` (`30000, 60000, 2500, 5000`), and guarded `PlaybackParameters` assignment in `PlaybackService.kt`.

### Observed Before vs. After JUnit DSP Signal Results (`SadifySoundStudioProcessorTest.kt`: `4/4 PASSED`)
- **`Original` (`440 Hz`, `0.97` sine):** `15.9262% THD`, `maxSampleDiff = 9090` -> **`thdPct = 0.0016`, `maxSampleDiff = 0`**
- **Heavy Bass / Club / DJ / Concert:** Flattened at `0.85` -> **`peak = 31948/32767`, `saturatedCount = 0`**
- **Live preset switching jump:** `maxSwitchJump = 16527` -> **`SIGNAL_SWITCH_MAX_JUMP = 1026`**
- **Lo-Fi vinyl silence impulse step:** `0.016f` pops -> **`SIGNAL_VINYL_SILENCE_MAX_STEP = 1`**
- **Long Lo-Fi / Dance / 8D / Nightcore:** **`clipCount = 0`** across all 4 modes

---

## 3. Verification Summary (`PASS` vs `NOT TESTED / PENDING DEVICE`)

| Component / Check | Method | Result |
| --- | --- | --- |
| Migration `018_themes_and_trending.sql` idempotency (2x apply) & RLS/analytics SQL (`test_themes_and_trending.sql`) | Disposable PostgreSQL 17 cluster restored from production backup | **PASS** |
| Pre-migration backup (`sadify_prod_backup_20261210_113024_346`) | `verify_backup_locally.ps1` (8 SHA-256 + PG17 + `sadify_plain` + auth row counts) | **PASS** |
| Production schema `018` on `evqpgfsuzwmdkfkgjzhp` | `supabase db query --remote` verification (`app_settings`, `user_theme_preferences`, `trending_songs`, `SADify Trending` `5ad1f400...`) | **PASS** |
| Android unit tests (`SadifySoundStudioProcessorTest` 4/4, `SadifyUpdatesPluginTest` 2/2, `ExampleUnitTest` 1/1) | `gradlew.bat :app:testDebugUnitTest` | **PASS (`7/7`)** |
| TypeScript & Vite build (`dist/`) | `tsc --noEmit` & `npm run build` | **PASS** |
| Release API, Proof & Tamper suite (`scripts/test_app_releases.cjs`) | Node automated test | **PASS** |
| Responsive UI & Upload layout suite (`scripts/test_ui_redesign.cjs`) | Headless Edge/Chromium (`320`–`1440px`) | **PASS** |
| v1.0.6 E2E suite (6 themes, live preview, Emerald fidelity, user/global override, offline cache, update-dialog coordination, 1->2 Trending popup, canonical `SADify Trending` Home/Playlists, WebAudio mount) | Headless Edge/Chromium (`test_v106_e2e.cjs`) | **PASS (`0` runtime errors)** |
| Staged APK & Vercel bundle parity (`index-Swxj8adA.js`) | SHA-256 comparison (`07854b6a...`) + `apksigner verify` (v2/v3) + `aapt2` | **PASS** |
| Controlled private draft visibility in live Supabase (`Akash Deshmukh` = `true`, `Vedant`/`Prasanna`/`Aniket`/`Sanika` = `false`) | Production `--read-only` SQL query | **PASS** |
| `v1.0.5` in-app updater OTA download | Diagnosed + proven impossible in `v1.0.5` due to Capacitor `PluginCall.getLong`; fixed in source for next APK build | **BLOCKED ON `v1.0.5` BINARY / FIXED IN SOURCE** |
| Physical Android listening (speakers, wired, Bluetooth, screen-off, background, `v1.0.6` install-over preservation) | Real Android phone | **PENDING USER VERIFICATION** |

---

## 4. Physical-Device Upgrade & Audio Testing Checklist

1. **Install `v1.0.6` over `v1.0.5` via Web APK Download (Do NOT Uninstall):**
   - Open `https://sadify.vercel.app/` in **Google Chrome on your Android phone** while signed in as **`Akash Deshmukh`**.
   - On the Home or Profile screen, tap **Download Android APK** inside the **Android App Update Available — SADify v1.0.6** card (`3.36 MB`, short-lived 300s signed R2 link). *(Only `Akash Deshmukh` sees this controlled draft.)*
   - Open the downloaded `SADify-v1.0.6.apk` and tap **Update** over existing `v1.0.5` *(preserves login, downloads, playlists, favorites, and equalizer presets)*.
2. **Verify Data Preservation & `v1.0.6` Parity:**
   - Open SADify on phone -> confirm existing login session, offline downloads, playlists, and favorites remain intact.
   - Open **Profile -> Appearance & Themes**: preview `Ocean Blue`, `Royal Purple`, `Rose Pink`, `Sunset Orange`, `AMOLED Black`, and **Restore Original Theme** (`Default Emerald`), including an offline test.
3. **Verify Physical Audio Quality (15–30 Minutes):**
   - Test both online streamed songs and offline downloaded songs in **Original**, **Bass Boost**, **Heavy Bass**, **DJ Mode**, **Club Mode**, **Dance Mode**, **Lo-Fi (all 4 sub-modes + vinyl slider)**, **Nightcore**, **8D Audio**, and **Custom EQ**.
   - Test preset switching during playback, seeking, pause/resume, screen-off playback, background playback, phone speaker, and Bluetooth/wired headphones.
   - Confirm crackling/scratching/static distortion is gone before approving global release or requesting a re-signed `v1.0.6` (`SadifyUpdatesPlugin`-patched) final APK.
