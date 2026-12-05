import type { StorageStats } from '../types';
import { extractAudioMetadata, type ExtractedAudioMetadata } from './audioMetadata';
import { isSupabaseConfigured, supabase } from './supabase';

export const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/ogg',
  'audio/flac',
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
]);

const ALLOWED_AUDIO_EXTENSIONS = new Set(['mp3', 'm4a', 'aac', 'ogg', 'flac', 'wav']);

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

export function isAllowedAudioFile(file: File): boolean {
  const mime = file.type.trim().toLowerCase();
  if (mime && ALLOWED_AUDIO_MIME_TYPES.has(mime)) {
    return true;
  }

  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!mime && ALLOWED_AUDIO_EXTENSIONS.has(ext)) {
    return true;
  }

  // Some Windows/Android browsers report audio/mp4 or audio/x-flac variants
  if (mime.startsWith('audio/') && ALLOWED_AUDIO_EXTENSIONS.has(ext)) {
    return true;
  }

  return false;
}

async function fetchExistingHashes(
  hashes: string[],
  localHashes: string[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (const h of localHashes) {
    map.set(h, 'Existing Catalogue Track');
  }

  if (!isSupabaseConfigured || hashes.length === 0) {
    return map;
  }

  const { data, error } = await supabase
    .from('songs')
    .select('file_hash, title')
    .in('file_hash', hashes);

  if (error) {
    console.warn('[SADify] Duplicate hash lookup warning:', error.message);
    return map;
  }

  for (const row of (data ?? []) as Array<{ file_hash: string; title: string }>) {
    map.set(row.file_hash, row.title);
  }

  return map;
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
    const id = `${Date.now()}-${i}-${file.name}`;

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

    const metadata = await extractAudioMetadata(file);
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
  const dbHashMap = await fetchExistingHashes(
    uniqueHashesToCheck,
    options?.existingLocalHashes ?? []
  );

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
