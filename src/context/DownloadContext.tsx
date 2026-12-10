import { App } from '@capacitor/app';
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
import {
  cancelOfflineDownload,
  downloadSongOffline,
  getOfflineStorageStats,
  listNativeDownloadSnapshot,
  listUserDownloads,
  removeOfflineDownload,
  revokeAllOfflineObjectUrls,
  subscribeNativeDownloadEvents,
} from '../lib/offlineStorage';
import { resolveAudioStreamUrl } from '../lib/streamResolver';
import { isSupabaseConfigured } from '../lib/supabase';
import { recordTrendingEvent } from '../lib/trending';
import { getCachedStreamUrl, getPeekCachedCoverUrl } from '../lib/urlCache';
import type { DownloadedSongRecord, DownloadTaskProgress, Song } from '../types';
import { useAuth } from './AuthContext';

export interface DownloadContextValue {
  downloads: DownloadedSongRecord[];
  downloadedSongIds: Set<string>;
  downloadStates: Record<string, DownloadTaskProgress>;
  totalDownloadedBytes: number;
  availableStorageBytes?: number;
  isPersistentStorage: boolean;
  loadingDownloads: boolean;
  isDownloaded: (songId: string) => boolean;
  getDownloadState: (songId: string) => DownloadTaskProgress;
  getDownloadedRecord: (songId: string) => DownloadedSongRecord | undefined;
  downloadSong: (song: Song) => Promise<void>;
  downloadPlaylist: (songs: Song[]) => Promise<void>;
  cancelDownload: (songId: string) => Promise<void>;
  retryDownload: (song: Song) => Promise<void>;
  removeDownload: (songId: string) => Promise<void>;
  refreshDownloads: () => Promise<void>;
}

const DownloadContext = createContext<DownloadContextValue | null>(null);

const IDLE_PROGRESS: DownloadTaskProgress = {
  status: 'idle',
  progressPct: 0,
};

function createFallbackWavUrl(song: Song): string {
  const sampleRate = 8000;
  const duration = Math.max(10, Math.min(60, Math.floor(song.duration_seconds || 30)));
  const numSamples = sampleRate * duration;
  const buffer = new ArrayBuffer(44 + numSamples);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + numSamples, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  writeAscii(36, 'data');
  view.setUint32(40, numSamples, true);
  const samples = new Uint8Array(buffer, 44);
  for (let i = 0; i < numSamples; i += 1) {
    samples[i] = 128 + Math.round(Math.sin((Math.PI * 2 * 220 * i) / sampleRate) * 18);
  }
  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
}

