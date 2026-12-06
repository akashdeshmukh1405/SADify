import type { StorageStats } from '../types';
import { extractAudioMetadata, type ExtractedAudioMetadata } from './audioMetadata';
import { isSupabaseConfigured, supabase } from './supabase';
import type { Song } from '../types';

const audioExtension = /\.(mp3|m4a|mp4|aac|ogg|opus|flac|wav|aif|aiff|wma)$/i;
export function isAllowedAudioFile(file: File): boolean {
  return audioExtension.test(file.name) || file.type.toLowerCase().startsWith('audio/');
}

export async function lookupImportHashes(hashes: string[], local: Song[]): Promise<Map<string, { id: string; title: string; audio_r2_key: string }>> {
  const matches = new Map<string, { id: string; title: string; audio_r2_key: string }>(local.filter((song) => song.file_hash).map((song) => [song.file_hash, song]));
  if (!isSupabaseConfigured) return matches;
  for (let offset = 0; offset < hashes.length; offset += 50) {
    const { data, error } = await supabase.from('songs').select('id, file_hash, title, audio_r2_key').in('file_hash', hashes.slice(offset, offset + 50));
    if (error) throw new Error('Catalogue duplicate lookup failed. Try scanning again.');
    for (const song of data ?? []) matches.set(song.file_hash, song);
  }
  return matches;
}

export function possibleDuplicateKey(title: string, artist: string): string {
  return [title, artist].map((value) => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')).join('\u0000');
}

export type ValidationItemStatus =
  | 'READY'
  | 'DUPLICATE_CATALOGUE'
  | 'DUPLICATE_BATCH'
  | 'INVALID_TYPE'
  | 'BLOCKED_QUOTA';

export interface ValidatedUploadItem {
  id: string;
  file: File;
  status: ValidationItemStatus;
  reason?: string;
  duplicateTitle?: string;
  metadata: ExtractedAudioMetadata | null;
}

export interface BatchValidationResult {
  items: ValidatedUploadItem[];
  readyCount: number;
  duplicateCount: number;
  invalidCount: number;
  blockedQuotaCount: number;
  projectedBytes: number;
  projectedSongs: number;
  hasQuotaOverflow: boolean;
}

export async function validateUploadBatch(
  files: File[],
  currentStats: StorageStats,
  options?: { existingLocalHashes?: string[] }
): Promise<BatchValidationResult> {
  const results: ValidatedUploadItem[] = [];
  const extractedEntries: Array<{
    index: number;
    file: File;
    metadata: ExtractedAudioMetadata;
  }> = [];

  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    const id = crypto.randomUUID();

    if (!isAllowedAudioFile(file)) {
      results.push({
        id,
        file,
        status: 'INVALID_TYPE',
        reason: `Unsupported file type (${file.type || file.name.split('.').pop() || 'unknown'}).`,
        metadata: null,
      });
      continue;
    }

    let metadata: ExtractedAudioMetadata;
    try { metadata = await extractAudioMetadata(file); } catch {
      results.push({ id, file, status: 'INVALID_TYPE', reason: 'Unreadable audio file.', metadata: null });
      continue;
    }
    results.push({
      id,
      file,
      status: 'READY',
      metadata,
    });
    extractedEntries.push({ index: results.length - 1, file, metadata });
  }

  const uniqueHashesToCheck = Array.from(
    new Set(extractedEntries.map((entry) => entry.metadata.fileHash))
  );
  const existing = await lookupImportHashes(uniqueHashesToCheck, []).catch(() => new Map());
  const dbHashMap = new Map(options?.existingLocalHashes?.map((hash) => [hash, 'Existing Catalogue Track']) ?? []);
  for (const [hash, entry] of existing) dbHashMap.set(hash, entry.title);

  const seenInBatch = new Set<string>();
  let cumulativeBytes = currentStats.total_bytes;
  let cumulativeSongs = currentStats.total_songs;

  for (const entry of extractedEntries) {
    const item = results[entry.index];
    const hash = entry.metadata.fileHash;

    if (dbHashMap.has(hash)) {
      item.status = 'DUPLICATE_CATALOGUE';
      item.duplicateTitle = dbHashMap.get(hash);
      item.reason = `Already in vault as "${item.duplicateTitle}"`;
      continue;
    }

    if (seenInBatch.has(hash)) {
      item.status = 'DUPLICATE_BATCH';
      item.reason = 'Duplicate file selected in this batch';
      continue;
    }

    seenInBatch.add(hash);

    const nextBytes = cumulativeBytes + entry.file.size;
    const nextSongs = cumulativeSongs + 1;

    if (nextBytes > currentStats.quota_bytes || nextSongs > currentStats.max_songs) {
      item.status = 'BLOCKED_QUOTA';
      item.reason =
        nextSongs > currentStats.max_songs
          ? `Exceeds ${currentStats.max_songs.toLocaleString()} song limit`
          : 'Exceeds 9.80 GB storage quota';
      continue;
    }

    cumulativeBytes = nextBytes;
    cumulativeSongs = nextSongs;
  }

  const readyCount = results.filter((r) => r.status === 'READY').length;
  const duplicateCount = results.filter(
    (r) => r.status === 'DUPLICATE_CATALOGUE' || r.status === 'DUPLICATE_BATCH'
  ).length;
  const invalidCount = results.filter((r) => r.status === 'INVALID_TYPE').length;
  const blockedQuotaCount = results.filter((r) => r.status === 'BLOCKED_QUOTA').length;

  return {
    items: results,
    readyCount,
    duplicateCount,
    invalidCount,
    blockedQuotaCount,
    projectedBytes: cumulativeBytes,
    projectedSongs: cumulativeSongs,
    hasQuotaOverflow: blockedQuotaCount > 0,
  };
}
