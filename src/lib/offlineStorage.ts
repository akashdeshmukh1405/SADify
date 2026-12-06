import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { DownloadedSongRecord, Song } from '../types';

interface NativeOfflineTrackRow {
  userId: string;
  songId: string;
  fileHash: string;
  songJson: string;
  audioPath: string;
  audioUri: string;
  coverPath: string | null;
  coverUri: string | null;
  expectedBytes: number;
  audioSizeBytes: number;
  coverSizeBytes: number;
  totalBytes: number;
  status: 'queued' | 'downloading' | 'completed' | 'failed';
  progressPct: number;
  bytesDownloaded: number;
  errorMessage: string | null;
  downloadedAt: string;
}

interface SadifyOfflineNativePlugin {
  enqueuePrivateDownload(options: {
    userId: string;
    songId: string;
    fileHash: string;
    songTitle: string;
    songJson: string;
    audioUrl: string;
    coverUrl?: string;
    extension?: string;
    expectedBytes?: number;
  }): Promise<{
    enqueued: boolean;
    alreadyDownloaded: boolean;
    record?: NativeOfflineTrackRow;
  }>;
  listNativeDownloads(options: {
    userId: string;
  }): Promise<{
    records: NativeOfflineTrackRow[];
    states: NativeOfflineTrackRow[];
  }>;
  cancelPrivateDownload(options: { userId: string; songId: string }): Promise<void>;
  deletePrivateTrack(options: {
    userId: string;
    songId?: string;
    audioPath?: string;
    coverPath?: string | null;
  }): Promise<void>;
  checkPrivateFileExists(options: {
    userId: string;
    songId?: string;
    audioPath?: string;
    coverPath?: string | null;
  }): Promise<{
    exists: boolean;
    audioUri: string | null;
    coverUri: string | null;
    totalBytes: number;
  }>;
  getPrivateStorageStats(options: {
    userId: string;
  }): Promise<{ usedBytes: number; availableBytes: number }>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (data: {
      userId: string;
      songId: string;
      progressPct: number;
      bytesDownloaded: number;
      totalBytes: number;
    }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'downloadCompleted',
    listenerFunc: (data: NativeOfflineTrackRow) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'downloadFailed',
    listenerFunc: (data: {
      userId: string;
      songId: string;
      errorMessage: string;
      needsUrlRefresh?: boolean;
      cancelled?: boolean;
    }) => void
  ): Promise<PluginListenerHandle>;
}

const SadifyAudioOffline = registerPlugin<SadifyOfflineNativePlugin>('SadifyAudio');

const IDB_NAME = 'sadify_offline_db';
const IDB_VERSION = 1;
const STORE_RECORDS = 'records';
const STORE_BLOBS = 'blobs';

interface StoredRecordEntry {
  compositeKey: string;
  userId: string;
  songId: string;
  fileHash: string;
  record: DownloadedSongRecord;
}

interface StoredBlobEntry {
  compositeKey: string;
  userId: string;
  songId: string;
  audioBlob: Blob;
  coverBlob: Blob | null;
}

const activeWebAborts = new Map<string, AbortController>();
const objectUrlCache = new Map<string, { audioUrl: string; coverUrl: string | null }>();
const peekCoverMap = new Map<string, string>();

function makeCompositeKey(userId: string, songId: string): string {
  return `${userId}::${songId}`;
}

function getExtensionFromSong(song: Song, audioUrl: string): string {
  const cleanUrl = audioUrl.split('?')[0] ?? '';
  const urlExt = cleanUrl.split('.').pop()?.toLowerCase();
  if (urlExt && ['mp3', 'm4a', 'aac', 'ogg', 'flac', 'wav'].includes(urlExt)) {
    return urlExt;
  }
  const keyExt = song.audio_r2_key?.split('.').pop()?.toLowerCase();
  if (keyExt && ['mp3', 'm4a', 'aac', 'ogg', 'flac', 'wav'].includes(keyExt)) {
    return keyExt;
  }
  return 'mp3';
}

