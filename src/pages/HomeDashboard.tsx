import { Disc3, Download, Heart, ListMusic, Play, Sparkles, Upload, WifiOff } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ArtworkTile } from '../components/common/ArtworkTile';
import { useAuth } from '../context/AuthContext';
import { useDownloads } from '../context/DownloadContext';
import { useLibrary } from '../context/LibraryContext';
import { useNavigation } from '../context/NavigationContext';
import { usePlayer } from '../context/PlayerContext';
import { getTimeGreeting } from '../lib/format';

const LANGUAGE_CHIPS = ['All', 'Marathi', 'Hindi', 'Gujarati', 'English', 'Punjabi'] as const;
const MOOD_CHIPS = ['All', 'Romantic', 'Sad', 'Party', 'Lo-Fi'] as const;

export function HomeDashboard() {
  const { user, isAdmin, isOfflineSession } = useAuth();
  const { songs, recentlyPlayedIds } = useLibrary();
  const { downloads } = useDownloads();
  const { navigate } = useNavigation();
  const { playSong, favoriteIds } = usePlayer();
  const [browserOffline, setBrowserOffline] = useState(
    () => typeof navigator !== 'undefined' && navigator.onLine === false
  );

  useEffect(() => {
    const onOffline = () => setBrowserOffline(true);
    const onOnline = () => setBrowserOffline(false);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  const showOfflineBanner = isOfflineSession || browserOffline;

  const greeting = getTimeGreeting();

  const recentlyPlayed = useMemo(() => {
    const songMap = new Map(songs.map((s) => [s.id, s]));
    const resolved = recentlyPlayedIds
      .map((id) => songMap.get(id))
      .filter((s): s is NonNullable<typeof s> => Boolean(s));
    const deduped = Array.from(new Map(resolved.map((s) => [s.id, s])).values()).slice(0, 10);
    return deduped.length > 0 ? deduped : songs.slice(0, 10);
  }, [songs, recentlyPlayedIds]);

  const quickPicks = useMemo(() => songs.slice(0, 6), [songs]);

  return (
    <div className="space-y-6 px-4 pb-6 pt-4 md:px-6 lg:px-8">
      {/* Header Greeting */}
      <header className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-accent-primary">{greeting}</p>
          <h1 className="text-2xl font-bold tracking-tight text-text-primary">
            {greeting}, {user?.display_name ?? 'Friend'}
          </h1>
        </div>
        <button
          type="button"
          onClick={() => navigate('FavoritesScreen')}
          className="flex min-h-[44px] items-center gap-1.5 rounded-2xl border border-white/5 bg-bg-elevated px-3 text-xs font-semibold text-text-primary transition-colors hover:bg-bg-surface"
        >
          <Heart className="h-4 w-4 text-accent-primary" />
          <span>{favoriteIds.length}</span>
        </button>
      </header>

      {/* Offline Mode Banner */}
      {showOfflineBanner && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-400/25 bg-amber-400/10 px-4 py-3 text-xs">
          <div className="flex items-center gap-2.5">
            <WifiOff className="h-4 w-4 shrink-0 text-amber-300" />
            <div>
              <p className="font-semibold text-amber-200">You&apos;re in Offline Mode</p>
              <p className="text-[11px] text-amber-200/80">
                {downloads.length} downloaded {downloads.length === 1 ? 'track' : 'tracks'} ready to play without internet.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => navigate('DownloadsScreen')}
            className="min-h-[38px] rounded-xl bg-[#10B981] px-3 text-xs font-semibold text-[#0B0D12]"
          >
            Open Downloads
          </button>
        </section>
      )}

      {/* Quick Vault Shortcuts */}
      <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <button
          type="button"
          onClick={() => navigate('AllSongsScreen', { language: null, genre: null })}
          className="flex min-h-[48px] items-center gap-2 rounded-2xl border border-white/5 bg-bg-elevated px-3 py-2.5 text-left transition-colors hover:bg-bg-surface"
        >
          <Disc3 className="h-4 w-4 shrink-0 text-accent-primary" />
          <span className="truncate text-xs font-semibold text-text-primary">All Songs</span>
        </button>
        <button
          type="button"
          onClick={() => navigate('FavoritesScreen')}
          className="flex min-h-[48px] items-center gap-2 rounded-2xl border border-white/5 bg-bg-elevated px-3 py-2.5 text-left transition-colors hover:bg-bg-surface"
        >
          <Heart className="h-4 w-4 shrink-0 text-rose-400" />
          <span className="truncate text-xs font-semibold text-text-primary">Favorites</span>
        </button>
        <button
          type="button"
          onClick={() => navigate('PlaylistsScreen')}
          className="flex min-h-[48px] items-center gap-2 rounded-2xl border border-white/5 bg-bg-elevated px-3 py-2.5 text-left transition-colors hover:bg-bg-surface"
        >
          <ListMusic className="h-4 w-4 shrink-0 text-accent-secondary" />
          <span className="truncate text-xs font-semibold text-text-primary">Playlists</span>
        </button>
        <button
          type="button"
          onClick={() => navigate('DownloadsScreen')}
          className="flex min-h-[48px] items-center gap-2 rounded-2xl border border-white/5 bg-bg-elevated px-3 py-2.5 text-left transition-colors hover:bg-bg-surface"
        >
          <Download className="h-4 w-4 shrink-0 text-accent-primary" />
          <span className="truncate text-xs font-semibold text-text-primary">
            Downloads ({downloads.length})
          </span>
        </button>
      </section>

      {/* Browse by Language Chips */}
      <section className="space-y-2.5">
        <h2 className="text-base font-bold text-text-primary">Browse by Language</h2>
        <div className="flex gap-2 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible">
          {LANGUAGE_CHIPS.map((lang) => (
            <button
              key={lang}
              type="button"
              onClick={() =>
                navigate('AllSongsScreen', {
                  language: lang === 'All' ? null : lang,
                  genre: null,
                })
              }
              className="min-h-[40px] shrink-0 rounded-full border border-white/10 bg-bg-elevated px-4 text-xs font-semibold text-text-primary transition-colors hover:border-accent-primary/50 hover:bg-accent-primary/15 hover:text-accent-primary"
            >
              {lang}
            </button>
          ))}
        </div>
      </section>

      {/* Browse by Mood / Genre Chips */}
      <section className="space-y-2.5">
        <h2 className="text-base font-bold text-text-primary">Browse by Mood</h2>
        <div className="flex gap-2 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible">
          {MOOD_CHIPS.map((mood) => (
            <button
              key={mood}
              type="button"
              onClick={() =>
                navigate('AllSongsScreen', {
                  genre: mood === 'All' ? null : mood,
                  language: null,
                })
              }
              className="min-h-[40px] shrink-0 rounded-full border border-white/10 bg-bg-elevated px-4 text-xs font-semibold text-text-primary transition-colors hover:border-accent-secondary/50 hover:bg-accent-secondary/15 hover:text-accent-secondary"
            >
              {mood}
            </button>
          ))}
        </div>
      </section>

      {songs.length === 0 ? (
        <section className="rounded-3xl border border-dashed border-white/10 bg-bg-elevated p-7 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-primary/15 text-accent-primary">
            <Disc3 className="h-6 w-6" />
          </div>
          <h2 className="text-base font-bold text-text-primary">Your music vault is empty</h2>
          <p className="mt-1 text-xs text-text-muted">
            {isAdmin
              ? 'Upload your first MP3 or audio tracks to start streaming.'
              : 'Songs uploaded by Akash will appear here as soon as they are added.'}
          </p>
          {isAdmin && (
            <button
              type="button"
              onClick={() => navigate('UploadSongsScreen')}
              className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-2xl bg-accent-primary px-5 text-xs font-semibold text-bg-primary transition-opacity hover:opacity-90"
            >
              <Upload className="h-4 w-4" />
              Upload First Songs
            </button>
          )}
        </section>
      ) : (
        <>
          {/* Recently Played Horizontal Cards */}
          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-bold text-text-primary">Recently Played</h2>
              <button
                type="button"
                onClick={() => navigate('AllSongsScreen')}
                className="min-h-[44px] px-2 text-xs font-medium text-accent-primary hover:underline"
              >
                See all
              </button>
            </div>

            <div className="flex gap-3 overflow-x-auto pb-1 md:grid md:grid-cols-3 md:overflow-visible lg:grid-cols-5">
              {recentlyPlayed.map((song) => (
                <button
                  key={song.id}
                  type="button"
                  onClick={() => void playSong(song, recentlyPlayed)}
                  className="group w-36 shrink-0 rounded-2xl border border-white/5 bg-bg-elevated p-2.5 text-left transition-colors hover:bg-bg-surface md:w-full"
                >
                  <div className="relative">
                    <ArtworkTile song={song} size="lg" className="w-full" />
                    <span className="absolute bottom-2 right-2 flex h-9 w-9 items-center justify-center rounded-full bg-accent-primary text-bg-primary shadow-lg transition-transform group-hover:scale-105">
                      <Play className="ml-0.5 h-4 w-4 fill-current" />
                    </span>
                  </div>
                  <p className="mt-2.5 truncate text-sm font-semibold text-text-primary">
                    {song.title}
                  </p>
                  <p className="truncate text-xs text-text-muted">
                    {song.artist} • {song.language || 'Hindi'}
                  </p>
                </button>
              ))}
            </div>
          </section>

          {/* Quick Picks / Newly Added Grid */}
          <section>
            <div className="mb-3 flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-accent-primary" />
              <h2 className="text-base font-bold text-text-primary">Quick Picks & Newly Added</h2>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {quickPicks.map((song) => (
                <button
                  key={song.id}
                  type="button"
                  onClick={() => void playSong(song, songs)}
                  className="flex min-h-[60px] items-center gap-2.5 rounded-2xl border border-white/5 bg-bg-elevated p-2 text-left transition-colors hover:bg-bg-surface"
                >
                  <ArtworkTile song={song} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-text-primary">{song.title}</p>
                    <p className="truncate text-[11px] text-text-muted">
                      {song.language || 'Hindi'} • {song.genre}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
