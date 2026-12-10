import { supabase, isSupabaseConfigured } from './supabase';
import type { Song } from '../types';

export const sharedLanguages = ['Hindi', 'Marathi', 'Gujarati', 'English', 'Punjabi', 'Mixed', 'Other'] as const;
export const sharedCategories = ['General', 'Motivational', 'Romantic', 'Sad', 'DJ / Dance', 'Party', 'Lo-Fi', 'Devotional', 'Chill', 'Mixed'] as const;

export type SharedPlaylist = {
  id: string;
  name: string;
  description: string;
  language: string;
  category: string;
  cover_song_id: string | null;
  cover_r2_key?: string | null;
  cover_size_bytes?: number;
  revision: number;
  is_system?: boolean;
  system_key?: string | null;
  song_ids: string[];
};

export function isCanonicalTrendingPlaylist(
  playlist: Pick<SharedPlaylist, 'system_key' | 'is_system'> | null | undefined
): boolean {
  return Boolean(playlist && (playlist.system_key === 'sadify_trending' || playlist.is_system));
}
export type SharedPlaylistDetails = Pick<SharedPlaylist, 'name' | 'description' | 'language' | 'category' | 'cover_song_id'> & {
  cover_r2_key?: string | null;
  cover_size_bytes?: number;
};

export async function listSharedPlaylists(): Promise<SharedPlaylist[]> {
  if (!isSupabaseConfigured) return [];
  const result: SharedPlaylist[] = [];
  for (let start = 0; ; start += 250) {
    const { data, error } = await supabase.rpc('sadify_list_shared_playlists').range(start, start + 249);
    if (error) throw new Error(error.message);
    result.push(...(data ?? []));
    if (!data || data.length < 250) return result;
  }
}

export async function saveSharedPlaylist(id: string, values: SharedPlaylistDetails, create: boolean) {
  const table = supabase.from('shared_playlists');
  const { error } = await (create
    ? table.upsert({ id, ...values }, { onConflict: 'id', ignoreDuplicates: true })
    : table.update(values).eq('id', id));
  if (error) throw new Error(error.message);
}

export async function writeSharedTracks(id: string, songs: string[], revision: number | null = null) {
  const { error } = await supabase.rpc('sadify_write_shared_tracks', { p_playlist: id, p_songs: songs, p_revision: revision });
  if (error) throw new Error(error.message);
}

export async function deleteSharedPlaylist(id: string) {
  const { error } = await supabase.from('shared_playlists').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

export function filterSharedPlaylists(rows: SharedPlaylist[], query: string, language: string, category: string) {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => (!language || row.language === language) && (!category || row.category === category) &&
    words.every((word) => [row.name, row.description, row.language, row.category].join(' ').toLocaleLowerCase().includes(word)));
}

export function sharedPlaylistSongs(playlist: SharedPlaylist, catalogue: Map<string, Song>) {
  return playlist.song_ids.flatMap((id) => {
    const song = catalogue.get(id);
    return song ? [song] : [];
  });
}

export function resolveSharedCoverSong(playlist: Pick<SharedPlaylist, 'name' | 'cover_song_id' | 'cover_r2_key' | 'song_ids'>, catalogue: Map<string, Song>) {
  if (playlist.cover_r2_key) {
    return { title: playlist.name, cover_r2_key: playlist.cover_r2_key, cover_url: undefined };
  }
  const chosen = playlist.cover_song_id ? catalogue.get(playlist.cover_song_id) : undefined;
  if (chosen && (chosen.cover_r2_key || chosen.cover_url)) return chosen;
  for (const id of playlist.song_ids) {
    const track = catalogue.get(id);
    if (track && (track.cover_r2_key || track.cover_url)) return track;
  }
  return { title: playlist.name, cover_r2_key: null, cover_url: undefined };
}
