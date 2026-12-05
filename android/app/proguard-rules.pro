# SADify ProGuard / R8 Keep Rules

# Preserve SADify native audio service & Capacitor plugin classes
-keep class com.sadify.app.audio.** { *; }
-keep class com.sadify.app.MainActivity { *; }

# Preserve all Capacitor plugins & annotations
-keep class * extends com.getcapacitor.Plugin { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod <methods>;
}
-keepattributes *Annotation*

# Preserve Jetpack Media3 (ExoPlayer, MediaSession, OkHttp DataSource)
-keep class androidx.media3.** { *; }
-dontwarn androidx.media3.**

# OkHttp / Okio used by Media3 OkHttpDataSource
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
