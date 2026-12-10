import { Capacitor } from '@capacitor/core';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { nativeAudioBridge } from '../lib/nativeAudioBridge';
import { resolveOfflineMediaUrls } from '../lib/offlineStorage';
import { resolveAudioStreamUrl } from '../lib/streamResolver';
import { recordTrendingEvent } from '../lib/trending';
import { getPeekCachedCoverUrl } from '../lib/urlCache';
import type { PlaybackState, RepeatMode, Song } from '../types';
import { useAuth } from './AuthContext';
import { useDownloads } from './DownloadContext';
import { useLibrary } from './LibraryContext';

export interface PlayerContextValue {
  playbackState: PlaybackState;
  currentSong: Song | null;
  queue: Song[];
  activeQueue: Song[];
  originalQueue: Song[];
  isPlaying: boolean;
  isBuffering: boolean;
  isOfflinePlayback: boolean;
  canPlaySong: (songId: string) => boolean;
  playbackError: string | null;
  currentTime: number;
  duration: number;
  shuffle: boolean;
  repeat: RepeatMode;
  isFullPlayerOpen: boolean;
  favoriteIds: string[];
  clearPlaybackError: () => void;
  retryPlayback: () => Promise<void>;
  openFullPlayer: () => void;
  closeFullPlayer: () => void;
  playSong: (song: Song, queueOverride?: Song[]) => Promise<void>;
  playSongNow: (song: Song, contextList?: Song[]) => Promise<void>;
  playNextInQueue: (song: Song) => Promise<void>;
  addToQueue: (song: Song) => Promise<void>;
  removeFromQueue: (index: number) => Promise<void>;
  reorderQueue: (fromIndex: number, toIndex: number) => Promise<void>;
  togglePlayPause: () => Promise<void>;
  playNext: () => Promise<void>;
  playPrevious: () => Promise<void>;
  seekTo: (positionSeconds: number) => Promise<void>;
  toggleShuffle: () => Promise<void>;
  cycleRepeat: () => Promise<void>;
  toggleFavorite: (songId: string) => void;
  isFavorite: (songId: string) => boolean;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

const REPEAT_CYCLE: RepeatMode[] = ['off', 'all', 'one'];

export function PlayerProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { isOffline: isOfflinePlayback } = useNetworkStatus();
  const { downloads } = useDownloads();
  const availableOfflineIds = useMemo(() => new Set(downloads.filter((record) => record.userId === user?.id).map((record) => record.song.id)), [downloads, user?.id]);
  const canPlaySong = useCallback((songId: string) => !isOfflinePlayback || availableOfflineIds.has(songId), [availableOfflineIds, isOfflinePlayback]);
  const { songs, favoritesByUser, toggleFavoriteForUser, recordRecentlyPlayed } = useLibrary();

  const [playbackState, setPlaybackState] = useState<PlaybackState>(() =>
    nativeAudioBridge.getCurrentState()
  );
  const [isFullPlayerOpen, setIsFullPlayerOpen] = useState(false);
  const [dismissedError, setDismissedError] = useState(false);
  const [offlineError, setOfflineError] = useState<string | null>(null);
  const offlineRef = useRef(isOfflinePlayback);

  const prefetchedNextKeyRef = useRef<string | null>(null);
  const activeTrackIdRef = useRef<string | null>(null);
  const continuousSecondsRef = useRef<number>(0);
  const recordedPlayForTrackRef = useRef<boolean>(false);
  const userIdRef = useRef<string | null>(user?.id ?? null);

  useEffect(() => { offlineRef.current = isOfflinePlayback; }, [isOfflinePlayback]);

  useEffect(() => {
    const previousOwner = userIdRef.current;
    userIdRef.current = user?.id ?? null;
    if (previousOwner && previousOwner !== userIdRef.current) {
      setIsFullPlayerOpen(false);
      setOfflineError(null);
      void nativeAudioBridge.loadQueue([], 0, false);
    }
  }, [user?.id]);

