import { ArrowUpDown, Disc3 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { LibraryTabs } from '../components/common/LibraryTabs';
import { SongRow } from '../components/common/SongRow';
import { RequestSongBox } from '../components/songs/RequestSongBox';
import { useLibrary } from '../context/LibraryContext';
import { useNavigation } from '../context/NavigationContext';
import { fetchSongs, type SongSortField } from '../lib/database';
import { isSupabaseConfigured } from '../lib/supabase';
import type { Song } from '../types';

const LANGUAGE_CHIPS = ['All', 'Marathi', 'Hindi', 'Gujarati', 'English', 'Punjabi'] as const;
const MOOD_GENRE_CHIPS = ['All', 'Romantic', 'Sad', 'Party', 'Lo-Fi'] as const;

export function AllSongsScreen() {
  const { songs, loading } = useLibrary();
  const {
    selectedLanguageFilter,
    selectedGenreFilter,
    setSelectedLanguageFilter,
    setSelectedGenreFilter,
  } = useNavigation();

  const [sortBy, setSortBy] = useState<SongSortField>('newest');
  const [remoteSortedSongs, setRemoteSortedSongs] = useState<Song[] | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured || sortBy === 'newest') {
      setRemoteSortedSongs(null);
      return;
    }

    let cancelled = false;
    void fetchSongs({ sortBy })
      .then((rows) => {
        if (!cancelled) setRemoteSortedSongs(rows);
      })
      .catch(() => {
        if (!cancelled) setRemoteSortedSongs(null);
      });

    return () => {
      cancelled = true;
    };
  }, [sortBy, songs.length]);

  const sortedSongs = useMemo(() => {
    if (isSupabaseConfigured && sortBy !== 'newest' && remoteSortedSongs) {
      return remoteSortedSongs;
    }

    const copy = [...songs];
    if (sortBy === 'title') {
      copy.sort((a, b) => a.title.localeCompare(b.title));
    } else if (sortBy === 'artist') {
      copy.sort((a, b) => a.artist.localeCompare(b.artist));
    } else {
      copy.sort((a, b) => b.created_at.localeCompare(a.created_at));
    }
    return copy;
  }, [songs, sortBy, remoteSortedSongs]);

  const filteredSongs = useMemo(() => {
    return sortedSongs.filter((song) => {
      const songLang = (song.language || 'Hindi').toLowerCase();
      const songGenre = (song.genre || 'General').toLowerCase();
      if (selectedLanguageFilter && songLang !== selectedLanguageFilter.toLowerCase()) {
        return false;
      }
      if (selectedGenreFilter && songGenre !== selectedGenreFilter.toLowerCase()) {
        return false;
      }
      return true;
    });
  }, [sortedSongs, selectedLanguageFilter, selectedGenreFilter]);

  return (
    <div className="space-y-4 px-4 pb-6 pt-4 md:px-6 lg:px-8">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-text-primary">Library</h1>
          <p className="text-xs text-text-muted">Shared private music vault</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-bg-elevated px-3 py-1 text-xs font-semibold text-accent-primary">
          <Disc3 className="h-3.5 w-3.5" />
          {filteredSongs.length} tracks
        </span>
      </header>

      <LibraryTabs />

      {/* Horizontal Language Filter Chips */}
      <div className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
          Language
        </p>
        <div className="flex gap-2 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible">
          {LANGUAGE_CHIPS.map((lang) => {
            const active =
              lang === 'All'
                ? selectedLanguageFilter === null
                : selectedLanguageFilter === lang;
            return (
              <button
                key={lang}
                type="button"
                onClick={() =>
                  setSelectedLanguageFilter(
                    lang === 'All' ? null : selectedLanguageFilter === lang ? null : lang
                  )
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
      </div>

      {/* Horizontal Mood / Genre Filter Chips */}
      <div className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
          Mood / Genre
        </p>
        <div className="flex gap-2 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible">
          {MOOD_GENRE_CHIPS.map((genre) => {
            const active =
              genre === 'All'
                ? selectedGenreFilter === null
                : selectedGenreFilter === genre;
            return (
              <button
                key={genre}
                type="button"
                onClick={() =>
                  setSelectedGenreFilter(
                    genre === 'All' ? null : selectedGenreFilter === genre ? null : genre
                  )
                }
                className={`min-h-[38px] shrink-0 rounded-full border px-3.5 text-xs font-semibold transition-colors ${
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
      </div>

      {/* Sort Selector */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs text-text-muted">
          <ArrowUpDown className="h-3.5 w-3.5" />
          <span>Sort by</span>
        </div>

        <div className="flex gap-1.5">
          {(
            [
              { id: 'newest', label: 'Newest' },
              { id: 'title', label: 'Title A–Z' },
              { id: 'artist', label: 'Artist' },
            ] as const
          ).map(({ id, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => setSortBy(id)}
              className={`min-h-[38px] rounded-xl border px-3 text-xs font-medium transition-colors ${
                sortBy === id
                  ? 'border-accent-primary/40 bg-accent-primary/15 text-accent-primary'
                  : 'border-white/5 bg-bg-elevated text-text-muted hover:text-text-primary'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Catalogue List */}
      <div>
        {loading && filteredSongs.length === 0 ? (
          <div className="rounded-3xl border border-white/5 bg-bg-elevated p-8 text-center text-xs text-text-muted">
            Loading catalogue...
          </div>
        ) : filteredSongs.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-white/10 bg-bg-elevated p-8 text-center">
            <p className="text-sm font-semibold text-text-primary">
              {songs.length === 0 ? 'No songs in the vault yet' : 'No songs match those filters'}
            </p>
            <p className="mt-1 text-xs text-text-muted">
              {songs.length === 0
                ? 'Ask Akash to upload tracks from the Admin Dashboard.'
                : 'Try switching Language or Mood chips above.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
            {filteredSongs.map((song) => (
              <SongRow key={song.id} song={song} queueContext={filteredSongs} />
            ))}
          </div>
        )}
      </div>

      <RequestSongBox collapsible defaultLanguage={selectedLanguageFilter} />
    </div>
  );
}
