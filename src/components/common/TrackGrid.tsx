import { Heart, ListPlus, Play } from 'lucide-react';
import { usePlayer } from '../../context/PlayerContext';
import { usePlaylistModal } from '../../context/PlaylistModalContext';
import type { Song } from '../../types';
import { AlbumCover } from '../songs/AlbumCover';
import { DownloadButton } from '../songs/DownloadButton';

export function TrackGrid({ songs }: { songs: Song[] }) {
  const { playSong, canPlaySong, isOfflinePlayback, isFavorite, toggleFavorite } = usePlayer();
  const { openAddToPlaylist } = usePlaylistModal();
  return (
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5">
      {songs.map((song) => {
        const favorite = isFavorite(song.id);
        return <article className="cover-card" key={song.id}>
          <button type="button" disabled={!canPlaySong(song.id)} onClick={() => void playSong(song, songs)}
            aria-label={'Play ' + song.title} className="block w-full min-w-0 text-left disabled:opacity-50">
            <div className="relative">
              <AlbumCover song={song} size="square" offlineOnly={isOfflinePlayback} />
              {canPlaySong(song.id) && <span className="cover-play"><Play size={16} fill="currentColor" aria-hidden /></span>}
            </div>
            <p className="mt-2 truncate text-sm font-semibold">{song.title}</p>
            {song.artist && <p className="truncate text-xs text-text-muted">{song.artist}</p>}
          </button>
          <div className="mt-1 flex flex-wrap">
            <button type="button" className="grid h-10 w-10 place-items-center rounded-lg hover:bg-bg-surface" aria-label={favorite ? 'Remove from favorites' : 'Add to favorites'}
              aria-pressed={favorite} onClick={() => toggleFavorite(song.id)}><Heart size={16} fill={favorite ? 'currentColor' : 'none'} className={favorite ? 'text-accent-primary' : 'text-text-muted'} /></button>
            <button type="button" className="grid h-10 w-10 place-items-center rounded-lg text-text-muted hover:bg-bg-surface" aria-label="Add to playlist"
              onClick={() => openAddToPlaylist(song)}><ListPlus size={17} /></button>
            <DownloadButton song={song} offline={isOfflinePlayback} />
          </div>
        </article>;
      })}
    </div>
  );
}
