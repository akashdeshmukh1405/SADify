import { getSongLanguage, getSongMood, matchesSongClassification, SONG_MOODS, songSearchText, UPLOAD_LANGUAGES } from '../lib/songClassification';
import { ArrowUpDown, Check, CheckSquare, Disc3, Download, LayoutGrid, List, Search, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { LibraryTabs } from '../components/common/LibraryTabs';
import { TrackGrid } from '../components/common/TrackGrid';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { SongRow } from '../components/common/SongRow';
import { RequestSongBox } from '../components/songs/RequestSongBox';
import { useDownloads } from '../context/DownloadContext';
import { useLibrary } from '../context/LibraryContext';
import { useNavigation } from '../context/NavigationContext';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
type SongSortField = 'newest' | 'title' | 'artist' | 'language' | 'mood' | 'mostPlayed';

const LANGUAGE_CHIPS = ['All', ...UPLOAD_LANGUAGES] as const;
const MOOD_CHIPS = ['All', ...SONG_MOODS] as const;

export function AllSongsScreen() {
  const { songs, loading } = useLibrary();
  const { isDownloaded, downloadPlaylist } = useDownloads();
  const {
    selectedLanguageFilter,
    selectedGenreFilter,
    setSelectedLanguageFilter,
    selectedMoodFilter,
    setSelectedMoodFilter,
  } = useNavigation();

  const { isOffline } = useNetworkStatus();
  const [view, setView] = useState<'list' | 'grid'>('list');
  const [sortBy, setSortBy] = useState<SongSortField>('newest');
  const [textFilter, setTextFilter] = useState('');
  const [plays, setPlays] = useState<Record<string, number>>({});
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  useEffect(() => {
    if (!isSupabaseConfigured || isOffline || sortBy !== 'mostPlayed') return;
    const controller = new AbortController();
    async function loadPlays() {
      const counts: Record<string, number> = {};
      for (let offset = 0; offset < 5000; offset += 1000) {
        const { data, error } = await supabase!.from('song_play_stats').select('song_id,play_count')
          .order('song_id').range(offset, offset + 999).abortSignal(controller.signal);
        if (error || controller.signal.aborted) return;
        for (const row of data) counts[row.song_id] = Number(row.play_count);
        if (data.length < 1000) break;
      }
      setPlays(counts);
    }
    void loadPlays();
    return () => controller.abort();
  }, [sortBy, isOffline, songs]);

  const filteredSongs = useMemo(() => {
    const q = textFilter.trim().toLowerCase();
    return songs.filter((song) =>
      matchesSongClassification(song, selectedLanguageFilter, selectedMoodFilter) &&
      (!selectedGenreFilter || song.genre?.trim().toLowerCase() === selectedGenreFilter.toLowerCase()) &&
      (!q || songSearchText(song).includes(q))
    ).sort((a, b) => {
      if (sortBy === 'newest') return b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id);
      if (sortBy === 'artist') return a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title);
      if (sortBy === 'language') return getSongLanguage(a).localeCompare(getSongLanguage(b)) || a.title.localeCompare(b.title);
      if (sortBy === 'mood') return getSongMood(a).localeCompare(getSongMood(b)) || a.title.localeCompare(b.title);
      if (sortBy === 'mostPlayed') return (plays[b.id] ?? 0) - (plays[a.id] ?? 0) || a.title.localeCompare(b.title);
      return a.title.localeCompare(b.title);
    });
  }, [songs, selectedLanguageFilter, selectedMoodFilter, selectedGenreFilter, textFilter, sortBy, plays]);

  return (
    <div className="space-y-4 px-4 pb-6 pt-4 md:px-6 lg:px-8">
      <header className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-text-primary md:text-5xl">All Songs</h1>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-bg-elevated px-3 py-1 text-xs font-semibold text-accent-primary">
          <Disc3 className="h-3.5 w-3.5" />
          {filteredSongs.length} tracks
        </span>
      </header>

      <LibraryTabs />

      {/* Filter by Song Title, Artist or Album */}
      <div className="flex min-h-[44px] items-center gap-2 rounded-2xl border border-white/10 bg-bg-elevated px-3.5 focus-within:border-accent-primary/60">
        <Search className="h-4 w-4 shrink-0 text-text-muted" />
        <input
          type="text"
          value={textFilter}
          onChange={(e) => setTextFilter(e.target.value)}
          placeholder="Filter by song title, artist, or album..."
          aria-label="Filter songs by title, artist, or album"
          className="w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted/60 focus:outline-none"
        />
        {textFilter && (
          <button
            type="button"
            onClick={() => setTextFilter('')}
            aria-label="Clear catalogue filter"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-text-muted hover:text-text-primary"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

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

      {/* Horizontal Mood Filter Chips */}
      <div className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
          Mood
        </p>
        <div className="flex gap-2 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible">
          {MOOD_CHIPS.map((genre) => {
            const active =
              genre === 'All'
                ? selectedMoodFilter === null
                : selectedMoodFilter === genre;
            return (
              <button
                key={genre}
                type="button"
                onClick={() =>
                  setSelectedMoodFilter(
                    genre === 'All' ? null : selectedMoodFilter === genre ? null : genre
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

      {/* Sort & Batch Download Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs text-text-muted">
          <ArrowUpDown className="h-3.5 w-3.5" />
          <span>Sort by</span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div role="group" aria-label="Catalogue view" className="inline-flex rounded-xl border border-white/10 bg-bg-elevated p-0.5">
            <button type="button" className="grid h-10 w-10 place-items-center rounded-lg aria-pressed:bg-bg-surface aria-pressed:text-accent-primary" aria-label="List view" aria-pressed={view === 'list'} onClick={() => setView('list')}><List size={17} /></button>
            <button type="button" className="grid h-10 w-10 place-items-center rounded-lg aria-pressed:bg-bg-surface aria-pressed:text-accent-primary" aria-label="Grid view" aria-pressed={view === 'grid'} onClick={() => setView('grid')}><LayoutGrid size={17} /></button>
          </div>
          {(
            [
              { id: 'newest', label: 'Newest' },
              { id: 'title', label: 'Title A–Z' },
              { id: 'artist', label: 'Artist' },
              { id: 'language', label: 'Language' },
              { id: 'mood', label: 'Mood' },
              { id: 'mostPlayed', label: 'Most Played' },
            ] as const
          ).map(({ id, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => setSortBy(id)}
              aria-pressed={sortBy === id}
              className={`min-h-[38px] rounded-xl border px-3 text-xs font-medium transition-colors ${
                sortBy === id
                  ? 'border-accent-primary/40 bg-accent-primary/15 text-accent-primary'
                  : 'border-white/5 bg-bg-elevated text-text-muted hover:text-text-primary'
              }`}
            >
              {label}
            </button>
          ))}

          {!isOffline && filteredSongs.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setSelectMode((prev) => !prev);
                setSelectedIds([]);
              }}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors ${
                selectMode
                  ? 'border-accent-primary bg-accent-primary/20 text-accent-primary'
                  : 'border-white/10 bg-bg-elevated text-text-muted hover:text-text-primary'
              }`}
            >
              <CheckSquare className="h-3.5 w-3.5" />
              <span>{selectMode ? 'Done' : 'Select'}</span>
            </button>
          )}
        </div>
      </div>

      {!isOffline && selectMode && filteredSongs.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-accent-primary/30 bg-accent-primary/10 px-3.5 py-2.5">
          <span className="text-xs font-medium text-text-primary">
            {selectedIds.length} {selectedIds.length === 1 ? 'song' : 'songs'} selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const eligibleIds = filteredSongs
                  .filter((s) => !isDownloaded(s.id))
                  .map((s) => s.id);
                setSelectedIds((prev) =>
                  prev.length === eligibleIds.length ? [] : eligibleIds
                );
              }}
              className="min-h-[36px] rounded-xl border border-white/15 bg-bg-primary px-3 text-xs font-medium text-text-primary"
            >
              Toggle Unsaved
            </button>
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={() => {
                const picked = filteredSongs.filter((s) => selectedIds.includes(s.id));
                setSelectMode(false);
                setSelectedIds([]);
                void downloadPlaylist(picked);
              }}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#10B981] px-3.5 text-xs font-semibold text-[#0B0D12] disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              Download Selected ({selectedIds.length})
            </button>
          </div>
        </div>
      )}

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
                ? 'New music will appear here when it is added.'
                : 'Try switching Language or Mood chips above.'}
            </p>
          </div>
        ) : view === 'grid' && (!selectMode || isOffline) ? (
          <TrackGrid songs={filteredSongs} />
        ) : (
          <div className="divide-y divide-white/5">
            {filteredSongs.map((song) => {
              if (!selectMode || isOffline) {
                return <SongRow key={song.id} song={song} queueContext={filteredSongs} />;
              }
              const isSelected = selectedIds.includes(song.id);
              const alreadySaved = isDownloaded(song.id);
              return (
                <div key={song.id} className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={alreadySaved}
                    onClick={() =>
                      setSelectedIds((prev) =>
                        prev.includes(song.id)
                          ? prev.filter((id) => id !== song.id)
                          : [...prev, song.id]
                      )
                    }
                    aria-label={`Select ${song.title} for offline download`}
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-colors ${
                      alreadySaved
                        ? 'border-accent-primary/30 bg-accent-primary/10 text-accent-primary opacity-60'
                        : isSelected
                          ? 'border-accent-primary bg-accent-primary text-bg-primary'
                          : 'border-white/15 bg-bg-elevated text-transparent'
                    }`}
                  >
                    <Check className="h-4 w-4" />
                  </button>
                  <div className="min-w-0 flex-1">
                    <SongRow song={song} queueContext={filteredSongs} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <RequestSongBox collapsible defaultLanguage={selectedLanguageFilter} />
    </div>
  );
}
