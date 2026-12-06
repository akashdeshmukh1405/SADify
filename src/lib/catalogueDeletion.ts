import type { Song, UserProfile } from '../types';

export type CatalogueDeletionTarget = Pick<Song, 'id' | 'title' | 'audio_r2_key' | 'cover_r2_key'>;
export type CatalogueDeletionKeys = Pick<CatalogueDeletionTarget, 'id' | 'audio_r2_key' | 'cover_r2_key'>;
export type CatalogueDeletionItem = { song: CatalogueDeletionTarget; phase: 'catalogue' | 'cleanup' };
export type CatalogueDeletionFailure = CatalogueDeletionItem & { reason: string };
export const CATALOGUE_DELETE_BATCH_SIZE = 25;

export function canDeleteCatalogue(user: UserProfile | null | undefined) {
  return user?.role === 'admin' && user.status === 'approved' && user.is_active && !user.must_change_password;
}

export async function runCatalogueDeletion(items: CatalogueDeletionItem[], operations: {
  authorized: () => boolean;
  deleteRows: (songs: CatalogueDeletionTarget[]) => Promise<{ deleted: CatalogueDeletionKeys[]; blockedIds: string[] }>;
  removeFromLibrary: (ids: string[]) => void;
  cleanup: (keys: string[]) => Promise<void>;
  progress: (result: { succeeded: number; failed: number }) => void;
}) {
  const unique = [...new Map(items.map((item) => [item.song.id, item])).values()];
  const failed: CatalogueDeletionFailure[] = [];
  let succeeded = 0;

  for (let offset = 0; offset < unique.length; offset += CATALOGUE_DELETE_BATCH_SIZE) {
    const batch = unique.slice(offset, offset + CATALOGUE_DELETE_BATCH_SIZE);
    if (!operations.authorized()) {
      failed.push(...unique.slice(offset).map((item) => ({ ...item, reason: 'An active admin session is required.' })));
      operations.progress({ succeeded, failed: failed.length });
      break;
    }

    const pending = batch.filter((item) => item.phase === 'catalogue');
    const cleanup = batch.filter((item) => item.phase === 'cleanup');
    if (pending.length) {
      try {
        const { deleted, blockedIds } = await operations.deleteRows(pending.map(({ song }) => song));
        const deletedById = new Map(deleted.map((row) => [row.id, row]));
        const blocked = new Set(blockedIds);
        for (const item of pending) {
          if (blocked.has(item.song.id)) failed.push({ ...item, reason: 'The catalogue did not remove this song. Refresh and retry.' });
          else cleanup.push({ phase: 'cleanup', song: { ...item.song, ...deletedById.get(item.song.id) } });
        }
        operations.removeFromLibrary(cleanup.map(({ song }) => song.id));
      } catch {
        failed.push(...pending.map((item) => ({ ...item, reason: 'The catalogue deletion could not be confirmed.' })));
      }
    }

    if (cleanup.length) {
      try {
        if (!operations.authorized()) throw new Error('An active admin session is required.');
        const keys = [...new Set(cleanup.flatMap(({ song }) => [song.audio_r2_key, song.cover_r2_key])
          .filter((key): key is string => Boolean(key?.trim())))];
        await operations.cleanup(keys);
        succeeded += cleanup.length;
      } catch {
        failed.push(...cleanup.map((item) => ({ ...item, reason: 'Catalogue entry removed. Media cleanup needs a retry.' })));
      }
    }
    operations.progress({ succeeded, failed: failed.length });
  }
  return { succeeded, failed };
}
