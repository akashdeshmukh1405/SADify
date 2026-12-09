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
  revision: number;
  song_ids: string[];
};
export type SharedPlaylistDetails = Pick<SharedPlaylist, 'name' | 'description' | 'language' | 'category' | 'cover_song_id'>;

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
