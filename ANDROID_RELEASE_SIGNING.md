# SADify Android release signing

SADify 1.0.0 uses version code 1 and application ID com.sadify.app.

- APK file SHA-256 — 57EDE947C1C8E29C5E2290AAEFC0A212057F0966A24E4D26DDB0792077F61826
- Public signing certificate SHA-256 — E95449D2870418A2561E37BBC8F4B5012F25788A0A208238327B7C72402CEBD9
- The 3,318,694-byte release passed zipalign and apksigner verification with one RSA-3072 signer and APK Signature Schemes v2 and v3.

## Signing key backup

- Keep the encrypted PKCS#12 file at %USERPROFILE%\SADify-signing\sadify-release.p12 outside source control. The alias is sadify-release.
- Keep two encrypted copies of the keystore on separate private storage devices. Store the passphrase separately in a password manager. Record the alias and public certificate SHA-256 fingerprint.
- Verify a backup with keytool -list -v and compare its public certificate fingerprint. Enter the passphrase only at the prompt.
- Share the signed APK and its SHA-256 checksum. Keep the keystore private.

## Future APK updates

Keep the same application ID and signing key. Increase versionCode for each distributed build and update versionName in android/app/build.gradle.

From D:\Sadify, with the public production Supabase configuration set in the ignored environment file, run the following in PowerShell.

~~~powershell
npm.cmd run build
npx.cmd cap sync android
Push-Location android
.\gradlew.bat :app:assembleRelease
Pop-Location
.\scripts\sign_android_release.ps1 -VersionName 1.0.1
~~~

The signing script aligns the optimized APK, prompts for the password and verifies it with apksigner. Test the APK as an in-place update to a previous release to confirm the signer and app data are preserved.

Android treats the earlier debug APK and the release APK as different signers. Save any debug-local data you need before choosing to uninstall the debug version on a device.

## Release smoke test

The signed APK passed cold launch, manual production authentication, production R2 streaming, native download and background playback on a separate Android API 37 emulator. The app package was non-debuggable, the WebView had no debug socket, and the release Logcat scan found zero fatal SADify entries and zero signed-URL or JWT-like matches.

The signed release APK has not been installed on a physical device. The physical-device functional test reported by the owner covered the preceding build.
