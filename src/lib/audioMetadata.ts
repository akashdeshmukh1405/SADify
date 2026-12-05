import { computeFileSHA256 } from './audioHash';

export interface ExtractedAudioMetadata {
  fileHash: string;
  durationSeconds: number;
  title: string;
  artist: string;
  album: string;
  language: string;
  genre: string;
  coverBlob: Blob | null;
}

interface ParsedId3Tags {
  title?: string;
  artist?: string;
  album?: string;
  genre?: string;
  coverBlob?: Blob;
}

const ID3_GENRES = [
  'Blues', 'Classic Rock', 'Country', 'Dance', 'Disco', 'Funk', 'Grunge', 'Hip-Hop',
  'Jazz', 'Metal', 'New Age', 'Oldies', 'Other', 'Pop', 'R&B', 'Rap', 'Reggae',
  'Rock', 'Techno', 'Industrial', 'Alternative', 'Ska', 'Death Metal', 'Pranks',
  'Soundtrack', 'Euro-Techno', 'Ambient', 'Trip-Hop', 'Vocal', 'Jazz+Funk', 'Fusion',
  'Trance', 'Classical', 'Instrumental', 'Acid', 'House', 'Game', 'Sound Clip',
  'Gospel', 'Noise', 'AlternRock', 'Bass', 'Soul', 'Punk', 'Space', 'Meditative',
  'Instrumental Pop', 'Instrumental Rock', 'Ethnic', 'Gothic', 'Darkwave',
  'Techno-Industrial', 'Electronic', 'Pop-Folk', 'Eurodance', 'Dream', 'Southern Rock',
  'Comedy', 'Cult', 'Gangsta', 'Top 40', 'Christian Rap', 'Pop/Funk', 'Jungle',
  'Native American', 'Cabaret', 'New Wave', 'Psychadelic', 'Rave', 'Showtunes',
  'Trailer', 'Lo-Fi', 'Tribal', 'Acid Punk', 'Acid Jazz', 'Polka', 'Retro',
  'Musical', 'Rock & Roll', 'Hard Rock',
];

function stripNulls(value: string): string {
  return value.replace(/\0/g, '').trim();
}

function decodeId3Text(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  const encoding = bytes[0];
  const payload = bytes.subarray(1);

  try {
    if (encoding === 0) {
      return stripNulls(new TextDecoder('iso-8859-1').decode(payload));
    }
    if (encoding === 1) {
      return stripNulls(new TextDecoder('utf-16').decode(payload));
    }
    if (encoding === 2) {
      return stripNulls(new TextDecoder('utf-16be').decode(payload));
    }
    return stripNulls(new TextDecoder('utf-8').decode(payload));
  } catch {
    return stripNulls(new TextDecoder('utf-8', { fatal: false }).decode(payload));
  }
}

function normalizeId3Genre(raw: string): string {
  const match = raw.match(/^\((\d+)\)(.*)$/);
  if (!match) return raw;
  const trailing = match[2].trim();
  if (trailing) return trailing;
  const idx = Number(match[1]);
  return ID3_GENRES[idx] ?? raw;
}

function parseApicFrame(bytes: Uint8Array): Blob | undefined {
  if (bytes.length < 4) return undefined;
  const encoding = bytes[0];
  let cursor = 1;

  // Read null-terminated MIME type (ASCII/Latin-1)
  let mimeEnd = cursor;
  while (mimeEnd < bytes.length && bytes[mimeEnd] !== 0) {
    mimeEnd += 1;
  }
  const mime = new TextDecoder('ascii').decode(bytes.subarray(cursor, mimeEnd)) || 'image/jpeg';
  cursor = mimeEnd + 1;

  if (cursor >= bytes.length) return undefined;
  // Skip 1-byte picture type
  cursor += 1;

  // Skip null-terminated description
  if (encoding === 1 || encoding === 2) {
    while (cursor + 1 < bytes.length && !(bytes[cursor] === 0 && bytes[cursor + 1] === 0)) {
      cursor += 2;
    }
    cursor += 2;
  } else {
    while (cursor < bytes.length && bytes[cursor] !== 0) {
      cursor += 1;
    }
    cursor += 1;
  }

  if (cursor >= bytes.length) return undefined;
  const imageBytes = bytes.slice(cursor);
  if (imageBytes.byteLength === 0) return undefined;

  return new Blob([imageBytes], { type: mime.includes('/') ? mime : 'image/jpeg' });
}

function readSynchsafeInt(view: DataView, offset: number): number {
  return (
    ((view.getUint8(offset) & 0x7f) << 21) |
    ((view.getUint8(offset + 1) & 0x7f) << 14) |
    ((view.getUint8(offset + 2) & 0x7f) << 7) |
    (view.getUint8(offset + 3) & 0x7f)
  );
}

