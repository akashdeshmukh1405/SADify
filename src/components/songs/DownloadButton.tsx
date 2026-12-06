import { CheckCircle2, Clock, Download, RotateCcw, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useDownloads } from '../../context/DownloadContext';
import type { Song } from '../../types';

interface DownloadButtonProps {
  song: Song;
  size?: 'sm' | 'md';
  className?: string;
  offline?: boolean;
}

export function DownloadButton({ song, size = 'sm', className = '', offline = false }: DownloadButtonProps) {
  const {
    getDownloadState,
    downloadSong,
    cancelDownload,
    retryDownload,
    removeDownload,
  } = useDownloads();

  const [confirmRemove, setConfirmRemove] = useState(false);
  const state = getDownloadState(song.id);

  useEffect(() => {
    if (!confirmRemove) return;
    const timer = window.setTimeout(() => setConfirmRemove(false), 3000);
    return () => window.clearTimeout(timer);
  }, [confirmRemove]);

  const dimClass = size === 'md' ? 'h-11 w-11 rounded-2xl' : 'h-10 w-10 rounded-xl';

  if (state.status === 'queued') {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          void cancelDownload(song.id);
        }}
        title="Queued for download — tap to cancel"
        aria-label={`Cancel queued download for ${song.title}`}
        className={`flex shrink-0 items-center justify-center text-amber-300 transition-colors hover:bg-white/5 ${dimClass} ${className}`}
      >
        <Clock className="h-4 w-4 animate-pulse" />
      </button>
    );
  }

  if (state.status === 'downloading') {
    const pct = Math.max(0, Math.min(100, state.progressPct));
    const radius = 12;
    const circumference = 2 * Math.PI * radius;
    const offset = circumference - (pct / 100) * circumference;

    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          void cancelDownload(song.id);
        }}
        title={`Downloading (${pct}%) — tap to cancel`}
        aria-label={`Cancel download for ${song.title} (${pct}%)`}
        className={`relative flex shrink-0 items-center justify-center text-accent-primary transition-colors hover:bg-white/5 ${dimClass} ${className}`}
      >
        <svg className="h-8 w-8 -rotate-90" viewBox="0 0 32 32" aria-hidden="true">
          <circle
            cx="16"
            cy="16"
            r={radius}
            fill="none"
            stroke="rgba(255,255,255,0.14)"
            strokeWidth="2.5"
          />
          <circle
            cx="16"
            cy="16"
            r={radius}
            fill="none"
            stroke="#10B981"
            strokeWidth="2.5"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            strokeLinecap="round"
          />
        </svg>
        <span className="sr-only">{pct}%</span>
        <X className="absolute h-3 w-3 text-text-primary" />
      </button>
    );
  }

  if (offline && state.status !== 'downloaded') return null;

  if (state.status === 'failed') {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          void retryDownload(song);
        }}
        title={state.errorMessage || 'Download failed — tap to retry'}
        aria-label={`Retry download for ${song.title}`}
        className={`flex shrink-0 items-center justify-center text-rose-400 transition-colors hover:bg-rose-500/10 ${dimClass} ${className}`}
      >
        <RotateCcw className="h-4 w-4" />
      </button>
    );
  }

  if (state.status === 'downloaded') {
    if (confirmRemove) {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setConfirmRemove(false);
            void removeDownload(song.id);
          }}
          title="Tap again to remove offline download"
          aria-label={`Confirm remove download for ${song.title}`}
          className={`flex shrink-0 items-center justify-center bg-rose-500/15 text-rose-400 transition-colors hover:bg-rose-500/25 ${dimClass} ${className}`}
        >
          <Trash2 className="h-4 w-4" />
        </button>
      );
    }

    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setConfirmRemove(true);
        }}
        title="Downloaded for offline playback (tap twice to remove)"
        aria-label={`Downloaded ${song.title}; tap twice to remove`}
        className={`flex shrink-0 items-center justify-center text-accent-primary transition-colors hover:bg-white/5 ${dimClass} ${className}`}
      >
        <CheckCircle2 className="h-4 w-4" />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        void downloadSong(song);
      }}
      title="Download for offline playback"
      aria-label={`Download ${song.title} for offline playback`}
      className={`flex shrink-0 items-center justify-center text-text-muted transition-colors hover:bg-white/5 hover:text-text-primary ${dimClass} ${className}`}
    >
      <Download className="h-4 w-4" />
    </button>
  );
}