  useEffect(() => {
    nativeAudioBridge.setLocalTrackResolver(async (song) => {
      const local = await resolveOfflineMediaUrls(userIdRef.current, song.id);
      if (!local.audioUrl) {
        return { streamUrl: null, coverUrl: null };
      }
      const coverForNotification = Capacitor.isNativePlatform()
        ? local.coverUrl
        : local.coverUrl || song.cover_url || getPeekCachedCoverUrl(song.cover_r2_key);
      return { streamUrl: local.audioUrl, coverUrl: coverForNotification };
    });

    nativeAudioBridge.setStreamUrlResolver(async (song, options) => {
      const local = await resolveOfflineMediaUrls(userIdRef.current, song.id);
      if (local.audioUrl) {
        return {
          streamUrl: local.audioUrl,
          coverUrl: local.coverUrl || song.cover_url || getPeekCachedCoverUrl(song.cover_r2_key),
        };
      }
      if (!userIdRef.current || offlineRef.current || !navigator.onLine) throw new Error('Only downloaded tracks are available offline.');
      const streamUrl = await resolveAudioStreamUrl(song, options);
      const coverUrl = song.cover_url || getPeekCachedCoverUrl(song.cover_r2_key);
      return { streamUrl, coverUrl };
    });

    const unsubState = nativeAudioBridge.onStateChange((nextState) => {
      setPlaybackState(nextState);
      if (nextState.errorMessage) {
        setDismissedError(false);
      }
    });

    const unsubTrack = nativeAudioBridge.onTrackChange((song) => {
      prefetchedNextKeyRef.current = null;
      activeTrackIdRef.current = song?.id ?? null;
      continuousSecondsRef.current = 0;
      recordedPlayForTrackRef.current = false;
      setDismissedError(false);
    });

    return () => {
      unsubState();
      unsubTrack();
    };
  }, []);

  // Record recently_played only after >= 10 continuous seconds of active playback
  useEffect(() => {
    const songId = playbackState.currentSong?.id;
    if (!songId || !playbackState.isPlaying || playbackState.isBuffering) {
      return;
    }
    if (recordedPlayForTrackRef.current) {
      return;
    }

    const timer = window.setInterval(() => {
      if (activeTrackIdRef.current !== songId || recordedPlayForTrackRef.current) {
        return;
      }
      continuousSecondsRef.current += 1;
      if (continuousSecondsRef.current >= 10) {
        recordedPlayForTrackRef.current = true;
        void recordRecentlyPlayed(songId);
        if (userIdRef.current) {
          const bucket = Math.floor(Date.now() / 60000);
          void recordTrendingEvent(songId, 'play', `${userIdRef.current}:${songId}:${bucket}`);
        }
      }
    }, 1000);

    return () => {
      window.clearInterval(timer);
    };
  }, [
    playbackState.currentSong?.id,
    playbackState.isPlaying,
    playbackState.isBuffering,
    recordRecentlyPlayed,
  ]);

  // Pre-fetch next track presigned audio URL at >= 75% progress or <= 20s remaining
  useEffect(() => {
    const { currentSong, queue, currentIndex, positionSeconds, durationSeconds, repeat } =
      playbackState;

    if (!currentSong || queue.length === 0 || durationSeconds <= 0) return;

    const nearEnd =
      positionSeconds / durationSeconds >= 0.75 || durationSeconds - positionSeconds <= 20;
    if (!nearEnd) return;

    const nextIdx =
      currentIndex + 1 < queue.length ? currentIndex + 1 : repeat === 'all' ? 0 : -1;
    if (nextIdx < 0) return;

    const nextSong = queue[nextIdx];
    if (!nextSong || nextSong.id === currentSong.id) return;

    const prefetchMarker = `${currentSong.id}->${nextSong.id}`;
    if (prefetchedNextKeyRef.current === prefetchMarker) return;

    prefetchedNextKeyRef.current = prefetchMarker;
    void resolveOfflineMediaUrls(userIdRef.current, nextSong.id)
      .then((local) => {
        if (local.audioUrl) {
          return nativeAudioBridge.updateQueuedTrackUrl(
            nextIdx,
            nextSong,
            local.audioUrl,
            local.coverUrl
          );
        }
        if (!userIdRef.current || offlineRef.current || !navigator.onLine) return;
        return resolveAudioStreamUrl(nextSong).then((streamUrl) => {
          if (!streamUrl) return;
          const coverUrl = nextSong.cover_url || getPeekCachedCoverUrl(nextSong.cover_r2_key);
          return nativeAudioBridge.updateQueuedTrackUrl(nextIdx, nextSong, streamUrl, coverUrl);
        });
      })
      .catch(() => {
        // Non-fatal background prefetch error
      });
  }, [playbackState]);

