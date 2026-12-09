import { classifySong } from './songClassification';
import type { Song } from '../types';
import { compressCoverImage } from './audioMetadata';
import { isSupabaseConfigured, supabase } from './supabase';

export type StagedUploadStatus =
  | 'Ready'
  | 'Duplicate Skipped'
  | 'Quota Exceeded'
  | 'Invalid File'
  | 'Uploading'
  | 'Saved'
  | 'Error';

export interface StagedUploadItem {
  id: string;
  file: File;
  status: StagedUploadStatus;
  reason?: string;
  title: string;
  artist: string;
  album: string;
  language: string;
  genre: string;
  durationSeconds: number;
  fileHash: string;
  coverBlob: Blob | null;
  coverPreviewUrl?: string | null;
  importMetadata?: Song['import_metadata'];
}

export class ImportUploadError extends Error {
  code?: string;
  status?: number;
  canRecoverOwn?: boolean;

  constructor(message: string, code?: string, status?: number, canRecoverOwn?: boolean) {
    super(message);
    this.code = code;
    this.status = status;
    this.canRecoverOwn = canRecoverOwn;
  }
}

export interface StorageServiceUploadResult {
  song: Song;
}

interface GetUploadUrlResponse {
  audioUploadUrl: string;
  audioKey: string;
  coverUploadUrl: string | null;
  coverKey: string | null;
  error?: string;
}

function resolveAudioContentType(file: File): string {
  const mime = file.type.trim().toLowerCase();
  if (mime.startsWith('audio/')) {
    return mime;
  }
  const ext = file.name.split('.').pop()?.toLowerCase() ?? 'mp3';
  switch (ext) {
    case 'm4a':
      return 'audio/mp4';
    case 'aac':
      return 'audio/aac';
    case 'ogg':
      return 'audio/ogg';
    case 'flac':
      return 'audio/flac';
    case 'wav':
      return 'audio/wav';
    default:
      return 'audio/mpeg';
  }
}

const R2_UPLOAD_TIMEOUT_MS = 14 * 60 * 1000;

export type UploadStage = 'Preparing' | 'Reserving upload' | 'Uploading artwork' | 'Uploading audio' | 'Saving metadata';
export type UploadProgress = { stage: UploadStage; uploadedBytes: number; totalBytes: number; sentBytes: number };

function uploadFileWithXhrProgress(
  presignedUrl: string,
  file: Blob,
  contentType: string,
  label: 'audio' | 'artwork',
  onBytes: (loaded: number, sent: number) => void,
  signal?: AbortSignal
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let reported = 0;
    const cancel = () => xhr.abort();
    const abortError = () => new DOMException('Upload cancelled', 'AbortError');
    if (signal?.aborted) { reject(abortError()); return; }
    xhr.onloadend = () => signal?.removeEventListener('abort', cancel);
    xhr.onabort = () => reject(abortError());
    xhr.ontimeout = () => reject(new ImportUploadError('Network timeout while uploading ' + label, 'TRANSPORT_TIMEOUT'));
    xhr.onerror = () => reject(new ImportUploadError('Browser received no HTTP response while uploading ' + label, 'TRANSPORT_ERROR'));
    xhr.upload.onprogress = ({ loaded }) => {
      const next = Math.min(file.size, loaded);
      if (next > reported) {
        onBytes(next, next - reported);
        reported = next;
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onBytes(file.size, file.size - reported);
        resolve();
      } else if (xhr.status === 412) {
        // This resumable reservation already has the object.
        onBytes(file.size, 0);
        resolve();
      } else {
        const body = (xhr.responseText ?? '').slice(0, 4096);
        const code = body.match(/<Code>([A-Za-z][A-Za-z0-9_.-]{0,70})<\/Code>/)?.[1];
        const message = body.match(/<Message>([^<]{1,500})<\/Message>/)?.[1];
        reject(new ImportUploadError('R2 ' + label + ' upload failed with HTTP ' + xhr.status +
          (code ? ' (' + code + ')' : '') + (message ? '. ' + message : ''), code, xhr.status));
      }
    };
    xhr.open('PUT', presignedUrl, true);
    xhr.timeout = R2_UPLOAD_TIMEOUT_MS;
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.setRequestHeader('If-None-Match', '*');
    signal?.addEventListener('abort', cancel, { once: true });
    try { xhr.send(file); } catch (error) {
      signal?.removeEventListener('abort', cancel);
      reject(error);
    }
  });
}

