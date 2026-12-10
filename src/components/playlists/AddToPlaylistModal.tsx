import { Check, CheckCircle2, ListMusic, ListPlus, Plus, Search, WifiOff, X } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useLibrary } from '../../context/LibraryContext';
import { usePlaylistModal } from '../../context/PlaylistModalContext';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';
import { ArtworkTile } from '../common/ArtworkTile';

export function AddToPlaylistModal() {
  const { user } = useAuth();
  const { playlists, createPlaylist, addSongToPlaylists } = useLibrary();
  const { targetSong, toast, closeAddToPlaylist, showPlaylistToast, dismissPlaylistToast } =
    usePlaylistModal();
  const { isOffline } = useNetworkStatus();

  const [selectedPlaylistIds, setSelectedPlaylistIds] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [creatingNew, setCreatingNew] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (targetSong) {
      setSelectedPlaylistIds([]);
      setSearchQuery('');
      setCreatingNew(false);
      setNewName('');
      setNewDescription('');
      setErrorMsg(null);
      setSubmitting(false);
    }
  }, [targetSong]);

  const userPlaylists = useMemo(() => {
    if (!user) return [];
    const owned = playlists.filter((pl) => pl.owner_id === user.id);
    const q = searchQuery.trim().toLowerCase();
    if (!q) return owned;
    return owned.filter(
      (pl) =>
        pl.name.toLowerCase().includes(q) ||
        (pl.description ?? '').toLowerCase().includes(q)
    );
  }, [playlists, user, searchQuery]);

  const togglePlaylistSelection = (playlistId: string) => {
    setSelectedPlaylistIds((prev) =>
      prev.includes(playlistId)
        ? prev.filter((id) => id !== playlistId)
        : [...prev, playlistId]
    );
  };

  const handleSaveSelections = async () => {
    if (!targetSong || selectedPlaylistIds.length === 0) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const result = await addSongToPlaylists(selectedPlaylistIds, targetSong.id);
      if (result.addedPlaylistIds.length === 0) {
        showPlaylistToast(`"${targetSong.title}" is already in the selected playlists.`);
      } else if (result.addedPlaylistIds.length === 1) {
        const plName =
          playlists.find((p) => p.id === result.addedPlaylistIds[0])?.name ?? 'playlist';
        showPlaylistToast(
          `Added "${targetSong.title}" to "${plName}"${result.queuedOffline ? ' (offline — will sync)' : ''}`,
          result.queuedOffline
        );
      } else {
        showPlaylistToast(
          `Added "${targetSong.title}" to ${result.addedPlaylistIds.length} playlists${result.queuedOffline ? ' (offline — will sync)' : ''}`,
          result.queuedOffline
        );
      }
      closeAddToPlaylist();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add song to playlists.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateAndAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!targetSong || !user) return;
    const trimmedName = newName.trim();
    if (!trimmedName) {
      setErrorMsg('Please enter a playlist name.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const created = await createPlaylist({
        name: trimmedName,
        description: newDescription.trim() || null,
        ownerId: user.id,
      });

      const targetIds = Array.from(new Set([created.id, ...selectedPlaylistIds]));
      const result = await addSongToPlaylists(targetIds, targetSong.id);
      const count = result.addedPlaylistIds.length || 1;
      showPlaylistToast(
        count > 1
          ? `Created "${created.name}" & added "${targetSong.title}" to ${count} playlists${result.queuedOffline ? ' (offline — will sync)' : ''}`
          : `Created "${created.name}" and added "${targetSong.title}"${result.queuedOffline ? ' (offline — will sync)' : ''}`,
        result.queuedOffline
      );
      closeAddToPlaylist();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create playlist.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      {targetSong && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add to Playlist"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-4 backdrop-blur-sm sm:items-center"
        >
          <div className="flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-[#242B3D] bg-[#141821] shadow-2xl">
            {/* Header */}
            <div className="flex items-center justify-between gap-3 border-b border-white/5 px-5 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <ArtworkTile song={targetSong} size="sm" />
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#10B981]">
                    Add to Playlist
                  </p>
                  <h2 className="truncate text-sm font-bold text-white">{targetSong.title}</h2>
                  <p className="truncate text-xs text-[#9CA3AF]">{targetSong.artist}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeAddToPlaylist}
                aria-label="Close Add to Playlist modal"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#0B0D12] text-[#9CA3AF] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
              {isOffline && (
                <div className="flex items-center gap-2 rounded-2xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  <WifiOff className="h-4 w-4 shrink-0 text-amber-300" />
                  <span>
                    Offline mode — changes are stored locally and will sync automatically when
                    internet returns.
                  </span>
                </div>
              )}

              {errorMsg && (
                <p
                  role="alert"
                  className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
                >
                  {errorMsg}
                </p>
              )}

              {/* Toggle Create New Playlist Inline */}
              {!creatingNew ? (
                <button
                  type="button"
                  onClick={() => {
                    setCreatingNew(true);
                    setErrorMsg(null);
                  }}
                  className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border border-accent-primary/40 bg-accent-primary/15 px-4 text-xs font-semibold text-accent-primary transition-colors hover:bg-accent-primary/25"
                >
                  <Plus className="h-4 w-4" />
                  Create New Playlist &amp; Add Song
                </button>
              ) : (
                <form
                  onSubmit={(e) => void handleCreateAndAdd(e)}
                  className="space-y-3 rounded-2xl border border-accent-primary/30 bg-bg-primary p-3.5"
                >
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-text-primary">New Private Playlist</p>
                    <button
                      type="button"
                      onClick={() => setCreatingNew(false)}
                      className="text-xs text-text-muted hover:text-text-primary"
                    >
                      Cancel
                    </button>
                  </div>
                  <input
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Playlist name (e.g. Late Night Lo-Fi)"
                    aria-label="New playlist name"
                    className="h-10 w-full rounded-xl border border-white/15 bg-bg-elevated px-3 text-sm text-text-primary placeholder-text-muted/70 outline-none focus:border-accent-primary"
                  />
                  <input
                    type="text"
                    value={newDescription}
                    onChange={(e) => setNewDescription(e.target.value)}
                    placeholder="Description (optional)"
                    aria-label="New playlist description"
                    className="h-10 w-full rounded-xl border border-white/15 bg-bg-elevated px-3 text-xs text-text-primary placeholder-text-muted/70 outline-none focus:border-accent-primary"
                  />
                  <button
                    type="submit"
                    disabled={submitting || !newName.trim()}
                    className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-accent-primary px-4 text-xs font-semibold text-[var(--accent-ink)] hover:opacity-90 disabled:opacity-45"
                  >
                    <ListPlus className="h-4 w-4" />
                    {submitting ? 'Creating & Adding...' : 'Create & Add Song'}
                  </button>
                </form>
              )}

              {/* Search Personal Playlists */}
              {playlists.some((pl) => user && pl.owner_id === user.id) && (
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search your playlists..."
                    aria-label="Search your playlists"
                    className="h-10 w-full rounded-xl border border-[#242B3D] bg-[#0B0D12] pl-9 pr-3 text-xs text-white placeholder-[#6B7280] outline-none focus:border-[#10B981]"
                  />
                </div>
              )}

              {/* Personal Playlist List (Multi-Select) */}
              <div className="space-y-2">
                {userPlaylists.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[#242B3D] bg-[#0B0D12]/60 px-4 py-6 text-center">
                    <ListMusic className="mx-auto mb-2 h-6 w-6 text-[#10B981]" />
                    <p className="text-xs font-medium text-white">
                      {searchQuery.trim()
                        ? 'No playlists match your search.'
                        : 'You do not have any playlists yet.'}
                    </p>
                    <p className="mt-1 text-[11px] text-[#9CA3AF]">
                      Create a new playlist above to save this track.
                    </p>
                  </div>
                ) : (
                  userPlaylists.map((pl) => {
                    const alreadyAdded = pl.song_ids.includes(targetSong.id);
                    const checked = selectedPlaylistIds.includes(pl.id);
                    return (
                      <button
                        key={pl.id}
                        type="button"
                        disabled={alreadyAdded || submitting}
                        onClick={() => togglePlaylistSelection(pl.id)}
                        aria-pressed={alreadyAdded || checked}
                        className={`flex min-h-[54px] w-full items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition-colors ${
                          alreadyAdded
                            ? 'border-[#10B981]/30 bg-[#10B981]/10 opacity-85'
                            : checked
                              ? 'border-[#10B981] bg-[#10B981]/15'
                              : 'border-[#242B3D] bg-[#0B0D12] hover:border-[#10B981]/40'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-white">{pl.name}</p>
                          <p className="text-[11px] text-[#9CA3AF]">
                            {pl.song_ids.length} {pl.song_ids.length === 1 ? 'track' : 'tracks'}
                            {pl.id.startsWith('offline-pl-') ? ' • Pending sync' : ''}
                          </p>
                        </div>

                        {alreadyAdded ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#10B981]/20 px-2.5 py-1 text-[11px] font-semibold text-[#6EE7B7]">
                            <Check className="h-3.5 w-3.5" />
                            Added
                          </span>
                        ) : (
                          <span
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border ${
                              checked
                                ? 'border-[#10B981] bg-[#10B981] text-[#0B0D12]'
                                : 'border-[#242B3D] bg-[#141821] text-transparent'
                            }`}
                          >
                            <Check className="h-3.5 w-3.5" />
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between gap-2.5 border-t border-white/5 bg-[#0B0D12]/80 px-5 py-3.5">
              <button
                type="button"
                onClick={closeAddToPlaylist}
                className="min-h-[44px] rounded-xl border border-[#242B3D] bg-[#141821] px-4 text-xs font-semibold text-[#9CA3AF] hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting || selectedPlaylistIds.length === 0}
                onClick={() => void handleSaveSelections()}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#10B981] px-4 text-xs font-semibold text-[#0B0D12] transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                <ListPlus className="h-4 w-4" />
                {selectedPlaylistIds.length > 0
                  ? `Add to ${selectedPlaylistIds.length} ${
                      selectedPlaylistIds.length === 1 ? 'Playlist' : 'Playlists'
                    }`
                  : 'Select Playlists'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Global Success Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          data-testid="playlist-toast"
          className="fixed bottom-24 left-1/2 z-[60] flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center gap-2.5 rounded-2xl border border-[#10B981]/50 bg-[#141821]/95 px-4 py-3 text-xs font-medium text-white shadow-2xl backdrop-blur-md md:bottom-24"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#10B981]" />
          <span className="min-w-0 flex-1 truncate">{toast.text}</span>
          <button
            type="button"
            onClick={dismissPlaylistToast}
            aria-label="Dismiss notification"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#9CA3AF] hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </>
  );
}
