import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Heart,
  ListMusic,
  ListPlus,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Trash2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { useDownloads } from '../../context/DownloadContext';
import { usePlayer } from '../../context/PlayerContext';
import { usePlaylistModal } from '../../context/PlaylistModalContext';
import { useSoundStudio } from '../../context/SoundStudioContext';
import { formatDuration } from '../../lib/format';
import { BUILT_IN_EQ_PRESETS, BUILT_IN_LOFI_MODES, BUILT_IN_VIBE_MODES } from '../../lib/soundStudio';
import { AlbumCover } from '../songs/AlbumCover';
import { DownloadButton } from '../songs/DownloadButton';

export function FullPlayerModal() {
  const {
    currentSong,
    queue,
    playbackState,
    isPlaying,
    isBuffering,
    playbackError,
    clearPlaybackError,
    retryPlayback,
    currentTime,
    duration,
    shuffle,
    repeat,
    isFullPlayerOpen,
    isFavorite,
    toggleFavorite,
    closeFullPlayer,
    playSongNow,
    removeFromQueue,
    reorderQueue,
    togglePlayPause,
    playNext,
    playPrevious,
    seekTo,
    toggleShuffle,
    cycleRepeat,
  } = usePlayer();

  const { isDownloaded } = useDownloads();
  const { settings: soundSettings, openStudio } = useSoundStudio();
  const { openAddToPlaylist } = usePlaylistModal();
  const [queueOpen, setQueueOpen] = useState(false);

  if (!isFullPlayerOpen || !currentSong) {
    return null;
  }

  const activePresetName = soundSettings.presetId.startsWith('custom:')
    ? soundSettings.customPresets.find((c) => c.id === soundSettings.presetId)?.name ?? 'Custom'
    : BUILT_IN_EQ_PRESETS.find((p) => p.id === soundSettings.presetId)?.name ?? 'Normal / Original';
  const activeVibeName =
    soundSettings.vibeMode === 'lofi' && soundSettings.lofiPresetId
      ? BUILT_IN_LOFI_MODES.find((l) => l.id === soundSettings.lofiPresetId)?.name ?? 'Lo-Fi'
      : soundSettings.vibeMode !== 'original' && soundSettings.vibeMode !== 'custom'
        ? BUILT_IN_VIBE_MODES.find((v) => v.id === soundSettings.vibeMode)?.name ?? activePresetName
        : activePresetName;
  const studioCustomized =
    soundSettings.masterEnabled &&
    (soundSettings.vibeMode !== 'original' ||
      soundSettings.presetId !== 'normal' ||
      soundSettings.bassBoostPct > 0 ||
      soundSettings.trebleBoostPct > 0 ||
      soundSettings.virtualSurroundPct > 0 ||
      soundSettings.spatial8dPct > 0 ||
      soundSettings.vinylWarmthPct > 0 ||
      soundSettings.loudnessEnabled ||
      soundSettings.reverbPreset !== 'off' ||
      soundSettings.playbackSpeed !== 1 ||
      soundSettings.pitchSemitones !== 0 ||
      soundSettings.crossfadeSeconds > 0);

  const liked = isFavorite(currentSong.id);
  const offlineReady = isDownloaded(currentSong.id);
  const RepeatIcon = repeat === 'one' ? Repeat1 : Repeat;
  const totalDuration = duration || currentSong.duration_seconds;
  const remaining = Math.max(0, totalDuration - currentTime);
  const startUpcomingIndex = Math.max(0, playbackState.currentIndex + 1);
  const upNextEntries = queue
    .slice(startUpcomingIndex)
    .map((song, offset) => ({ song, queueIndex: startUpcomingIndex + offset }));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Now playing"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm md:p-6"
    >
      <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-gradient-to-b from-[#171D2B] via-bg-primary to-bg-primary px-5 pb-4 pt-3 pt-safe pb-safe md:h-[min(860px,calc(100dvh-3rem))] md:max-w-xl md:rounded-3xl md:border md:border-white/10 md:px-7 md:py-5 md:shadow-2xl">
        {/* Top Bar */}
        <div className="flex shrink-0 items-center justify-between">
          <button
            type="button"
            onClick={closeFullPlayer}
            aria-label="Minimize player"
            className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/5 text-text-primary transition-colors hover:bg-white/10"
          >
            <ChevronDown className="h-5 w-5" />
          </button>

          <div className="text-center">
            <p className="text-[11px] font-semibold uppercase tracking-widest text-text-muted">
              {isBuffering ? 'Buffering Stream' : 'Playing from Vault'}
            </p>
            <p className="max-w-[180px] truncate text-xs font-medium text-accent-primary">
              {currentSong.album}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setQueueOpen((prev) => !prev)}
            aria-label="Toggle up next queue"
            className={`flex h-11 w-11 items-center justify-center rounded-2xl transition-colors ${
              queueOpen
                ? 'bg-accent-primary/20 text-accent-primary'
                : 'bg-white/5 text-text-muted hover:text-text-primary'
            }`}
          >
            <ListMusic className="h-5 w-5" />
          </button>
        </div>

        {/* Non-intrusive playback error toast */}
        {playbackError && (
          <div
            role="alert"
            className="mt-2 flex items-center justify-between gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/15 px-3 py-2 text-xs text-rose-200"
          >
            <div className="flex min-w-0 items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
              <span className="truncate">{playbackError}</span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => void retryPlayback()}
                className="rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-white/25"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={clearPlaybackError}
                aria-label="Dismiss error"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg hover:bg-white/10"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Scrollable Player Body so artwork, transport controls, Equalizer button & queue never get clipped */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-0.5">
          {/* Center Artwork & Track Details */}
          <div className="flex flex-col items-center py-3 sm:py-4">
            <AlbumCover
              song={currentSong}
              size="xl"
              className="!h-48 !w-48 sm:!h-60 sm:!w-60 shadow-2xl transition-transform duration-300"
            />

            <div className="mt-5 flex w-full items-start justify-between gap-3 sm:mt-6">
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-xl font-bold tracking-tight text-text-primary">
                {currentSong.title}
              </h2>
              <p className="mt-0.5 truncate text-sm text-text-muted">
                {currentSong.artist}
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <span className="inline-block rounded-full border border-accent-primary/30 bg-accent-primary/15 px-2.5 py-0.5 text-[11px] font-semibold text-accent-primary">
                  {currentSong.language || 'Hindi'}
                </span>
                <span className="inline-block rounded-full border border-white/10 bg-bg-elevated px-2.5 py-0.5 text-[11px] font-medium text-text-muted">
                  {currentSong.genre}
                </span>
                {offlineReady && (
                  <span className="inline-block rounded-full border border-accent-primary/30 bg-accent-primary/15 px-2.5 py-0.5 text-[11px] font-semibold text-accent-primary">
                    Offline
                  </span>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <DownloadButton song={currentSong} size="md" />
              <button
                type="button"
                onClick={() => toggleFavorite(currentSong.id)}
                aria-label={liked ? 'Remove from favorites' : 'Add to favorites'}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl transition-colors hover:bg-white/5 ${
                  liked ? 'text-accent-primary' : 'text-text-muted hover:text-text-primary'
                }`}
              >
                <Heart className={`h-6 w-6 ${liked ? 'fill-current' : ''}`} />
              </button>
            </div>
          </div>

          {/* Seek Slider */}
          <div className="mt-6 w-full">
            <input
              type="range"
              min={0}
              max={Math.max(1, totalDuration)}
              value={Math.min(currentTime, Math.max(1, totalDuration))}
              onChange={(e) => void seekTo(Number(e.target.value))}
              aria-label="Seek audio position"
              className="h-2 w-full cursor-pointer accent-accent-primary"
            />
            <div className="mt-1.5 flex justify-between text-xs font-medium tabular-nums text-text-muted">
              <span>{formatDuration(currentTime)}</span>
              <span>-{formatDuration(remaining)}</span>
            </div>
          </div>

          {/* Transport Controls */}
          <div className="mt-5 flex w-full items-center justify-between">
            <button
              type="button"
              onClick={() => void toggleShuffle()}
              aria-label="Toggle shuffle"
              className={`flex h-11 w-11 items-center justify-center rounded-2xl transition-colors ${
                shuffle
                  ? 'bg-accent-primary/15 text-accent-primary'
                  : 'text-text-muted hover:bg-white/5 hover:text-text-primary'
              }`}
            >
              <Shuffle className="h-5 w-5" />
            </button>

            <button
              type="button"
              onClick={() => void playPrevious()}
              aria-label="Previous song"
              className="flex h-12 w-12 items-center justify-center rounded-2xl text-text-primary transition-colors hover:bg-white/5 active:scale-95"
            >
              <SkipBack className="h-6 w-6 fill-current" />
            </button>

            <div className="relative flex h-[72px] w-[72px] items-center justify-center">
              {isBuffering && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 animate-spin rounded-full border-[3px] border-accent-primary/25 border-t-accent-primary"
                />
              )}
              <button
                type="button"
                onClick={() => void togglePlayPause()}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="flex h-16 w-16 items-center justify-center rounded-full bg-accent-primary text-bg-primary shadow-glow transition-transform active:scale-95"
              >
                {isPlaying ? (
                  <Pause className="h-7 w-7 fill-current" />
                ) : (
                  <Play className="ml-0.5 h-7 w-7 fill-current" />
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={() => void playNext()}
              aria-label="Next song"
              className="flex h-12 w-12 items-center justify-center rounded-2xl text-text-primary transition-colors hover:bg-white/5 active:scale-95"
            >
              <SkipForward className="h-6 w-6 fill-current" />
            </button>

            <button
              type="button"
              onClick={() => void cycleRepeat()}
              aria-label={`Repeat mode: ${repeat}`}
              className={`flex h-11 w-11 items-center justify-center rounded-2xl transition-colors ${
                repeat !== 'off'
                  ? 'bg-accent-primary/15 text-accent-primary'
                  : 'text-text-muted hover:bg-white/5 hover:text-text-primary'
              }`}
            >
              <RepeatIcon className="h-5 w-5" />
            </button>
          </div>

          {/* Sound Studio Equalizer & Add to Playlist Triggers */}
          <div className="mt-4 flex w-full flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={openStudio}
              aria-label="Open SADify Sound Studio Equalizer"
              className={`inline-flex min-h-[42px] items-center gap-2 rounded-full border px-4 text-xs font-semibold transition-colors ${
                studioCustomized
                  ? 'border-accent-primary/40 bg-accent-primary/15 text-accent-primary hover:bg-accent-primary/25'
                  : 'border-white/10 bg-white/5 text-text-primary hover:bg-white/10'
              }`}
            >
              <Sliders className="h-3.5 w-3.5" />
              <span>Equalizer / Sound Studio</span>
              {studioCustomized && (
                <span className="rounded-full bg-accent-primary/20 px-2 py-0.5 text-[10px]">
                  {activeVibeName}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => openAddToPlaylist(currentSong)}
              aria-label="Add current song to playlist"
              className="inline-flex min-h-[42px] items-center gap-2 rounded-full border border-[#10B981]/35 bg-[#10B981]/12 px-4 text-xs font-semibold text-[#10B981] transition-colors hover:bg-[#10B981]/20"
            >
              <ListPlus className="h-3.5 w-3.5" />
              <span>Add to Playlist</span>
            </button>
          </div>
          </div>

          {/* Collapsible Up Next Queue Drawer */}
          <div className="mb-2 rounded-2xl border border-white/10 bg-bg-elevated/90">
          <button
            type="button"
            onClick={() => setQueueOpen((prev) => !prev)}
            className="flex min-h-[44px] w-full items-center justify-between px-4 py-2.5 text-left"
          >
            <span className="text-xs font-semibold uppercase tracking-wider text-text-primary">
              Up Next ({upNextEntries.length})
            </span>
            {queueOpen ? (
              <ChevronDown className="h-4 w-4 text-text-muted" />
            ) : (
              <ChevronUp className="h-4 w-4 text-text-muted" />
            )}
          </button>

          {queueOpen && (
            <div className="max-h-48 space-y-1 overflow-y-auto border-t border-white/5 p-2">
              {upNextEntries.length === 0 ? (
                <p className="px-2 py-3 text-center text-xs text-text-muted">
                  End of queue. Enable Repeat All or add tracks from your library.
                </p>
              ) : (
                upNextEntries.map(({ song, queueIndex }, idx) => (
                  <div
                    key={`${song.id}-${queueIndex}`}
                    className="flex min-h-[44px] items-center gap-2 rounded-xl px-1.5 py-1 hover:bg-bg-surface/70"
                  >
                    <button
                      type="button"
                      onClick={() => void playSongNow(song, queue)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <AlbumCover song={song} size="sm" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-text-primary">
                          {song.title}
                        </p>
                        <p className="truncate text-[11px] text-text-muted">{song.artist}</p>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => void reorderQueue(queueIndex, queueIndex - 1)}
                        aria-label={`Move ${song.title} up`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-text-muted hover:bg-white/10 hover:text-text-primary disabled:opacity-30"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === upNextEntries.length - 1}
                        onClick={() => void reorderQueue(queueIndex, queueIndex + 1)}
                        aria-label={`Move ${song.title} down`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-text-muted hover:bg-white/10 hover:text-text-primary disabled:opacity-30"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeFromQueue(queueIndex)}
                        aria-label={`Remove ${song.title} from queue`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-text-muted hover:bg-rose-500/15 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
          </div>
        </div>
      </div>
    </div>
  );
}
