import type { Song } from '../types';

import { getSongLanguage, UPLOAD_LANGUAGES } from './songClassification';

export const HOME_LANGUAGES = UPLOAD_LANGUAGES;

export interface SongPlayCount {
  song_id: string;
  play_count: number;
}

export const normalizeMusicLabel = (label?: string | null) => label?.trim().toLowerCase() ?? '';

export function buildHomeCollections(songs: Song[], recentIds: string[], favoriteIds: string[], playCounts: SongPlayCount[]) {
  const byId = new Map(songs.map((song) => [song.id, song]));
  const asSongs = (ids: string[]) => [...new Set(ids)].flatMap((id) => byId.get(id) ?? []);
  const recent = asSongs(recentIds);
  const newest = [...byId.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const languages = HOME_LANGUAGES.flatMap((language) => {
    const tracks = newest.filter((song) => getSongLanguage(song) === language);
    return tracks.length ? [{ language, tracks }] : [];
  });

  // Match catalogue songs to recent plays without assigning plays to recommendations.
  const weights = new Map<string, number>();
  const fields = (song: Song) => [
    ['artist', normalizeMusicLabel(song.artist), 4],
    ['genre', normalizeMusicLabel(song.genre), 2],
    ['language', getSongLanguage(song), 1],
  ] as const;
  recent.slice(0, 12).forEach((song, index) => {
    for (const [field, value, weight] of fields(song)) {
      if (value) {
        const key = field + ':' + value;
        weights.set(key, (weights.get(key) ?? 0) + weight * (12 - index));
      }
    }
  });
  const heard = new Set(recent.map((song) => song.id));
  const mix = newest
    .filter((song) => !heard.has(song.id))
    .map((song) => ({
      song,
      match: fields(song).reduce((score, [field, value]) => score + (weights.get(field + ':' + value) ?? 0), 0),
    }))
    .filter(({ match }) => match > 0)
    .sort((a, b) => b.match - a.match)
    .map(({ song }) => song);

  const cue = [...new Set(recent.map((song) => song.genre?.trim()).filter(Boolean))].find((genre) =>
    newest.filter((song) => !heard.has(song.id) && normalizeMusicLabel(song.genre) === normalizeMusicLabel(genre)).length >= 3
  );
  const genreMix = cue ? newest.filter((song) => !heard.has(song.id) && normalizeMusicLabel(song.genre) === normalizeMusicLabel(cue)) : [];

  return {
    recent,
    newest,
    favorites: asSongs(favoriteIds),
    mostPlayed: asSongs([...playCounts].filter((row) => row.play_count > 0)
      .sort((a, b) => b.play_count - a.play_count).map((row) => row.song_id)),
    languages,
    mix,
    genreMix: cue && genreMix.length < mix.length ? { title: cue + ' Mix', tracks: genreMix } : null,
  };
}
