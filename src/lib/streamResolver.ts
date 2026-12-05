import type { Song } from '../types';
import { isSupabaseConfigured } from './supabase';
import {
  getCachedStreamUrl,
  invalidateAudioUrl,
  prefetchCoverUrls,
} from './urlCache';

/**
 * Resolves a playable presigned R2 audio stream URL for a song.
 * Checks urlCache first and refreshes automatically if missing or within 10 minutes of expiry.
 */
export async function resolveAudioStreamUrl(
  song: Song,
  options?: { forceRefresh?: boolean }
): Promise<string> {
  if (!options?.forceRefresh && song.stream_url) {
    return song.stream_url;
  }

  if (!isSupabaseConfigured || !song.audio_r2_key) {
    return song.stream_url ?? '';
  }

  if (options?.forceRefresh) {
    invalidateAudioUrl(song.audio_r2_key);
  }

  const { streamUrl } = await getCachedStreamUrl(song.audio_r2_key, song.cover_r2_key, {
    forceRefresh: options?.forceRefresh,
  });

  if (!streamUrl) {
    throw new Error(`Unable to resolve audio stream URL for "${song.title}".`);
  }

  return streamUrl;
}

/**
 * Batch-fetches presigned cover URLs for a list of songs in a single Edge Function call
 * and caches them in urlCache for 5 hours.
 */
export async function resolveCoverUrlsBatch(
  songs: Song[]
): Promise<Record<string, string>> {
  const keys = songs
    .map((s) => s.cover_r2_key)
    .filter((k): k is string => Boolean(k));

  if (keys.length === 0) return {};
  return await prefetchCoverUrls(keys);
}
