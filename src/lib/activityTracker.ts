import { App } from '@capacitor/app';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { usePlayer } from '../context/PlayerContext';
import {
  markDeviceOffline,
  recordActivityHeartbeat,
  type DevicePlatform,
  type HeartbeatPayload,
  type PresenceEntry,
  type SongPlayDelta,
  type UserLiveState,
} from './analytics';
import { isSupabaseConfigured, supabase } from './supabase';

interface NativeListeningBucket {
  date: string;
  recordedAtIso: string;
  onlineListeningSeconds: number;
  offlineListeningSeconds: number;
  songStats: Array<{ songId: string; listeningSeconds: number; playCount: number }>;
}

interface SadifyAnalyticsNativePlugin {
  setAnalyticsUser(options: { userId: string }): Promise<void>;
  drainNativeListeningMetrics(options: { userId: string }): Promise<{
    buckets: NativeListeningBucket[];
  }>;
}

const SadifyAnalyticsNative = registerPlugin<SadifyAnalyticsNativePlugin>('SadifyAudio');

const DEVICE_ID_KEY = 'sadify_device_id_v1';
const OFFLINE_QUEUE_PREFIX = 'sadify_offline_activity_queue_v1_';
const CHECKPOINT_PREFIX = 'sadify_activity_checkpoint_v1_';
const HEARTBEAT_INTERVAL_MS = 60_000;
const IDLE_TIMEOUT_MS = 120_000;

type PresenceSnapshotListener = (grouped: Record<string, PresenceEntry[]>) => void;
let latestPresenceSnapshot: Record<string, PresenceEntry[]> = {};
const presenceListeners = new Set<PresenceSnapshotListener>();

function publishPresenceSnapshot(next: Record<string, PresenceEntry[]>): void {
  latestPresenceSnapshot = next;
  for (const listener of presenceListeners) {
    try {
      listener(next);
    } catch {
      // Isolate subscriber callback errors
    }
  }
}

export function subscribeToPresenceState(listener: PresenceSnapshotListener): () => void {
  presenceListeners.add(listener);
  listener(latestPresenceSnapshot);
  return () => {
    presenceListeners.delete(listener);
  };
}

export function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') return 'server-device';
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const created =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    window.localStorage.setItem(DEVICE_ID_KEY, created);
    return created;
  } catch {
    return 'ephemeral-device';
  }
}

export function detectDevicePlatform(): DevicePlatform {
  const capPlatform = Capacitor.getPlatform();
  if (capPlatform === 'android') return 'Android';
  if (capPlatform === 'ios') return 'iOS';

  if (typeof navigator !== 'undefined') {
    const ua = navigator.userAgent || '';
    if (/Android/i.test(ua)) return 'Android';
    if (
      /iPhone|iPad|iPod/i.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    ) {
      return 'iOS';
    }
  }
  return 'Web';
}