  const favoriteIds = useMemo(() => {
    if (!user) return [];
    return favoritesByUser[user.id] ?? [];
  }, [user, favoritesByUser]);

  const clearPlaybackError = useCallback(() => { setDismissedError(true); setOfflineError(null); }, []);
  const retryPlayback = useCallback(async () => {
    setDismissedError(false);
    setOfflineError(null);
    const current = nativeAudioBridge.getCurrentState().currentSong;
    if (current && canPlaySong(current.id)) await nativeAudioBridge.retryCurrentTrack();
  }, [canPlaySong]);
  const openFullPlayer = useCallback(() => setIsFullPlayerOpen(true), []);
  const closeFullPlayer = useCallback(() => setIsFullPlayerOpen(false), []);

  const playSongNow = useCallback(
    async (song: Song, contextList?: Song[]) => {
      if (!canPlaySong(song.id) || (isOfflinePlayback && !(await resolveOfflineMediaUrls(user?.id, song.id)).audioUrl)) {
        setOfflineError('Only downloaded tracks are available offline.');
        return;
      }
      setOfflineError(null);
      const list = (contextList?.length ? contextList : songs).filter((item) => canPlaySong(item.id));
      const startIndex = list.findIndex((item) => item.id === song.id);
      await nativeAudioBridge.loadQueue(startIndex < 0 ? [song, ...list] : list, Math.max(0, startIndex), true);
    },
    [canPlaySong, isOfflinePlayback, songs, user?.id]
  );

  const playNextInQueue = useCallback(async (song: Song) => {
    if (canPlaySong(song.id)) await nativeAudioBridge.insertNext(song);
  }, [canPlaySong]);

  const addToQueue = useCallback(async (song: Song) => {
    if (canPlaySong(song.id)) await nativeAudioBridge.addToQueue(song);
  }, [canPlaySong]);

  const removeFromQueue = useCallback(async (index: number) => {
    await nativeAudioBridge.removeFromQueue(index);
  }, []);

  const reorderQueue = useCallback(async (fromIndex: number, toIndex: number) => {
    await nativeAudioBridge.reorderQueue(fromIndex, toIndex);
  }, []);

  const togglePlayPause = useCallback(async () => {
    if (playbackState.isPlaying) {
      await nativeAudioBridge.pause();
    } else {
      if (playbackState.currentSong && canPlaySong(playbackState.currentSong.id)) await nativeAudioBridge.play();
    }
  }, [canPlaySong, playbackState.currentSong, playbackState.isPlaying]);

  const moveInQueue = useCallback(async (direction: 1 | -1) => {
    const { queue, currentIndex, repeat } = nativeAudioBridge.getCurrentState();
    if (!isOfflinePlayback || queue.every((song) => canPlaySong(song.id))) {
      await (direction === 1 ? nativeAudioBridge.next() : nativeAudioBridge.previous());
      return;
    }
    const earlier = queue.slice(0, currentIndex);
    const later = queue.slice(currentIndex + 1);
    const candidates = direction === 1
      ? [...later, ...(repeat === 'all' ? earlier : [])]
      : [...earlier.reverse(), ...(repeat === 'all' ? later.reverse() : [])];
    const local = candidates.find((song) => canPlaySong(song.id));
    if (local) await playSongNow(local, queue);
  }, [canPlaySong, isOfflinePlayback, playSongNow]);