async function parseId3v2Tags(file: File): Promise<ParsedId3Tags> {
  try {
    const headerSlice = await file.slice(0, 10).arrayBuffer();
    if (headerSlice.byteLength < 10) return {};

    const headerView = new DataView(headerSlice);
    const isId3 =
      headerView.getUint8(0) === 0x49 && // 'I'
      headerView.getUint8(1) === 0x44 && // 'D'
      headerView.getUint8(2) === 0x33; // '3'

    if (!isId3) return {};

    const majorVersion = headerView.getUint8(3);
    if (majorVersion < 3 || majorVersion > 4) return {};

    const flags = headerView.getUint8(5);
    const tagSize = readSynchsafeInt(headerView, 6);
    const maxBytesToRead = Math.min(tagSize + 10, 2 * 1024 * 1024); // Cap at 2 MB header scan

    const fullBuffer = await file.slice(0, maxBytesToRead).arrayBuffer();
    const bytes = new Uint8Array(fullBuffer);
    const view = new DataView(fullBuffer);

    let offset = 10;
    // Skip extended header if present
    if ((flags & 0x40) !== 0 && offset + 4 <= bytes.length) {
      const extSize =
        majorVersion === 4 ? readSynchsafeInt(view, offset) : view.getUint32(offset);
      offset += majorVersion === 4 ? extSize : extSize + 4;
    }

    const parsed: ParsedId3Tags = {};

    while (offset + 10 <= bytes.length) {
      const frameId = String.fromCharCode(
        bytes[offset],
        bytes[offset + 1],
        bytes[offset + 2],
        bytes[offset + 3]
      );

      if (bytes[offset] === 0 || !/^[A-Z0-9]{4}$/.test(frameId)) {
        break;
      }

      const frameSize =
        majorVersion === 4 ? readSynchsafeInt(view, offset + 4) : view.getUint32(offset + 4);
      const dataStart = offset + 10;
      const dataEnd = dataStart + frameSize;

      if (frameSize <= 0 || dataEnd > bytes.length) {
        break;
      }

      const payload = bytes.subarray(dataStart, dataEnd);
      if (frameId === 'TIT2') {
        parsed.title = decodeId3Text(payload);
      } else if (frameId === 'TPE1') {
        parsed.artist = decodeId3Text(payload);
      } else if (frameId === 'TALB') {
        parsed.album = decodeId3Text(payload);
      } else if (frameId === 'TCON') {
        parsed.genre = normalizeId3Genre(decodeId3Text(payload));
      } else if (frameId === 'APIC' && !parsed.coverBlob) {
        parsed.coverBlob = parseApicFrame(payload);
      }

      offset = dataEnd;
    }

    return parsed;
  } catch {
    return {};
  }
}

export function parseFilenameMetadata(filename: string): { title: string; artist: string } {
  const withoutExt = filename.replace(/\.[^/.]+$/, '').trim();
  const normalized = withoutExt.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

  const dashSplit = normalized.split(/\s+-\s+/);
  if (dashSplit.length >= 2) {
    const artist = dashSplit[0].trim();
    const title = dashSplit.slice(1).join(' - ').trim();
    if (artist && title) {
      return { artist, title };
    }
  }

  return {
    artist: 'Unknown Artist',
    title: normalized || 'Untitled Track',
  };
}

export async function extractDurationSeconds(file: File): Promise<number> {
  if (typeof Audio === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
    return 0;
  }

  const objectUrl = URL.createObjectURL(file);
  const audio = new Audio();
  audio.preload = 'metadata';

  try {
    const duration = await new Promise<number>((resolve) => {
      let settled = false;
      const finish = (val: number) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeoutId);
        audio.onloadedmetadata = null;
        audio.onerror = null;
        resolve(val);
      };

      const timeoutId = window.setTimeout(() => finish(0), 6000);

      audio.onloadedmetadata = () => {
        const secs = Number.isFinite(audio.duration) ? Math.round(audio.duration) : 0;
        finish(Math.max(0, secs));
      };

      audio.onerror = () => finish(0);
      audio.src = objectUrl;
      audio.load();
    });

    return duration;
  } finally {
    audio.removeAttribute('src');
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Resizes and compresses an album cover Blob/File to max 500x500px JPEG (quality 0.82)
 * using an offscreen HTML5 canvas to keep cover images under ~60 KB.
 */
export async function compressCoverImage(fileOrBlob: Blob): Promise<Blob> {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
    return fileOrBlob;
  }

  const objectUrl = URL.createObjectURL(fileOrBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Failed to decode cover image'));
      image.src = objectUrl;
    });

    const maxDim = 500;
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) return fileOrBlob;

    ctx.drawImage(img, 0, 0, width, height);

    const compressed = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.82);
    });

    return compressed ?? fileOrBlob;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function extractAudioMetadata(file: File): Promise<ExtractedAudioMetadata> {
  const [fileHash, durationSeconds, id3Tags] = await Promise.all([
    computeFileSHA256(file),
    extractDurationSeconds(file),
    parseId3v2Tags(file),
  ]);

  const fallback = parseFilenameMetadata(file.name);

  let compressedCover: Blob | null = null;
  if (id3Tags.coverBlob) {
    try {
      compressedCover = await compressCoverImage(id3Tags.coverBlob);
    } catch {
      compressedCover = id3Tags.coverBlob;
    }
  }

  return {
    fileHash,
    durationSeconds,
    title: id3Tags.title || fallback.title,
    artist: id3Tags.artist || fallback.artist,
    album: id3Tags.album || 'Single',
    language: 'Hindi',
    genre: id3Tags.genre || 'General',
    coverBlob: compressedCover,
  };
}
