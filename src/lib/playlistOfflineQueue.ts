import type { Playlist } from '../types';

const PLAYLIST_SNAPSHOT_PREFIX = 'sadify_offline_playlists_';
const PLAYLIST_OPS_PREFIX = 'sadify_offline_playlist_ops_';

export type OfflinePlaylistOp =
  | {
      type: 'create';
      tempId: string;
      name: string;
      description: string | null;
      ownerId: string;
      createdAt: string;
    }
  | {
      type: 'rename';
      playlistId: string;
      name: string;
      description: string | null;
      updatedAt: string;
    }
  | {
      type: 'delete';
      playlistId: string;
    }
  | {
      type: 'addSongs';
      playlistId: string;
      songIds: string[];
      startingPosition: number;
    }
  | {
      type: 'removeSong';
      playlistId: string;
      songId: string;
    }
  | {
      type: 'reorder';
      playlistId: string;
      orderedSongIds: string[];
    };

export function isOfflineMutationContext(err?: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (!err) return false;
  const msg = (
    err instanceof Error
      ? err.message
      : typeof err === 'object' && 'message' in err
        ? String((err as { message?: unknown }).message ?? '')
        : String(err)
  ).toLowerCase();

  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('internetdisconnected') ||
    msg.includes('err_internet_disconnected')
  );
}

export function readOfflinePlaylistSnapshot(userId: string): Playlist[] | null {
  if (typeof window === 'undefined' || !userId) return null;
  try {
    const raw = window.localStorage.getItem(`${PLAYLIST_SNAPSHOT_PREFIX}${userId}_v1`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Playlist[]) : null;
  } catch {
    return null;
  }
}

export function writeOfflinePlaylistSnapshot(userId: string, playlists: Playlist[]): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    window.localStorage.setItem(
      `${PLAYLIST_SNAPSHOT_PREFIX}${userId}_v1`,
      JSON.stringify(playlists)
    );
  } catch {
    // Ignore storage quota warnings
  }
}

export function readOfflinePlaylistOps(userId: string): OfflinePlaylistOp[] {
  if (typeof window === 'undefined' || !userId) return [];
  try {
    const raw = window.localStorage.getItem(`${PLAYLIST_OPS_PREFIX}${userId}_v1`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflinePlaylistOp[]) : [];
  } catch {
    return [];
  }
}

export function writeOfflinePlaylistOps(userId: string, ops: OfflinePlaylistOp[]): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    if (ops.length === 0) {
      window.localStorage.removeItem(`${PLAYLIST_OPS_PREFIX}${userId}_v1`);
    } else {
      window.localStorage.setItem(`${PLAYLIST_OPS_PREFIX}${userId}_v1`, JSON.stringify(ops));
    }
  } catch {
    // Ignore storage quota warnings
  }
}

function getOpPlaylistId(op: OfflinePlaylistOp): string {
  return op.type === 'create' ? op.tempId : op.playlistId;
}

/**
 * Appends an offline mutation while compacting redundant operations cleanly.
 */
export function enqueueOfflinePlaylistOp(userId: string, op: OfflinePlaylistOp): OfflinePlaylistOp[] {
  const existing = readOfflinePlaylistOps(userId);
  let next: OfflinePlaylistOp[] = [...existing];

  if (op.type === 'delete') {
    const hasPendingCreate = next.some(
      (item) => item.type === 'create' && item.tempId === op.playlistId
    );
    next = next.filter((item) => getOpPlaylistId(item) !== op.playlistId);
    if (!hasPendingCreate) {
      next.push(op);
    }
  } else if (op.type === 'rename') {
    const lastIdx = next.findLastIndex(
      (item) => item.type === 'rename' && item.playlistId === op.playlistId
    );
    if (lastIdx >= 0) {
      next[lastIdx] = op;
    } else {
      next.push(op);
    }
  } else if (op.type === 'reorder') {
    const lastIdx = next.findLastIndex(
      (item) => item.type === 'reorder' && item.playlistId === op.playlistId
    );
    if (lastIdx >= 0) {
      next[lastIdx] = op;
    } else {
      next.push(op);
    }
  } else if (op.type === 'removeSong') {
    next = next.map((item) => {
      if (item.type === 'addSongs' && item.playlistId === op.playlistId) {
        return {
          ...item,
          songIds: item.songIds.filter((id) => id !== op.songId),
        };
      }
      if (item.type === 'reorder' && item.playlistId === op.playlistId) {
        return {
          ...item,
          orderedSongIds: item.orderedSongIds.filter((id) => id !== op.songId),
        };
      }
      return item;
    });
    next = next.filter((item) => !(item.type === 'addSongs' && item.songIds.length === 0));
    if (!op.playlistId.startsWith('offline-pl-')) {
      next.push(op);
    }
  } else {
    next.push(op);
  }

  writeOfflinePlaylistOps(userId, next);
  return next;
}

