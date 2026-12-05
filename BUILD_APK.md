# Building the Signed Release APK (`SADify-v1.0.0.apk`)

Follow these steps to generate a minified, resource-shrunk, signed release APK for Android distribution.

---

## Prerequisites
- **Node.js 20+** and project dependencies installed (`npm install`)
- **Java 21 JDK** (matching Capacitor / AGP 9.4.1 `JavaVersion.VERSION_21`)
- **Android SDK** (`ANDROID_HOME` set, with Android SDK Platform 35+ and Build-Tools installed)
- Populated `.env` containing `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`

---

## 1. Generate the Release Keystore (One-Time Setup)
Generate `sadify-release.jks` inside the `android/` directory (never commit `.jks` or `keystore.properties` to Git):

```bash
keytool -genkey -v \
  -keystore android/sadify-release.jks \
  -alias sadify \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000
```

Create `android/keystore.properties` (copied from `android/keystore.properties.example`):

```properties
storeFile=sadify-release.jks
storePassword=YOUR_STORE_PASSWORD
keyAlias=sadify
keyPassword=YOUR_KEY_PASSWORD
```

*(Paths in `storeFile` are resolved relative to the `android/` directory via `rootProject.file(...)`.)*

---

## 2. Build the Production Web Bundle & Sync Capacitor
```bash
npm run build
npx cap sync android
```

---

## 3. Build the Signed Release APK
### macOS / Linux
```bash
cd android && ./gradlew assembleRelease
```

### Windows (PowerShell / CMD)
```powershell
cd android
.\gradlew.bat assembleRelease
```

Gradle compiles Kotlin & Java sources, applies R8 minification (`minifyEnabled true`) and resource shrinking (`shrinkResources true`) using `android/app/proguard-rules.pro`, and signs the APK with `signingConfigs.release`.

---

## 4. Locate & Rename the Final APK
The signed release APK is output to:
```text
android/app/build/outputs/apk/release/app-release.apk
```

Copy and rename it for distribution:
```bash
cp android/app/build/outputs/apk/release/app-release.apk SADify-v1.0.0.apk
```

Verify the APK signature before sharing with your 100 members:
```bash
apksigner verify --print-certs SADify-v1.0.0.apk
```