function nativeRowToRecord(row: NativeOfflineTrackRow): DownloadedSongRecord | null {
  try {
    const parsedSong = JSON.parse(row.songJson) as Song;
    if (!parsedSong?.id) return null;
    const record: DownloadedSongRecord = {
      userId: row.userId,
      song: {
        ...parsedSong,
        cover_url: undefined,
        stream_url: undefined,
      },
      fileHash: row.fileHash || parsedSong.file_hash || parsedSong.id,
      audioSizeBytes: row.audioSizeBytes,
      coverSizeBytes: row.coverSizeBytes,
      totalBytes: row.totalBytes || row.audioSizeBytes + row.coverSizeBytes,
      downloadedAt: row.downloadedAt,
      audioPath: row.audioPath,
      audioUri: row.audioUri,
      coverPath: row.coverPath ?? null,
      coverUri: row.coverUri ?? null,
      storageBackend: 'android-private',
    };
    if (record.coverUri) {
      peekCoverMap.set(
        makeCompositeKey(row.userId, parsedSong.id),
        Capacitor.convertFileSrc(record.coverUri)
      );
    }
    return record;
  } catch {
    return null;
  }
}

const nativePathCache = new Map<string, { audioPath: string; coverPath: string | null }>();

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Offline IndexedDB storage is not supported in this browser.'));
      return;
    }

    const request = indexedDB.open(IDB_NAME, IDB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_RECORDS)) {
        const recordStore = db.createObjectStore(STORE_RECORDS, { keyPath: 'compositeKey' });
        recordStore.createIndex('by_user', 'userId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        const blobStore = db.createObjectStore(STORE_BLOBS, { keyPath: 'compositeKey' });
        blobStore.createIndex('by_user', 'userId', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('Unable to open offline storage database.'));
  });
}

async function idbGetAllForUser(userId: string): Promise<DownloadedSongRecord[]> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_RECORDS, 'readonly');
    const store = tx.objectStore(STORE_RECORDS);
    const index = store.index('by_user');
    const req = index.getAll(userId);
    req.onsuccess = () => {
      const entries = (req.result as StoredRecordEntry[]) ?? [];
      resolve(
        entries
          .map((e) => e.record)
          .sort((a, b) => b.downloadedAt.localeCompare(a.downloadedAt))
      );
    };
    req.onerror = () => reject(req.error ?? new Error('Failed to load offline downloads.'));
  });
}

async function idbPutRecordAndBlob(
  recordEntry: StoredRecordEntry,
  blobEntry: StoredBlobEntry
): Promise<void> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_RECORDS, STORE_BLOBS], 'readwrite');
    tx.objectStore(STORE_RECORDS).put(recordEntry);
    tx.objectStore(STORE_BLOBS).put(blobEntry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => {
      const err = tx.error;
      if (err && err.name === 'QuotaExceededError') {
        reject(
          new Error(
            'Browser offline storage is full. Remove existing downloads to free up space.'
          )
        );
      } else {
        reject(err ?? new Error('Failed to save offline track to browser storage.'));
      }
    };
    tx.onabort = () => {
      const err = tx.error;
      if (err && err.name === 'QuotaExceededError') {
        reject(
          new Error(
            'Browser offline storage is full. Remove existing downloads to free up space.'
          )
        );
      } else {
        reject(err ?? new Error('Offline download storage transaction aborted.'));
      }
    };
  });
}

async function idbGetBlobs(compositeKey: string): Promise<StoredBlobEntry | null> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BLOBS, 'readonly');
    const req = tx.objectStore(STORE_BLOBS).get(compositeKey);
    req.onsuccess = () => resolve((req.result as StoredBlobEntry | undefined) ?? null);
    req.onerror = () => reject(req.error ?? new Error('Failed to read offline audio.'));
  });
}

async function idbDeleteForSong(compositeKey: string): Promise<void> {
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_RECORDS, STORE_BLOBS], 'readwrite');
    tx.objectStore(STORE_RECORDS).delete(compositeKey);
    tx.objectStore(STORE_BLOBS).delete(compositeKey);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to remove offline track.'));
  });
}

function revokeCachedObjectUrls(compositeKey: string): void {
  const existing = objectUrlCache.get(compositeKey);
  if (existing && typeof URL !== 'undefined' && URL.revokeObjectURL) {
    if (existing.audioUrl.startsWith('blob:')) URL.revokeObjectURL(existing.audioUrl);
    if (existing.coverUrl && existing.coverUrl.startsWith('blob:')) {
      URL.revokeObjectURL(existing.coverUrl);
    }
  }
  objectUrlCache.delete(compositeKey);
  peekCoverMap.delete(compositeKey);
}

export function revokeAllOfflineObjectUrls(): void {
  for (const key of Array.from(objectUrlCache.keys())) {
    revokeCachedObjectUrls(key);
  }
}

export function peekOfflineCoverUrl(userId: string | null | undefined, songId: string): string | null {
  if (!userId || !songId) return null;
  const compositeKey = makeCompositeKey(userId, songId);
  return peekCoverMap.get(compositeKey) ?? null;
}

