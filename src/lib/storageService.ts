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
  progressPct?: number;
  title: string;
  artist: string;
  album: string;
  language: string;
  genre: string;
  durationSeconds: number;
  fileHash: string;
  coverBlob: Blob | null;
  coverPreviewUrl: string | null;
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

function uploadFileWithXhrProgress(
  presignedUrl: string,
  file: File,
  contentType: string,
  onProgress?: (pct: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', presignedUrl, true);
    xhr.setRequestHeader('Content-Type', contentType);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        const pct = Math.min(100, Math.max(0, Math.round((event.loaded / event.total) * 100)));
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        resolve();
      } else {
        reject(new Error(`R2 audio upload failed with HTTP ${xhr.status}`));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network error while uploading audio to Cloudflare R2'));
    };

    xhr.send(file);
  });
}

async function cleanupOrphanedR2Keys(keys: string[]): Promise<void> {
  const filtered = keys.filter(Boolean);
  if (!isSupabaseConfigured || filtered.length === 0) return;

  try {
    await supabase.functions.invoke('delete-r2-objects', {
      body: { keys: filtered },
    });
  } catch (err) {
    console.warn('[SADify] Failed to clean up orphaned R2 objects:', err);
  }
}

/**
 * Uploads compressed cover + audio binary directly to Cloudflare R2 via presigned PUT URLs,
 * tracks upload progress (0-100%), inserts the verified record into `public.songs`,
 * and cleans up orphaned R2 objects if the database insert fails.
 */
export async function uploadTrackToR2(
  stagedItem: StagedUploadItem,
  uploaderUserId: string,
  onProgress?: (pct: number) => void
): Promise<StorageServiceUploadResult> {
  const audioContentType = resolveAudioContentType(stagedItem.file);
  const compressedCover = stagedItem.coverBlob
    ? await compressCoverImage(stagedItem.coverBlob)
    : null;

  if (!isSupabaseConfigured) {
    onProgress?.(50);
    const ext = stagedItem.file.name.split('.').pop()?.toLowerCase() || 'mp3';
    const previewSong: Song = {
      id: `song-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title: stagedItem.title.trim() || stagedItem.file.name,
      artist: stagedItem.artist.trim() || 'Unknown Artist',
      album: stagedItem.album.trim() || 'Single',
      language: stagedItem.language.trim() || 'Hindi',
      genre: stagedItem.genre.trim() || 'General',
      duration_seconds: stagedItem.durationSeconds,
      audio_r2_key: `audio/${stagedItem.fileHash.slice(0, 16)}.${ext}`,
      cover_r2_key: compressedCover ? `covers/${stagedItem.fileHash.slice(0, 16)}.jpg` : null,
      file_size_bytes: stagedItem.file.size,
      file_hash: stagedItem.fileHash,
      created_at: new Date().toISOString(),
      stream_url: URL.createObjectURL(stagedItem.file),
      cover_url: stagedItem.coverPreviewUrl ?? undefined,
    };
    onProgress?.(100);
    return { song: previewSong };
  }

  // 1. Request presigned PUT URLs from get-upload-url Edge Function
  const { data: urlData, error: urlError } = await supabase.functions.invoke('get-upload-url', {
    body: {
      fileName: stagedItem.file.name,
      contentType: audioContentType,
      fileSizeBytes: stagedItem.file.size,
      fileHash: stagedItem.fileHash,
      hasCover: Boolean(compressedCover),
    },
  });

  if (urlError) {
    throw new Error(urlError.message || 'Failed to obtain presigned upload URL.');
  }

  const parsedUrls = urlData as GetUploadUrlResponse | null;
  if (!parsedUrls || parsedUrls.error || !parsedUrls.audioUploadUrl || !parsedUrls.audioKey) {
    throw new Error(parsedUrls?.error || 'Invalid presigned upload URL response.');
  }

  const uploadedKeys: string[] = [];

  try {
    // 2. Upload compressed cover Blob directly to R2 if present
    if (compressedCover && parsedUrls.coverUploadUrl && parsedUrls.coverKey) {
      const coverRes = await fetch(parsedUrls.coverUploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': 'image/jpeg',
        },
        body: compressedCover,
      });
      if (!coverRes.ok) {
        throw new Error(`R2 cover upload failed with HTTP ${coverRes.status}`);
      }
      uploadedKeys.push(parsedUrls.coverKey);
    }

    // 3. Upload audio File via XMLHttpRequest PUT for live 0-100% progress
    onProgress?.(0);
    await uploadFileWithXhrProgress(
      parsedUrls.audioUploadUrl,
      stagedItem.file,
      audioContentType,
      onProgress
    );
    uploadedKeys.push(parsedUrls.audioKey);

    // 4. Insert verified metadata row into public.songs
    const { data: insertedRow, error: insertError } = await supabase
      .from('songs')
      .insert({
        title: stagedItem.title.trim() || stagedItem.file.name,
        artist: stagedItem.artist.trim() || 'Unknown Artist',
        album: stagedItem.album.trim() || 'Single',
        language: stagedItem.language.trim() || 'Hindi',
        genre: stagedItem.genre.trim() || 'General',
        duration_seconds: stagedItem.durationSeconds,
        audio_r2_key: parsedUrls.audioKey,
        cover_r2_key: parsedUrls.coverKey,
        file_size_bytes: stagedItem.file.size,
        file_hash: stagedItem.fileHash,
        uploaded_by: uploaderUserId,
      })
      .select('*')
      .single();

    if (insertError || !insertedRow) {
      throw new Error(insertError?.message || 'Failed to save song metadata in Supabase.');
    }

    return { song: insertedRow as Song };
  } catch (err) {
    // 5. Roll back any R2 objects uploaded before the failure
    await cleanupOrphanedR2Keys(uploadedKeys);
    throw err;
  }
}

export const uploadTrackToStorage = uploadTrackToR2;

/**
 * Purges deleted audio and cover objects from Cloudflare R2 via `delete-r2-objects`.
 */
export async function deleteTrackFromStorage(keys: {
  audioR2Key: string;
  coverR2Key: string | null;
}): Promise<void> {
  const objectKeys = [keys.audioR2Key, keys.coverR2Key].filter(
    (k): k is string => Boolean(k && k.trim())
  );

  if (!isSupabaseConfigured || objectKeys.length === 0) {
    return;
  }

  const { error } = await supabase.functions.invoke('delete-r2-objects', {
    body: { keys: objectKeys },
  });

  if (error) {
    throw new Error(error.message || 'Failed to delete objects from Cloudflare R2');
  }
}
