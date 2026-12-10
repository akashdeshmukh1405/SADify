import { getSongLanguage, getSongMood, SONG_MOODS, UPLOAD_LANGUAGES, songSearchText } from '../lib/songClassification';
import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Download,
  GripVertical,
  ListMusic,
  Pencil,
  Play,
  Plus,
  Search,
  Shuffle,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { ArtworkTile } from '../components/common/ArtworkTile';
import { SharedPlaylists } from '../components/playlists/SharedPlaylists';
import { LibraryTabs } from '../components/common/LibraryTabs';
import { DownloadButton } from '../components/songs/DownloadButton';
import { useAuth } from '../context/AuthContext';
import { useDownloads } from '../context/DownloadContext';
import { useLibrary } from '../context/LibraryContext';
import { useNavigation } from '../context/NavigationContext';
import { usePlayer } from '../context/PlayerContext';
import { formatDuration } from '../lib/format';
import { CANONICAL_TRENDING_PLAYLIST_ID } from '../lib/trending';
import {
  type Playlist,
  type Song,
} from '../types';

type MixRuleField = 'language' | 'genre';

interface MixRule {
  id: string;
  field: MixRuleField;
  value: string;
  count: number;
}

interface RuleMatchSummary {
  rule: MixRule;
  matchedCount: number;
  shortfall: number;
}

function createInitialMixRules(): MixRule[] {
  return [
    { id: 'rule-1', field: 'language', value: 'Marathi', count: 3 },
    { id: 'rule-2', field: 'genre', value: 'Romantic', count: 2 },
    { id: 'rule-3', field: 'language', value: 'Gujarati', count: 1 },
  ];
}

function computeCustomMix(
  songs: Song[],
  rules: MixRule[],
  seedOffset: number,
): { matchedSongs: Song[]; ruleSummaries: RuleMatchSummary[] } {
  const usedIds = new Set<string>();
  const matchedSongs: Song[] = [];
  const ruleSummaries: RuleMatchSummary[] = [];

  if (songs.length === 0) {
    return {
      matchedSongs: [],
      ruleSummaries: rules.map((rule) => ({
        rule,
        matchedCount: 0,
        shortfall: Math.max(0, rule.count),
      })),
    };
  }

  // Deterministic rotation using seedOffset so user can reshuffle preview cleanly.
  const rotatedSongs =
    seedOffset > 0
      ? [
          ...songs.slice(seedOffset % songs.length),
          ...songs.slice(0, seedOffset % songs.length),
        ]
      : songs;

  for (const rule of rules) {
    const requested = Math.max(1, Math.min(50, Number.isFinite(rule.count) ? rule.count : 1));
    let pickedForRule = 0;

    for (const song of rotatedSongs) {
      if (pickedForRule >= requested) break;
      if (usedIds.has(song.id)) continue;

      const songAttr =
        rule.field === 'language'
          ? getSongLanguage(song).toLowerCase()
          : getSongMood(song).toLowerCase();

      if (songAttr === rule.value.toLowerCase()) {
        usedIds.add(song.id);
        matchedSongs.push(song);
        pickedForRule += 1;
      }
    }

    ruleSummaries.push({
      rule,
      matchedCount: pickedForRule,
      shortfall: Math.max(0, requested - pickedForRule),
    });
  }

  return { matchedSongs, ruleSummaries };
}