export async function listNativeDownloadSnapshot(userId: string): Promise<{
  records: DownloadedSongRecord[];
  states: Record<string, { status: 'queued' | 'downloading' | 'downloaded' | 'failed'; progressPct: number; errorMessage?: string }>;
}> {
  if (!userId || !Capacitor.isNativePlatform()) {
    return { records: [], states: {} };
  }

  const res = await SadifyAudioOffline.listNativeDownloads({ userId });
  const records: DownloadedSongRecord[] = [];
  for (const row of res.records ?? []) {
    const mapped = nativeRowToRecord(row);
    if (mapped) {
      nativePathCache.set(makeCompositeKey(userId, mapped.song.id), {
        audioPath: row.audioPath,
        coverPath: row.coverPath ?? null,
      });
      records.push(mapped);
    }
  }

  const states: Record<
    string,
    { status: 'queued' | 'downloading' | 'downloaded' | 'failed'; progressPct: number; errorMessage?: string }
  > = {};
  for (const row of res.states ?? []) {
    if (row.status === 'completed') {
      states[row.songId] = { status: 'downloaded', progressPct: 100 };
    } else {
      states[row.songId] = {
        status: row.status,
        progressPct: row.progressPct ?? 0,
        errorMessage: row.errorMessage ?? undefined,
      };
    }
  }

  return {
    records: records.sort((a, b) => b.downloadedAt.localeCompare(a.downloadedAt)),
    states,
  };
}

export async function listUserDownloads(userId: string): Promise<DownloadedSongRecord[]> {
  if (!userId) return [];

  if (Capacitor.isNativePlatform()) {
    const snap = await listNativeDownloadSnapshot(userId);
    return snap.records;
  }

  return idbGetAllForUser(userId);
}

export async function resolveOfflineMediaUrls(
  userId: string | null | undefined,
  songId: string
): Promise<{ audioUrl: string | null; coverUrl: string | null }> {
  if (!userId || !songId) {
    return { audioUrl: null, coverUrl: null };
  }

  const compositeKey = makeCompositeKey(userId, songId);

  if (Capacitor.isNativePlatform()) {
    const cachedPaths = nativePathCache.get(compositeKey);
    try {
      const check = await SadifyAudioOffline.checkPrivateFileExists({
        userId,
        songId,
        audioPath: cachedPaths?.audioPath,
        coverPath: cachedPaths?.coverPath ?? null,
      });
      if (!check.exists || !check.audioUri) {
        return { audioUrl: null, coverUrl: null };
      }
      if (check.coverUri) {
        peekCoverMap.set(compositeKey, Capacitor.convertFileSrc(check.coverUri));
      }
      return {
        audioUrl: check.audioUri,
        coverUrl: check.coverUri ?? null,
      };
    } catch {
      return { audioUrl: null, coverUrl: null };
    }
  }

  const cached = objectUrlCache.get(compositeKey);
  if (cached) {
    return cached;
  }

  try {
    const blobs = await idbGetBlobs(compositeKey);
    if (!blobs?.audioBlob) {
      return { audioUrl: null, coverUrl: null };
    }
    const audioUrl = URL.createObjectURL(blobs.audioBlob);
    const coverUrl = blobs.coverBlob ? URL.createObjectURL(blobs.coverBlob) : null;
    const entry = { audioUrl, coverUrl };
    objectUrlCache.set(compositeKey, entry);
    if (coverUrl) {
      peekCoverMap.set(compositeKey, coverUrl);
    }
    return entry;
  } catch {
    return { audioUrl: null, coverUrl: null };
  }
}

async function fetchStreamWithProgress(
  url: string,
  signal: AbortSignal,
  onProgress: (pct: number) => void
): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch(url, { signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine !== false) {
      throw new Error(
        'Browser download blocked by storage CORS or network policy. Use the SADify Android APK or verify R2 CORS includes this domain.'
      );
    }
    throw new Error('Internet connection lost during download.');
  }

  if (!response.ok) {
    throw new Error(`Download failed with HTTP ${response.status}`);
  }

  const contentType = response.headers.get('content-type') || 'audio/mpeg';
  const totalHeader = Number(response.headers.get('content-length') || 0);
  const reader = response.body?.getReader();

  if (!reader) {
    const blob = await response.blob();
    onProgress(100);
    return blob;
  }

  const chunks: Uint8Array[] = [];
  let loaded = 0;
  let lastPct = -1;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      if (totalHeader > 0) {
        const pct = Math.min(99, Math.round((loaded / totalHeader) * 100));
        if (pct !== lastPct) {
          lastPct = pct;
          onProgress(pct);
        }
      }
    }
  }

  onProgress(100);
  const blobParts: BlobPart[] = chunks.map((chunk) => chunk.slice().buffer);
  return new Blob(blobParts, { type: contentType });
}