function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function makeBatchId(suffix = 'hb'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${suffix}-${rand}`;
}

function readOfflineQueue(userId: string): HeartbeatPayload[] {
  if (typeof window === 'undefined' || !userId) return [];
  try {
    const raw = window.localStorage.getItem(`${OFFLINE_QUEUE_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as HeartbeatPayload[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeOfflineQueue(userId: string, queue: HeartbeatPayload[]): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    if (queue.length === 0) {
      window.localStorage.removeItem(`${OFFLINE_QUEUE_PREFIX}${userId}`);
    } else {
      window.localStorage.setItem(`${OFFLINE_QUEUE_PREFIX}${userId}`, JSON.stringify(queue));
    }
  } catch {
    // Ignore storage quota warning
  }
}

function mergeIntoOfflineQueue(queue: HeartbeatPayload[], batch: HeartbeatPayload): void {
  const existing = queue.find(
    (item) => item.isOfflineSync && item.activityDate === batch.activityDate
  );
  if (existing) {
    existing.appDeltaSeconds += batch.appDeltaSeconds;
    existing.onlineListeningDeltaSeconds =
      (existing.onlineListeningDeltaSeconds ?? 0) + (batch.onlineListeningDeltaSeconds ?? 0);
    existing.offlineListeningDeltaSeconds =
      (existing.offlineListeningDeltaSeconds ?? 0) + (batch.offlineListeningDeltaSeconds ?? 0);
    existing.listeningDeltaSeconds += batch.listeningDeltaSeconds;
    existing.songsPlayedDelta += batch.songsPlayedDelta;
    if (
      batch.recordedAt &&
      (!existing.recordedAt || batch.recordedAt > existing.recordedAt)
    ) {
      existing.recordedAt = batch.recordedAt;
    }
    for (const sp of batch.songPlays) {
      const prev = existing.songPlays.find((x) => x.song_id === sp.song_id);
      if (prev) {
        prev.listening_seconds += sp.listening_seconds;
        prev.play_count += sp.play_count;
      } else {
        existing.songPlays.push({ ...sp });
      }
    }
    return;
  }
  queue.push(batch);
}

export function useActivityAnalyticsTracker(): void {
  const { user, isOfflineSession } = useAuth();
  const { currentSong, isPlaying, isBuffering } = usePlayer();

  const isNative = Capacitor.isNativePlatform();
  const userIdRef = useRef<string | null>(null);
  const playbackRef = useRef({
    songId: currentSong?.id ?? null,
    isPlaying,
    isBuffering,
  });

  useEffect(() => {
    playbackRef.current = {
      songId: currentSong?.id ?? null,
      isPlaying,
      isBuffering,
    };
  }, [currentSong?.id, isPlaying, isBuffering]);

  useEffect(() => {
    if (!isNative) return;
    const activeUid = user && user.status === 'approved' && user.is_active ? user.id : '';
    void SadifyAnalyticsNative.setAnalyticsUser({ userId: activeUid }).catch(() => undefined);
  }, [isNative, user?.id, user?.status, user?.is_active]);

  useEffect(() => {
    const uid = user && user.status === 'approved' && user.is_active ? user.id : null;
    const prevUid = userIdRef.current;
    userIdRef.current = uid;

    const deviceId = getOrCreateDeviceId();
    const platform = detectDevicePlatform();

    if (prevUid && prevUid !== uid) {
      void markDeviceOffline(deviceId);
    }

    if (!uid || !isSupabaseConfigured) {
      return;
    }

    let disposed = false;
    let activeDateKey = getTodayIsoDate();
    let appDeltaSeconds = 0;
    let webOnlineListeningSeconds = 0;
    let webOfflineListeningSeconds = 0;
    let lastListeningRecordedAt: string | undefined;
    const webSongMap = new Map<string, { listeningSeconds: number; playCount: number }>();
    let webContinuousSongId: string | null = null;
    let webContinuousSecs = 0;
    let webContinuousCounted = false;

    let nativeForeground = true;
    let lastInteractionMs = Date.now();
    let sentLoginPing = false;
    let flushing = false;
    let presenceChannel: ReturnType<typeof supabase.channel> | null = null;
    let lastTrackedPresenceKey = '';

    // Recover any crash/unexpected-close checkpoint from previous session into offline queue
    try {
      const ckKey = `${CHECKPOINT_PREFIX}${uid}`;
      const rawCk = window.localStorage.getItem(ckKey);
      if (rawCk) {
        const ck = JSON.parse(rawCk) as Partial<HeartbeatPayload>;
        const ckOnline = Math.max(0, ck.onlineListeningDeltaSeconds ?? 0);
        const ckOffline = Math.max(0, ck.offlineListeningDeltaSeconds ?? 0);
        const ckTotalListen = Math.max(0, ck.listeningDeltaSeconds ?? ckOnline + ckOffline);
        if ((ck.appDeltaSeconds ?? 0) > 0 || ckTotalListen > 0 || (ck.songsPlayedDelta ?? 0) > 0) {
          const queue = readOfflineQueue(uid);
          mergeIntoOfflineQueue(queue, {
            batchId: ck.batchId || makeBatchId('crash'),
            deviceId,
            platform,
            activeState: 'offline',
            activityDate: ck.activityDate || getTodayIsoDate(),
            appDeltaSeconds: Math.max(0, ck.appDeltaSeconds ?? 0),
            listeningDeltaSeconds: ckTotalListen,
            onlineListeningDeltaSeconds: ckOnline,
            offlineListeningDeltaSeconds: ckOffline,
            songsPlayedDelta: Math.max(0, ck.songsPlayedDelta ?? 0),
            currentSongId: null,
            songPlays: Array.isArray(ck.songPlays) ? ck.songPlays : [],
            isOfflineSync: true,
            recordedAt: ck.recordedAt,
          });
          writeOfflineQueue(uid, queue);
        }
        window.localStorage.removeItem(ckKey);
      }
    } catch {
      // Ignore corrupt checkpoint
    }

    const computeLiveState = (): UserLiveState => {
      const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
      if (!isOnline || isOfflineSession) return 'offline';

      const pb = playbackRef.current;
      if (pb.isPlaying && !pb.isBuffering) return 'listening';

      const isVisible =
        typeof document === 'undefined' ? true : document.visibilityState === 'visible';
      if (!nativeForeground || !isVisible) return 'offline';

      const isIdle = Date.now() - lastInteractionMs >= IDLE_TIMEOUT_MS;
      return isIdle ? 'idle' : 'online';
    };

    const updatePresence = (force = false) => {
      if (!presenceChannel || disposed) return;
      const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
      if (!isOnline || isOfflineSession) {
        if (lastTrackedPresenceKey !== 'untracked') {
          lastTrackedPresenceKey = 'untracked';
          void presenceChannel.untrack();
        }
        return;
      }

      const liveState = computeLiveState();
      if (liveState === 'offline') {
        if (lastTrackedPresenceKey !== 'untracked') {
          lastTrackedPresenceKey = 'untracked';
          void presenceChannel.untrack();
        }
        return;
      }

      const songId = liveState === 'listening' ? playbackRef.current.songId : null;
      const nextKey = `${liveState}:${songId ?? ''}`;
      if (!force && nextKey === lastTrackedPresenceKey) return;
      lastTrackedPresenceKey = nextKey;

      void presenceChannel.track({
        user_id: uid,
        device_id: deviceId,
        platform,
        active_state: liveState,
        current_song_id: songId,
        last_seen_at: new Date().toISOString(),
      });
    };

    const connectPresenceChannel = () => {
      if (presenceChannel || disposed) return;
      const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
      if (!isOnline || isOfflineSession) return;

      const syncPresenceSnapshot = () => {
        if (!presenceChannel || disposed) return;
        const state = presenceChannel.presenceState<PresenceEntry>();
        const grouped: Record<string, PresenceEntry[]> = {};
        for (const entries of Object.values(state ?? {})) {
          if (!Array.isArray(entries)) continue;
          for (const item of entries) {
            if (!item?.user_id) continue;
            if (!grouped[item.user_id]) grouped[item.user_id] = [];
            grouped[item.user_id].push(item);
          }
        }
        publishPresenceSnapshot(grouped);
      };

      const existingChannel = supabase
        .getChannels()
        .find((c) => c.topic === 'realtime:sadify-presence-v1');
      if (existingChannel) {
        void supabase.removeChannel(existingChannel);
      }

      presenceChannel = supabase.channel('sadify-presence-v1', {
        config: { presence: { key: `${uid}:${deviceId}` } },
      });
      presenceChannel
        .on('presence', { event: 'sync' }, syncPresenceSnapshot)
        .on('presence', { event: 'join' }, syncPresenceSnapshot)
        .on('presence', { event: 'leave' }, syncPresenceSnapshot)
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            updatePresence(true);
            syncPresenceSnapshot();
          }
        });
    };

    const saveCheckpoint = () => {
      try {
        const songPlays: SongPlayDelta[] = Array.from(webSongMap.entries()).map(([songId, val]) => ({
          song_id: songId,
          listening_seconds: val.listeningSeconds,
          play_count: val.playCount,
        }));
        const songsDelta = songPlays.reduce((acc, s) => acc + s.play_count, 0);
        const totalWebListen = webOnlineListeningSeconds + webOfflineListeningSeconds;
        if (appDeltaSeconds === 0 && totalWebListen === 0 && songsDelta === 0) {
          window.localStorage.removeItem(`${CHECKPOINT_PREFIX}${uid}`);
          return;
        }
        window.localStorage.setItem(
          `${CHECKPOINT_PREFIX}${uid}`,
          JSON.stringify({
            batchId: makeBatchId('ckpt'),
            activityDate: activeDateKey,
            recordedAt: lastListeningRecordedAt || new Date().toISOString(),
            appDeltaSeconds,
            listeningDeltaSeconds: totalWebListen,
            onlineListeningDeltaSeconds: webOnlineListeningSeconds,
            offlineListeningDeltaSeconds: webOfflineListeningSeconds,
            songsPlayedDelta: songsDelta,
            songPlays,
          })
        );
      } catch {
        // Ignore
      }
    };

    const flushActivity = async (options?: { markOffline?: boolean; isLoginPing?: boolean }) => {
      if (flushing) return;
      flushing = true;

      try {
        const today = getTodayIsoDate();
        const isOnlineNow =
          typeof navigator === 'undefined' || (navigator.onLine !== false && !isOfflineSession);

        // Drain hardware-accurate Media3 listening metrics (online + offline per date) on Android APK
        let nativeBuckets: NativeListeningBucket[] = [];
        if (isNative) {
          try {
            const drained = await SadifyAnalyticsNative.drainNativeListeningMetrics({ userId: uid });
            if (Array.isArray(drained?.buckets)) {
              nativeBuckets = drained.buckets;
            }
          } catch {
            // Native service might not be active
          }
        }

        const appDelta = appDeltaSeconds;
        const appDate = activeDateKey;
        const webOnline = webOnlineListeningSeconds;
        const webOffline = webOfflineListeningSeconds;
        const webRecordedAt = lastListeningRecordedAt;
        const webSongPlays: SongPlayDelta[] = Array.from(webSongMap.entries()).map(
          ([songId, val]) => ({
            song_id: songId,
            listening_seconds: val.listeningSeconds,
            play_count: val.playCount,
          })
        );

        // Reset local JS accumulators cleanly before network dispatch
        activeDateKey = today;
        appDeltaSeconds = 0;
        webOnlineListeningSeconds = 0;
        webOfflineListeningSeconds = 0;
        lastListeningRecordedAt = undefined;
        webSongMap.clear();
        try {
          window.localStorage.removeItem(`${CHECKPOINT_PREFIX}${uid}`);
        } catch {
          // Ignore
        }

        const queue = readOfflineQueue(uid);
        let liveOnlineListen = isNative ? 0 : webOnline;
        let liveOfflineListen = isNative ? 0 : webOffline;
        let liveSongPlays: SongPlayDelta[] = isNative ? [] : webSongPlays;
        let liveRecordedAt = webRecordedAt || new Date().toISOString();

        if (isNative) {
          for (const bucket of nativeBuckets) {
            const onlineSec = Math.max(0, Math.round(bucket.onlineListeningSeconds || 0));
            const offlineSec = Math.max(0, Math.round(bucket.offlineListeningSeconds || 0));
            const totalBucketListen = onlineSec + offlineSec;
            const bucketSongPlays: SongPlayDelta[] = (bucket.songStats ?? [])
              .filter((s) => s.songId && (s.listeningSeconds > 0 || s.playCount > 0))
              .map((s) => ({
                song_id: s.songId,
                listening_seconds: Math.max(0, Math.round(s.listeningSeconds || 0)),
                play_count: Math.max(0, Math.round(s.playCount || 0)),
              }));
            const bucketSongsDelta = bucketSongPlays.reduce((acc, s) => acc + s.play_count, 0);

            if (totalBucketListen === 0 && bucketSongsDelta === 0 && bucketSongPlays.length === 0) {
              continue;
            }

            // Today's online native listening rides on the active live heartbeat if online;
            // all offline/historical date buckets preserve their original date & time in offlineQueue.
            if (isOnlineNow && bucket.date === today && offlineSec === 0 && onlineSec > 0) {
              liveOnlineListen += onlineSec;
              if (bucket.recordedAtIso) {
                liveRecordedAt = bucket.recordedAtIso;
              }
              for (const sp of bucketSongPlays) {
                const prev = liveSongPlays.find((x) => x.song_id === sp.song_id);
                if (prev) {
                  prev.listening_seconds += sp.listening_seconds;
                  prev.play_count += sp.play_count;
                } else {
                  liveSongPlays.push(sp);
                }
              }
            } else {
              mergeIntoOfflineQueue(queue, {
                batchId: makeBatchId('off'),
                deviceId,
                platform,
                activeState: 'offline',
                activityDate: bucket.date || today,
                appDeltaSeconds: 0,
                listeningDeltaSeconds: totalBucketListen,
                onlineListeningDeltaSeconds: onlineSec,
                offlineListeningDeltaSeconds: offlineSec,
                songsPlayedDelta: bucketSongsDelta,
                currentSongId: null,
                songPlays: bucketSongPlays,
                isOfflineSync: true,
                recordedAt: bucket.recordedAtIso || new Date().toISOString(),
              });
            }
          }
        }

        const liveListenTotal = liveOnlineListen + liveOfflineListen;
        const liveSongsDelta = liveSongPlays.reduce((acc, item) => acc + item.play_count, 0);

        const currentBatch: HeartbeatPayload | null =
          appDelta > 0 ||
          liveListenTotal > 0 ||
          liveSongsDelta > 0 ||
          options?.isLoginPing ||
          options?.markOffline ||
          isOnlineNow
            ? {
                batchId: makeBatchId(isOnlineNow ? 'hb' : 'off'),
                deviceId,
                platform,
                activeState: options?.markOffline ? 'offline' : computeLiveState(),
                activityDate: appDate,
                appDeltaSeconds: appDelta,
                listeningDeltaSeconds: liveListenTotal,
                onlineListeningDeltaSeconds: liveOnlineListen,
                offlineListeningDeltaSeconds: liveOfflineListen,
                songsPlayedDelta: liveSongsDelta,
                currentSongId: options?.markOffline ? null : playbackRef.current.songId,
                songPlays: liveSongPlays,
                isLogin: Boolean(options?.isLoginPing),
                isOfflineSync: !isOnlineNow,
                recordedAt: liveRecordedAt,
              }
            : null;

        if (!isOnlineNow) {
          if (currentBatch && (appDelta > 0 || liveListenTotal > 0 || liveSongsDelta > 0)) {
            mergeIntoOfflineQueue(queue, { ...currentBatch, isOfflineSync: true });
          }
          writeOfflineQueue(uid, queue);
          return;
        }

        // Persist updated queue before replaying so any crash doesn't lose drained native metrics
        writeOfflineQueue(uid, queue);

        // Replay any pending offline/historical batches sequentially using idempotent batchIds
        const remainingQueue: HeartbeatPayload[] = [];
        for (let i = 0; i < queue.length; i += 1) {
          const item = queue[i];
          try {
            await recordActivityHeartbeat({ ...item, isOfflineSync: true });
          } catch {
            remainingQueue.push(...queue.slice(i));
            break;
          }
        }

        if (remainingQueue.length > 0) {
          if (currentBatch && (appDelta > 0 || liveListenTotal > 0 || liveSongsDelta > 0)) {
            mergeIntoOfflineQueue(remainingQueue, { ...currentBatch, isOfflineSync: true });
          }
          writeOfflineQueue(uid, remainingQueue);
          return;
        }

        writeOfflineQueue(uid, []);

        if (currentBatch) {
          try {
            await recordActivityHeartbeat(currentBatch);
          } catch {
            if (appDelta > 0 || liveListenTotal > 0 || liveSongsDelta > 0) {
              const fallbackQueue = readOfflineQueue(uid);
              mergeIntoOfflineQueue(fallbackQueue, { ...currentBatch, isOfflineSync: true });
              writeOfflineQueue(uid, fallbackQueue);
            }
          }
        }
      } finally {
        flushing = false;
      }
    };

    connectPresenceChannel();

    // Send initial login/session heartbeat immediately when online
    if (!sentLoginPing && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      sentLoginPing = true;
      void flushActivity({ isLoginPing: true });
    }

    // 1-second precision foreground & web playback sampler
    let tickCount = 0;
    const secondTimer = window.setInterval(() => {
      if (disposed) return;

      const isVisible =
        typeof document === 'undefined' ? true : document.visibilityState === 'visible';
      const pb = playbackRef.current;
      const activelyPlaying = pb.isPlaying && !pb.isBuffering;
      const recentlyInteracted = Date.now() - lastInteractionMs < IDLE_TIMEOUT_MS;

      // Roll over completed previous-day web metrics into offlineQueue so original date is preserved
      const currentDayKey = getTodayIsoDate();
      if (currentDayKey !== activeDateKey) {
        const prevSongs: SongPlayDelta[] = Array.from(webSongMap.entries()).map(([songId, val]) => ({
          song_id: songId,
          listening_seconds: val.listeningSeconds,
          play_count: val.playCount,
        }));
        const prevSongsDelta = prevSongs.reduce((acc, s) => acc + s.play_count, 0);
        const prevTotalListen = webOnlineListeningSeconds + webOfflineListeningSeconds;
        if (appDeltaSeconds > 0 || prevTotalListen > 0 || prevSongsDelta > 0) {
          const queue = readOfflineQueue(uid);
          mergeIntoOfflineQueue(queue, {
            batchId: makeBatchId('day'),
            deviceId,
            platform,
            activeState: 'offline',
            activityDate: activeDateKey,
            appDeltaSeconds,
            listeningDeltaSeconds: prevTotalListen,
            onlineListeningDeltaSeconds: webOnlineListeningSeconds,
            offlineListeningDeltaSeconds: webOfflineListeningSeconds,
            songsPlayedDelta: prevSongsDelta,
            currentSongId: null,
            songPlays: prevSongs,
            isOfflineSync: true,
            recordedAt: lastListeningRecordedAt || new Date().toISOString(),
          });
          writeOfflineQueue(uid, queue);
        }
        activeDateKey = currentDayKey;
        appDeltaSeconds = 0;
        webOnlineListeningSeconds = 0;
        webOfflineListeningSeconds = 0;
        lastListeningRecordedAt = undefined;
        webSongMap.clear();
      }

      // Foreground app usage: only counted when app is visible & actively used (not idle paused tab)
      if (nativeForeground && isVisible && (recentlyInteracted || activelyPlaying)) {
        appDeltaSeconds += 1;
      }

      // Web/iOS listening tracker (Android Native uses PlaybackService Media3 hardware clock instead)
      if (!isNative && activelyPlaying) {
        const onlineNow =
          (typeof navigator === 'undefined' || navigator.onLine !== false) && !isOfflineSession;
        if (onlineNow) {
          webOnlineListeningSeconds += 1;
        } else {
          webOfflineListeningSeconds += 1;
        }
        lastListeningRecordedAt = new Date().toISOString();
        const sid = pb.songId;
        if (sid) {
          if (webContinuousSongId !== sid) {
            webContinuousSongId = sid;
            webContinuousSecs = 0;
            webContinuousCounted = false;
          }
          webContinuousSecs += 1;

          const prev = webSongMap.get(sid) ?? { listeningSeconds: 0, playCount: 0 };
          prev.listeningSeconds += 1;
          if (!webContinuousCounted && webContinuousSecs >= 10) {
            webContinuousCounted = true;
            prev.playCount += 1;
          }
          webSongMap.set(sid, prev);
        }
      } else if (!activelyPlaying) {
        webContinuousSecs = 0;
        webContinuousCounted = false;
      }

      tickCount += 1;
      if (tickCount % 5 === 0) {
        saveCheckpoint();
        updatePresence();
      }
    }, 1000);

    // ~60s periodic heartbeat to Supabase
    const heartbeatTimer = window.setInterval(() => {
      void flushActivity();
    }, HEARTBEAT_INTERVAL_MS);

    const bumpInteraction = () => {
      lastInteractionMs = Date.now();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        saveCheckpoint();
        updatePresence();
        void flushActivity();
      } else {
        lastInteractionMs = Date.now();
        updatePresence();
      }
    };

    const handlePageHide = () => {
      saveCheckpoint();
      void flushActivity({ markOffline: true });
    };

    const handleOnline = () => {
      connectPresenceChannel();
      updatePresence(true);
      void flushActivity();
    };

    const handleOffline = () => {
      saveCheckpoint();
      updatePresence(true);
    };

    window.addEventListener('pointerdown', bumpInteraction, { passive: true });
    window.addEventListener('keydown', bumpInteraction, { passive: true });
    window.addEventListener('scroll', bumpInteraction, { passive: true });
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const appListenerPromise = isNative
      ? App.addListener('appStateChange', ({ isActive }) => {
          nativeForeground = isActive;
          if (isActive) {
            lastInteractionMs = Date.now();
            updatePresence(true);
            void flushActivity();
          } else {
            saveCheckpoint();
            updatePresence(true);
            void flushActivity();
          }
        })
      : null;

    return () => {
      disposed = true;
      window.clearInterval(secondTimer);
      window.clearInterval(heartbeatTimer);
      window.removeEventListener('pointerdown', bumpInteraction);
      window.removeEventListener('keydown', bumpInteraction);
      window.removeEventListener('scroll', bumpInteraction);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      void appListenerPromise?.then((handle) => handle.remove());

      void flushActivity({ markOffline: true });
      if (presenceChannel) {
        void presenceChannel.untrack();
        void supabase.removeChannel(presenceChannel);
        presenceChannel = null;
      }
      publishPresenceSnapshot({});
    };
  }, [user?.id, user?.status, user?.is_active, isOfflineSession, isNative]);
}