export function PlaylistsScreen() {
  const { user, isOfflineSession } = useAuth();
  const {
    songs,
    playlists,
    createPlaylist,
    renamePlaylist,
    deletePlaylist,
    addSongsToPlaylistBatch,
    removeSongFromPlaylist,
    reorderPlaylistSongs,
    pendingPlaylistSyncCount,
  } = useLibrary();
  const { isDownloaded, downloadPlaylist } = useDownloads();
  const { playSong } = usePlayer();

  const { initialPlaylistId } = useNavigation();
  const [shared, setShared] = useState(() => initialPlaylistId === CANONICAL_TRENDING_PLAYLIST_ID);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(initialPlaylistId);

  useEffect(() => {
    if (initialPlaylistId === CANONICAL_TRENDING_PLAYLIST_ID) {
      setShared(true);
    } else if (initialPlaylistId && playlists.some((p) => p.id === initialPlaylistId)) {
      setShared(false);
      setSelectedPlaylistId(initialPlaylistId);
    }
  }, [initialPlaylistId, playlists]);
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showRenameModal, setShowRenameModal] = useState<Playlist | null>(null);
  const [showAddSongsModal, setShowAddSongsModal] = useState(false);
  const [showCustomMixModal, setShowCustomMixModal] = useState(false);

  // Create / Rename playlist form state
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Manual Multi-Language Add Songs Picker state
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerLanguage, setPickerLanguage] = useState<string>('All');
  const [pickerGenre, setPickerGenre] = useState<string>('All');
  const [selectedSongIds, setSelectedSongIds] = useState<string[]>([]);
  const [addingBatch, setAddingBatch] = useState(false);

  // One-Tap Custom Mix Builder state
  const [mixName, setMixName] = useState('My Custom Vibe Mix');
  const [mixDescription, setMixDescription] = useState('');
  const [mixRules, setMixRules] = useState<MixRule[]>(createInitialMixRules);
  const [mixSeed, setMixSeed] = useState(0);
  const [savingMix, setSavingMix] = useState(false);
  const [mixError, setMixError] = useState<string | null>(null);

  const songMap = useMemo(() => new Map(songs.map((song) => [song.id, song])), [songs]);

  const activePlaylist = useMemo(
    () => playlists.find((p) => p.id === selectedPlaylistId) ?? null,
    [playlists, selectedPlaylistId],
  );

  const activePlaylistSongs = useMemo(() => {
    if (!activePlaylist) return [];
    return activePlaylist.song_ids
      .map((id) => songMap.get(id))
      .filter((song): song is Song => Boolean(song));
  }, [activePlaylist, songMap]);

  const availableSongsForPicker = useMemo(() => {
    if (!activePlaylist) return [];
    const existing = new Set(activePlaylist.song_ids);
    const q = pickerSearch.trim().toLowerCase();

    return songs.filter((song) => {
      if (existing.has(song.id)) return false;

      if (pickerLanguage !== 'All') {
        const lang = getSongLanguage(song).toLowerCase();
        if (lang !== pickerLanguage.toLowerCase()) return false;
      }

      if (pickerGenre !== 'All') {
        const genre = getSongMood(song).toLowerCase();
        if (genre !== pickerGenre.toLowerCase()) return false;
      }

      if (q) {
        const haystack = songSearchText(song);
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [activePlaylist, songs, pickerSearch, pickerLanguage, pickerGenre]);

  const customMixPreview = useMemo(
    () => computeCustomMix(songs, mixRules, mixSeed),
    [songs, mixRules, mixSeed],
  );

  const totalShortfall = useMemo(
    () => customMixPreview.ruleSummaries.reduce((sum, item) => sum + item.shortfall, 0),
    [customMixPreview.ruleSummaries],
  );

  const openCreateModal = () => {
    setFormName('');
    setFormDescription('');
    setErrorMsg(null);
    setShowCreateModal(true);
  };

  const openRenameModal = (playlist: Playlist) => {
    setFormName(playlist.name);
    setFormDescription(playlist.description ?? '');
    setErrorMsg(null);
    setShowRenameModal(playlist);
  };

  const openAddSongsModal = () => {
    setPickerSearch('');
    setPickerLanguage('All');
    setPickerGenre('All');
    setSelectedSongIds([]);
    setErrorMsg(null);
    setShowAddSongsModal(true);
  };

  const openCustomMixModal = () => {
    setMixName('My Custom Vibe Mix');
    setMixDescription('');
    setMixRules(createInitialMixRules());
    setMixSeed((prev) => prev + 1);
    setMixError(null);
    setShowCustomMixModal(true);
  };

  const handleCreatePlaylist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !formName.trim()) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const created = await createPlaylist({
        name: formName.trim(),
        description: formDescription.trim() || null,
        ownerId: user.id,
      });
      setShowCreateModal(false);
      setSelectedPlaylistId(created.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create playlist');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRenamePlaylist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showRenameModal || !formName.trim()) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await renamePlaylist({
        playlistId: showRenameModal.id,
        name: formName.trim(),
        description: formDescription.trim() || null,
      });
      setShowRenameModal(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update playlist');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeletePlaylist = async (playlist: Playlist) => {
    setSubmitting(true);
    try {
      await deletePlaylist(playlist.id);
      if (selectedPlaylistId === playlist.id) {
        setSelectedPlaylistId(null);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete playlist');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleSelectedSong = (songId: string) => {
    setSelectedSongIds((prev) =>
      prev.includes(songId) ? prev.filter((id) => id !== songId) : [...prev, songId],
    );
  };

  const handleSelectAllFiltered = () => {
    const filteredIds = availableSongsForPicker.map((s) => s.id);
    if (filteredIds.length === 0) return;
    const allFilteredSelected = filteredIds.every((id) => selectedSongIds.includes(id));
    if (allFilteredSelected) {
      setSelectedSongIds((prev) => prev.filter((id) => !filteredIds.includes(id)));
    } else {
      setSelectedSongIds((prev) => Array.from(new Set([...prev, ...filteredIds])));
    }
  };

  const handleAddSelectedSongs = async () => {
    if (!activePlaylist || selectedSongIds.length === 0) return;
    setAddingBatch(true);
    setErrorMsg(null);
    try {
      await addSongsToPlaylistBatch(activePlaylist.id, selectedSongIds);
      setSelectedSongIds([]);
      setShowAddSongsModal(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add songs to playlist');
    } finally {
      setAddingBatch(false);
    }
  };

  const handleAddMixRule = () => {
    const nextIdx = mixRules.length + 1;
    setMixRules((prev) => [
      ...prev,
      {
        id: `rule-${Date.now()}-${nextIdx}`,
        field: 'language',
        value: UPLOAD_LANGUAGES[nextIdx % UPLOAD_LANGUAGES.length],
        count: 2,
      },
    ]);
  };

  const handleRemoveMixRule = (ruleId: string) => {
    setMixRules((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== ruleId) : prev));
  };

  const handleUpdateMixRule = (ruleId: string, patch: Partial<MixRule>) => {
    setMixRules((prev) =>
      prev.map((rule) => {
        if (rule.id !== ruleId) return rule;
        const nextField = patch.field ?? rule.field;
        let nextValue = patch.value ?? rule.value;
        if (patch.field && patch.field !== rule.field && patch.value === undefined) {
          nextValue = nextField === 'language' ? UPLOAD_LANGUAGES[0] : SONG_MOODS[0];
        }
        return {
          ...rule,
          ...patch,
          field: nextField,
          value: nextValue,
        };
      }),
    );
  };

  const handleSaveCustomMix = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!mixName.trim()) {
      setMixError('Please enter a playlist name for your mix.');
      return;
    }
    if (customMixPreview.matchedSongs.length === 0) {
      setMixError('No songs matched your current rules. Adjust languages, moods, or counts.');
      return;
    }

    setSavingMix(true);
    setMixError(null);
    try {
      const autoSummary = mixRules
        .map((r) => `${r.count} ${r.value}`)
        .join(' + ');
      const created = await createPlaylist({
        name: mixName.trim(),
        description: mixDescription.trim() || `Custom Mix: ${autoSummary}`,
        ownerId: user.id,
      });

      const songIds = customMixPreview.matchedSongs.map((s) => s.id);
      await addSongsToPlaylistBatch(created.id, songIds);
      setShowCustomMixModal(false);
      setSelectedPlaylistId(created.id);
    } catch (err) {
      setMixError(err instanceof Error ? err.message : 'Failed to save custom mix');
    } finally {
      setSavingMix(false);
    }
  };

  return (
    <div className="mx-auto w-full px-4 pb-6 pt-5 md:px-6 lg:px-8">
      <LibraryTabs />
      <div aria-label="Playlist visibility" className="my-3 flex flex-wrap gap-2">
        <button className="min-h-[44px] rounded-xl bg-bg-surface px-3 aria-pressed:text-accent-primary" aria-pressed={!shared} onClick={() => setShared(false)}>My Playlists</button>
        <button className="min-h-[44px] rounded-xl bg-bg-surface px-3 aria-pressed:text-accent-primary" aria-pressed={shared} onClick={() => setShared(true)}>SADify Playlists</button>
      </div>
      {shared ? <SharedPlaylists initialSelectedId={initialPlaylistId === CANONICAL_TRENDING_PLAYLIST_ID ? initialPlaylistId : null} /> : activePlaylist ? (
        <div>
          <button
            type="button"
            onClick={() => setSelectedPlaylistId(null)}
            className="mb-4 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#242B3D] bg-bg-elevated px-3 text-xs font-medium text-text-muted hover:text-white"
          >
            <ChevronLeft className="h-4 w-4" />
            All Playlists
          </button>

          <div className="mb-5 rounded-2xl border border-[#242B3D] bg-bg-elevated p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-accent-primary">
                  Personal Playlist
                </p>
                <h1 className="mt-1 truncate text-2xl font-bold text-white">
                  {activePlaylist.name}
                </h1>
                {activePlaylist.description && (
                  <p className="mt-1 text-sm text-text-muted">{activePlaylist.description}</p>
                )}
                <p className="mt-2 text-xs text-[#6B7280]">
                  {activePlaylistSongs.length}{' '}
                  {activePlaylistSongs.length === 1 ? 'track' : 'tracks'}
                  {activePlaylistSongs.length > 0 &&
                    ` • ${activePlaylistSongs.filter((s) => isDownloaded(s.id)).length}/${activePlaylistSongs.length} offline`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={activePlaylistSongs.length === 0}
                  onClick={() => {
                    const isOffline =
                      isOfflineSession ||
                      (typeof navigator !== 'undefined' && navigator.onLine === false);
                    if (isOffline) {
                      const offlineTracks = activePlaylistSongs.filter((s) => isDownloaded(s.id));
                      if (offlineTracks.length === 0) {
                        setErrorMsg(
                          'No tracks in this playlist are downloaded for offline playback yet.'
                        );
                        return;
                      }
                      setErrorMsg(null);
                      void playSong(offlineTracks[0], offlineTracks);
                      return;
                    }
                    if (activePlaylistSongs[0]) {
                      setErrorMsg(null);
                      void playSong(activePlaylistSongs[0], activePlaylistSongs);
                    }
                  }}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-accent-primary px-4 text-sm font-semibold text-bg-primary disabled:opacity-40"
                >
                  <Play className="h-4 w-4 fill-current" />
                  Play
                </button>
                {activePlaylistSongs.some((s) => !isDownloaded(s.id)) && (
                  <button
                    type="button"
                    onClick={() => void downloadPlaylist(activePlaylistSongs)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-accent-primary/40 bg-accent-primary/15 px-3.5 text-sm font-semibold text-accent-primary hover:bg-accent-primary/25"
                  >
                    <Download className="h-4 w-4" />
                    Download Playlist
                  </button>
                )}
                <button
                  type="button"
                  onClick={openAddSongsModal}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#242B3D] bg-bg-surface px-3.5 text-sm font-medium text-white hover:border-accent-primary/50"
                >
                  <Plus className="h-4 w-4 text-accent-primary" />
                  Add Songs
                </button>
                <button
                  type="button"
                  onClick={() => openRenameModal(activePlaylist)}
                  aria-label="Rename playlist"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[#242B3D] bg-bg-primary text-text-muted hover:text-white"
                >
                  <Pencil className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleDeletePlaylist(activePlaylist)}
                  aria-label="Delete playlist"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[#242B3D] bg-bg-primary text-[#EF4444] hover:bg-[#EF4444]/10 disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          {errorMsg && (
            <div className="mb-4 rounded-xl border border-[#EF4444]/30 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#FCA5A5]">
              {errorMsg}
            </div>
          )}

          {activePlaylistSongs.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#242B3D] bg-bg-elevated px-6 py-10 text-center">
              <p className="text-sm font-medium text-white">This playlist is empty</p>
              <p className="mt-1 text-xs text-text-muted">
                Pick Marathi, Hindi, Gujarati, English, or mood tracks together in one mix.
              </p>
              <button
                type="button"
                onClick={openAddSongsModal}
                className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-accent-primary px-4 text-sm font-semibold text-bg-primary"
              >
                <Plus className="h-4 w-4" />
                Add Songs to Mix
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
              {activePlaylistSongs.map((song, idx) => {
                const moveSong = (fromIndex: number, toIndex: number) => {
                  if (
                    toIndex < 0 ||
                    toIndex >= activePlaylistSongs.length ||
                    fromIndex === toIndex
                  ) {
                    return;
                  }
                  const reordered = activePlaylistSongs.map((s) => s.id);
                  const [moved] = reordered.splice(fromIndex, 1);
                  reordered.splice(toIndex, 0, moved);
                  void reorderPlaylistSongs(activePlaylist.id, reordered);
                };

                return (
                  <div
                    key={`${activePlaylist.id}-${song.id}`}
                    draggable={activePlaylistSongs.length > 1}
                    onDragStart={() => setDraggingIdx(idx)}
                    onDragOver={(e) => {
                      if (draggingIdx !== null) e.preventDefault();
                    }}
                    onDrop={() => {
                      if (draggingIdx !== null && draggingIdx !== idx) {
                        moveSong(draggingIdx, idx);
                      }
                      setDraggingIdx(null);
                    }}
                    onDragEnd={() => setDraggingIdx(null)}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2 transition-colors ${
                      draggingIdx === idx
                        ? 'border-accent-primary/60 bg-accent-primary/10'
                        : 'border-[#242B3D]/60 bg-bg-elevated'
                    }`}
                  >
                    <GripVertical
                      aria-hidden="true"
                      className="hidden h-4 w-4 shrink-0 cursor-grab text-[#6B7280] sm:block"
                    />
                    <span className="w-5 text-center text-xs font-medium text-[#6B7280]">
                      {idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => void playSong(song, activePlaylistSongs)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <ArtworkTile song={song} size="sm" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-white">{song.title}</p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-xs text-text-muted">{song.artist}</span>
                          <span className="rounded-md bg-accent-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-[#6EE7B7]">
                            {getSongLanguage(song)}
                          </span>
                          <span className="rounded-md bg-bg-surface px-1.5 py-0.5 text-[10px] font-medium text-text-muted">
                            {getSongMood(song)}
                          </span>
                        </div>
                      </div>
                    </button>
                    <span className="hidden text-xs text-[#6B7280] sm:inline">
                      {formatDuration(song.duration_seconds)}
                    </span>
                    {activePlaylistSongs.length > 1 && (
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveSong(idx, idx - 1)}
                          aria-label={`Move ${song.title} up in playlist`}
                          title="Move up"
                          className="inline-flex min-h-[36px] min-w-[32px] items-center justify-center rounded-lg text-text-muted hover:bg-bg-surface hover:text-white disabled:opacity-30"
                        >
                          <ChevronUp className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === activePlaylistSongs.length - 1}
                          onClick={() => moveSong(idx, idx + 1)}
                          aria-label={`Move ${song.title} down in playlist`}
                          title="Move down"
                          className="inline-flex min-h-[36px] min-w-[32px] items-center justify-center rounded-lg text-text-muted hover:bg-bg-surface hover:text-white disabled:opacity-30"
                        >
                          <ChevronDown className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                    <DownloadButton song={song} />
                    <button
                      type="button"
                      onClick={() => void removeSongFromPlaylist(activePlaylist.id, song.id)}
                      aria-label={`Remove ${song.title} from playlist`}
                      className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-[#6B7280] hover:bg-bg-surface hover:text-[#EF4444]"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div>
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold text-white">Your Playlists & Mixes</h1>
              <p className="mt-0.5 text-xs text-text-muted">
                Create personal multi-language playlists or generate a smart custom mix in one tap
              </p>
              {pendingPlaylistSyncCount > 0 && (
                <p className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-amber-400/35 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-200">
                  {pendingPlaylistSyncCount} offline playlist{' '}
                  {pendingPlaylistSyncCount === 1 ? 'change' : 'changes'} pending sync
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={openCustomMixModal}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#6366F1]/50 bg-[#6366F1]/15 px-3.5 text-sm font-semibold text-[#C7D2FE] hover:bg-[#6366F1]/25"
              >
                <Sparkles className="h-4 w-4 text-[#818CF8]" />
                Create Custom Mix
              </button>
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-accent-primary px-4 text-sm font-semibold text-bg-primary"
              >
                <Plus className="h-4 w-4" />
                New Playlist
              </button>
            </div>
          </div>

          {playlists.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#242B3D] bg-bg-elevated px-6 py-12 text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-bg-surface text-accent-primary">
                <ListMusic className="h-6 w-6" />
              </div>
              <h2 className="text-sm font-semibold text-white">No playlists yet</h2>
              <p className="mx-auto mt-1 max-w-sm text-xs text-text-muted">
                Build a custom multi-language mix (e.g. 3 Marathi + 2 Romantic + 1 Gujarati) or start an empty playlist.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                <button
                  type="button"
                  onClick={openCustomMixModal}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#6366F1]/50 bg-[#6366F1]/15 px-4 text-sm font-semibold text-[#C7D2FE]"
                >
                  <Sparkles className="h-4 w-4 text-[#818CF8]" />
                  Create Custom Mix
                </button>
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-accent-primary px-4 text-sm font-semibold text-bg-primary"
                >
                  <Plus className="h-4 w-4" />
                  New Playlist
                </button>
              </div>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {playlists.map((playlist) => {
                const count = playlist.song_ids.length;
                const firstSong = playlist.song_ids[0] ? songMap.get(playlist.song_ids[0]) : null;
                return (
                  <div
                    key={playlist.id}
                    className="flex items-center gap-3.5 rounded-2xl border border-[#242B3D] bg-bg-elevated p-3.5 transition hover:border-accent-primary/40"
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedPlaylistId(playlist.id)}
                      className="flex min-w-0 flex-1 items-center gap-3.5 text-left"
                    >
                      {firstSong ? (
                        <ArtworkTile song={firstSong} size="md" />
                      ) : (
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-bg-surface text-accent-primary">
                          <ListMusic className="h-5 w-5" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-white">{playlist.name}</p>
                        <p className="truncate text-xs text-text-muted">
                          {count} {count === 1 ? 'song' : 'songs'}
                          {playlist.description ? ` • ${playlist.description}` : ''}
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => openRenameModal(playlist)}
                      aria-label={`Edit ${playlist.name}`}
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-text-muted hover:bg-bg-surface hover:text-white"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Create / Rename Playlist Modal */}
      {(showCreateModal || showRenameModal) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-[#242B3D] bg-bg-elevated p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-white">
                {showRenameModal ? 'Edit Playlist' : 'Create Playlist'}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setShowCreateModal(false);
                  setShowRenameModal(null);
                }}
                className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-text-muted hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {errorMsg && (
              <div className="mb-3 rounded-xl border border-[#EF4444]/30 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#FCA5A5]">
                {errorMsg}
              </div>
            )}

            <form
              onSubmit={(e) =>
                void (showRenameModal ? handleRenamePlaylist(e) : handleCreatePlaylist(e))
              }
              className="space-y-4"
            >
              <div>
                <label className="mb-1.5 block text-xs font-medium text-text-muted">
                  Playlist Name
                </label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="e.g. Roadtrip Marathi + Hindi"
                  className="h-11 w-full rounded-xl border border-[#242B3D] bg-bg-primary px-3.5 text-sm text-white placeholder-[#6B7280] outline-none focus:border-accent-primary"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-text-muted">
                  Description (optional)
                </label>
                <textarea
                  rows={2}
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder="Notes or mood for this playlist..."
                  className="w-full rounded-xl border border-[#242B3D] bg-bg-primary p-3 text-sm text-white placeholder-[#6B7280] outline-none focus:border-accent-primary"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setShowCreateModal(false);
                    setShowRenameModal(null);
                  }}
                  className="min-h-[44px] rounded-xl border border-[#242B3D] px-4 text-sm font-medium text-text-muted hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !formName.trim()}
                  className="min-h-[44px] rounded-xl bg-accent-primary px-5 text-sm font-semibold text-bg-primary disabled:opacity-50"
                >
                  {submitting ? 'Saving...' : showRenameModal ? 'Save Changes' : 'Create'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manual Multi-Language Add Songs Picker Modal */}
      {showAddSongsModal && activePlaylist && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="flex max-h-[88vh] w-full max-w-2xl flex-col rounded-2xl border border-[#242B3D] bg-bg-elevated p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="truncate text-lg font-bold text-white">
                  Add Songs to {activePlaylist.name}
                </h2>
                <p className="text-xs text-text-muted">
                  Filter across languages & moods and check multiple tracks to build your mix
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddSongsModal(false)}
                className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-text-muted hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {errorMsg && (
              <div className="mb-3 rounded-xl border border-[#EF4444]/30 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#FCA5A5]">
                {errorMsg}
              </div>
            )}

            {/* Search input */}
            <div className="relative mb-3">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
              <input
                type="text"
                value={pickerSearch}
                onChange={(e) => setPickerSearch(e.target.value)}
                placeholder="Search title, artist, language, or mood..."
                className="h-11 w-full rounded-xl border border-[#242B3D] bg-bg-primary pl-10 pr-4 text-sm text-white placeholder-[#6B7280] outline-none focus:border-accent-primary"
              />
            </div>

            {/* Language filter chips */}
            <div className="mb-2">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#6B7280]">
                Language
              </p>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {['All', ...UPLOAD_LANGUAGES].map((lang) => {
                  const active = pickerLanguage === lang;
                  return (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => setPickerLanguage(lang)}
                      className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                        active
                          ? 'bg-accent-primary text-bg-primary'
                          : 'border border-[#242B3D] bg-bg-primary text-text-muted hover:text-white'
                      }`}
                    >
                      {lang}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Genre / Mood filter chips */}
            <div className="mb-3">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#6B7280]">
                Mood / Genre
              </p>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {['All', ...SONG_MOODS].map((genre) => {
                  const active = pickerGenre === genre;
                  return (
                    <button
                      key={genre}
                      type="button"
                      onClick={() => setPickerGenre(genre)}
                      className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                        active
                          ? 'bg-[#6366F1] text-white'
                          : 'border border-[#242B3D] bg-bg-primary text-text-muted hover:text-white'
                      }`}
                    >
                      {genre}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Filtered count + select visible */}
            <div className="mb-2 flex items-center justify-between text-xs text-text-muted">
              <span>
                {availableSongsForPicker.length} available • {selectedSongIds.length} checked
              </span>
              {availableSongsForPicker.length > 0 && (
                <button
                  type="button"
                  onClick={handleSelectAllFiltered}
                  className="font-medium text-accent-primary hover:underline"
                >
                  Toggle visible ({availableSongsForPicker.length})
                </button>
              )}
            </div>

            {/* Checkable song list */}
            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
              {availableSongsForPicker.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[#242B3D] bg-bg-primary py-8 text-center text-xs text-text-muted">
                  No matching songs outside this playlist. Try switching Language or Mood filters.
                </p>
              ) : (
                availableSongsForPicker.map((song) => {
                  const checked = selectedSongIds.includes(song.id);
                  return (
                    <button
                      key={song.id}
                      type="button"
                      onClick={() => toggleSelectedSong(song.id)}
                      className={`flex min-h-[54px] w-full items-center gap-3 rounded-xl border px-3 py-2 text-left transition ${
                        checked
                          ? 'border-accent-primary/60 bg-accent-primary/10'
                          : 'border-[#242B3D]/60 bg-bg-primary hover:border-[#242B3D]'
                      }`}
                    >
                      <span
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                          checked
                            ? 'border-accent-primary bg-accent-primary text-bg-primary'
                            : 'border-[#374151] bg-bg-elevated text-transparent'
                        }`}
                      >
                        <Check className="h-3.5 w-3.5 stroke-[3]" />
                      </span>
                      <ArtworkTile song={song} size="sm" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-white">{song.title}</p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-xs text-text-muted">{song.artist}</span>
                          <span className="rounded bg-accent-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-[#6EE7B7]">
                            {getSongLanguage(song)}
                          </span>
                          <span className="rounded bg-bg-surface px-1.5 py-0.5 text-[10px] text-text-muted">
                            {getSongMood(song)}
                          </span>
                        </div>
                      </div>
                      <span className="text-xs text-[#6B7280]">
                        {formatDuration(song.duration_seconds)}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="mt-4 flex items-center justify-between gap-3 border-t border-[#242B3D] pt-3">
              <button
                type="button"
                onClick={() => setSelectedSongIds([])}
                disabled={selectedSongIds.length === 0}
                className="min-h-[44px] rounded-xl px-3 text-xs font-medium text-text-muted hover:text-white disabled:opacity-40"
              >
                Clear selection
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddSongsModal(false)}
                  className="min-h-[44px] rounded-xl border border-[#242B3D] px-4 text-sm font-medium text-text-muted hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={addingBatch || selectedSongIds.length === 0}
                  onClick={() => void handleAddSelectedSongs()}
                  className="min-h-[44px] rounded-xl bg-accent-primary px-4 text-sm font-semibold text-bg-primary disabled:opacity-40"
                >
                  {addingBatch
                    ? 'Adding...'
                    : `Add Selected (${selectedSongIds.length})`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* One-Tap Custom Mix Generator Modal */}
      {showCustomMixModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl border border-[#242B3D] bg-bg-elevated p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-lg font-bold text-white">
                  <Sparkles className="h-5 w-5 text-[#818CF8]" />
                  Smart Custom Mix Builder
                </h2>
                <p className="text-xs text-text-muted">
                  Pick exact counts by Language or Mood (e.g. 3 Marathi + 2 Romantic + 1 Gujarati)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCustomMixModal(false)}
                className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-text-muted hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {mixError && (
              <div className="mb-3 rounded-xl border border-[#EF4444]/30 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#FCA5A5]">
                {mixError}
              </div>
            )}

            <form
              onSubmit={(e) => void handleSaveCustomMix(e)}
              className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-1"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-text-muted">
                    Playlist Name
                  </label>
                  <input
                    type="text"
                    required
                    value={mixName}
                    onChange={(e) => setMixName(e.target.value)}
                    placeholder="e.g. Evening Drive Mix"
                    className="h-11 w-full rounded-xl border border-[#242B3D] bg-bg-primary px-3.5 text-sm text-white placeholder-[#6B7280] outline-none focus:border-[#6366F1]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-text-muted">
                    Description (optional)
                  </label>
                  <input
                    type="text"
                    value={mixDescription}
                    onChange={(e) => setMixDescription(e.target.value)}
                    placeholder="Auto-filled from mix rules if blank"
                    className="h-11 w-full rounded-xl border border-[#242B3D] bg-bg-primary px-3.5 text-sm text-white placeholder-[#6B7280] outline-none focus:border-[#6366F1]"
                  />
                </div>
              </div>

              {/* Mix Rules Builder */}
              <div className="rounded-xl border border-[#242B3D] bg-bg-primary p-3.5">
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-text-muted">
                    Mix Rules ({mixRules.length})
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setMixSeed((prev) => prev + 1)}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#242B3D] bg-bg-elevated px-2.5 text-xs font-medium text-text-muted hover:text-white"
                    >
                      <Shuffle className="h-3.5 w-3.5" />
                      Reshuffle Preview
                    </button>
                    <button
                      type="button"
                      onClick={handleAddMixRule}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[#6366F1]/20 px-2.5 text-xs font-semibold text-[#C7D2FE] hover:bg-[#6366F1]/30"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Rule
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  {mixRules.map((rule, index) => {
                    const summary = customMixPreview.ruleSummaries[index];
                    const options = rule.field === 'language' ? UPLOAD_LANGUAGES : SONG_MOODS;

                    return (
                      <div
                        key={rule.id}
                        className="flex flex-wrap items-center gap-2 rounded-xl border border-[#242B3D]/80 bg-bg-elevated p-2.5"
                      >
                        <select
                          value={rule.field}
                          onChange={(e) =>
                            handleUpdateMixRule(rule.id, {
                              field: e.target.value as MixRuleField,
                            })
                          }
                          aria-label="Rule type"
                          className="h-10 rounded-lg border border-[#242B3D] bg-bg-primary px-2.5 text-xs font-medium text-white outline-none focus:border-[#6366F1]"
                        >
                          <option value="language">Language</option>
                          <option value="genre">Mood / Genre</option>
                        </select>

                        <select
                          value={rule.value}
                          onChange={(e) =>
                            handleUpdateMixRule(rule.id, { value: e.target.value })
                          }
                          aria-label="Rule value"
                          className="h-10 min-w-[130px] flex-1 rounded-lg border border-[#242B3D] bg-bg-primary px-2.5 text-xs font-medium text-white outline-none focus:border-[#6366F1]"
                        >
                          {options.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>

                        <div className="flex items-center gap-1.5">
                          <label className="text-[11px] text-text-muted">Songs:</label>
                          <input
                            type="number"
                            min={1}
                            max={50}
                            value={rule.count}
                            onChange={(e) =>
                              handleUpdateMixRule(rule.id, {
                                count: Math.max(1, Math.min(50, Number(e.target.value) || 1)),
                              })
                            }
                            aria-label="Song count"
                            className="h-10 w-16 rounded-lg border border-[#242B3D] bg-bg-primary px-2 text-center text-xs font-semibold text-white outline-none focus:border-[#6366F1]"
                          />
                        </div>

                        <span className="text-[11px] text-text-muted">
                          {summary ? `${summary.matchedCount}/${rule.count}` : '0'}
                        </span>

                        <button
                          type="button"
                          disabled={mixRules.length <= 1}
                          onClick={() => handleRemoveMixRule(rule.id)}
                          aria-label="Remove rule"
                          className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-text-muted hover:bg-bg-surface hover:text-[#EF4444] disabled:opacity-30"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Live Preview */}
              <div className="rounded-xl border border-[#242B3D] bg-bg-primary p-3.5">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-white">
                    Live Mix Preview ({customMixPreview.matchedSongs.length} deduplicated songs)
                  </p>
                  {totalShortfall > 0 && (
                    <span className="rounded-md bg-[#F59E0B]/15 px-2 py-0.5 text-[11px] text-[#FCD34D]">
                      Vault has {totalShortfall} fewer matching track
                      {totalShortfall === 1 ? '' : 's'} than requested
                    </span>
                  )}
                </div>

                {customMixPreview.matchedSongs.length === 0 ? (
                  <p className="py-4 text-center text-xs text-text-muted">
                    No songs match these rules yet. Try changing the Language or Mood selections.
                  </p>
                ) : (
                  <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                    {customMixPreview.matchedSongs.map((song, idx) => (
                      <div
                        key={song.id}
                        className="flex items-center gap-2.5 rounded-lg bg-bg-elevated px-2.5 py-1.5"
                      >
                        <span className="w-4 text-center text-[11px] text-[#6B7280]">
                          {idx + 1}
                        </span>
                        <ArtworkTile song={song} size="sm" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-white">{song.title}</p>
                          <p className="truncate text-[11px] text-text-muted">{song.artist}</p>
                        </div>
                        <span className="rounded bg-accent-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-[#6EE7B7]">
                          {getSongLanguage(song)}
                        </span>
                        <span className="rounded bg-bg-surface px-1.5 py-0.5 text-[10px] text-text-muted">
                          {getSongMood(song)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCustomMixModal(false)}
                  className="min-h-[44px] rounded-xl border border-[#242B3D] px-4 text-sm font-medium text-text-muted hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingMix || customMixPreview.matchedSongs.length === 0 || !mixName.trim()}
                  className="min-h-[44px] rounded-xl bg-accent-primary px-5 text-sm font-semibold text-bg-primary disabled:opacity-40"
                >
                  {savingMix
                    ? 'Saving Mix...'
                    : `Save Custom Mix (${customMixPreview.matchedSongs.length} songs)`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
