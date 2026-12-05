import {
  AlertCircle,
  Heart,
  ListPlus,
  Maximize2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Sliders,
  X,
} from 'lucide-react';
import { usePlayer } from '../../context/PlayerContext';
import { usePlaylistModal } from '../../context/PlaylistModalContext';
import { useSoundStudio } from '../../context/SoundStudioContext';
import { formatDuration } from '../../lib/format';
import { AlbumCover } from '../songs/AlbumCover';
import { DownloadButton } from '../songs/DownloadButton';

export function MiniPlayer() {
  const {
    currentSong,
    isPlaying,
    isBuffering,
    playbackError,
    clearPlaybackError,
    retryPlayback,
    currentTime,
    duration,
    isFavorite,
    toggleFavorite,
    togglePlayPause,
    playNext,
    playPrevious,
    seekTo,
    openFullPlayer,
  } = usePlayer();
  const { settings: soundSettings, openStudio } = useSoundStudio();
  const { openAddToPlaylist } = usePlaylistModal();

  if (!currentSong) {
    return null;
  }

  const studioActive =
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

  const totalDuration = duration || currentSong.duration_seconds || 0;
  const progressPct =
    totalDuration > 0 ? Math.min(100, Math.max(0, (currentTime / totalDuration) * 100)) : 0;
  const liked = isFavorite(currentSong.id);

  return (
    <div className="relative shrink-0 border-t border-white/10 bg-[#0E1117]/95 backdrop-blur-md md:pb-safe">
      {/* Non-intrusive playback error toast */}
      {playbackError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 border-b border-rose-500/20 bg-rose-500/15 px-3 py-1.5 text-[11px] text-rose-200 md:px-6"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
            <span className="truncate">{playbackError}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => void retryPlayback()}
              className="rounded-md bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-white/20"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={clearPlaybackError}
              aria-label="Dismiss playback error"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md hover:bg-white/10"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Thin top progress line on mobile */}
      <div className="h-[2px] w-full bg-white/10 md:hidden">
        <div
          className="h-full bg-accent-primary transition-all duration-300"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      <div className="flex items-center justify-between gap-2 px-3 py-2 md:grid md:grid-cols-[minmax(0,1fr)_minmax(280px,1.2fr)_auto] md:items-center md:gap-6 md:px-6 md:py-2.5">
        {/* Track Info + Heart */}
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <button
            type="button"
            onClick={openFullPlayer}
            className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 text-left"
          >
            <AlbumCover song={currentSong} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-text-primary">
                {currentSong.title}
              </p>
              <p className="truncate text-xs text-text-muted">
                {isBuffering
                  ? 'Buffering stream...'
                  : `${currentSong.artist} • ${currentSong.language || 'Hindi'}`}
              </p>
            </div>
          </button>

          <DownloadButton song={currentSong} />

          <button
            type="button"
            onClick={() => toggleFavorite(currentSong.id)}
            aria-label={liked ? 'Remove from favorites' : 'Add to favorites'}
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors hover:bg-bg-surface ${
              liked ? 'text-accent-primary' : 'text-text-muted hover:text-text-primary'
            }`}
          >
            <Heart className={`h-5 w-5 ${liked ? 'fill-current' : ''}`} />
          </button>
        </div>

        {/* Tablet & Desktop Full-Width Center Playback & Seek Controls */}
        <div className="hidden md:flex md:flex-col md:items-center md:gap-1">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void playPrevious()}
              aria-label="Previous track"
              className="flex h-9 w-9 items-center justify-center rounded-xl text-text-muted transition-colors hover:bg-bg-surface hover:text-text-primary"
            >
              <SkipBack className="h-4 w-4 fill-current" />
            </button>

            <div className="relative flex h-10 w-10 items-center justify-center">
              {isBuffering && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 animate-spin rounded-full border-2 border-accent-primary/30 border-t-accent-primary"
                />
              )}
              <button
                type="button"
                onClick={() => void togglePlayPause()}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-accent-primary text-bg-primary transition-opacity hover:opacity-90 active:scale-95"
              >
                {isPlaying ? (
                  <Pause className="h-4 w-4 fill-current" />
                ) : (
                  <Play className="ml-0.5 h-4 w-4 fill-current" />
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={() => void playNext()}
              aria-label="Next track"
              className="flex h-9 w-9 items-center justify-center rounded-xl text-text-muted transition-colors hover:bg-bg-surface hover:text-text-primary"
            >
              <SkipForward className="h-4 w-4 fill-current" />
            </button>
          </div>

          <div className="flex w-full max-w-md items-center gap-2 text-[11px] tabular-nums text-text-muted">
            <span className="w-9 text-right">{formatDuration(currentTime)}</span>
            <input
              type="range"
              min={0}
              max={Math.max(1, totalDuration)}
              value={Math.min(currentTime, totalDuration || 0)}
              onChange={(e) => void seekTo(Number(e.target.value))}
              aria-label="Seek playback position"
              className="h-1.5 flex-1 cursor-pointer appearance-none rounded-full bg-white/15 accent-[#10B981]"
            />
            <span className="w-9">{formatDuration(totalDuration)}</span>
          </div>
        </div>

        {/* Mobile Play/Pause + Equalizer + Desktop Full-Player Expand */}
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="relative flex h-11 w-11 items-center justify-center md:hidden">
            {isBuffering && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 animate-spin rounded-xl border-2 border-accent-primary/30 border-t-accent-primary"
              />
            )}
            <button
              type="button"
              onClick={() => void togglePlayPause()}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-primary text-bg-primary transition-opacity hover:opacity-90 active:scale-95"
            >
              {isPlaying ? (
                <Pause className="h-5 w-5 fill-current" />
              ) : (
                <Play className="ml-0.5 h-5 w-5 fill-current" />
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => openAddToPlaylist(currentSong)}
            aria-label="Add to playlist"
            title="Add to playlist"
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/10 bg-bg-elevated px-2.5 text-xs font-semibold text-text-primary transition-colors hover:bg-bg-surface lg:px-3"
          >
            <ListPlus className="h-3.5 w-3.5 shrink-0 text-accent-primary" />
            <span className="hidden lg:inline">Add to Playlist</span>
          </button>

          <button
            type="button"
            onClick={openStudio}
            aria-label="Equalizer"
            title="SADify Sound Studio Equalizer"
            className={`inline-flex h-10 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition-colors md:px-3 ${
              studioActive
                ? 'border-accent-primary/40 bg-accent-primary/15 text-accent-primary hover:bg-accent-primary/25'
                : 'border-white/10 bg-bg-elevated text-text-primary hover:bg-bg-surface'
            }`}
          >
            <Sliders className="h-3.5 w-3.5 shrink-0" />
            <span className="sm:hidden">EQ</span>
            <span className="hidden sm:inline">Equalizer</span>
          </button>

          <button
            type="button"
            onClick={openFullPlayer}
            aria-label="Open full player and queue"
            className="hidden h-10 items-center gap-1.5 rounded-xl border border-white/10 bg-bg-elevated px-3 text-xs font-medium text-text-muted transition-colors hover:bg-bg-surface hover:text-text-primary md:inline-flex"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            <span>Queue &amp; Player</span>
          </button>
        </div>
      </div>
    </div>
  );
}
