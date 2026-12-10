import { CheckForUpdates } from '../components/updates/AppUpdateProvider';
import { WebApkUpdateCard } from '../components/updates/WebApkUpdateCard';
import { ThemeSettingsSection } from '../components/themes/ThemeSettingsSection';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import {
  BatteryCharging,
  Bell,
  CheckCircle2,
  ExternalLink,
  Heart,
  ListMusic,
  LogOut,
  ShieldCheck,
  User,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { MyRequestsList } from '../components/songs/MyRequestsList';
import { useAuth } from '../context/AuthContext';
import { useLibrary } from '../context/LibraryContext';
import { useNavigation } from '../context/NavigationContext';
import { usePlayer } from '../context/PlayerContext';
import {
  checkBatteryOptimizationStatus,
  checkNotificationPermissionStatus,
  openBatteryOptimizationSettings,
  requestLockScreenNotificationPermission,
} from '../lib/nativeAudioBridge';

export function ProfileScreen() {
  const { user, isAdmin, isOfflineSession, logout } = useAuth();
  const { playlists } = useLibrary();
  const { favoriteIds, isPlaying, togglePlayPause } = usePlayer();
  const { navigate, replace } = useNavigation();

  const [isUnrestrictedBattery, setIsUnrestrictedBattery] = useState(false);
  const [notificationsGranted, setNotificationsGranted] = useState(true);
  const [batteryNotice, setBatteryNotice] = useState<string | null>(null);
  const [notificationNotice, setNotificationNotice] = useState<string | null>(null);
  const isNativeAndroid = Capacitor.isNativePlatform();

  const refreshPermissionStatuses = useCallback(async () => {
    const [batteryStatus, notifStatus] = await Promise.all([
      checkBatteryOptimizationStatus(),
      checkNotificationPermissionStatus(),
    ]);
    setIsUnrestrictedBattery(batteryStatus.isUnrestricted);
    setNotificationsGranted(notifStatus.granted);
  }, []);

  useEffect(() => {
    void refreshPermissionStatuses();

    const handleFocus = () => {
      void refreshPermissionStatuses();
    };
    window.addEventListener('focus', handleFocus);

    const appListenerPromise = isNativeAndroid
      ? App.addListener('appStateChange', ({ isActive }) => {
          if (isActive) {
            void refreshPermissionStatuses();
          }
        })
      : null;

    return () => {
      window.removeEventListener('focus', handleFocus);
      void appListenerPromise?.then((handle) => handle.remove());
    };
  }, [isNativeAndroid, refreshPermissionStatuses]);

  const userPlaylistsCount = useMemo(() => {
    if (!user) return 0;
    return playlists.filter((pl) => pl.owner_id === user.id).length;
  }, [playlists, user]);

  const handleOpenBatterySettings = async () => {
    setBatteryNotice(null);
    if (!isNativeAndroid) {
      setBatteryNotice(
        'Open this inside the Android app to jump straight to your phone battery settings.'
      );
      return;
    }

    const res = await openBatteryOptimizationSettings();
    setIsUnrestrictedBattery(res.isUnrestricted);
    if (!res.opened) {
      setBatteryNotice(
        'Please open your phone Settings → Apps → SADify → Battery and pick Unrestricted.'
      );
    }
  };

  const handleRequestNotifications = async () => {
    setNotificationNotice(null);
    if (!isNativeAndroid) {
      setNotificationNotice(
        'Open this inside the Android app to enable lock-screen and notification music controls.'
      );
      return;
    }

    const res = await requestLockScreenNotificationPermission();
    setNotificationsGranted(res.granted);
    window.setTimeout(() => {
      void refreshPermissionStatuses();
    }, 600);
  };

  const handleSignOut = async () => {
    if (isPlaying) {
      await togglePlayPause();
    }
    await logout();
    replace('LoginScreen');
  };

  return (
    <div className="space-y-5 px-4 pb-6 pt-4 md:px-6 lg:px-8">
      <header>
        <h1 className="text-3xl font-extrabold tracking-tight md:text-5xl text-text-primary">Profile</h1>
        <p className="text-xs text-text-muted">Account & playback settings</p>
      </header>

      {isAdmin && !isOfflineSession && (
        <button type="button" className="nav-link max-w-sm border border-white/10 bg-bg-elevated" onClick={() => navigate('AdminDashboard')}>
          <ShieldCheck aria-hidden /> Administration
        </button>
      )}

      <CheckForUpdates />
      <WebApkUpdateCard placement="profile" />
      <ThemeSettingsSection mode="user" />

      {/* User Card */}
      <section className="flex items-center gap-4 rounded-3xl border border-white/5 bg-bg-elevated p-4">
        <div
          className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-white/10 ${
            isAdmin
              ? 'bg-accent-secondary/20 text-accent-secondary'
              : 'bg-accent-primary/20 text-accent-primary'
          }`}
        >
          {isAdmin ? <ShieldCheck className="h-7 w-7" /> : <User className="h-7 w-7" />}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-lg font-bold text-text-primary">
              {user?.display_name ?? 'Guest'}
            </h2>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                isAdmin
                  ? 'bg-accent-secondary/20 text-accent-secondary'
                  : 'bg-accent-primary/20 text-accent-primary'
              }`}
            >
              {isAdmin ? 'Admin' : 'Member'}
            </span>
          </div>
          <p className="truncate text-xs text-text-muted">{user?.email ?? ''}</p>
          {user?.mobile_number && (
            <p className="text-[11px] tabular-nums text-text-muted">{user.mobile_number}</p>
          )}
        </div>
      </section>

      {/* Listening Stats */}
      <section className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-white/5 bg-bg-elevated p-4">
          <div className="flex items-center gap-2 text-xs text-text-muted">
            <Heart className="h-4 w-4 text-accent-primary" />
            Favorites
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-text-primary">
            {favoriteIds.length}
          </p>
        </div>

        <div className="rounded-2xl border border-white/5 bg-bg-elevated p-4">
          <div className="flex items-center gap-2 text-xs text-text-muted">
            <ListMusic className="h-4 w-4 text-accent-secondary" />
            Playlists
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums text-text-primary">
            {userPlaylistsCount}
          </p>
        </div>
      </section>

      {/* Lock Screen Controls Permission Card */}
      <section className="space-y-3 rounded-3xl border border-white/10 bg-bg-elevated p-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-accent-secondary/15 text-accent-secondary">
            <Bell className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-text-primary">
                Allow Music Controls on Lock Screen
              </h3>
              {isNativeAndroid && notificationsGranted && (
                <span className="inline-flex items-center gap-1 rounded-full bg-accent-primary/20 px-2.5 py-0.5 text-[11px] font-semibold text-accent-primary">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Allowed
                </span>
              )}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-text-muted">
              SADify needs notification permission so you can play, pause, or skip songs from your
              lock screen and notification bar.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleRequestNotifications()}
          className={`flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-xs font-semibold transition-colors ${
            isNativeAndroid && notificationsGranted
              ? 'border border-accent-primary/30 bg-accent-primary/15 text-accent-primary'
              : 'bg-accent-secondary text-white hover:opacity-90'
          }`}
        >
          {isNativeAndroid && notificationsGranted ? (
            <>
              <CheckCircle2 className="h-4 w-4" />
              Lock Screen Music Controls Enabled
            </>
          ) : (
            <>
              <Bell className="h-4 w-4" />
              Allow Lock Screen Controls
            </>
          )}
        </button>

        {notificationNotice && (
          <p className="rounded-xl border border-white/10 bg-bg-primary px-3 py-2 text-[11px] text-text-muted">
            {notificationNotice}
          </p>
        )}
      </section>

      {/* Keep Music Playing When Screen is Off (Battery Setting) */}
      <section className="space-y-3 rounded-3xl border border-accent-primary/20 bg-bg-elevated p-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-accent-primary/15 text-accent-primary">
            <BatteryCharging className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-text-primary">
                Keep Music Playing When Screen is Off
              </h3>
              {isUnrestrictedBattery && (
                <span className="inline-flex items-center gap-1 rounded-full bg-accent-primary/20 px-2.5 py-0.5 text-[11px] font-semibold text-accent-primary">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Unrestricted Active
                </span>
              )}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-text-muted">
              Tap below and select &lsquo;Unrestricted&rsquo; or &lsquo;No Restrictions&rsquo; for
              SADify so your music never stops when you lock your screen or open WhatsApp.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleOpenBatterySettings()}
          className={`flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-xs font-semibold transition-colors ${
            isUnrestrictedBattery
              ? 'border border-accent-primary/30 bg-accent-primary/15 text-accent-primary hover:bg-accent-primary/25'
              : 'bg-accent-primary text-bg-primary hover:opacity-90'
          }`}
        >
          {isUnrestrictedBattery ? (
            <>
              <CheckCircle2 className="h-4 w-4" />
              Unrestricted Active — Review Battery Settings
            </>
          ) : (
            <>
              <ExternalLink className="h-4 w-4" />
              Allow Unrestricted Battery
            </>
          )}
        </button>

        {batteryNotice && (
          <p className="rounded-xl border border-white/10 bg-bg-primary px-3 py-2 text-[11px] text-text-muted">
            {batteryNotice}
          </p>
        )}
      </section>

      {/* My Song Requests Tracker */}
      <MyRequestsList />

      {/* Privacy Notice */}
      <section className="space-y-1.5 rounded-3xl border border-white/5 bg-bg-elevated p-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-accent-primary" />
          <h3 className="text-sm font-bold text-text-primary">Data & Activity Privacy</h3>
        </div>
        <p className="text-xs leading-relaxed text-text-muted">
          To keep our private music group secure and help Akash manage member slots, SADify records
          only your account status, login/active timestamps, app & music listening duration, song
          play counts, and device platform (Android, iOS, or Web). SADify never collects GPS
          location, contacts, messages, or unrelated personal files.
        </p>
      </section>

      {/* Sign Out Button */}
      <button
        type="button"
        onClick={() => void handleSignOut()}
        className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 text-sm font-semibold text-rose-300 transition-colors hover:bg-rose-500/20"
      >
        <LogOut className="h-4 w-4" />
        Sign Out
      </button>
    </div>
  );
}
