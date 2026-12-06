import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  INITIAL_MOCK_FAVORITES,
  INITIAL_MOCK_PLAYLISTS,
  INITIAL_MOCK_SONGS,
  MAX_AUTHORIZED_USERS,
  MAX_SONGS_LIMIT,
  STORAGE_QUOTA_BYTES,
} from '../data/mockData';
import {
  addSongsToPlaylistInDb,
  createPlaylistInDb,
  createSongRequestInDb,
  deletePlaylistInDb,
  deleteSongsInDb,
  fetchAuthorizedUsers,
  fetchFavorites,
  fetchPasswordResetRequests,
  fetchRecentlyPlayedIds,
  fetchSongRequests,
  fetchSongs,
  fetchUserPlaylists,
  getStorageStats,
  invokeManageUsers,
  logRecentlyPlayed,
  removeSongFromPlaylistInDb,
  renamePlaylistInDb,
  reorderPlaylistSongsInDb,
  toggleFavoriteInDb,
  updateSongMetadataInDb,
  updateSongRequestStatusInDb,
} from '../lib/database';
import {
  enqueueOfflinePlaylistOp,
  flushOfflinePlaylistOps,
  isOfflineMutationContext,
  readOfflinePlaylistOps,
  writeOfflinePlaylistSnapshot,
} from '../lib/playlistOfflineQueue';
import {
  approveDevPasswordReset,
  approveDevUser,
  declineDevPasswordReset,
  deleteDevUserPermanently,
  getDevPasswordResetRequests,
  getDevUsers,
  rejectDevUser,
  resetDevUserPassword,
  toggleDevUserActive,
} from '../lib/devAuthStore';
import { listUserDownloads } from '../lib/offlineStorage';
import { deleteCatalogueMedia } from '../lib/storageService';
import { canDeleteCatalogue, runCatalogueDeletion, type CatalogueDeletionItem } from '../lib/catalogueDeletion';
import { resolveCoverUrlsBatch } from '../lib/streamResolver';
import { isSupabaseConfigured } from '../lib/supabase';
import { clearUrlCache } from '../lib/urlCache';
import type {
  PasswordResetRequest,
  Playlist,
  Song,
  SongRequest,
  StorageStats,
  UserProfile,
} from '../types';
import { useAuth } from './AuthContext';

export interface ActionResult {
  ok: boolean;
  error?: string;
  temporaryPassword?: string;
  expiresAt?: string;
}

export interface LibraryContextValue {
  songs: Song[];
  users: UserProfile[];
  playlists: Playlist[];
  favoritesByUser: Record<string, string[]>;
  recentlyPlayedIds: string[];
  passwordResetRequests: PasswordResetRequest[];
  storageStats: StorageStats;
  loading: boolean;
  refreshLibrary: () => Promise<void>;
  addSongs: (newSongs: Omit<Song, 'id' | 'created_at'>[]) => Song[];
  updateSong: (
    songId: string,
    updates: Partial<Pick<Song, 'title' | 'artist' | 'album' | 'language' | 'genre' | 'import_metadata'>>
  ) => Promise<void>;
  deleteCatalogueSongs: (
    items: CatalogueDeletionItem[],
    progress: (result: { succeeded: number; failed: number }) => void
  ) => ReturnType<typeof runCatalogueDeletion>;
  approveUser: (userId: string) => Promise<ActionResult>;
  rejectUser: (userId: string) => Promise<ActionResult>;
  toggleUserActive: (userId: string) => Promise<ActionResult>;
  deleteUserPermanently: (userId: string) => Promise<ActionResult>;
  resetUserPassword: (userId: string, password?: string) => Promise<ActionResult>;
  approvePasswordResetRequest: (requestId: string) => Promise<ActionResult>;
  declinePasswordResetRequest: (requestId: string, adminNote?: string) => Promise<ActionResult>;
  createPlaylist: (input: {
    name: string;
    description: string | null;
    ownerId: string;
  }) => Promise<Playlist>;
  renamePlaylist: (input: {
    playlistId: string;
    name: string;
    description: string | null;
  }) => Promise<void>;
  deletePlaylist: (playlistId: string) => Promise<void>;
  addSongToPlaylist: (playlistId: string, songId: string) => Promise<void>;
  addSongsToPlaylistBatch: (playlistId: string, songIds: string[]) => Promise<void>;
  addSongToPlaylists: (
    playlistIds: string[],
    songId: string
  ) => Promise<{ addedPlaylistIds: string[]; skippedPlaylistIds: string[]; queuedOffline: boolean }>;
  removeSongFromPlaylist: (playlistId: string, songId: string) => Promise<void>;
  reorderPlaylistSongs: (playlistId: string, orderedSongIds: string[]) => Promise<void>;
  pendingPlaylistSyncCount: number;
  toggleFavoriteForUser: (userId: string, songId: string) => Promise<void>;
  recordRecentlyPlayed: (songId: string) => Promise<void>;
  songRequests: SongRequest[];
  submitSongRequest: (input: {
    songTitle: string;
    artistName?: string;
    language?: string;
    userNote?: string;
  }) => Promise<SongRequest>;
  resolveSongRequest: (input: {
    requestId: string;
    status: 'added' | 'declined';
  }) => Promise<SongRequest>;
}

