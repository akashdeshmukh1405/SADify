import { Search, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { SongRow } from '../components/common/SongRow';
import { MyRequestsList } from '../components/songs/MyRequestsList';
import { RequestSongBox } from '../components/songs/RequestSongBox';
import { useLibrary } from '../context/LibraryContext';
import { useNavigation } from '../context/NavigationContext';
import { searchSongs } from '../lib/database';
import { isSupabaseConfigured } from '../lib/supabase';
import type { Song } from '../types';

const LANGUAGE_CHIPS = ['All', 'Marathi', 'Hindi', 'Gujarati', 'English', 'Punjabi'] as const;

export function SearchScreen() {
  const { songs } = useLibrary();
  const {
    selectedGenreFilter,
    selectedLanguageFilter,
    setSelectedGenreFilter,
    setSelectedLanguageFilter,
  } = useNavigation();

  const [query, setQuery] = useState('');
  const [remoteResults, setRemoteResults] = useState<Song[] | null>(null);
  const [searching, setSearching] = useState(false);

  const activeGenre = selectedGenreFilter;
  const activeLanguage = selectedLanguageFilter;

  const genres = useMemo(
    () => Array.from(new Set(songs.map((s) => s.genre).filter(Boolean))),
    [songs]
  );

  useEffect(() => {
    if (!isSupabaseConfigured) {
      return;
    }

    const trimmed = query.trim();
    if (!trimmed && !activeGenre && !activeLanguage) {
      setRemoteResults(null);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void searchSongs(trimmed, activeGenre, activeLanguage)
        .then((rows) => {
          if (!cancelled) setRemoteResults(rows);
        })
        .catch((err) => {
          console.error('[SADify] Search query failed:', err);
          if (!cancelled) setRemoteResults(null);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, activeGenre, activeLanguage]);

  const localFilteredSongs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return songs.filter((song) => {
      const lang = (song.language || 'Hindi').toLowerCase();
      if (activeLanguage && lang !== activeLanguage.toLowerCase()) return false;
      if (activeGenre && song.genre !== activeGenre) return false;
      if (!q) return true;
      return (
        song.title.toLowerCase().includes(q) ||
        song.artist.toLowerCase().includes(q) ||
        song.album.toLowerCase().includes(q) ||
        lang.includes(q) ||
        song.genre.toLowerCase().includes(q)
      );
    });
  }, [songs, query, activeGenre, activeLanguage]);

  const displayedSongs =
    isSupabaseConfigured && (query.trim() || activeGenre || activeLanguage) && remoteResults !== null
      ? remoteResults
      : localFilteredSongs;

  return (
    <div className="space-y-4 px-4 pb-6 pt-4 md:px-6 lg:px-8">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-text-primary">Search</h1>
        <p className="text-xs text-text-muted">
          Find songs by title, artist, album, language, or mood
        </p>
      </header>

      {/* Search Input */}
      <div className="flex min-h-[48px] items-center gap-2.5 rounded-2xl border border-white/10 bg-bg-elevated px-3.5 focus-within:border-accent-primary/60">
        <Search className="h-4 w-4 shrink-0 text-text-muted" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search Marathi, Hindi, Gujarati, Romantic..."
          aria-label="Search songs"
          className="w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted/60 focus:outline-none"
        />
        {(query || activeGenre || activeLanguage) && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setSelectedGenreFilter(null);
              setSelectedLanguageFilter(null);
            }}
            aria-label="Clear search and filters"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-text-muted hover:bg-bg-surface hover:text-text-primary"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Language Filter Chips */}
      <div className="flex gap-2 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible">
        {LANGUAGE_CHIPS.map((lang) => {
          const active = lang === 'All' ? activeLanguage === null : activeLanguage === lang;
          return (
            <button
              key={lang}
              type="button"
              onClick={() =>
                setSelectedLanguageFilter(lang === 'All' ? null : activeLanguage === lang ? null : lang)
              }
              className={`min-h-[38px] shrink-0 rounded-full border px-3.5 text-xs font-semibold transition-colors ${
                active
                  ? 'border-accent-primary bg-accent-primary text-bg-primary'
                  : 'border-white/10 bg-bg-elevated text-text-muted hover:text-text-primary'
              }`}
            >
              {lang}
            </button>
          );
        })}
      </div>

      {/* Genre Filter Chips */}
      {genres.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSelectedGenreFilter(null)}
            className={`min-h-[38px] rounded-full border px-3.5 text-xs font-semibold transition-colors ${
              activeGenre === null
                ? 'border-accent-secondary bg-accent-secondary text-white'
                : 'border-white/10 bg-bg-elevated text-text-muted hover:text-text-primary'
            }`}
          >
            All Moods
          </button>
          {genres.map((genre) => {
            const active = activeGenre === genre;
            return (
              <button
                key={genre}
                type="button"
                onClick={() => setSelectedGenreFilter(activeGenre === genre ? null : genre)}
                className={`min-h-[38px] rounded-full border px-3.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'border-accent-secondary bg-accent-secondary text-white'
                    : 'border-white/10 bg-bg-elevated text-text-muted hover:text-text-primary'
                }`}
              >
                {genre}
              </button>
            );
          })}
        </div>
      )}

      {/* Filtered Results */}
      <div className="space-y-2">
        <p className="text-xs font-medium text-text-muted">
          {searching
            ? 'Searching catalogue...'
            : `${displayedSongs.length} ${displayedSongs.length === 1 ? 'track' : 'tracks'} found`}
        </p>
        {displayedSongs.length === 0 ? (
          <div className="space-y-4">
            <div className="rounded-3xl border border-dashed border-white/10 bg-bg-elevated p-6 text-center">
              <p className="text-sm font-semibold text-text-primary">No matching tracks found</p>
              <p className="mt-1 text-xs text-text-muted">
                Request this song below and Akash will add it to SADify within 4 days.
              </p>
            </div>
            <RequestSongBox initialTitle={query} defaultLanguage={activeLanguage} />
          </div>
        ) : (
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
              {displayedSongs.map((song) => (
                <SongRow key={song.id} song={song} queueContext={displayedSongs} />
              ))}
            </div>
            <RequestSongBox
              collapsible
              initialTitle={query}
              defaultLanguage={activeLanguage}
            />
          </div>
        )}
      </div>

      <MyRequestsList />
    </div>
  );
}
