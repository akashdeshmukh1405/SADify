import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.sadify.app',
  appName: 'SADify',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#0B0D12',
    allowMixedContent: false,
  },
  plugins: {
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