export async function downloadSongOffline(params: {
  userId: string;
  song: Song;
  audioUrl: string;
  coverUrl: string | null;
  onProgress: (pct: number) => void;
}): Promise<DownloadedSongRecord> {
  const { userId, song, audioUrl, coverUrl, onProgress } = params;
  const existingList = await listUserDownloads(userId);
  const existingDuplicate = existingList.find(
    (item) =>
      item.song.id === song.id ||
      (Boolean(song.file_hash) && item.fileHash === song.file_hash)
  );
  if (existingDuplicate) {
    onProgress(100);
    return existingDuplicate;
  }

  const ext = getExtensionFromSong(song, audioUrl);
  const fileHash = song.file_hash || song.id;

  if (Capacitor.isNativePlatform()) {
    return await new Promise<DownloadedSongRecord>((resolve, reject) => {
      const handles: PluginListenerHandle[] = [];
      let settled = false;

      const cleanup = () => {
        for (const h of handles) {
          void h.remove();
        }
      };

      void (async () => {
        try {
          handles.push(
            await SadifyAudioOffline.addListener('downloadProgress', (ev) => {
              if (ev.userId === userId && ev.songId === song.id) {
                onProgress(ev.progressPct);
              }
            })
          );
          handles.push(
            await SadifyAudioOffline.addListener('downloadCompleted', (row) => {
              if (settled || row.userId !== userId || row.songId !== song.id) return;
              const mapped = nativeRowToRecord(row);
              if (mapped) {
                settled = true;
                nativePathCache.set(makeCompositeKey(userId, song.id), {
                  audioPath: row.audioPath,
                  coverPath: row.coverPath ?? null,
                });
                cleanup();
                onProgress(100);
                resolve(mapped);
              }
            })
          );
          handles.push(
            await SadifyAudioOffline.addListener('downloadFailed', (ev) => {
              if (settled || ev.userId !== userId || ev.songId !== song.id) return;
              settled = true;
              cleanup();
              const err = new Error(ev.errorMessage || 'Native download failed') as Error & {
                needsUrlRefresh?: boolean;
              };
              err.needsUrlRefresh = Boolean(ev.needsUrlRefresh);
              reject(err);
            })
          );

          const cleanSong: Song = {
            ...song,
            cover_url: undefined,
            stream_url: undefined,
          };
          const enqueueRes = await SadifyAudioOffline.enqueuePrivateDownload({
            userId,
            songId: song.id,
            fileHash,
            songTitle: song.title,
            songJson: JSON.stringify(cleanSong),
            audioUrl,
            coverUrl: coverUrl ?? '',
            extension: ext,
            expectedBytes: song.file_size_bytes || 0,
          });

          if (!settled && enqueueRes.alreadyDownloaded && enqueueRes.record) {
            const mapped = nativeRowToRecord(enqueueRes.record);
            if (mapped) {
              settled = true;
              cleanup();
              onProgress(100);
              resolve(mapped);
            }
          }
        } catch (err) {
          if (!settled) {
            settled = true;
            cleanup();
            reject(err);
          }
        }
      })();
    });
  }

  // Web / iOS / Desktop PWA path using persistent IndexedDB
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    void navigator.storage.persist().catch(() => false);
  }

  const compositeKey = makeCompositeKey(userId, song.id);
  const controller = new AbortController();
  activeWebAborts.set(compositeKey, controller);

  try {
    const audioBlob = await fetchStreamWithProgress(audioUrl, controller.signal, onProgress);

    let coverBlob: Blob | null = null;
    if (coverUrl) {
      try {
        const coverResp = await fetch(coverUrl, { signal: controller.signal });
        if (coverResp.ok) {
          coverBlob = await coverResp.blob();
        }
      } catch {
        // Cover download is optional
      }
    }

    const record: DownloadedSongRecord = {
      userId,
      song: {
        ...song,
        cover_url: undefined,
        stream_url: undefined,
      },
      fileHash,
      audioSizeBytes: audioBlob.size,
      coverSizeBytes: coverBlob?.size ?? 0,
      totalBytes: audioBlob.size + (coverBlob?.size ?? 0),
      downloadedAt: new Date().toISOString(),
      storageBackend: 'web-indexeddb',
    };

    await idbPutRecordAndBlob(
      {
        compositeKey,
        userId,
        songId: song.id,
        fileHash,
        record,
      },
      {
        compositeKey,
        userId,
        songId: song.id,
        audioBlob,
        coverBlob,
      }
    );

    if (coverBlob && typeof URL !== 'undefined' && URL.createObjectURL) {
      const localAudioUrl = URL.createObjectURL(audioBlob);
      const localCoverUrl = URL.createObjectURL(coverBlob);
      revokeCachedObjectUrls(compositeKey);
      objectUrlCache.set(compositeKey, { audioUrl: localAudioUrl, coverUrl: localCoverUrl });
      peekCoverMap.set(compositeKey, localCoverUrl);
    }

    onProgress(100);
    return record;
  } finally {
    activeWebAborts.delete(compositeKey);
  }
}

