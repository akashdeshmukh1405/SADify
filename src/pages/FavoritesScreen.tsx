import { Heart, Play, Shuffle } from 'lucide-react';
import { useMemo } from 'react';
import { LibraryTabs } from '../components/common/LibraryTabs';
import { SongRow } from '../components/common/SongRow';
import { useLibrary } from '../context/LibraryContext';
import { usePlayer } from '../context/PlayerContext';
import { nativeAudioBridge } from '../lib/nativeAudioBridge';

export function FavoritesScreen() {
  const { songs } = useLibrary();
  const { favoriteIds, playSong } = usePlayer();

  const favoriteSongs = useMemo(() => {
    const map = new Map(songs.map((s) => [s.id, s]));
    return favoriteIds
      .map((id) => map.get(id))
      .filter((s): s is NonNullable<typeof s> => Boolean(s));
  }, [songs, favoriteIds]);

  const handlePlayAll = async (shuffled: boolean) => {
    if (favoriteSongs.length === 0) return;
    await nativeAudioBridge.setShuffle(shuffled);
    const startSong = shuffled
      ? favoriteSongs[Math.floor(Math.random() * favoriteSongs.length)]
      : favoriteSongs[0];
    await playSong(startSong, favoriteSongs);
  };

  return (
    <div className="space-y-4 px-4 pb-6 pt-4 md:px-6 lg:px-8">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight md:text-5xl text-text-primary">Favorites</h1>
          <p className="text-xs text-text-muted">Your liked tracks</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-bg-elevated px-3 py-1 text-xs font-semibold text-accent-primary">
          <Heart className="h-3.5 w-3.5 fill-current" />
          {favoriteSongs.length}
        </span>
      </header>

      <LibraryTabs />

      {/* Play All & Shuffle Header Actions */}
      <div className="grid grid-cols-2 gap-2.5 sm:max-w-md">
        <button
          type="button"
          disabled={favoriteSongs.length === 0}
          onClick={() => void handlePlayAll(false)}
          className="flex min-h-[48px] items-center justify-center gap-2 rounded-2xl bg-accent-primary px-4 text-sm font-semibold text-bg-primary transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Play className="h-4 w-4 fill-current" />
          Play All
        </button>

        <button
          type="button"
          disabled={favoriteSongs.length === 0}
          onClick={() => void handlePlayAll(true)}
          className="flex min-h-[48px] items-center justify-center gap-2 rounded-2xl border border-accent-primary/40 bg-accent-primary/15 px-4 text-sm font-semibold text-accent-primary transition-colors hover:bg-accent-primary/25 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Shuffle className="h-4 w-4" />
          Shuffle
        </button>
      </div>

      {/* Liked Songs List */}
      <div>
        {favoriteSongs.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-white/10 bg-bg-elevated p-8 text-center">
            <Heart className="mx-auto mb-2 h-8 w-8 text-text-muted" />
            <p className="text-sm font-semibold text-text-primary">No favorite songs yet</p>
            <p className="mt-1 text-xs text-text-muted">
              Tap the heart icon on any track to save it here.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
            {favoriteSongs.map((song) => (
              <SongRow key={song.id} song={song} queueContext={favoriteSongs} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
