import type { Song } from '../types';

export const UPLOAD_LANGUAGES = ['Marathi', 'Hindi', 'Gujarati', 'English', 'Punjabi', 'Other', 'Unknown'] as const;
export const SONG_MOODS = ['General', 'Romantic', 'Sad', 'DJ / Dance', 'Lo-Fi', 'Devotional', 'Party', 'Chill', 'Motivational'] as const;
export type SongMood = (typeof SONG_MOODS)[number];
const aliases = { Marathi: ['mr', 'mar', 'मराठी'], Hindi: ['hi', 'hin', 'हिंदी', 'हिन्दी'], Gujarati: ['gu', 'guj', 'ગુજરાતી'], English: ['en', 'eng'], Punjabi: ['pa', 'pan', 'pnb', 'ਪੰਜਾਬੀ'], Other: ['other'], Unknown: ['und', 'unknown'] } as const;

export function asUploadLanguage(value?: string | null) {
  const label = value?.trim().toLowerCase().replace(/[_-][a-z]{2,4}$/i, '');
  return UPLOAD_LANGUAGES.find((language) => language.toLowerCase() === label || aliases[language].some((alias) => alias === label));
}

export const getSongLanguage = (song: Pick<Song, 'language'>) => asUploadLanguage(song.language) ?? 'Unknown';

export function asSongMood(value?: string | null): SongMood | undefined {
  const label = value?.trim().toLowerCase();
  if (label === 'dj' || label === 'dance' || label === 'dj/dance') return 'DJ / Dance';
  if (label === 'lofi' || label === 'lo fi') return 'Lo-Fi';
  return SONG_MOODS.find((mood) => mood.toLowerCase() === label);
}

const moodRules: [SongMood, RegExp][] = [
  ['Lo-Fi', /\blo[ -]?fi\b/i], ['Devotional', /\b(devotional|bhajan|aarti|kirtan|gurbani)\b/i],
  ['Motivational', /\b(motivational|inspirational)\b/i], ['Romantic', /\b(romantic|love songs?|love themes?)\b/i],
  ['Sad', /\b(sad(?: songs?)?|melancholy|heartbreak)\b/i], ['Party', /\b(party|club anthems?)\b/i],
  ['DJ / Dance', /\b(dj|dance|edm)\b/i], ['Chill', /\b(chill(?:out)?|relaxing|ambient)\b/i],
];
const moodHint = (value: string) => moodRules.find(([, rule]) => rule.test(value))?.[0];
export function classifySong(tags: { language?: string; mood?: string; genre?: string; title?: string; album?: string; artist?: string; path?: string; catalogueLanguage?: string }, overrides: { language?: string | null; mood?: string | null } = {}) {
  const namedLanguage = (value?: string) => {
    const tokens = value?.toLowerCase().split(/[^\p{L}\p{M}]+/u) ?? [];
    const matches = UPLOAD_LANGUAGES.slice(0, 5).filter((language) => tokens.includes(language.toLowerCase()) || aliases[language].some((alias) => alias.length > 3 && tokens.includes(alias)));
    return matches.length === 1 ? matches[0] : undefined;
  };
  const embedded = (tags.language ?? '').split(/[,;/\0]+/).map(asUploadLanguage).filter((value) => value && value !== 'Unknown');
  const embeddedLanguage = embedded.length && new Set(embedded).size === 1 ? embedded[0] : undefined;
  const scriptLanguage = (value: string) => {
    const gujarati = /\p{Script=Gujarati}/u.test(value);
    const punjabi = /\p{Script=Gurmukhi}/u.test(value);
    return gujarati === punjabi ? undefined : gujarati ? 'Gujarati' : 'Punjabi';
  };
  return {
    language: asUploadLanguage(overrides.language) ?? embeddedLanguage ?? asUploadLanguage(tags.catalogueLanguage) ?? namedLanguage(tags.album) ?? namedLanguage(tags.path) ?? namedLanguage(tags.title) ?? scriptLanguage(tags.title ?? '') ?? 'Unknown',
    mood: asSongMood(overrides.mood) ?? asSongMood(tags.mood) ?? moodHint(tags.mood ?? '') ?? asSongMood(tags.genre) ?? moodHint(tags.genre ?? '') ?? moodHint([tags.title, tags.album, tags.path].filter(Boolean).join(' ')) ?? 'General',
  };
}

export function getSongMood(song: Pick<Song, 'genre' | 'import_metadata'>): SongMood {
  return asSongMood(song.import_metadata?.mood) ?? classifySong({ genre: song.genre }).mood;
}

export function matchesSongClassification(song: Song, language?: string | null, mood?: string | null) {
  return (!language || getSongLanguage(song) === asUploadLanguage(language)) && (!mood || getSongMood(song) === asSongMood(mood));
}

export function songSearchText(song: Song) {
  return [song.title, song.artist, song.album, getSongLanguage(song), getSongMood(song), song.genre].filter(Boolean).join(' ').toLowerCase();
}

export function needsSongOrganization(song: Song) {
  const stored = asUploadLanguage(song.language);
  const missingLanguage = !song.import_metadata?.classification?.languageManual && (!stored || stored === 'Unknown' || stored !== song.language);
  const missingMood = !song.import_metadata?.classification?.moodManual && !asSongMood(song.import_metadata?.mood);
  return { missingLanguage, missingMood };
}

export function proposeSongOrganization(song: Song, audio?: { language?: string; mood?: string; genre?: string; title?: string; album?: string }, catalogueLanguage?: string) {
  const { missingLanguage, missingMood } = needsSongOrganization(song);
  const current = song.import_metadata;
  const storedLanguage = asUploadLanguage(song.language);
  const detected = classifySong({
    title: audio?.title || song.title, album: audio?.album || song.album, catalogueLanguage,
    language: audio?.language || current?.embeddedLanguage,
    mood: audio?.mood || current?.embeddedMood, genre: audio?.genre || song.genre,
  }, { language: storedLanguage === 'Unknown' ? undefined : storedLanguage });
  const language = missingLanguage ? detected.language : song.language;
  const normalizedMood = asSongMood(current?.mood);
  const mood = !missingMood ? normalizedMood : asSongMood(song.genre) ?? detected.mood;
  const changes: Partial<Pick<Song, 'language' | 'import_metadata'>> = {};
  if (language !== song.language) changes.language = language;
  if (missingMood && mood) changes.import_metadata = { ...(current ?? { artists: song.artist ? [song.artist] : [], albumArtist: '', format: '' }), mood };
  return changes;
}

export function buildCatalogueLanguageLookup(songs: Song[]) {
  const matches = new Map<string, Set<string>>();
  const key = (song: { title?: string; album?: string; artist?: string }) => {
    const fields = [song.title, song.album, song.artist].map((text) => text?.normalize('NFKC').trim().toLowerCase());
    return fields.every(Boolean) ? JSON.stringify(fields) : undefined;
  };
  for (const song of songs) {
    const language = asUploadLanguage(song.language);
    const id = key(song);
    if (!id || !language || language === 'Unknown' || language === 'Other') continue;
    const labels = matches.get(id) ?? new Set<string>();
    labels.add(language);
    matches.set(id, labels);
  }
  return (song: { title?: string; album?: string; artist?: string }) => {
    const labels = matches.get(key(song) ?? '');
    return labels?.size === 1 ? [...labels][0] : undefined;
  };
}