export async function cancelOfflineDownload(userId: string, songId: string): Promise<void> {
  if (!userId || !songId) return;

  if (Capacitor.isNativePlatform()) {
    await SadifyAudioOffline.cancelPrivateDownload({ userId, songId });
    return;
  }

  const compositeKey = makeCompositeKey(userId, songId);
  const controller = activeWebAborts.get(compositeKey);
  if (controller) {
    controller.abort();
    activeWebAborts.delete(compositeKey);
  }
}

export async function subscribeNativeDownloadEvents(handlers: {
  userId: string;
  onProgress: (songId: string, pct: number) => void;
  onCompleted: (record: DownloadedSongRecord) => void;
  onFailed: (songId: string, errorMessage: string, cancelled?: boolean) => void;
}): Promise<() => void> {
  if (!Capacitor.isNativePlatform() || !handlers.userId) {
    return () => undefined;
  }

  const handles = await Promise.all([
    SadifyAudioOffline.addListener('downloadProgress', (ev) => {
      if (ev.userId === handlers.userId) {
        handlers.onProgress(ev.songId, ev.progressPct);
      }
    }),
    SadifyAudioOffline.addListener('downloadCompleted', (row) => {
      if (row.userId !== handlers.userId) return;
      const mapped = nativeRowToRecord(row);
      if (mapped) {
        nativePathCache.set(makeCompositeKey(handlers.userId, mapped.song.id), {
          audioPath: row.audioPath,
          coverPath: row.coverPath ?? null,
        });
        handlers.onCompleted(mapped);
      }
    }),
    SadifyAudioOffline.addListener('downloadFailed', (ev) => {
      if (ev.userId === handlers.userId) {
        handlers.onFailed(ev.songId, ev.errorMessage, ev.cancelled);
      }
    }),
  ]);

  return () => {
    for (const h of handles) {
      void h.remove();
    }
  };
}

export async function removeOfflineDownload(
  userId: string,
  record: DownloadedSongRecord
): Promise<void> {
  const compositeKey = makeCompositeKey(userId, record.song.id);
  revokeCachedObjectUrls(compositeKey);
  nativePathCache.delete(compositeKey);

  if (Capacitor.isNativePlatform()) {
    await SadifyAudioOffline.deletePrivateTrack({
      userId,
      songId: record.song.id,
      audioPath: record.audioPath ?? '',
      coverPath: record.coverPath ?? null,
    });
    return;
  }

  await idbDeleteForSong(compositeKey);
}

export async function getOfflineStorageStats(userId: string): Promise<{
  usedBytes: number;
  availableBytes?: number;
  persisted?: boolean;
}> {
  if (!userId) return { usedBytes: 0 };

  if (Capacitor.isNativePlatform()) {
    try {
      const nativeStats = await SadifyAudioOffline.getPrivateStorageStats({ userId });
      return {
        usedBytes: nativeStats.usedBytes,
        availableBytes: nativeStats.availableBytes,
        persisted: true,
      };
    } catch {
      return { usedBytes: 0, persisted: true };
    }
  }

  const records = await idbGetAllForUser(userId);
  const usedBytes = records.reduce((acc, r) => acc + r.totalBytes, 0);

  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const [est, persisted] = await Promise.all([
        navigator.storage.estimate(),
        navigator.storage.persisted ? navigator.storage.persisted() : Promise.resolve(false),
      ]);
      const quota = est.quota ?? 0;
      const usage = est.usage ?? 0;
      const availableBytes = quota > 0 ? Math.max(0, quota - usage) : undefined;
      return { usedBytes, availableBytes, persisted };
    } catch {
      return { usedBytes };
    }
  }

  return { usedBytes };
}
