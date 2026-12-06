import type { Song } from '../types';
import { extractAudioMetadata } from './audioMetadata';
import { resolveAudioStreamUrl } from './streamResolver';
import { supabase } from './supabase';

const MAX_TAG_BYTES = 2 * 1024 * 1024;

export async function readCatalogueAudioTags(song: Song, signal: AbortSignal) {
  const url = await resolveAudioStreamUrl(song);
  if (!url) return undefined;
  const response = await fetch(url, { headers: { Range: 'bytes=0-' + (MAX_TAG_BYTES - 1) }, signal });
  if (!response.ok || !response.body) throw new Error('Could not read the audio header.');
  const reader = response.body.getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let remaining = MAX_TAG_BYTES;
  try {
    while (remaining) {
      const { value, done } = await reader.read();
      if (done) break;
      const part = value.slice(0, remaining);
      parts.push(part);
      remaining -= part.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return extractAudioMetadata(new File(parts, song.title + '.mp3'), false);
}

export async function applySongOrganization(song: Song, updates: Partial<Pick<Song, 'language' | 'import_metadata'>>) {
  let request = supabase.from('songs').update(updates).eq('id', song.id);
  request = song.language == null ? request.is('language', null) : request.eq('language', song.language);
  request = song.import_metadata == null ? request.is('import_metadata', null) : request.eq('import_metadata', JSON.stringify(song.import_metadata));
  request = song.genre == null ? request.is('genre', null) : request.eq('genre', song.genre);
  request = song.album == null ? request.is('album', null) : request.eq('album', song.album);
  request = song.artist == null ? request.is('artist', null) : request.eq('artist', song.artist);
  const { data, error } = await request.eq('title', song.title).select('id').maybeSingle();
  if (error) throw error;
  return Boolean(data);
}
