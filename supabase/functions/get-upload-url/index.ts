import { PutObjectCommand } from 'npm:@aws-sdk/client-s3';
import { getSignedUrl } from 'npm:@aws-sdk/s3-request-presigner';
import {
  corsHeaders,
  createR2Client,
  getR2BucketName,
  jsonResponse,
  verifyCaller,
} from '../_shared/r2Client.ts';

interface GetUploadUrlPayload {
  fileName: string;
  contentType: string;
  fileSizeBytes: number;
  fileHash: string;
  hasCover?: boolean;
}

const MAX_TRACK_SIZE_BYTES = 104_857_600; // 100 MB sanity cap
const PRESIGN_EXPIRY_SECONDS = 900; // 15 minutes

function sanitizeExtension(fileName: string): string {
  const raw = fileName.split('.').pop()?.toLowerCase() ?? 'mp3';
  const cleaned = raw.replace(/[^a-z0-9]/g, '');
  return cleaned || 'mp3';
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const auth = await verifyCaller(req, { requireAdmin: true });
  if (!auth.ok) {
    return auth.response;
  }

  let payload: GetUploadUrlPayload;
  try {
    payload = (await req.json()) as GetUploadUrlPayload;
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload' }, 400);
  }

  const fileName = payload.fileName?.trim() ?? '';
  const contentType = payload.contentType?.trim().toLowerCase() ?? '';
  const fileSizeBytes = Number(payload.fileSizeBytes ?? 0);
  const fileHash = payload.fileHash?.trim().toLowerCase() ?? '';
  const hasCover = Boolean(payload.hasCover);

  if (!fileName || !fileHash) {
    return jsonResponse({ error: 'fileName and fileHash are required' }, 400);
  }

  if (!contentType.startsWith('audio/')) {
    return jsonResponse({ error: 'Invalid contentType: audio/* required' }, 400);
  }

  if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0 || fileSizeBytes > MAX_TRACK_SIZE_BYTES) {
    return jsonResponse(
      { error: 'fileSizeBytes must be > 0 and <= 104,857,600 bytes (100 MB)' },
      400
    );
  }

  // 1. Check storage quota & song count limit via get_storage_stats()
  const { data: statsData, error: statsError } = await auth.ctx.callerClient.rpc('get_storage_stats');
  if (statsError) {
    return jsonResponse({ error: statsError.message }, 500);
  }

  const statsRow = Array.isArray(statsData) ? statsData[0] : statsData;
  if (statsRow) {
    const totalSongs = Number(statsRow.total_songs ?? 0);
    const totalBytes = Number(statsRow.total_bytes ?? 0);
    const maxSongsLimit = Number(statsRow.max_songs_limit ?? 5000);
    const maxStorageBytes = Number(statsRow.max_storage_bytes ?? 10522669875);

    if (totalSongs + 1 > maxSongsLimit) {
      return jsonResponse(
        { error: `Quota Exceeded: maximum catalogue limit of ${maxSongsLimit} songs reached` },
        400
      );
    }

    if (totalBytes + fileSizeBytes > maxStorageBytes) {
      return jsonResponse(
        { error: 'Quota Exceeded: uploading this track exceeds the 9.8 GB storage limit' },
        400
      );
    }
  }

  // 2. Check duplicate SHA-256 hash in public.songs
  const { data: existingSong, error: hashError } = await auth.ctx.adminClient
    .from('songs')
    .select('id, title')
    .eq('file_hash', fileHash)
    .maybeSingle();

  if (hashError) {
    return jsonResponse({ error: hashError.message }, 500);
  }

  if (existingSong) {
    return jsonResponse(
      {
        error: `Duplicate track: file already exists in catalogue as "${existingSong.title}"`,
      },
      409
    );
  }

  // 3. Generate deterministic/collision-free R2 keys and lock ContentType in presigned URLs
  try {
    const r2 = createR2Client();
    const bucket = getR2BucketName();
    const ext = sanitizeExtension(fileName);

    const audioKey = `audio/${crypto.randomUUID()}.${ext}`;
    const audioCommand = new PutObjectCommand({
      Bucket: bucket,
      Key: audioKey,
      ContentType: contentType,
    });
    const audioUploadUrl = await getSignedUrl(r2, audioCommand, {
      expiresIn: PRESIGN_EXPIRY_SECONDS,
    });

    let coverKey: string | null = null;
    let coverUploadUrl: string | null = null;

    if (hasCover) {
      coverKey = `covers/${crypto.randomUUID()}.jpg`;
      const coverCommand = new PutObjectCommand({
        Bucket: bucket,
        Key: coverKey,
        ContentType: 'image/jpeg',
      });
      coverUploadUrl = await getSignedUrl(r2, coverCommand, {
        expiresIn: PRESIGN_EXPIRY_SECONDS,
      });
    }

    return jsonResponse({
      audioUploadUrl,
      audioKey,
      coverUploadUrl,
      coverKey,
    });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Failed to generate presigned upload URL' },
      500
    );
  }
});