const LibraryContext = createContext<LibraryContextValue | null>(null);

const INITIAL_RECENT_IDS: string[] = [];

const EMPTY_STORAGE_STATS: StorageStats = {
  total_songs: 0,
  max_songs: MAX_SONGS_LIMIT,
  total_bytes: 0,
  quota_bytes: STORAGE_QUOTA_BYTES,
  usage_percentage: 0,
  is_warning: false,
};

export function LibraryProvider({ children }: { children: ReactNode }) {
  const { user, isAdmin } = useAuth();
  const deletionActor = useRef<{ id: string; authorized: boolean } | null>(null);
  useEffect(() => {
    deletionActor.current = user ? { id: user.id, authorized: Boolean(isAdmin && canDeleteCatalogue(user)) } : null;
    return () => { deletionActor.current = null; };
  }, [user, isAdmin]);

  const [songs, setSongs] = useState<Song[]>(() =>
    !isSupabaseConfigured && import.meta.env.DEV ? INITIAL_MOCK_SONGS : []
  );
  const [users, setUsers] = useState<UserProfile[]>(() =>
    !isSupabaseConfigured && import.meta.env.DEV ? getDevUsers() : []
  );
  const [playlists, setPlaylists] = useState<Playlist[]>(() =>
    !isSupabaseConfigured && import.meta.env.DEV ? INITIAL_MOCK_PLAYLISTS : []
  );
  const [favoritesByUser, setFavoritesByUser] = useState<Record<string, string[]>>(() =>
    !isSupabaseConfigured && import.meta.env.DEV ? INITIAL_MOCK_FAVORITES : {}
  );
  const [recentlyPlayedIds, setRecentlyPlayedIds] = useState<string[]>(() =>
    !isSupabaseConfigured && import.meta.env.DEV ? INITIAL_RECENT_IDS : []
  );
  const [songRequests, setSongRequests] = useState<SongRequest[]>(() => {
    if (isSupabaseConfigured || typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem('sadify_dev_song_requests_v1');
      return raw ? (JSON.parse(raw) as SongRequest[]) : [];
    } catch {
      return [];
    }
  });
  const [passwordResetRequests, setPasswordResetRequests] = useState<PasswordResetRequest[]>(() =>
    !isSupabaseConfigured && import.meta.env.DEV ? getDevPasswordResetRequests() : []
  );
  const [remoteStorageStats, setRemoteStorageStats] = useState<StorageStats | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [pendingPlaylistSyncCount, setPendingPlaylistSyncCount] = useState<number>(0);

  const playlistsRef = useRef<Playlist[]>(playlists);
  useEffect(() => {
    playlistsRef.current = playlists;
  }, [playlists]);

  const commitPlaylists = useCallback(
    (updater: (prev: Playlist[]) => Playlist[]) => {
      const next = updater(playlistsRef.current);
      playlistsRef.current = next;
      setPlaylists(next);
      if (user?.id) {
        writeOfflinePlaylistSnapshot(user.id, next);
      }
      return next;
    },
    [user?.id]
  );

  useEffect(() => {
    if (!user?.id || !isSupabaseConfigured) {
      setPendingPlaylistSyncCount(0);
      return;
    }
    setPendingPlaylistSyncCount(readOfflinePlaylistOps(user.id).length);
  }, [user?.id]);

  const loadOfflineSnapshot = useCallback(async (userId: string) => {
    try {
      const rawPlaylists = window.localStorage.getItem(
        `sadify_offline_playlists_${userId}_v1`
      );
      const rawFavorites = window.localStorage.getItem(
        `sadify_offline_favorites_${userId}_v1`
      );
      const rawCatalogue = window.localStorage.getItem(
        `sadify_offline_catalogue_${userId}_v1`
      );
      if (rawPlaylists) {
        const parsedPlaylists = JSON.parse(rawPlaylists) as Playlist[];
        playlistsRef.current = parsedPlaylists;
        setPlaylists(parsedPlaylists);
      }
      if (rawFavorites) {
        setFavoritesByUser({ [userId]: JSON.parse(rawFavorites) as string[] });
      }
      let offlineSongs: Song[] = rawCatalogue ? (JSON.parse(rawCatalogue) as Song[]) : [];
      const downloaded = await listUserDownloads(userId).catch(() => []);
      if (downloaded.length > 0) {
        const existingIds = new Set(offlineSongs.map((s) => s.id));
        for (const rec of downloaded) {
          if (!existingIds.has(rec.song.id)) {
            offlineSongs = [rec.song, ...offlineSongs];
            existingIds.add(rec.song.id);
          }
        }
      }
      if (offlineSongs.length > 0) {
        setSongs(offlineSongs);
      }
    } catch {
      // Ignore corrupt offline cache
    }
  }, []);

  const refreshLibrary = useCallback(async () => {
    if (!user) return;

    if (!isSupabaseConfigured) {
      if (import.meta.env.DEV) {
        setUsers(getDevUsers());
        setPasswordResetRequests(getDevPasswordResetRequests());
      }
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      await loadOfflineSnapshot(user.id);
      return;
    }

    setLoading(true);
    try {
      const flushResult = await flushOfflinePlaylistOps(user.id, {
        createPlaylistInDb,
        renamePlaylistInDb,
        deletePlaylistInDb,
        addSongsToPlaylistInDb,
        removeSongFromPlaylistInDb,
        reorderPlaylistSongsInDb,
      });
      setPendingPlaylistSyncCount(flushResult.remainingCount);

      const [
        fetchedSongs,
        fetchedFavorites,
        fetchedPlaylists,
        fetchedRecent,
        fetchedStats,
        fetchedRequests,
      ] = await Promise.all([
        fetchSongs({ sortBy: 'newest' }),
        fetchFavorites(user.id),
        fetchUserPlaylists(user.id),
        fetchRecentlyPlayedIds(user.id),
        getStorageStats(),
        fetchSongRequests({ isAdmin, userId: user.id }).catch(() => [] as SongRequest[]),
      ]);

      setSongs(fetchedSongs);
      setFavoritesByUser({ [user.id]: fetchedFavorites });
      playlistsRef.current = fetchedPlaylists;
      setPlaylists(fetchedPlaylists);
      setRecentlyPlayedIds(fetchedRecent);
      setRemoteStorageStats(fetchedStats);
      setSongRequests(fetchedRequests);

      try {
        writeOfflinePlaylistSnapshot(user.id, fetchedPlaylists);
        window.localStorage.setItem(
          `sadify_offline_favorites_${user.id}_v1`,
          JSON.stringify(fetchedFavorites)
        );
        window.localStorage.setItem(
          `sadify_offline_catalogue_${user.id}_v1`,
          JSON.stringify(fetchedSongs)
        );
      } catch {
        // Ignore storage quota warnings on large catalogues
      }

      if (fetchedSongs.some((s) => Boolean(s.cover_r2_key))) {
        void resolveCoverUrlsBatch(fetchedSongs).then((coverMap) => {
          if (Object.keys(coverMap).length === 0) return;
          setSongs((prev) =>
            prev.map((s) =>
              s.cover_r2_key && coverMap[s.cover_r2_key] && !s.cover_url
                ? { ...s, cover_url: coverMap[s.cover_r2_key] }
                : s
            )
          );
        });
      }

      if (isAdmin) {
        const [fetchedUsers, fetchedResetRequests] = await Promise.all([
          fetchAuthorizedUsers(),
          fetchPasswordResetRequests().catch(() => [] as PasswordResetRequest[]),
        ]);
        setUsers(fetchedUsers);
        setPasswordResetRequests(fetchedResetRequests);
      } else {
        setUsers([]);
        setPasswordResetRequests([]);
      }
    } catch (err) {
      console.error('[SADify] Failed to load library from Supabase, checking offline cache:', err);
      await loadOfflineSnapshot(user.id);
    } finally {
      setLoading(false);
    }
  }, [user, isAdmin, loadOfflineSnapshot]);

  useEffect(() => {
    if (!isSupabaseConfigured) {
      if (user && import.meta.env.DEV) {
        setUsers(getDevUsers());
      }
      return;
    }

    if (!user) {
      clearUrlCache();
      setSongs([]);
      setUsers([]);
      setPasswordResetRequests([]);
      setPlaylists([]);
      setFavoritesByUser({});
      setRecentlyPlayedIds([]);
      setSongRequests([]);
      setRemoteStorageStats(null);
      return;
    }

    void refreshLibrary();

    const handleOnline = () => {
      void refreshLibrary();
    };
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, [user, refreshLibrary]);

  const storageStats = useMemo<StorageStats>(() => {
    if (isSupabaseConfigured) {
      return remoteStorageStats ?? EMPTY_STORAGE_STATS;
    }

    const totalBytes = songs.reduce((sum, s) => sum + s.file_size_bytes, 0);
    const approvedUsers = users.filter((u) => u.status === 'approved');

    return {
      total_songs: songs.length,
      max_songs: MAX_SONGS_LIMIT,
      total_bytes: totalBytes,
      quota_bytes: STORAGE_QUOTA_BYTES,
      usage_percentage: Math.round((totalBytes / STORAGE_QUOTA_BYTES) * 1000) / 10,
      is_warning: totalBytes / STORAGE_QUOTA_BYTES >= 0.8,
      total_users: approvedUsers.length,
      active_users: approvedUsers.filter((u) => u.is_active).length,
      total_playlists: playlists.length,
    };
  }, [remoteStorageStats, songs, users, playlists]);

  const addSongs = useCallback((newSongs: Omit<Song, 'id' | 'created_at'>[]): Song[] => {
    const now = new Date().toISOString();
    const created: Song[] = newSongs.map((item, idx) => ({
      ...item,
      id: `song-${Date.now()}-${idx}`,
      created_at: now,
      artwork_gradient:
        item.artwork_gradient ?? 'from-accent-primary/35 via-accent-secondary/20 to-bg-surface',
    }));
    setSongs((prev) => [...created, ...prev]);
    return created;
  }, []);

  const updateSong = useCallback(
    async (
      songId: string,
      updates: Partial<Pick<Song, 'title' | 'artist' | 'album' | 'language' | 'genre' | 'import_metadata'>>
    ) => {
      if (isSupabaseConfigured) {
        await updateSongMetadataInDb(songId, updates);
      }
      setSongs((prev) =>
        prev.map((song) => (song.id === songId ? { ...song, ...updates } : song))
      );
    },
    []
  );

  const deleteCatalogueSongs = useCallback<LibraryContextValue['deleteCatalogueSongs']>(async (items, progress) => {
    const authorized = () => Boolean(user?.id && deletionActor.current?.id === user.id && deletionActor.current.authorized);
    const result = await runCatalogueDeletion(items, {
      authorized,
      deleteRows: (targets) => isSupabaseConfigured ? deleteSongsInDb(targets.map(({ id }) => id)) : Promise.resolve({ deleted: targets, blockedIds: [] }),
      cleanup: deleteCatalogueMedia,
      removeFromLibrary(ids) {
        if (!authorized()) return;
        const removed = new Set(ids);
        setSongs((prev) => prev.filter((song) => !removed.has(song.id)));
        commitPlaylists((prev) => prev.map((playlist) => ({
          ...playlist, song_ids: playlist.song_ids.filter((id) => !removed.has(id)),
        })));
        setRecentlyPlayedIds((prev) => prev.filter((id) => !removed.has(id)));
        setFavoritesByUser((prev) => Object.fromEntries(Object.entries(prev).map(([id, ids]) =>
          [id, ids.filter((songId) => !removed.has(songId))]
        )));
      },
      progress,
    });
    if (authorized()) await refreshLibrary();
    return result;
  }, [commitPlaylists, refreshLibrary, user?.id]);

  const approveUser = useCallback(
    async (userId: string): Promise<ActionResult> => {
      const approvedCount = users.filter((u) => u.status === 'approved').length;
      if (approvedCount >= MAX_AUTHORIZED_USERS) {
        return {
          ok: false,
          error: `Approved member limit reached (${MAX_AUTHORIZED_USERS} / ${MAX_AUTHORIZED_USERS}).`,
        };
      }

      if (isSupabaseConfigured) {
        const res = await invokeManageUsers({
          action: 'approve_user',
          user_id: userId,
        });
        if (!res.ok) {
          return { ok: false, error: res.error ?? 'Failed to approve user.' };
        }
        if (res.user) {
          setUsers((prev) => prev.map((u) => (u.id === userId ? res.user! : u)));
        } else {
          const refreshed = await fetchAuthorizedUsers();
          setUsers(refreshed);
        }
        return { ok: true };
      }

      const updated = approveDevUser(userId);
      if (!updated) {
        return { ok: false, error: 'Unable to approve user (15-user cap or not found).' };
      }
      setUsers(getDevUsers());
      return { ok: true };
    },
    [users]
  );

  const rejectUser = useCallback(async (userId: string): Promise<ActionResult> => {
    if (isSupabaseConfigured) {
      const res = await invokeManageUsers({
        action: 'reject_user',
        user_id: userId,
      });
      if (!res.ok) {
        return { ok: false, error: res.error ?? 'Failed to reject request.' };
      }
      if (res.user) {
        setUsers((prev) => prev.map((u) => (u.id === userId ? res.user! : u)));
      } else {
        const refreshed = await fetchAuthorizedUsers();
        setUsers(refreshed);
      }
      return { ok: true };
    }

    const updated = rejectDevUser(userId);
    if (!updated) {
      return { ok: false, error: 'User not found.' };
    }
    setUsers(getDevUsers());
    return { ok: true };
  }, []);

  const toggleUserActive = useCallback(async (userId: string): Promise<ActionResult> => {
    if (isSupabaseConfigured) {
      const res = await invokeManageUsers({
        action: 'toggle_active',
        user_id: userId,
      });
      if (!res.ok) {
        return { ok: false, error: res.error ?? 'Failed to update user status.' };
      }
      if (res.user) {
        setUsers((prev) => prev.map((u) => (u.id === userId ? res.user! : u)));
      }
      return { ok: true };
    }

    const updated = toggleDevUserActive(userId);
    if (!updated) {
      return { ok: false, error: 'Cannot deactivate admin account.' };
    }
    setUsers(getDevUsers());
    return { ok: true };
  }, []);

  const deleteUserPermanently = useCallback(async (userId: string): Promise<ActionResult> => {
    if (isSupabaseConfigured) {
      const res = await invokeManageUsers({
        action: 'delete_user_permanently',
        targetUserId: userId,
      });
      if (!res.ok) {
        return { ok: false, error: res.error ?? 'Failed to delete user permanently.' };
      }
      setUsers((prev) => prev.filter((u) => u.id !== userId));
      return { ok: true };
    }

    const deleted = deleteDevUserPermanently(userId);
    if (!deleted) {
      return { ok: false, error: 'Cannot delete admin account.' };
    }
    setUsers(getDevUsers());
    return { ok: true };
  }, []);

  const resetUserPassword = useCallback(
    async (userId: string, password?: string): Promise<ActionResult> => {
      const cleaned = password?.trim();
      if (cleaned !== undefined && cleaned.length > 0 && cleaned.length < 6) {
        return { ok: false, error: 'Temporary password must be at least 6 characters.' };
      }

      if (isSupabaseConfigured) {
        const res = await invokeManageUsers({
          action: 'reset_password',
          user_id: userId,
          ...(cleaned ? { password: cleaned } : {}),
        });
        if (!res.ok) {
          return { ok: false, error: res.error ?? 'Failed to set temporary password.' };
        }
        setUsers((prev) =>
          prev.map((u) =>
            u.id === userId
              ? res.user ?? {
                  ...u,
                  must_change_password: true,
                  password_reset_requested_at: null,
                  temp_password_expires_at: res.expiresAt ?? null,
                }
              : u
          )
        );
        const refreshedReqs = await fetchPasswordResetRequests().catch(() => null);
        if (refreshedReqs) {
          setPasswordResetRequests(refreshedReqs);
        }
        return {
          ok: true,
          temporaryPassword: res.temporaryPassword,
          expiresAt: res.expiresAt,
        };
      }

      const result = resetDevUserPassword(userId, cleaned || undefined);
      if (!result) {
        return { ok: false, error: 'Member not found or cannot reset admin.' };
      }
      setUsers(getDevUsers());
      setPasswordResetRequests(getDevPasswordResetRequests());
      return {
        ok: true,
        temporaryPassword: result.temporaryPassword,
        expiresAt: result.expiresAt,
      };
    },
    []
  );

  const approvePasswordResetRequest = useCallback(
    async (requestId: string): Promise<ActionResult> => {
      if (isSupabaseConfigured) {
        const res = await invokeManageUsers({
          action: 'approve_password_reset',
          request_id: requestId,
        });
        if (!res.ok) {
          return { ok: false, error: res.error ?? 'Failed to approve password reset request.' };
        }
        if (res.user) {
          setUsers((prev) => prev.map((u) => (u.id === res.user!.id ? res.user! : u)));
        }
        const refreshedReqs = await fetchPasswordResetRequests().catch(() => null);
        if (refreshedReqs) {
          setPasswordResetRequests(refreshedReqs);
        }
        return {
          ok: true,
          temporaryPassword: res.temporaryPassword,
          expiresAt: res.expiresAt,
        };
      }

      const devRes = approveDevPasswordReset(requestId);
      if (!devRes) {
        return { ok: false, error: 'Pending password reset request not found.' };
      }
      setUsers(getDevUsers());
      setPasswordResetRequests(getDevPasswordResetRequests());
      return {
        ok: true,
        temporaryPassword: devRes.temporaryPassword,
        expiresAt: devRes.expiresAt,
      };
    },
    []
  );

  const declinePasswordResetRequest = useCallback(
    async (requestId: string, adminNote?: string): Promise<ActionResult> => {
      if (isSupabaseConfigured) {
        const res = await invokeManageUsers({
          action: 'decline_password_reset',
          request_id: requestId,
          ...(adminNote ? { admin_note: adminNote } : {}),
        });
        if (!res.ok) {
          return { ok: false, error: res.error ?? 'Failed to decline password reset request.' };
        }
        const refreshedReqs = await fetchPasswordResetRequests().catch(() => null);
        if (refreshedReqs) {
          setPasswordResetRequests(refreshedReqs);
        }
        return { ok: true };
      }

      const declined = declineDevPasswordReset(requestId, adminNote);
      if (!declined) {
        return { ok: false, error: 'Password reset request not found.' };
      }
      setUsers(getDevUsers());
      setPasswordResetRequests(getDevPasswordResetRequests());
      return { ok: true };
    },
    []
  );

  const createPlaylist = useCallback(
    async (input: {
      name: string;
      description: string | null;
      ownerId: string;
    }): Promise<Playlist> => {
      const cleanName = input.name.trim();
      const cleanDesc = input.description?.trim() || null;
      const effectiveOwnerId = user?.id ?? input.ownerId;
      const nowIso = new Date().toISOString();

      if (isSupabaseConfigured) {
        if (!isOfflineMutationContext()) {
          try {
            const created = await createPlaylistInDb({
              userId: effectiveOwnerId,
              name: cleanName,
              description: cleanDesc,
            });
            commitPlaylists((prev) => [created, ...prev]);
            return created;
          } catch (err) {
            if (!isOfflineMutationContext(err)) {
              throw err;
            }
          }
        }

        const tempId = `offline-pl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const offlinePlaylist: Playlist = {
          id: tempId,
          name: cleanName,
          description: cleanDesc,
          owner_id: effectiveOwnerId,
          cover_r2_key: null,
          song_ids: [],
          song_count: 0,
          created_at: nowIso,
          updated_at: nowIso,
        };
        commitPlaylists((prev) => [offlinePlaylist, ...prev]);
        const nextOps = enqueueOfflinePlaylistOp(effectiveOwnerId, {
          type: 'create',
          tempId,
          name: cleanName,
          description: cleanDesc,
          ownerId: effectiveOwnerId,
          createdAt: nowIso,
        });
        setPendingPlaylistSyncCount(nextOps.length);
        return offlinePlaylist;
      }

      const created: Playlist = {
        id: `playlist-${Date.now()}`,
        name: cleanName,
        description: cleanDesc,
        owner_id: effectiveOwnerId,
        cover_r2_key: null,
        song_ids: [],
        song_count: 0,
        created_at: nowIso,
        updated_at: nowIso,
      };
      commitPlaylists((prev) => [created, ...prev]);
      return created;
    },
    [user?.id, commitPlaylists]
  );

  const renamePlaylist = useCallback(
    async (input: { playlistId: string; name: string; description: string | null }) => {
      const cleanName = input.name.trim();
      const cleanDesc = input.description?.trim() || null;
      const target = playlistsRef.current.find((pl) => pl.id === input.playlistId);
      if (user && target && target.owner_id !== user.id) {
        throw new Error('You can only modify your own playlists.');
      }

      const nowIso = new Date().toISOString();
      if (isSupabaseConfigured && user) {
        let queuedOffline = false;
        if (input.playlistId.startsWith('offline-pl-') || isOfflineMutationContext()) {
          queuedOffline = true;
        } else {
          try {
            await renamePlaylistInDb({
              playlistId: input.playlistId,
              userId: user.id,
              name: cleanName,
              description: cleanDesc,
            });
          } catch (err) {
            if (!isOfflineMutationContext(err)) throw err;
            queuedOffline = true;
          }
        }

        if (queuedOffline) {
          const nextOps = enqueueOfflinePlaylistOp(user.id, {
            type: 'rename',
            playlistId: input.playlistId,
            name: cleanName,
            description: cleanDesc,
            updatedAt: nowIso,
          });
          setPendingPlaylistSyncCount(nextOps.length);
        }
      }

      commitPlaylists((prev) =>
        prev.map((pl) =>
          pl.id === input.playlistId
            ? {
                ...pl,
                name: cleanName,
                description: cleanDesc,
                updated_at: nowIso,
              }
            : pl
        )
      );
    },
    [user, commitPlaylists]
  );

  const deletePlaylist = useCallback(
    async (playlistId: string) => {
      const target = playlistsRef.current.find((pl) => pl.id === playlistId);
      if (user && target && target.owner_id !== user.id) {
        throw new Error('You can only delete your own playlists.');
      }

      if (isSupabaseConfigured && user) {
        let queuedOffline = false;
        if (playlistId.startsWith('offline-pl-') || isOfflineMutationContext()) {
          queuedOffline = true;
        } else {
          try {
            await deletePlaylistInDb({ playlistId, userId: user.id });
          } catch (err) {
            if (!isOfflineMutationContext(err)) throw err;
            queuedOffline = true;
          }
        }

        if (queuedOffline) {
          const nextOps = enqueueOfflinePlaylistOp(user.id, {
            type: 'delete',
            playlistId,
          });
          setPendingPlaylistSyncCount(nextOps.length);
        }
      }

      commitPlaylists((prev) => prev.filter((pl) => pl.id !== playlistId));
    },
    [user, commitPlaylists]
  );

  const addSongsToPlaylistBatch = useCallback(
    async (playlistId: string, songIds: string[]) => {
      const target = playlistsRef.current.find((p) => p.id === playlistId);
      if (user && target && target.owner_id !== user.id) {
        throw new Error('You can only add songs to your own playlists.');
      }
      const existingSet = new Set(target?.song_ids ?? []);
      const uniqueNewIds = Array.from(new Set(songIds)).filter((id) => !existingSet.has(id));
      if (uniqueNewIds.length === 0) return;

      const startingPosition = target?.song_ids.length ?? 0;
      if (isSupabaseConfigured && user) {
        let queuedOffline = false;
        if (playlistId.startsWith('offline-pl-') || isOfflineMutationContext()) {
          queuedOffline = true;
        } else {
          try {
            await addSongsToPlaylistInDb({
              playlistId,
              songIds: uniqueNewIds,
              userId: user.id,
              startingPosition,
            });
          } catch (err) {
            if (!isOfflineMutationContext(err)) throw err;
            queuedOffline = true;
          }
        }

        if (queuedOffline) {
          const nextOps = enqueueOfflinePlaylistOp(user.id, {
            type: 'addSongs',
            playlistId,
            songIds: uniqueNewIds,
            startingPosition,
          });
          setPendingPlaylistSyncCount(nextOps.length);
        }
      }

      const nowIso = new Date().toISOString();
      commitPlaylists((prev) =>
        prev.map((pl) => {
          if (pl.id !== playlistId) return pl;
          const mergedIds = [...pl.song_ids, ...uniqueNewIds];
          return {
            ...pl,
            song_ids: mergedIds,
            song_count: mergedIds.length,
            updated_at: nowIso,
          };
        })
      );
    },
    [user, commitPlaylists]
  );

  const addSongToPlaylist = useCallback(
    async (playlistId: string, songId: string) => {
      await addSongsToPlaylistBatch(playlistId, [songId]);
    },
    [addSongsToPlaylistBatch]
  );

  const addSongToPlaylists = useCallback(
    async (
      playlistIds: string[],
      songId: string
    ): Promise<{ addedPlaylistIds: string[]; skippedPlaylistIds: string[]; queuedOffline: boolean }> => {
      const uniquePlaylistIds = Array.from(new Set(playlistIds));
      const addedPlaylistIds: string[] = [];
      const skippedPlaylistIds: string[] = [];
      const wasOfflineBefore = isOfflineMutationContext();

      for (const playlistId of uniquePlaylistIds) {
        const pl = playlistsRef.current.find((item) => item.id === playlistId);
        if (!pl || (user && pl.owner_id !== user.id) || pl.song_ids.includes(songId)) {
          skippedPlaylistIds.push(playlistId);
          continue;
        }
        await addSongsToPlaylistBatch(playlistId, [songId]);
        addedPlaylistIds.push(playlistId);
      }

      return {
        addedPlaylistIds,
        skippedPlaylistIds,
        queuedOffline:
          wasOfflineBefore ||
          (isSupabaseConfigured && user ? readOfflinePlaylistOps(user.id).length > 0 : false),
      };
    },
    [user, addSongsToPlaylistBatch]
  );

  const removeSongFromPlaylist = useCallback(
    async (playlistId: string, songId: string) => {
      const target = playlistsRef.current.find((p) => p.id === playlistId);
      if (user && target && target.owner_id !== user.id) {
        throw new Error('You can only modify your own playlists.');
      }

      if (isSupabaseConfigured && user) {
        let queuedOffline = false;
        if (playlistId.startsWith('offline-pl-') || isOfflineMutationContext()) {
          queuedOffline = true;
        } else {
          try {
            await removeSongFromPlaylistInDb({ playlistId, songId, userId: user.id });
          } catch (err) {
            if (!isOfflineMutationContext(err)) throw err;
            queuedOffline = true;
          }
        }

        if (queuedOffline) {
          const nextOps = enqueueOfflinePlaylistOp(user.id, {
            type: 'removeSong',
            playlistId,
            songId,
          });
          setPendingPlaylistSyncCount(nextOps.length);
        }
      }

      const nowIso = new Date().toISOString();
      commitPlaylists((prev) =>
        prev.map((pl) => {
          if (pl.id !== playlistId) return pl;
          const filtered = pl.song_ids.filter((id) => id !== songId);
          return {
            ...pl,
            song_ids: filtered,
            song_count: filtered.length,
            updated_at: nowIso,
          };
        })
      );
    },
    [user, commitPlaylists]
  );

  const reorderPlaylistSongs = useCallback(
    async (playlistId: string, orderedSongIds: string[]) => {
      const target = playlistsRef.current.find((p) => p.id === playlistId);
      if (user && target && target.owner_id !== user.id) {
        throw new Error('You can only reorder your own playlists.');
      }

      const uniqueOrderedIds = Array.from(new Set(orderedSongIds));
      if (isSupabaseConfigured && user) {
        let queuedOffline = false;
        if (playlistId.startsWith('offline-pl-') || isOfflineMutationContext()) {
          queuedOffline = true;
        } else {
          try {
            await reorderPlaylistSongsInDb({
              playlistId,
              userId: user.id,
              orderedSongIds: uniqueOrderedIds,
            });
          } catch (err) {
            if (!isOfflineMutationContext(err)) throw err;
            queuedOffline = true;
          }
        }

        if (queuedOffline) {
          const nextOps = enqueueOfflinePlaylistOp(user.id, {
            type: 'reorder',
            playlistId,
            orderedSongIds: uniqueOrderedIds,
          });
          setPendingPlaylistSyncCount(nextOps.length);
        }
      }

      const nowIso = new Date().toISOString();
      commitPlaylists((prev) =>
        prev.map((pl) =>
          pl.id === playlistId
            ? {
                ...pl,
                song_ids: uniqueOrderedIds,
                song_count: uniqueOrderedIds.length,
                updated_at: nowIso,
              }
            : pl
        )
      );
    },
    [user, commitPlaylists]
  );

  const toggleFavoriteForUser = useCallback(
    async (userId: string, songId: string) => {
      const current = favoritesByUser[userId] ?? [];
      const exists = current.includes(songId);

      setFavoritesByUser((prev) => {
        const list = prev[userId] ?? [];
        return {
          ...prev,
          [userId]: exists ? list.filter((id) => id !== songId) : [songId, ...list],
        };
      });

      if (isSupabaseConfigured) {
        try {
          await toggleFavoriteInDb(userId, songId, exists);
        } catch (err) {
          console.error('[SADify] Failed to toggle favorite:', err);
          setFavoritesByUser((prev) => ({
            ...prev,
            [userId]: current,
          }));
        }
      }
    },
    [favoritesByUser]
  );

  const recordRecentlyPlayed = useCallback(
    async (songId: string) => {
      setRecentlyPlayedIds((prev) => [songId, ...prev.filter((id) => id !== songId)].slice(0, 50));

      if (
        isSupabaseConfigured &&
        user &&
        (typeof navigator === 'undefined' || navigator.onLine !== false)
      ) {
        try {
          await logRecentlyPlayed(user.id, songId);
        } catch (err) {
          console.error('[SADify] Failed to record recently played:', err);
        }
      }
    },
    [user]
  );

  const submitSongRequest = useCallback(
    async (input: {
      songTitle: string;
      artistName?: string;
      language?: string;
      userNote?: string;
    }): Promise<SongRequest> => {
      if (!user) {
        throw new Error('Please log in to request a song.');
      }

      if (isSupabaseConfigured) {
        const created = await createSongRequestInDb({
          userId: user.id,
          songTitle: input.songTitle,
          artistName: input.artistName,
          language: input.language,
          userNote: input.userNote,
        });
        const enriched: SongRequest = {
          ...created,
          requester_name: created.requester_name ?? user.display_name,
          requester_email: created.requester_email ?? user.email,
          requester_mobile: created.requester_mobile ?? user.mobile_number,
        };
        setSongRequests((prev) => [enriched, ...prev]);
        return enriched;
      }

      const now = Date.now();
      const created: SongRequest = {
        id: `req-${now}`,
        user_id: user.id,
        song_title: input.songTitle.trim(),
        artist_name: input.artistName?.trim() || null,
        language: input.language?.trim() || 'Hindi',
        user_note: input.userNote?.trim() || null,
        status: 'pending',
        created_at: new Date(now).toISOString(),
        expected_by: new Date(now + 4 * 24 * 60 * 60 * 1000).toISOString(),
        resolved_at: null,
        requester_name: user.display_name,
        requester_email: user.email,
        requester_mobile: user.mobile_number,
      };

      setSongRequests((prev) => {
        const next = [created, ...prev];
        try {
          window.localStorage.setItem('sadify_dev_song_requests_v1', JSON.stringify(next));
        } catch {
          // Ignore storage quota issues
        }
        return next;
      });
      return created;
    },
    [user]
  );

  const resolveSongRequest = useCallback(
    async (input: { requestId: string; status: 'added' | 'declined' }): Promise<SongRequest> => {
      if (isSupabaseConfigured) {
        const updated = await updateSongRequestStatusInDb(input);
        setSongRequests((prev) =>
          prev.map((item) =>
            item.id === updated.id
              ? {
                  ...item,
                  ...updated,
                  requester_name: updated.requester_name ?? item.requester_name,
                  requester_email: updated.requester_email ?? item.requester_email,
                  requester_mobile: updated.requester_mobile ?? item.requester_mobile,
                }
              : item
          )
        );
        return updated;
      }

      const resolvedAt = new Date().toISOString();
      let updatedItem: SongRequest | null = null;
      setSongRequests((prev) => {
        const next = prev.map((item) => {
          if (item.id !== input.requestId) return item;
          updatedItem = { ...item, status: input.status, resolved_at: resolvedAt };
          return updatedItem;
        });
        try {
          window.localStorage.setItem('sadify_dev_song_requests_v1', JSON.stringify(next));
        } catch {
          // Ignore storage quota issues
        }
        return next;
      });
      if (!updatedItem) {
        throw new Error('Song request not found.');
      }
      return updatedItem;
    },
    []
  );

  const value = useMemo<LibraryContextValue>(
    () => ({
      songs,
      users,
      playlists,
      favoritesByUser,
      recentlyPlayedIds,
      passwordResetRequests,
      songRequests,
      storageStats,
      loading,
      refreshLibrary,
      addSongs,
      updateSong,
      deleteCatalogueSongs,
      approveUser,
      rejectUser,
      toggleUserActive,
      deleteUserPermanently,
      resetUserPassword,
      approvePasswordResetRequest,
      declinePasswordResetRequest,
      createPlaylist,
      renamePlaylist,
      deletePlaylist,
      addSongToPlaylist,
      addSongsToPlaylistBatch,
      addSongToPlaylists,
      removeSongFromPlaylist,
      reorderPlaylistSongs,
      pendingPlaylistSyncCount,
      toggleFavoriteForUser,
      recordRecentlyPlayed,
      submitSongRequest,
      resolveSongRequest,
    }),
    [
      songs,
      users,
      playlists,
      favoritesByUser,
      recentlyPlayedIds,
      passwordResetRequests,
      songRequests,
      storageStats,
      loading,
      refreshLibrary,
      addSongs,
      updateSong,
      deleteCatalogueSongs,
      approveUser,
      rejectUser,
      toggleUserActive,
      deleteUserPermanently,
      resetUserPassword,
      approvePasswordResetRequest,
      declinePasswordResetRequest,
      createPlaylist,
      renamePlaylist,
      deletePlaylist,
      addSongToPlaylist,
      addSongsToPlaylistBatch,
      addSongToPlaylists,
      removeSongFromPlaylist,
      reorderPlaylistSongs,
      pendingPlaylistSyncCount,
      toggleFavoriteForUser,
      recordRecentlyPlayed,
      submitSongRequest,
      resolveSongRequest,
    ]
  );

  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
}

export function useLibrary(): LibraryContextValue {
  const ctx = useContext(LibraryContext);
  if (!ctx) {
    throw new Error('useLibrary must be used within a LibraryProvider');
  }
  return ctx;
}
