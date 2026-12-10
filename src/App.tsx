import { AppUpdateProvider } from './components/updates/AppUpdateProvider';
import { TrendingProvider } from './components/trending/TrendingAnnouncementProvider';
import { Capacitor } from '@capacitor/core';
import { Bell, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { AppShell } from './components/layout/AppShell';
import { FullPlayerModal } from './components/player/FullPlayerModal';
import { SoundStudioModal } from './components/player/SoundStudioModal';
import { AddToPlaylistModal } from './components/playlists/AddToPlaylistModal';
import { AuthProvider, useAuth } from './context/AuthContext';
import { DownloadProvider } from './context/DownloadContext';
import { ThemeProvider } from './context/ThemeContext';
import { LibraryProvider } from './context/LibraryContext';
import { NavigationProvider, useNavigation } from './context/NavigationContext';
import { PlayerProvider } from './context/PlayerContext';
import { PlaylistModalProvider } from './context/PlaylistModalContext';
import { SoundStudioProvider } from './context/SoundStudioContext';
import { useActivityAnalyticsTracker } from './lib/activityTracker';
import {
  checkNotificationPermissionStatus,
  requestLockScreenNotificationPermission,
} from './lib/nativeAudioBridge';
import { AdminDashboard } from './pages/AdminDashboard';
import { AllSongsScreen } from './pages/AllSongsScreen';
import { DownloadsScreen } from './pages/DownloadsScreen';
import { FavoritesScreen } from './pages/FavoritesScreen';
import { HomeDashboard } from './pages/HomeDashboard';
import { LoginScreen } from './pages/LoginScreen';
import { PlaylistsScreen } from './pages/PlaylistsScreen';
import { ProfileScreen } from './pages/ProfileScreen';
import { SearchScreen } from './pages/SearchScreen';
import { SplashScreen } from './pages/SplashScreen';
import { UploadSongsScreen } from './pages/UploadSongsScreen';
import type { ScreenName } from './types';

const FULLSCREEN_ROUTES = new Set<ScreenName>(['SplashScreen', 'LoginScreen']);

function LockScreenPermissionPrompt() {
  const { user } = useAuth();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!user || !Capacitor.isNativePlatform()) {
      setVisible(false);
      return;
    }

    let cancelled = false;
    void checkNotificationPermissionStatus().then((status) => {
      if (!cancelled && status.isNative && !status.granted) {
        setVisible(true);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [user]);

  if (!visible) return null;

  const handleAllow = async () => {
    await requestLockScreenNotificationPermission();
    setVisible(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Allow Music Controls on Lock Screen"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-4 backdrop-blur-sm sm:items-center"
    >
      <div className="w-full max-w-sm rounded-3xl border border-white/10 bg-bg-elevated p-5 shadow-2xl">
        <div className="mb-3 flex items-start justify-between gap-2">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-accent-primary/15 text-accent-primary">
            <Bell className="h-5 w-5" />
          </div>
          <button
            type="button"
            onClick={() => setVisible(false)}
            aria-label="Dismiss"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-text-muted hover:bg-bg-surface"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <h2 className="text-base font-bold text-text-primary">
          Allow Music Controls on Lock Screen
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-text-muted">
          SADify needs notification permission so you can play, pause, or skip songs from your lock
          screen and notification bar.
        </p>

        <div className="mt-5 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setVisible(false)}
            className="min-h-[44px] rounded-2xl border border-white/10 bg-bg-primary text-xs font-semibold text-text-primary"
          >
            Not Now
          </button>
          <button
            type="button"
            onClick={() => void handleAllow()}
            className="min-h-[44px] rounded-2xl bg-accent-primary text-xs font-semibold text-bg-primary"
          >
            Allow Controls
          </button>
        </div>
      </div>
    </div>
  );
}

function AppRouter() {
  const { user, initializing, mustChangePassword } = useAuth();
  const { currentScreen } = useNavigation();
  useActivityAnalyticsTracker();

  const resolvedScreen: ScreenName = initializing
    ? 'SplashScreen'
    : mustChangePassword
      ? 'LoginScreen'
      : !user && !FULLSCREEN_ROUTES.has(currentScreen)
        ? 'LoginScreen'
        : currentScreen;

  const hideChrome = FULLSCREEN_ROUTES.has(resolvedScreen);

  const renderPage = () => {
    switch (resolvedScreen) {
      case 'SplashScreen':
        return <SplashScreen />;
      case 'LoginScreen':
        return <LoginScreen />;
      case 'HomeDashboard':
        return <HomeDashboard />;
      case 'SearchScreen':
        return <SearchScreen />;
      case 'AllSongsScreen':
        return <AllSongsScreen />;
      case 'FavoritesScreen':
        return <FavoritesScreen />;
      case 'PlaylistsScreen':
        return <PlaylistsScreen />;
      case 'DownloadsScreen':
        return <DownloadsScreen />;
      case 'ProfileScreen':
        return <ProfileScreen />;
      case 'AdminDashboard':
        return <AdminDashboard />;
      case 'UploadSongsScreen':
        return <UploadSongsScreen />;
      case 'FullPlayerModal':
        return <HomeDashboard />;
    }
  };

  return (
    <>
      <AppShell hideChrome={hideChrome}>{renderPage()}</AppShell>
      {!hideChrome && <FullPlayerModal />}
      {!hideChrome && <SoundStudioModal />}
      {!hideChrome && <AddToPlaylistModal />}
      {!hideChrome && <LockScreenPermissionPrompt />}
    </>
  );
}

export function App() {
  return (
    <NavigationProvider initialScreen="SplashScreen">
      <AuthProvider>
        <ThemeProvider>
          <LibraryProvider>
            <DownloadProvider>
              <PlayerProvider>
                <SoundStudioProvider>
                  <PlaylistModalProvider>
                    <ErrorBoundary title="SADify encountered an unexpected error">
                      <AppUpdateProvider><TrendingProvider><AppRouter /></TrendingProvider></AppUpdateProvider>
                    </ErrorBoundary>
                  </PlaylistModalProvider>
                </SoundStudioProvider>
              </PlayerProvider>
            </DownloadProvider>
          </LibraryProvider>
        </ThemeProvider>
      </AuthProvider>
    </NavigationProvider>
  );
}

export default App;