  const playNext = useCallback(() => moveInQueue(1), [moveInQueue]);
  const playPrevious = useCallback(() => moveInQueue(-1), [moveInQueue]);

  const seekTo = useCallback(async (positionSeconds: number) => {
    await nativeAudioBridge.seekTo(positionSeconds);
  }, []);

  const toggleShuffle = useCallback(async () => {
    await nativeAudioBridge.setShuffle(!playbackState.shuffle);
  }, [playbackState.shuffle]);

  const cycleRepeat = useCallback(async () => {
    const idx = REPEAT_CYCLE.indexOf(playbackState.repeat);
    const nextMode = REPEAT_CYCLE[(idx + 1) % REPEAT_CYCLE.length];
    await nativeAudioBridge.setRepeat(nextMode);
  }, [playbackState.repeat]);

  const toggleFavorite = useCallback(
    (songId: string) => {
      if (!user) return;
      void toggleFavoriteForUser(user.id, songId);
    },
    [user, toggleFavoriteForUser]
  );

  const isFavorite = useCallback(
    (songId: string) => favoriteIds.includes(songId),
    [favoriteIds]
  );

  useEffect(() => {
    const song = playbackState.currentSong;
    if (isOfflinePlayback && playbackState.isPlaying && song && !canPlaySong(song.id)) {
      void nativeAudioBridge.pause();
    }
  }, [canPlaySong, isOfflinePlayback, playbackState.currentSong, playbackState.isPlaying]);

  const playbackError = offlineError ?? (dismissedError ? null : (playbackState.errorMessage ?? null));
  const isBuffering = Boolean(playbackState.isBuffering || playbackState.status === 'loading');

  // Pause and close player automatically if user is signed out or deactivated mid-session
  useEffect(() => {
    if (!user && playbackState.currentSong) {
      setIsFullPlayerOpen(false);
      void nativeAudioBridge.pause();
    }
  }, [user, playbackState.currentSong]);

  const value = useMemo<PlayerContextValue>(
    () => ({
      playbackState,
      currentSong: playbackState.currentSong,
      queue: playbackState.queue,
      activeQueue: playbackState.queue,
      originalQueue: playbackState.originalQueue ?? playbackState.queue,
      isPlaying: playbackState.isPlaying,
      isBuffering,
      isOfflinePlayback,
      canPlaySong,
      playbackError,
      currentTime: playbackState.positionSeconds,
      duration: playbackState.durationSeconds,
      shuffle: playbackState.shuffle,
      repeat: playbackState.repeat,
      isFullPlayerOpen,
      favoriteIds,
      clearPlaybackError,
      retryPlayback,
      openFullPlayer,
      closeFullPlayer,
      playSong: playSongNow,
      playSongNow,
      playNextInQueue,
      addToQueue,
      removeFromQueue,
      reorderQueue,
      togglePlayPause,
      playNext,
      playPrevious,
      seekTo,
      toggleShuffle,
      cycleRepeat,
      toggleFavorite,
      isFavorite,
    }),
    [
      playbackState,
      isBuffering,
      isOfflinePlayback,
      canPlaySong,
      playbackError,
      isFullPlayerOpen,
      favoriteIds,
      clearPlaybackError,
      retryPlayback,
      openFullPlayer,
      closeFullPlayer,
      playSongNow,
      playNextInQueue,
      addToQueue,
      removeFromQueue,
      reorderQueue,
      togglePlayPause,
      playNext,
      playPrevious,
      seekTo,
      toggleShuffle,
      cycleRepeat,
      toggleFavorite,
      isFavorite,
    ]
  );

  return <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>;
}

export function usePlayer(): PlayerContextValue {
  const ctx = useContext(PlayerContext);
  if (!ctx) {
    throw new Error('usePlayer must be used within a PlayerProvider');
  }
  return ctx;
}
