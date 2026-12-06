import { getSongLanguage, getSongMood } from '../../lib/songClassification';
import {
  Download,
  Heart,
  ListEnd,
  ListPlus,
  MoreVertical,
  Pause,
  Play,
  SkipForward,
  Trash2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { useDownloads } from '../../context/DownloadContext';
import { usePlayer } from '../../context/PlayerContext';
import { usePlaylistModal } from '../../context/PlaylistModalContext';
import { formatDuration } from '../../lib/format';
import type { Song } from '../../types';
import { DownloadButton } from '../songs/DownloadButton';
import { ArtworkTile } from './ArtworkTile';

interface SongRowProps {
  song: Song;
  queueContext?: Song[];
  showMenu?: boolean;
}

export function SongRow({ song, queueContext, showMenu = true }: SongRowProps) {
  const { openAddToPlaylist } = usePlaylistModal();
  const {
    getDownloadState,
    downloadSong,
    cancelDownload,
    removeDownload,
  } = useDownloads();
  const {
    currentSong,
    isPlaying,
    canPlaySong,
    isOfflinePlayback,
    playSong,
    togglePlayPause,
    playNextInQueue,
    addToQueue,
    toggleFavorite,
    isFavorite,
  } = usePlayer();

  const [menuOpen, setMenuOpen] = useState(false);

  const isCurrent = currentSong?.id === song.id;
  const unavailable = !canPlaySong(song.id);
  const liked = isFavorite(song.id);
  const dlState = getDownloadState(song.id);

  const handleRowPlay = () => {
    if (isCurrent) {
      void togglePlayPause();
    } else {
      void playSong(song, queueContext);
    }
  };

  return (
    <div
      className={`relative flex items-center gap-1.5 rounded-xl border px-2 py-1.5 transition-colors ${
        isCurrent
          ? 'border-accent-primary/40 bg-bg-surface/90'
          : 'border-transparent hover:bg-bg-surface/60'
      }`}
    >
      <button
        type="button"
        onClick={handleRowPlay}
        disabled={unavailable}
        title={unavailable ? 'Download this track to listen offline' : undefined}
        className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 text-left disabled:opacity-50"
      >
        <div className="relative shrink-0">
          <ArtworkTile song={song} size="sm" offlineOnly={isOfflinePlayback} />
          {isCurrent && (
            <span className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/45 text-accent-primary">
              {isPlaying ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current" />}
            </span>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p
            className={`truncate text-sm font-semibold ${
              isCurrent ? 'text-accent-primary' : 'text-text-primary'
            }`}
          >
            {song.title}
          </p>
          <p className="truncate text-xs text-text-muted">{song.artist}</p>
          <div className="mt-1 hidden flex-wrap items-center gap-1.5 sm:flex">
            <span className="rounded-full bg-accent-primary/15 px-2 py-0.5 text-[10px] font-semibold text-accent-primary">
              {getSongLanguage(song)}
            </span>
            <span className="rounded-full bg-bg-surface px-2 py-0.5 text-[10px] font-medium text-text-muted">
              {getSongMood(song)}
            </span>
          </div>
        </div>
      </button>

      <span className="hidden text-xs tabular-nums text-text-muted sm:inline">
        {formatDuration(song.duration_seconds)}
      </span>

      <DownloadButton song={song} offline={isOfflinePlayback} />

      <button
        type="button"
        onClick={() => toggleFavorite(song.id)}
        aria-label={liked ? 'Remove from favorites' : 'Add to favorites'}
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors hover:bg-white/5 ${
          liked ? 'text-accent-primary' : 'text-text-muted hover:text-text-primary'
        }`}
      >
        <Heart className={`h-4 w-4 ${liked ? 'fill-current' : ''}`} />
      </button>

      {showMenu && (
        <button
          type="button"
          onClick={() => setMenuOpen((prev) => !prev)}
          aria-label={`Actions for ${song.title}`}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-text-muted transition-colors hover:bg-white/5 hover:text-text-primary"
        >
          <MoreVertical className="h-4 w-4" />
        </button>
      )}

      {menuOpen && (
        <div className="absolute right-2 top-14 z-30 w-52 overflow-hidden rounded-2xl border border-white/10 bg-[#181D29] p-1.5 shadow-2xl">
          <button
            type="button"
            onClick={() => {
              void playNextInQueue(song);
              setMenuOpen(false);
            }}
            className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-text-primary transition-colors hover:bg-bg-surface"
          >
            <SkipForward className="h-4 w-4 text-accent-primary" />
            Play Next
          </button>

          <button
            type="button"
            onClick={() => {
              void addToQueue(song);
              setMenuOpen(false);
            }}
            className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-text-primary transition-colors hover:bg-bg-surface"
          >
            <ListEnd className="h-4 w-4 text-accent-primary" />
            Add to Queue
          </button>

          <button
            type="button"
            onClick={() => {
              toggleFavorite(song.id);
              setMenuOpen(false);
            }}
            className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-text-primary transition-colors hover:bg-bg-surface"
          >
            <Heart className={`h-4 w-4 ${liked ? 'fill-current text-accent-primary' : 'text-text-muted'}`} />
            {liked ? 'Remove from Favorites' : 'Add to Favorites'}
          </button>

          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              openAddToPlaylist(song);
            }}
            className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-text-primary transition-colors hover:bg-bg-surface"
          >
            <ListPlus className="h-4 w-4 text-accent-secondary" />
            Add to Playlist
          </button>

          {dlState.status === 'downloaded' ? (
            <button
              type="button"
              onClick={() => {
                void removeDownload(song.id);
                setMenuOpen(false);
              }}
              className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/15"
            >
              <Trash2 className="h-4 w-4" />
              Remove Download
            </button>
          ) : dlState.status === 'downloading' || dlState.status === 'queued' ? (
            <button
              type="button"
              onClick={() => {
                void cancelDownload(song.id);
                setMenuOpen(false);
              }}
              className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-amber-300 transition-colors hover:bg-bg-surface"
            >
              <X className="h-4 w-4" />
              Cancel Download ({dlState.progressPct}%)
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                void downloadSong(song);
                setMenuOpen(false);
              }}
              className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-medium text-text-primary transition-colors hover:bg-bg-surface"
            >
              <Download className="h-4 w-4 text-accent-primary" />
              Download Offline
            </button>
          )}

          <button
            type="button"
            onClick={() => setMenuOpen(false)}
            className="flex min-h-[40px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs text-text-muted transition-colors hover:bg-bg-surface"
          >
            <X className="h-4 w-4" />
            Close
          </button>
        </div>
      )}
    </div>
  );
}
