# SADify v1.0.7 — Automatic In-App Update Verification Report

**Date:** 2026-12-10  
**Application:** SADify (`com.sadify.app`)  
**Release:** `v1.0.7` (`versionCode: 8`, `minSdk: 26`)  
**APK Path:** `D:\Sadify\SADify-v1.0.7.apk` (`3,359,710` bytes)  
**Proof Path:** `D:\Sadify\SADify-v1.0.7.release-proof.json`  
**Production Draft ID:** `35bfeba0-19b0-4955-a5ad-a6dad2442ac2` (`status = 'draft'`, `mandatory = false`, `preview_user_id = 'ac3f5d59-4870-41b9-b15e-87222e198f47'`)

---

## 1. Build, Signing & Release-Proof Verification (`PASS`)

- **APK Metadata (`aapt2 dump badging`):** `package: name='com.sadify.app' versionCode='8' versionName='1.0.7'`
- **APK Signatures (`apksigner verify`):** APK Signature Scheme `v2: true`, `v3: true` (1 signer)
- **Original Certificate SHA-256:** `e95449d2870418a2561e37bbc8f4b5012f25788a0a208238327b7c72402cebd9` (`CN=SADify Android Release`, RSA 3072-bit)
- **APK SHA-256:** `fab5a23aa9f325859db3a8d3452da86669ceb2b0da0b7e0df0007114202b553f`
- **Release Proof Verification:** JSON `versionName: "1.0.7"`, `versionCode: 8`, `minSdk: 26`, and `sha256` match the signed APK cleanly.
- **Edge Handler & Pinned Key Verification (`scripts/test_app_releases.cjs` with `SADify-v1.0.7.apk`):**
  - `PASS actual signed APK and proof accepted as a draft by the real Edge handler and pinned key.`
  - `PASS member, version mismatch, altered APK and invalid signature rejected. Database and R2 mocked.`

---

## 2. Private Release Isolation Verification (`evqpgfsuzwmdkfkgjzhp`, `PASS`)

Live production query confirmed:
- `Akash Deshmukh` (`admin`, `approved`, `is_active = true`): **`sees_v107_draft_from_v106 = true`**, **`sees_v107_when_already_on_v107 = false`**
- `Vedant Deshmukh` (`user`): **`false`**
- `Prasanna` (`user`): **`false`**
- `Aniket` (`user`): **`false`**
- `Sanika Janjalkar` (`user`): **`false`**
- `v1.0.7` remains `status = 'draft'`, `mandatory = false`, and `v1.0.6` draft (`269c6561-bf8c-4d0e-8df6-6949e030ac63`) + `v1.0.5` draft (`bb799212-9ba1-4bc5-b61a-72bdae0a6340`) remain untouched.
- Production device telemetry in `public.app_installed_versions` confirmed **`Akash Deshmukh`** updated and checked in as **`1.0.7` (`versionCode: 8`)** at `2026-12-10 07:49:01.288+00`.

---

## 3. Automated Pre-Release Test Results (`PASS`)

| Check | Result | Notes |
| --- | --- | --- |
| `tsc --noEmit` & `npm run build` | **PASS** | Vite production bundle built cleanly |
| `scripts/test_app_releases.cjs` (unit + real `v1.0.7` APK + proof) | **PASS** | Mocked DB/R2 with real Edge handler & RSA pinned key |
| `scripts/test_ui_redesign.cjs` | **PASS** | Mocked backend across `320px–1440px` Chromium viewports |
| `test_v106_e2e.cjs` | **PASS** | 6 Themes, Upload Trending UI & multi-song Trending popup (`0` uncaught errors) |
| `:app:testDebugUnitTest` (`7/7` tests) | **PASS** | `SadifyUpdatesPluginTest` (`2/2`), `SadifySoundStudioProcessorTest` (`4/4`), `ExampleUnitTest` (`1/1`) |

---

## 4. User-Confirmed Physical Android Auto-Update Results (`v1.0.6 -> v1.0.7`)

Confirmed on physical Android phone running corrected `v1.0.6` (`versionCode: 7`):
- Automatic update detection (`1.0.6` -> `1.0.7`): **PASS**
- Automatic Update popup displayed with version details & notes: **PASS**
- `Update Now` button triggered in-app download: **PASS**
- Native in-app APK download completed (`3.36 MB`): **PASS**
- Live download percentage, speed & ETA shown: **PASS**
- Native SHA-256, package (`com.sadify.app`), version (`1.0.7`), and certificate validation: **PASS**
- Android installation confirmation opened cleanly: **PASS**
- In-place update installed over `v1.0.6` without uninstalling: **PASS**
- Installed version verified as `1.0.7` (`versionCode: 8`, also observed in `app_installed_versions`): **PASS**
- Existing offline downloads, playlists, favorites, themes, EQ & login preserved: **PASS**
- Audio playback verified clean without crackling/distortion: **PASS**
- Repeated update popup suppressed cleanly after reaching `1.0.7`: **PASS**
- **Previous `Later` / `Cancel` / `Retry` / interrupted-download physical tests:** **NOT TESTED IN THIS `v1.0.7` PASS** (validated at unit/UI state level; real download flow tested cleanly end-to-end on `Update Now`).

---

## 5. Known Limitations & Existing User Migration Instructions

- **Users currently on `v1.0.5` or earlier (`v1.0.0–v1.0.5`):**
  - `v1.0.0–v1.0.2` lack the native updater, and `v1.0.3–v1.0.5` fail inside `SadifyUpdatesPlugin.java` with `"Invalid release metadata."` due to Capacitor 9 `PluginCall.getLong(...)` returning `null` for Android `org.json.JSONObject` 32-bit `Integer` values (`apk_size` / `versionCode`).
  - **One-Time Migration:** Once **`v1.0.7` (`versionCode: 8`)** is published globally in **Admin -> App Updates**, ask `v1.0.5` and earlier users (`Aniket`, `Vedant Deshmukh`, etc.) to open `https://sadify.vercel.app/` in mobile Chrome while signed in -> tap **Download Android APK** (`Android App Update Available — SADify v1.0.7`) -> tap **Update** over their existing app **without uninstalling** (preserves all offline downloads, login session, playlists, favorites, and Equalizer settings).
- **Users running corrected `v1.0.6` (`SadifyUpdatesPlugin` fix included):** Receive `v1.0.7` directly through the native **in-app** automatic update popup once `v1.0.7` is published globally.
- **Users already on `v1.0.7` (`Akash Deshmukh`):** Receive no popup for `v1.0.7` (`version_code > 8` is false).

---

## 6. Pending Global Publication Approval

- `v1.0.7` (`35bfeba0-19b0-4955-a5ad-a6dad2442ac2`) is staged as a **`draft`** with `mandatory = false`, awaiting explicit Admin approval to click **Publish** (keep **Require this update while online** unchecked) in `https://sadify.vercel.app/` -> **Admin -> App Updates**.
- Publishing automatically sets `status = 'published'`, `published_at = now()`, `mandatory = false`, and clears `preview_user_id = NULL` (`sadify_release_transition`).
- Keep `v1.0.6` (`269c6561...`) draft intact until `v1.0.7` global publication and availability are verified cleanly; obsolete drafts may be cleaned up afterwards via **Clean up APK**.
