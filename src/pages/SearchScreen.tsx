import { getSongMood, matchesSongClassification, songSearchText, SONG_MOODS, UPLOAD_LANGUAGES } from '../lib/songClassification';
import { Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { SharedPlaylists } from '../components/playlists/SharedPlaylists';
import { SongRow } from '../components/common/SongRow';
import { MyRequestsList } from '../components/songs/MyRequestsList';
import { RequestSongBox } from '../components/songs/RequestSongBox';
import { useAuth } from '../context/AuthContext';
import { useLibrary } from '../context/LibraryContext';
import { useNavigation } from '../context/NavigationContext';

const LANGUAGE_CHIPS = ['All', ...UPLOAD_LANGUAGES] as const;
const moodChip = 'min-h-[38px] rounded-full border border-white/10 bg-bg-elevated px-3.5 text-xs font-semibold text-text-muted aria-pressed:border-accent-primary aria-pressed:bg-accent-primary aria-pressed:text-bg-primary';

export function SearchScreen() {
  const { user } = useAuth();
  const { songs, playlists, loading } = useLibrary();
  const {
    navigate,
    selectedGenreFilter,
    selectedMoodFilter,
    setSelectedMoodFilter,
    selectedLanguageFilter,
    setSelectedGenreFilter,
    setSelectedLanguageFilter,
  } = useNavigation();

  const [searchScope, setSearchScope] = useState<'all' | 'songs' | 'playlists'>('all');
  const playlistSearch = searchScope === 'playlists';
  const [query, setQuery] = useState('');
  const moods = useMemo(() => {
    const present = new Set(songs.map(getSongMood));
    return SONG_MOODS.filter((mood) => present.has(mood));
  }, [songs]);
  const activeGenre = selectedGenreFilter;
  const activeLanguage = selectedLanguageFilter;

  const genres = useMemo(
    () => Array.from(new Set(songs.map((s) => s.genre).filter(Boolean))),
    [songs]
  );

  const displayedSongs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return songs.filter((song) => matchesSongClassification(song, activeLanguage, selectedMoodFilter) &&
      (!activeGenre || song.genre === activeGenre) && (!q || songSearchText(song).includes(q)));
  }, [songs, query, activeGenre, activeLanguage, selectedMoodFilter]);

  const personalResults = useMemo(() => {
    if ((searchScope === 'songs') || !user) return [];
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (searchScope === 'all' && words.length === 0) return [];
    return playlists.filter((playlist) => playlist.owner_id === user.id &&
      words.every((word) => (playlist.name + ' ' + (playlist.description ?? '')).toLowerCase().includes(word)));
  }, [searchScope, playlists, query, user]);

  return (
    <div className="space-y-4 px-4 pb-6 pt-4 md:px-6 lg:px-8">
      <header>
        <h1 className="text-3xl font-extrabold tracking-tight text-text-primary md:text-5xl">Search</h1>
        <p className="text-xs text-text-muted">
          Find songs by title, artist, album, language, or mood
        </p>
      </header>

      <div aria-label="Search type" className="flex flex-wrap gap-2">
        <button className={moodChip} aria-pressed={searchScope === 'all'} onClick={() => setSearchScope('all')}>All</button>
        <button className={moodChip} aria-pressed={searchScope === 'songs'} onClick={() => setSearchScope('songs')}>Songs</button>
        <button className={moodChip} aria-pressed={searchScope === 'playlists'} onClick={() => setSearchScope('playlists')}>Playlists</button>
      </div>

      {/* Search Input */}
      <div className="flex min-h-[48px] items-center gap-2.5 rounded-2xl border border-white/10 bg-bg-elevated px-3.5 focus-within:border-accent-primary/60">
        <Search className="h-4 w-4 shrink-0 text-text-muted" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={playlistSearch ? "Search SADify & personal playlists" : "Search songs, artists, albums, or playlists..."}
          aria-label={playlistSearch ? "Search playlists" : "Search songs and playlists"}
          className="w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted/60 focus:outline-none"
        />
        {(query || activeGenre || activeLanguage || selectedMoodFilter) && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setSelectedGenreFilter(null);
              setSelectedMoodFilter(null);
              setSelectedLanguageFilter(null);
            }}
            aria-label="Clear search and filters"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-text-muted hover:bg-bg-surface hover:text-text-primary"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {playlistSearch ? <>
        {personalResults.length > 0 && <section className="space-y-2" aria-label="Matching personal playlists">
          <h2 className="font-semibold">My Playlists</h2>
          <div className="flex flex-wrap gap-2">{personalResults.map((playlist) => <button key={playlist.id} className={moodChip}
            onClick={() => navigate('PlaylistsScreen', { playlistId: playlist.id })}>{playlist.name}</button>)}</div>
        </section>}
        <SharedPlaylists search={query} />
      </> : <>
      {/* In "All" mode, show separated Playlist Results when a search query is typed */}
      {searchScope === 'all' && query.trim().length > 0 && (
        <div className="space-y-4">
          <SharedPlaylists search={query} />
          {personalResults.length > 0 && (
            <section className="space-y-2 rounded-2xl border border-white/10 bg-bg-surface/30 p-3" aria-label="Matching personal playlists">
              <h2 className="text-sm font-bold text-text-primary">My Playlists ({personalResults.length})</h2>
              <div className="flex flex-wrap gap-2">
                {personalResults.map((playlist) => (
                  <button
                    key={playlist.id}
                    type="button"
                    className={moodChip}
                    onClick={() => navigate('PlaylistsScreen', { playlistId: playlist.id })}
                  >
                    {playlist.name} ({playlist.song_ids.length})
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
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

      {moods.length > 0 && <div aria-label="Mood" role="group" className="flex flex-wrap gap-2">
        <button type="button" className={moodChip} aria-pressed={!selectedMoodFilter} onClick={() => setSelectedMoodFilter(null)}>All Moods</button>
        {moods.map((mood) => <button key={mood} type="button" className={moodChip} aria-pressed={selectedMoodFilter === mood}
          onClick={() => setSelectedMoodFilter(selectedMoodFilter === mood ? null : mood)}>{mood}</button>)}
      </div>}
      {/* Musical genre filters */}
      {genres.length > 0 && (
        <details open={activeGenre ? true : undefined}>
        <summary className="cursor-pointer text-xs text-text-muted">Musical genre</summary>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSelectedGenreFilter(null)}
            className={`min-h-[38px] rounded-full border px-3.5 text-xs font-semibold transition-colors ${
              activeGenre === null
                ? 'border-accent-secondary bg-accent-secondary text-white'
                : 'border-white/10 bg-bg-elevated text-text-muted hover:text-text-primary'
            }`}
          >
            All Genres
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
        </details>
      )}

      {/* Filtered Results */}
      <div className="space-y-2">
        <p className="text-xs font-medium text-text-muted">
          {loading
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
      </>}
    </div>
  );
}
