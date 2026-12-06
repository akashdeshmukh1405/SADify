import { AlertCircle, Heart, ListPlus, ListMusic, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Sliders, X } from 'lucide-react';
import { useNavigation } from '../../context/NavigationContext';
import { usePlayer } from '../../context/PlayerContext';
import { usePlaylistModal } from '../../context/PlaylistModalContext';
import { useSoundStudio } from '../../context/SoundStudioContext';
import { formatDuration } from '../../lib/format';
import { AlbumCover } from '../songs/AlbumCover';
import { DownloadButton } from '../songs/DownloadButton';

const action = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-bg-surface hover:text-text-primary';
const primary = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent-primary text-bg-primary transition hover:brightness-110 active:scale-95';

export function MiniPlayer() {
  const player = usePlayer();
  const { navigate } = useNavigation();
  const { settings, openStudio } = useSoundStudio();
  const { openAddToPlaylist } = usePlaylistModal();
  const song = player.currentSong;
  if (!song) return (
    <section aria-label="Music player" className="player-dock hidden min-h-[58px] items-center justify-between gap-4 px-5 lg:flex">
      <span className="text-sm text-text-muted">Nothing playing</span>
      <button type="button" className="inline-flex min-h-[44px] items-center gap-2 text-sm font-semibold text-accent-primary"
        onClick={() => navigate('AllSongsScreen', { language: null, genre: null })}><Play size={15} aria-hidden /> Choose a track</button>
    </section>
  );

  const duration = player.duration || song.duration_seconds || 0;
  const time = Math.min(Math.max(0, player.currentTime), duration);
  const progress = duration ? time / duration * 100 : 0;
  const liked = player.isFavorite(song.id);
  const RepeatIcon = player.repeat === 'one' ? Repeat1 : Repeat;
  const playLabel = player.isPlaying ? 'Pause' : 'Play';
  const PlayIcon = player.isPlaying ? Pause : Play;

  return (
    <section aria-label="Music player" className="player-dock">
      {player.playbackError && (
        <div role="alert" className="flex items-center justify-between gap-2 border-b border-rose-500/20 bg-rose-500/15 px-3 py-1 text-xs text-rose-200">
          <AlertCircle size={15} className="shrink-0" /><span className="min-w-0 flex-1 truncate">{player.playbackError}</span>
          <button type="button" className="min-h-[32px] px-2 font-semibold" onClick={() => void player.retryPlayback()}>Retry</button>
          <button type="button" className={action} aria-label="Dismiss playback error" onClick={player.clearPlaybackError}><X size={16} /></button>
        </div>
      )}
      <div aria-hidden className="h-0.5 bg-white/10 lg:hidden"><div className="h-full bg-accent-primary" style={{ width: progress + '%' }} /></div>
      <div className="flex min-w-0 items-center gap-1 px-2 py-1.5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(260px,1.25fr)_minmax(0,1fr)] lg:gap-4 lg:px-4 lg:py-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <button type="button" className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 text-left" aria-label="Open Now Playing" onClick={player.openFullPlayer}>
            <AlbumCover song={song} offlineOnly={player.isOfflinePlayback} />
            <div className="min-w-0"><p className="truncate text-sm font-semibold">{song.title}</p>
              <p className="truncate text-xs text-text-muted">{player.isBuffering ? 'Buffering...' : song.artist}</p>
            </div>
          </button>
          <button type="button" className={action + (liked ? ' !text-accent-primary' : '')} aria-label={liked ? 'Remove from favorites' : 'Add to favorites'} aria-pressed={liked} onClick={() => player.toggleFavorite(song.id)}>
            <Heart size={18} fill={liked ? 'currentColor' : 'none'} />
          </button>
        </div>

        <div className="hidden min-w-0 flex-col gap-1 lg:flex">
          <div className="flex items-center justify-center gap-1">
            <button type="button" className={action + (player.shuffle ? ' !text-accent-primary' : '')} aria-label="Shuffle" aria-pressed={player.shuffle} onClick={() => void player.toggleShuffle()}><Shuffle size={17} /></button>
            <button type="button" className={action} aria-label="Previous track" onClick={() => void player.playPrevious()}><SkipBack size={17} fill="currentColor" /></button>
            <button type="button" className={primary} aria-label={playLabel} onClick={() => void player.togglePlayPause()}><PlayIcon size={20} fill="currentColor" /></button>
            <button type="button" className={action} aria-label="Next track" onClick={() => void player.playNext()}><SkipForward size={17} fill="currentColor" /></button>
            <button type="button" className={action + (player.repeat !== 'off' ? ' !text-accent-primary' : '')} aria-label={'Repeat: ' + player.repeat} onClick={() => void player.cycleRepeat()}><RepeatIcon size={17} /></button>
          </div>
          <div className="flex min-w-0 items-center gap-2 text-[11px] tabular-nums text-text-muted">
            <span className="w-9 shrink-0 text-right">{formatDuration(time)}</span>
            <input type="range" min={0} max={Math.max(1, duration)} value={time} onChange={(event) => void player.seekTo(Number(event.target.value))}
              aria-label="Seek playback position" className="h-2 min-w-0 flex-1 cursor-pointer accent-accent-primary" />
            <span className="w-9 shrink-0">{formatDuration(duration)}</span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5 lg:hidden">
          <button type="button" className={primary} aria-label={playLabel} onClick={() => void player.togglePlayPause()}><PlayIcon size={20} fill="currentColor" /></button>
          <button type="button" className={action} aria-label="Next track" onClick={() => void player.playNext()}><SkipForward size={17} fill="currentColor" /></button>
        </div>
        <div className="hidden min-w-0 items-center justify-end gap-0.5 lg:flex">
          <DownloadButton song={song} offline={player.isOfflinePlayback} />
          <button type="button" className={action} aria-label="Add to playlist" title="Add to Playlist" onClick={() => openAddToPlaylist(song)}><ListPlus size={18} /></button>
          <button type="button" className={action + (settings.masterEnabled && settings.vibeMode !== 'original' ? ' !text-accent-primary' : '')} aria-label="Equalizer" title="Sound Studio" onClick={openStudio}><Sliders size={18} /></button>
          <button type="button" className={action} aria-label="Open full player and queue" title="Queue & Player" onClick={player.openFullPlayer}><ListMusic size={18} /></button>
        </div>
      </div>
    </section>
  );
}