function remapPlaylistIdInOps(
  ops: OfflinePlaylistOp[],
  fromId: string,
  toId: string
): OfflinePlaylistOp[] {
  return ops.map((item) => {
    if (item.type === 'create') {
      return item.tempId === fromId ? { ...item, tempId: toId } : item;
    }
    return item.playlistId === fromId ? { ...item, playlistId: toId } : item;
  });
}

export interface PlaylistSyncAdapters {
  createPlaylistInDb: (input: {
    userId: string;
    name: string;
    description: string | null;
  }) => Promise<Playlist>;
  renamePlaylistInDb: (input: {
    playlistId: string;
    userId: string;
    name: string;
    description: string | null;
  }) => Promise<void>;
  deletePlaylistInDb: (input: { playlistId: string; userId: string }) => Promise<void>;
  addSongsToPlaylistInDb: (input: {
    playlistId: string;
    songIds: string[];
    userId: string;
    startingPosition?: number;
  }) => Promise<void>;
  removeSongFromPlaylistInDb: (input: {
    playlistId: string;
    songId: string;
    userId: string;
  }) => Promise<void>;
  reorderPlaylistSongsInDb: (input: {
    playlistId: string;
    userId: string;
    orderedSongIds: string[];
  }) => Promise<void>;
}

const flushInFlightByUser = new Map<
  string,
  Promise<{ syncedCount: number; remainingCount: number; tempIdMap: Record<string, string> }>
>();

/**
 * Replays queued offline playlist mutations in exact chronological order when online.
 * Deduplicates concurrent flushes per user so reconnect events never double-create playlists.
 */
export async function flushOfflinePlaylistOps(
  userId: string,
  adapters: PlaylistSyncAdapters
): Promise<{ syncedCount: number; remainingCount: number; tempIdMap: Record<string, string> }> {
  const existingFlush = flushInFlightByUser.get(userId);
  if (existingFlush) {
    return existingFlush;
  }

  const runPromise = (async () => {
    let queue = readOfflinePlaylistOps(userId);
    if (queue.length === 0) {
      return { syncedCount: 0, remainingCount: 0, tempIdMap: {} };
    }

    const tempIdMap: Record<string, string> = {};
    let syncedCount = 0;

    while (queue.length > 0) {
      const op = queue[0];
      try {
        switch (op.type) {
          case 'create': {
            const created = await adapters.createPlaylistInDb({
              userId: op.ownerId || userId,
              name: op.name,
              description: op.description,
            });
            tempIdMap[op.tempId] = created.id;
            queue = remapPlaylistIdInOps(queue, op.tempId, created.id);
            break;
          }
          case 'rename': {
            const resolvedId = tempIdMap[op.playlistId] ?? op.playlistId;
            await adapters.renamePlaylistInDb({
              playlistId: resolvedId,
              userId,
              name: op.name,
              description: op.description,
            });
            break;
          }
          case 'delete': {
            const resolvedId = tempIdMap[op.playlistId] ?? op.playlistId;
            await adapters.deletePlaylistInDb({ playlistId: resolvedId, userId });
            break;
          }
          case 'addSongs': {
            const resolvedId = tempIdMap[op.playlistId] ?? op.playlistId;
            await adapters.addSongsToPlaylistInDb({
              playlistId: resolvedId,
              songIds: op.songIds,
              userId,
              startingPosition: op.startingPosition,
            });
            break;
          }
          case 'removeSong': {
            const resolvedId = tempIdMap[op.playlistId] ?? op.playlistId;
            await adapters.removeSongFromPlaylistInDb({
              playlistId: resolvedId,
              songId: op.songId,
              userId,
            });
            break;
          }
          case 'reorder': {
            const resolvedId = tempIdMap[op.playlistId] ?? op.playlistId;
            await adapters.reorderPlaylistSongsInDb({
              playlistId: resolvedId,
              userId,
              orderedSongIds: op.orderedSongIds,
            });
            break;
          }
        }

        queue = queue.slice(1);
        syncedCount += 1;
        writeOfflinePlaylistOps(userId, queue);
      } catch (err) {
        if (isOfflineMutationContext(err)) {
          writeOfflinePlaylistOps(userId, queue);
          break;
        }
        // Drop malformed/stale operation cleanly rather than poisoning subsequent operations forever
        console.warn('[SADify Playlists] Dropping unrecoverable queued playlist operation:', op.type, err);
        queue = queue.slice(1);
        writeOfflinePlaylistOps(userId, queue);
      }
    }

    return { syncedCount, remainingCount: queue.length, tempIdMap };
  })();

  flushInFlightByUser.set(userId, runPromise);
  try {
    return await runPromise;
  } finally {
    if (flushInFlightByUser.get(userId) === runPromise) {
      flushInFlightByUser.delete(userId);
    }
  }
}
