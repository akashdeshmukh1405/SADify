import { computeFileSHA256 } from './audioHash';

export interface ExtractedAudioMetadata {
  fileHash: string;
  durationSeconds: number;
  title: string;
  artist: string;
  album: string;
  language: string;
  genre: string;
  mood: string;
  coverBlob: Blob | null;
  artists: string[];
  albumArtist: string;
  year?: number;
  track?: number;
  disc?: number;
  bitrate?: number;
  format: string;
  fileSize: number;
}

export function parseFilenameMetadata(filename: string): { title: string; artist: string } {
  return { title: filename.replace(/\.[^/.]+$/, '').trim() || filename, artist: '' };
}

export async function compressCoverImage(fileOrBlob: Blob): Promise<Blob> {
  const image = await createImageBitmap(fileOrBlob);
  try {
    const scale = Math.min(1, 500 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image processing is unavailable.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Cover conversion failed.')), 'image/jpeg', 0.82)
    );
  } finally {
    image.close();
  }
}

/** Reads audio headers without decoding or changing the original audio. */
export async function extractAudioMetadata(file: File, hash = true): Promise<ExtractedAudioMetadata> {
  if (file.size === 0 || file.size > 104_857_600) throw new Error('Audio files must be between 1 byte and 100 MB.');
  const { parseBlob } = await import('music-metadata');
  const { common, format, native } = await parseBlob(file, { duration: hash, skipCovers: !hash });
  if (hash && (!format.container || !Number.isFinite(format.duration) || (format.duration ?? 0) <= 0)) {
    throw new Error('No readable audio duration. The file may be truncated or unsupported.');
  }
  const pictures = common.picture ?? [];
  const picture = pictures.find((entry) => /front/i.test(entry.type ?? '')) ?? pictures[0];
  const tags = Object.values(native).flat();
  const values = (pattern: RegExp) => tags.filter(({ id }) => pattern.test(id)).flatMap(({ value }) =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : typeof value === 'string' ? [value] : []
  ).filter((value) => value.trim()).join(', ');
  const language = values(/^(TLAN|LANGUAGE|TXXX:(?:LANGUAGE|LANG|LANGUAGE_CODE)|.*:LANGUAGE)$/i) || common.language || '';
  const mood = values(/^(TMOO|MOOD|TXXX:(?:MOOD|MOODS)|.*:MOOD)$/i) || common.mood || '';
  const artists = common.artists?.length ? common.artists : common.artist ? [common.artist] : [];
  return {
    fileHash: hash ? await computeFileSHA256(file) : '',
    durationSeconds: Math.max(hash ? 1 : 0, Math.round(format.duration ?? 0)),
    title: common.title || parseFilenameMetadata(file.name).title,
    artist: artists.join(', '),
    artists,
    album: common.album ?? '',
    albumArtist: common.albumArtist ?? '',
    genre: common.genres?.join(', ') ?? '',
    language: language.trim(),
    mood: mood.trim(),
    year: common.year,
    track: common.trackNumber,
    disc: common.discNumber,
    bitrate: format.bitrate,
    format: format.codec ?? format.container ?? '',
    fileSize: file.size,
    coverBlob: picture && picture.data.byteLength <= 5_242_880 && /^image\/(jpeg|png|webp)$/i.test(picture.format)
      ? new Blob([new Uint8Array(picture.data)], { type: picture.format })
      : null,
  };
}
