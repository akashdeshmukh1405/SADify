import { songSearchText } from '../lib/songClassification';
import { Capacitor } from '@capacitor/core';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  HardDrive,
  Play,
  RotateCcw,
  Search,
  Shuffle,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { LibraryTabs } from '../components/common/LibraryTabs';
import { SongRow } from '../components/common/SongRow';
import { useDownloads } from '../context/DownloadContext';
import { useLibrary } from '../context/LibraryContext';
import { usePlayer } from '../context/PlayerContext';
import { formatBytesToGB, formatBytesToMB } from '../lib/format';
import { nativeAudioBridge } from '../lib/nativeAudioBridge';

export function DownloadsScreen() {
  const {
    downloads,
    downloadStates,
    totalDownloadedBytes,
    availableStorageBytes,
    isPersistentStorage,
    loadingDownloads,
    retryDownload,
    cancelDownload,
    removeDownload,
  } = useDownloads();
  const { songs } = useLibrary();
  const { playSong } = usePlayer();

  const [query, setQuery] = useState('');

  const queuedOrFailedItems = useMemo(() => {
    const songMap = new Map(songs.map((s) => [s.id, s]));
    return Object.entries(downloadStates)
      .filter(
        ([, st]) => st.status === 'downloading' || st.status === 'queued' || st.status === 'failed'
      )
      .map(([songId, st]) => ({
        songId,
        song: songMap.get(songId) ?? null,
        state: st,
      }));
  }, [downloadStates, songs]);

  const activeDownloadsCount = useMemo(
    () =>
      Object.values(downloadStates).filter(
        (s) => s.status === 'downloading' || s.status === 'queued'
      ).length,
    [downloadStates]
  );

  const filteredRecords = useMemo(() => {
    const q = query.trim().toLowerCase();
    const currentSongs = new Map(songs.map((song) => [song.id, song]));
    return downloads.map((record) => {
      const song = currentSongs.get(record.song.id);
      return song ? { ...record, song: { ...record.song, language: song.language, genre: song.genre, import_metadata: song.import_metadata } } : record;
    }).filter((record) => !q || songSearchText(record.song).includes(q));
  }, [downloads, query, songs]);

  const filteredSongs = useMemo(
    () => filteredRecords.map((r) => r.song),
    [filteredRecords]
  );

  const handlePlayAll = async (shuffled: boolean) => {
    if (filteredSongs.length === 0) return;
    await nativeAudioBridge.setShuffle(shuffled);
    const startSong = shuffled
      ? filteredSongs[Math.floor(Math.random() * filteredSongs.length)]
      : filteredSongs[0];
    await playSong(startSong, filteredSongs);
  };

  const formattedUsed =
    totalDownloadedBytes >= 1024 * 1024 * 1024
      ? formatBytesToGB(totalDownloadedBytes, 2)
      : formatBytesToMB(totalDownloadedBytes);

  const storageModeLabel = Capacitor.isNativePlatform()
    ? 'Private Android App Storage'
    : isPersistentStorage
      ? 'Persistent Browser Storage'
      : 'Browser Offline Storage (IndexedDB)';

  return (
    <div className="space-y-4 px-4 pb-6 pt-4 md:px-6 lg:px-8">
      <header className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight md:text-5xl text-text-primary">Downloads</h1>
          <p className="text-xs text-text-muted">Private offline music saved for your account</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-bg-elevated px-3 py-1 text-xs font-semibold text-accent-primary">
          <Download className="h-3.5 w-3.5" />
          {downloads.length} {downloads.length === 1 ? 'track' : 'tracks'}
        </span>
      </header>

      <LibraryTabs />

      {/* Offline Storage Summary Card */}
      <section className="rounded-3xl border border-white/5 bg-bg-elevated p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-accent-primary/15 text-accent-primary">
              <HardDrive className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-text-primary">
                {formattedUsed} used offline
              </p>
              <p className="text-xs text-text-muted">
                {storageModeLabel}
                {availableStorageBytes !== undefined && availableStorageBytes > 0
                  ? ` • ${formatBytesToGB(availableStorageBytes, 1)} free`
                  : ''}
              </p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1 rounded-full bg-accent-primary/15 px-3 py-1 text-[11px] font-semibold text-accent-primary">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {activeDownloadsCount > 0 ? `${activeDownloadsCount} downloading` : 'Offline Ready'}
          </span>
        </div>
      </section>

      {/* Search Downloaded Tracks */}
      <div className="flex min-h-[46px] items-center gap-2.5 rounded-2xl border border-white/10 bg-bg-elevated px-3.5 focus-within:border-accent-primary/60">
        <Search className="h-4 w-4 shrink-0 text-text-muted" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search downloads by title, artist, language, or mood..."
          aria-label="Search downloaded songs"
          className="w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted/60 focus:outline-none"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear search"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-text-muted hover:bg-bg-surface hover:text-text-primary"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Play All & Shuffle Actions */}
      <div className="grid grid-cols-2 gap-2.5 sm:max-w-md">
        <button
          type="button"
          disabled={filteredSongs.length === 0}
          onClick={() => void handlePlayAll(false)}
          className="flex min-h-[48px] items-center justify-center gap-2 rounded-2xl bg-accent-primary px-4 text-sm font-semibold text-bg-primary transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Play className="h-4 w-4 fill-current" />
          Play Offline
        </button>

        <button
          type="button"
          disabled={filteredSongs.length === 0}
          onClick={() => void handlePlayAll(true)}
          className="flex min-h-[48px] items-center justify-center gap-2 rounded-2xl border border-accent-primary/40 bg-accent-primary/15 px-4 text-sm font-semibold text-accent-primary transition-colors hover:bg-accent-primary/25 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Shuffle className="h-4 w-4" />
          Shuffle
        </button>
      </div>

      {/* Active Queue & Retryable Failed Downloads */}
      {queuedOrFailedItems.length > 0 && (
        <section className="space-y-2 rounded-3xl border border-white/10 bg-bg-elevated p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-text-muted">
            Download Queue ({queuedOrFailedItems.length})
          </p>
          <div className="space-y-2">
            {queuedOrFailedItems.map(({ songId, song, state }) => (
              <div
                key={songId}
                className="flex items-center justify-between gap-3 rounded-2xl border border-white/5 bg-bg-primary px-3.5 py-2.5"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  {state.status === 'failed' ? (
                    <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                  ) : state.status === 'queued' ? (
                    <Clock className="h-4 w-4 shrink-0 text-amber-300" />
                  ) : (
                    <Download className="h-4 w-4 shrink-0 text-accent-primary" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-text-primary">
                      {song?.title ?? songId}
                    </p>
                    <p className="truncate text-[11px] text-text-muted">
                      {state.status === 'failed'
                        ? state.errorMessage || 'Download failed'
                        : state.status === 'queued'
                          ? 'Queued for download...'
                          : `Downloading ${state.progressPct}%`}
                    </p>
                  </div>
                </div>

                {state.status === 'failed' && song ? (
                  <button
                    type="button"
                    onClick={() => void retryDownload(song)}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-accent-primary/40 bg-accent-primary/15 px-3 text-xs font-semibold text-accent-primary"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Retry
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void cancelDownload(songId)}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-white/10 px-3 text-xs text-text-muted hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                    Cancel
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Downloaded Songs List */}
      <div>
        {loadingDownloads && downloads.length === 0 ? (
          <div className="rounded-3xl border border-white/5 bg-bg-elevated p-8 text-center text-xs text-text-muted">
            Checking offline storage...
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-white/10 bg-bg-elevated p-8 text-center">
            <Download className="mx-auto mb-2 h-8 w-8 text-text-muted" />
            <p className="text-sm font-semibold text-text-primary">
              {downloads.length === 0
                ? 'No downloaded songs yet'
                : 'No downloaded songs match your search'}
            </p>
            <p className="mt-1 text-xs text-text-muted">
              {downloads.length === 0
                ? 'Tap the download icon on any track or playlist to listen without internet.'
                : 'Try a different keyword above.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
            {filteredRecords.map((rec) => (
              <div key={rec.song.id} className="space-y-1">
                <SongRow song={rec.song} queueContext={filteredSongs} />
                <div className="flex items-center justify-between px-2 text-[11px] text-text-muted">
                  <span>Saved offline • {formatBytesToMB(rec.totalBytes)}</span>
                  <button
                    type="button"
                    onClick={() => void removeDownload(rec.song.id)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-rose-300 transition-colors hover:bg-rose-500/15"
                  >
                    <Trash2 className="h-3 w-3" />
                    Remove Download
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