async function cleanupOrphanedR2Keys(keys: string[]): Promise<void> {
  const filtered = keys.filter(Boolean);
  if (!isSupabaseConfigured || filtered.length === 0) return;

  try {
    const { error } = await supabase.functions.invoke('delete-r2-objects', {
      body: { keys: filtered },
    });
    if (error) console.warn('[SADify] Immediate R2 cleanup failed; the reservation remains available for cleanup.');
  } catch {
    console.warn('[SADify] Immediate R2 cleanup failed; the reservation remains available for cleanup.');
  }
}

/**
 * Uploads compressed cover + audio binary directly to Cloudflare R2 via presigned PUT URLs,
 * reports transferred media bytes and save stages, inserts the verified record into `public.songs`,
 * and cleans up orphaned R2 objects if the database insert fails.
 */
export async function uploadTrackToR2(
  stagedItem: StagedUploadItem,
  uploaderUserId: string,
  onProgress?: (progress: UploadProgress) => void,
  signal?: AbortSignal,
  onReserved?: (audioKey: string) => void,
  options?: { replaceOwnPending?: boolean }
): Promise<StorageServiceUploadResult> {
  const audioContentType = resolveAudioContentType(stagedItem.file);
  signal?.throwIfAborted();
  const classification = classifySong(stagedItem, { language: stagedItem.language, mood: stagedItem.importMetadata?.mood });
  const importMetadata = {
    ...(stagedItem.importMetadata ?? { artists: stagedItem.artist ? [stagedItem.artist] : [], albumArtist: '', format: '' }),
    mood: classification.mood,
  };
  const compressedCover = stagedItem.coverBlob && stagedItem.coverBlob.type !== 'image/jpeg'
    ? await compressCoverImage(stagedItem.coverBlob) : stagedItem.coverBlob;

  const totalBytes = stagedItem.file.size + (compressedCover?.size ?? 0);
  const report = (stage: UploadStage, uploadedBytes: number, sentBytes = 0) =>
    onProgress?.({ stage, uploadedBytes, totalBytes, sentBytes });
  report('Preparing', 0);

  if (!isSupabaseConfigured) {
    const ext = stagedItem.file.name.split('.').pop()?.toLowerCase() || 'mp3';
    const previewSong: Song = {
      id: `song-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title: stagedItem.title.trim() || stagedItem.file.name,
      artist: stagedItem.artist.trim(),
      album: stagedItem.album.trim(),
      language: classification.language,
      genre: stagedItem.genre.trim(),
      import_metadata: importMetadata,
      duration_seconds: stagedItem.durationSeconds,
      audio_r2_key: `audio/${stagedItem.fileHash.slice(0, 16)}.${ext}`,
      cover_r2_key: compressedCover ? `covers/${stagedItem.fileHash.slice(0, 16)}.jpg` : null,
      file_size_bytes: stagedItem.file.size,
      cover_size_bytes: compressedCover?.size ?? 0,
      file_hash: stagedItem.fileHash,
      created_at: new Date().toISOString(),
      stream_url: URL.createObjectURL(stagedItem.file),
      cover_url: stagedItem.coverPreviewUrl ?? undefined,
    };
    return { song: previewSong };
  }

  // 1. Request presigned PUT URLs from get-upload-url Edge Function
  report('Reserving upload', 0);
  const { data: urlData, error: urlError } = await supabase.functions.invoke('get-upload-url', {
    body: {
      attemptId: stagedItem.id,
      fileName: stagedItem.file.name,
      contentType: audioContentType,
      fileSizeBytes: stagedItem.file.size,
      coverSizeBytes: compressedCover?.size ?? 0,
      fileHash: stagedItem.fileHash,
      hasCover: Boolean(compressedCover),
      ...(options?.replaceOwnPending ? { replaceOwnPending: true } : {}),
    },
  });

  if (urlError) {
    const detail = await urlError.context?.json?.().catch(() => null);
    throw new ImportUploadError(
      detail?.error ?? 'Unable to obtain upload URL',
      detail?.code,
      urlError.context?.status,
      Boolean(detail?.canRecoverOwn)
    );
  }

  const parsedUrls = urlData as GetUploadUrlResponse | null;
  if (!parsedUrls || parsedUrls.error || !parsedUrls.audioUploadUrl || !parsedUrls.audioKey) {
    throw new Error(parsedUrls?.error || 'Invalid presigned upload URL response.');
  }

  onReserved?.(parsedUrls.audioKey);
  const uploadedKeys = [parsedUrls.audioKey, parsedUrls.coverKey].filter((key): key is string => Boolean(key));
  let savingMetadata = false;

  try {
    signal?.throwIfAborted();
    const coverBytes = compressedCover?.size ?? 0;
    if (compressedCover) {
      report('Uploading artwork', 0);
      if (!parsedUrls.coverUploadUrl || !parsedUrls.coverKey) throw new Error('Reservation response did not include an artwork upload URL.');
      await uploadFileWithXhrProgress(parsedUrls.coverUploadUrl, compressedCover, 'image/jpeg', 'artwork',
        (loaded, sent) => report('Uploading artwork', loaded, sent), signal);
    }

    report('Uploading audio', coverBytes);
    await uploadFileWithXhrProgress(parsedUrls.audioUploadUrl, stagedItem.file, audioContentType, 'audio',
      (loaded, sent) => report('Uploading audio', coverBytes + loaded, sent), signal);
    signal?.throwIfAborted();
    report('Saving metadata', totalBytes);

    // 4. Insert verified metadata row into public.songs (accounting for cover_size_bytes)
    const baseRowPayload = {
      title: stagedItem.title.trim() || stagedItem.file.name,
      artist: stagedItem.artist.trim(),
      album: stagedItem.album.trim(),
      language: classification.language,
      genre: stagedItem.genre.trim(),
      duration_seconds: stagedItem.durationSeconds,
      audio_r2_key: parsedUrls.audioKey,
      cover_r2_key: parsedUrls.coverKey,
      file_size_bytes: stagedItem.file.size,
      file_hash: stagedItem.fileHash,
      uploaded_by: uploaderUserId,
    };

    savingMetadata = true;
    const { data: insertedRow, error: insertError } = await supabase
      .from('songs')
      .insert({
        ...baseRowPayload,
        cover_size_bytes: compressedCover?.size ?? 0,
        import_metadata: {
          ...importMetadata,
          artists: stagedItem.artist === importMetadata.artists.join(', ')
            ? importMetadata.artists : stagedItem.artist.split(',').map((name) => name.trim()).filter(Boolean),
        },
      })
      .select('*')
      .single();

    if (insertError || !insertedRow) {
      throw new ImportUploadError(insertError?.message || 'Failed to save song metadata', insertError?.code, ['40P01', '40001'].includes(insertError?.code ?? '') || !insertError?.code ? 503 : 400);
    }

    return { song: insertedRow as Song };
  } catch (err) {
    // 5. Roll back any R2 objects uploaded before the failure
    // A lost insert response can still mean the row committed. Resolve that before deleting.
    if (savingMetadata) {
      try {
        const { data, error } = await supabase.from('songs').select('*').eq('audio_r2_key', parsedUrls.audioKey).maybeSingle();
        if (data) return { song: data as Song };
        if (error) throw new ImportUploadError('Could not confirm whether the catalogue saved this song. Retry to reconcile.', 'SAVE_UNCONFIRMED', 503);
      } catch {
        throw new ImportUploadError('Could not confirm whether the catalogue saved this song. Retry to reconcile.', 'SAVE_UNCONFIRMED', 503);
      }
    }
    await cleanupOrphanedR2Keys(uploadedKeys);
    throw err;
  }
}

export const uploadTrackToStorage = uploadTrackToR2;

/**
 * Compresses and uploads a custom shared playlist cover image to R2 via get-upload-url.
 */
export async function uploadSharedPlaylistCover(coverBlob: Blob): Promise<{ coverKey: string; coverSizeBytes: number }> {
  const compressed = coverBlob.type === 'image/jpeg' ? coverBlob : await compressCoverImage(coverBlob);
  if (!isSupabaseConfigured) {
    return { coverKey: 'covers/' + crypto.randomUUID() + '.jpg', coverSizeBytes: compressed.size };
  }
  const { data, error } = await supabase.functions.invoke('get-upload-url', {
    body: { action: 'get_shared_cover_upload_url', coverSizeBytes: compressed.size },
  });
  if (error || !data?.coverKey || !data?.coverUploadUrl) {
    const detail = await error?.context?.json?.().catch(() => null);
    throw new ImportUploadError(detail?.error ?? 'Unable to prepare shared playlist cover upload.', detail?.code, error?.context?.status);
  }
  await uploadFileWithXhrProgress(data.coverUploadUrl as string, compressed, 'image/jpeg', 'artwork', () => undefined);
  return { coverKey: data.coverKey as string, coverSizeBytes: compressed.size };
}

/** Requests claim-based cleanup. Protected keys skipped by the function are retained. */
export async function deleteCatalogueMedia(objectKeys: string[]): Promise<void> {
  if (!isSupabaseConfigured || !objectKeys.length) return;
  const { data, error } = await supabase.functions.invoke('delete-r2-objects', {
    body: { action: 'delete_keys', keys: objectKeys },
  });
  if (error || !Array.isArray(data?.deleted)) throw new Error('Media cleanup could not be confirmed.');
}