export function DownloadProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [downloads, setDownloads] = useState<DownloadedSongRecord[]>([]);
  const downloadsRef = useRef(downloads);
  downloadsRef.current = downloads;
  const [downloadStates, setDownloadStates] = useState<Record<string, DownloadTaskProgress>>({});
  const [availableStorageBytes, setAvailableStorageBytes] = useState<number | undefined>(undefined);
  const [isPersistentStorage, setIsPersistentStorage] = useState<boolean>(false);
  const [loadingDownloads, setLoadingDownloads] = useState<boolean>(false);

  const activeUserIdRef = useRef<string | null>(null);
  const songsInFlightRef = useRef<Set<string>>(new Set());

  const refreshDownloads = useCallback(async () => {
    const uid = user?.id;
    if (!uid) {
      setDownloads([]);
      setDownloadStates({});
      setAvailableStorageBytes(undefined);
      return;
    }

    setLoadingDownloads(true);
    try {
      if (Capacitor.isNativePlatform()) {
        const [snapshot, stats] = await Promise.all([
          listNativeDownloadSnapshot(uid),
          getOfflineStorageStats(uid),
        ]);
        if (activeUserIdRef.current !== uid) return;

        setDownloads(snapshot.records);
        setAvailableStorageBytes(stats.availableBytes);
        setIsPersistentStorage(Boolean(stats.persisted));
        setDownloadStates((prev) => ({
          ...prev,
          ...snapshot.states,
        }));
      } else {
        const [records, stats] = await Promise.all([
          listUserDownloads(uid),
          getOfflineStorageStats(uid),
        ]);
        if (activeUserIdRef.current !== uid) return;

        setDownloads(records);
        setAvailableStorageBytes(stats.availableBytes);
        setIsPersistentStorage(Boolean(stats.persisted));
        setDownloadStates((prev) => {
          const next: Record<string, DownloadTaskProgress> = {};
          for (const [songId, st] of Object.entries(prev)) {
            if (st.status === 'downloading' || st.status === 'queued') {
              next[songId] = st;
            }
          }
          for (const rec of records) {
            next[rec.song.id] = { status: 'downloaded', progressPct: 100 };
          }
          return next;
        });
      }
    } catch (err) {
      console.error('[SADify] Failed to load offline downloads:', err);
    } finally {
      setLoadingDownloads(false);
    }
  }, [user?.id]);

  useEffect(() => {
    const uid = user?.id ?? null;
    if (activeUserIdRef.current && activeUserIdRef.current !== uid) {
      revokeAllOfflineObjectUrls();
      songsInFlightRef.current.clear();
    }
    activeUserIdRef.current = uid;
    void refreshDownloads();

    if (!uid || !Capacitor.isNativePlatform()) {
      return;
    }

    let unsubscribeNative: (() => void) | null = null;
    void subscribeNativeDownloadEvents({
      userId: uid,
      onProgress: (songId, pct) => {
        if (activeUserIdRef.current !== uid) return;
        setDownloadStates((prev) => ({
          ...prev,
          [songId]: { status: 'downloading', progressPct: pct },
        }));
      },
      onCompleted: (record) => {
        if (activeUserIdRef.current !== uid) return;
        setDownloads((prev) => [record, ...prev.filter((item) => item.song.id !== record.song.id)]);
        setDownloadStates((prev) => ({
          ...prev,
          [record.song.id]: { status: 'downloaded', progressPct: 100 },
        }));
        void recordTrendingEvent(record.song.id, 'download_completed', `${uid}:dl:${record.song.id}`);
        void getOfflineStorageStats(uid).then((stats) => {
          if (activeUserIdRef.current === uid) {
            setAvailableStorageBytes(stats.availableBytes);
            setIsPersistentStorage(Boolean(stats.persisted));
          }
        });
      },
      onFailed: (songId, errorMessage, cancelled) => {
        if (activeUserIdRef.current !== uid) return;
        setDownloadStates((prev) => ({
          ...prev,
          [songId]: cancelled
            ? IDLE_PROGRESS
            : {
                status: 'failed',
                progressPct: 0,
                errorMessage: errorMessage || 'Download failed',
              },
        }));
      },
    }).then((unsub) => {
      unsubscribeNative = unsub;
    });

    const appHandlePromise = App.addListener('appStateChange', ({ isActive }) => {
      if (isActive && activeUserIdRef.current === uid) {
        void refreshDownloads();
      }
    });

    return () => {
      unsubscribeNative?.();
      void appHandlePromise.then((handle) => handle.remove());
    };
  }, [user?.id, refreshDownloads]);

  const downloadedSongIds = useMemo(
    () => new Set(downloads.map((d) => d.song.id)),
    [downloads]
  );

  const totalDownloadedBytes = useMemo(
    () => downloads.reduce((sum, item) => sum + item.totalBytes, 0),
    [downloads]
  );

  const isDownloaded = useCallback(
    (songId: string) => downloadedSongIds.has(songId),
    [downloadedSongIds]
  );

  const getDownloadState = useCallback(
    (songId: string): DownloadTaskProgress => {
      if (downloadedSongIds.has(songId)) {
        return { status: 'downloaded', progressPct: 100 };
      }
      return downloadStates[songId] ?? IDLE_PROGRESS;
    },
    [downloadedSongIds, downloadStates]
  );

  const getDownloadedRecord = useCallback(
    (songId: string) => downloads.find((d) => d.song.id === songId),
    [downloads]
  );

  const downloadSong = useCallback(
    async (song: Song) => {
      const uid = user?.id;
      if (!uid) return;
      if (songsInFlightRef.current.has(song.id)) return;

      const alreadyExists = () => downloadsRef.current.some(
        (d) => d.userId === uid && (d.song.id === song.id || (Boolean(song.file_hash) && d.fileHash === song.file_hash))
      );
      const markAlreadyDownloaded = () => {
        setDownloadStates((prev) => ({
          ...prev,
          [song.id]: { status: 'downloaded', progressPct: 100 },
        }));
      };
      if (alreadyExists()) { markAlreadyDownloaded(); return; }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setDownloadStates((prev) => ({
          ...prev,
          [song.id]: {
            status: 'failed',
            progressPct: 0,
            errorMessage: 'Internet connection is required to download new tracks.',
          },
        }));
        return;
      }

      // Pre-check available device/browser storage when reported
      const latestStats = await getOfflineStorageStats(uid).catch(() => null);
      if (activeUserIdRef.current !== uid || songsInFlightRef.current.has(song.id)) return;
      if (alreadyExists()) { markAlreadyDownloaded(); return; }
      if (latestStats?.availableBytes !== undefined) {
        setAvailableStorageBytes(latestStats.availableBytes);
        const minNeeded = Math.max(song.file_size_bytes || 0, 2 * 1024 * 1024) + 15 * 1024 * 1024;
        if (latestStats.availableBytes > 0 && latestStats.availableBytes < minNeeded) {
          setDownloadStates((prev) => ({
            ...prev,
            [song.id]: {
              status: 'failed',
              progressPct: 0,
              errorMessage: 'Insufficient device storage — free up space and retry.',
            },
          }));
          return;
        }
      }

      songsInFlightRef.current.add(song.id);
      setDownloadStates((prev) => ({
        ...prev,
        [song.id]: { status: 'downloading', progressPct: 0 },
      }));

      let tempDevUrl: string | null = null;
      const runAttempt = async (allowRefreshRetry: boolean): Promise<DownloadedSongRecord> => {
        // Resolve fresh signed R2 URL using existing authenticated Edge Function flow (never exposing R2 keys)
        let audioUrl = await resolveAudioStreamUrl(song, { forceRefresh: true });
        let coverUrl = song.cover_url || getPeekCachedCoverUrl(song.cover_r2_key);

        if (!coverUrl && song.cover_r2_key) {
          const res = await getCachedStreamUrl(song.audio_r2_key, song.cover_r2_key).catch(
            () => null
          );
          coverUrl = res?.coverUrl ?? null;
        }

        if (!audioUrl) {
          if (!isSupabaseConfigured && import.meta.env.DEV) {
            tempDevUrl = createFallbackWavUrl(song);
            audioUrl = tempDevUrl;
          } else {
            throw new Error(`Unable to resolve authorized audio URL for "${song.title}".`);
          }
        }

        try {
          return await downloadSongOffline({
            userId: uid,
            song,
            audioUrl,
            coverUrl: coverUrl ?? null,
            onProgress: (pct) => {
              if (activeUserIdRef.current !== uid) return;
              setDownloadStates((prev) => ({
                ...prev,
                [song.id]: { status: 'downloading', progressPct: pct },
              }));
            },
          });
        } catch (err) {
          const needsRefresh = Boolean((err as { needsUrlRefresh?: boolean } | null)?.needsUrlRefresh);
          if (
            allowRefreshRetry &&
            needsRefresh &&
            (typeof navigator === 'undefined' || navigator.onLine !== false)
          ) {
            return await runAttempt(false);
          }
          throw err;
        }
      };

      try {
        const record = await runAttempt(true);

        if (activeUserIdRef.current !== uid) return;

        const updated = [record, ...downloadsRef.current.filter((item) => item.song.id !== song.id)];
        downloadsRef.current = updated;
        setDownloads(updated);
        setDownloadStates((prev) => ({
          ...prev,
          [song.id]: { status: 'downloaded', progressPct: 100 },
        }));
        void recordTrendingEvent(song.id, 'download_completed', `${uid}:dl:${song.id}`);

        const stats = await getOfflineStorageStats(uid);
        if (activeUserIdRef.current === uid) {
          setAvailableStorageBytes(stats.availableBytes);
          setIsPersistentStorage(Boolean(stats.persisted));
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Download failed';
        const wasCancelled =
          msg.toLowerCase().includes('abort') || msg.toLowerCase().includes('cancel');
        setDownloadStates((prev) => ({
          ...prev,
          [song.id]: wasCancelled
            ? IDLE_PROGRESS
            : {
                status: 'failed',
                progressPct: 0,
                errorMessage: msg,
              },
        }));
      } finally {
        songsInFlightRef.current.delete(song.id);
        if (tempDevUrl) {
          URL.revokeObjectURL(tempDevUrl);
        }
      }
    },
    [user?.id]
  );

  const downloadPlaylist = useCallback(
    async (songsToDownload: Song[]) => {
      const uid = user?.id;
      if (!uid || songsToDownload.length === 0) return;

      const missing = songsToDownload.filter((s) => !downloadedSongIds.has(s.id));
      for (const song of missing) {
        setDownloadStates((prev) => ({
          ...prev,
          [song.id]:
            prev[song.id]?.status === 'downloading'
              ? prev[song.id]
              : { status: 'queued', progressPct: 0 },
        }));
      }

      for (const song of missing) {
        if (activeUserIdRef.current !== uid) break;
        await downloadSong(song);
      }
    },
    [user?.id, downloadedSongIds, downloadSong]
  );

  const cancelDownload = useCallback(
    async (songId: string) => {
      const uid = user?.id;
      if (!uid) return;
      await cancelOfflineDownload(uid, songId);
      songsInFlightRef.current.delete(songId);
      setDownloadStates((prev) => ({
        ...prev,
        [songId]: IDLE_PROGRESS,
      }));
    },
    [user?.id]
  );

  const retryDownload = useCallback(
    async (song: Song) => {
      await downloadSong(song);
    },
    [downloadSong]
  );

  const removeDownload = useCallback(
    async (songId: string) => {
      const uid = user?.id;
      if (!uid) return;
      const target = downloads.find((d) => d.song.id === songId);
      if (!target) return;

      await removeOfflineDownload(uid, target);
      setDownloads((prev) => prev.filter((d) => d.song.id !== songId));
      setDownloadStates((prev) => ({
        ...prev,
        [songId]: IDLE_PROGRESS,
      }));

      const stats = await getOfflineStorageStats(uid);
      if (activeUserIdRef.current === uid) {
        setAvailableStorageBytes(stats.availableBytes);
      }
    },
    [user?.id, downloads]
  );

  const value = useMemo<DownloadContextValue>(
    () => ({
      downloads,
      downloadedSongIds,
      downloadStates,
      totalDownloadedBytes,
      availableStorageBytes,
      isPersistentStorage,
      loadingDownloads,
      isDownloaded,
      getDownloadState,
      getDownloadedRecord,
      downloadSong,
      downloadPlaylist,
      cancelDownload,
      retryDownload,
      removeDownload,
      refreshDownloads,
    }),
    [
      downloads,
      downloadedSongIds,
      downloadStates,
      totalDownloadedBytes,
      availableStorageBytes,
      isPersistentStorage,
      loadingDownloads,
      isDownloaded,
      getDownloadState,
      getDownloadedRecord,
      downloadSong,
      downloadPlaylist,
      cancelDownload,
      retryDownload,
      removeDownload,
      refreshDownloads,
    ]
  );

  return <DownloadContext.Provider value={value}>{children}</DownloadContext.Provider>;
}

export function useDownloads(): DownloadContextValue {
  const ctx = useContext(DownloadContext);
  if (!ctx) {
    throw new Error('useDownloads must be used within a DownloadProvider');
  }
  return ctx;
}
