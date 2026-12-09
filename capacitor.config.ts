import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.sadify.app',
  appName: 'SADify',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  android: {
    // Keep signed media URLs and in-memory stream authorization out of Android Logcat.
    loggingBehavior: 'none',
    backgroundColor: '#0B0D12',
    allowMixedContent: false,
  },
  plugins: {
    SystemBars: {
      // MainActivity fits the WebView to Android's bars, cutouts and keyboard.
      insetsHandling: 'disable',
      style: 'DARK',
    },
    SplashScreen: {
      backgroundColor: '#0B0D12',
      androidSplashResourceName: 'splash',
      launchAutoHide: true,
      launchShowDuration: 600,
      showSpinner: false,
    },
  },
};

export default config;
