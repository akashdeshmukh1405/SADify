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
  attemptId?: string;
  action?: 'get_import_capacity';
  fileName: string;
  contentType: string;
  fileSizeBytes: number;
  coverSizeBytes?: number;
  fileHash: string;
  hasCover?: boolean;
}

const MAX_TRACK_SIZE_BYTES = 104_857_600; // 100 MB sanity cap
const MAX_COVER_SIZE_BYTES = 5_242_880; // 5 MB cover safety cap
const PRESIGN_EXPIRY_SECONDS = 900; // 15 minutes

function sanitizeExtension(fileName: string): string {
  const raw = fileName.split('.').pop()?.toLowerCase() ?? 'mp3';
  const cleaned = raw.replace(/[^a-z0-9]/g, '');
  return cleaned.slice(0, 12) || 'mp3';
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

  if (!payload || typeof payload !== 'object') return jsonResponse({ error: 'Invalid JSON payload' }, 400);
  if (payload.action === 'get_import_capacity') {
    const { data, error } = await auth.ctx.adminClient.rpc('get_sadify_import_capacity', { p_user: auth.ctx.userId });
    const row = Array.isArray(data) ? data[0] : data;
    return error || !row ? jsonResponse({ error: 'Import capacity unavailable' }, 503) : jsonResponse(row);
  }
  const fileName = typeof payload.fileName === 'string' ? payload.fileName.trim() : '';
  const contentType = typeof payload.contentType === 'string' ? payload.contentType.trim().toLowerCase() : '';
  const fileSizeBytes = Number(payload.fileSizeBytes ?? 0);
  const hasCover = Boolean(payload.hasCover);
  const coverSizeBytes = hasCover
    ? Number(payload.coverSizeBytes ?? 0)
    : 0;
  const fileHash = typeof payload.fileHash === 'string' ? payload.fileHash.trim().toLowerCase() : '';

  if (!fileName || !/^[a-f0-9]{64}$/.test(fileHash)) {
    return jsonResponse({ error: 'fileName and fileHash are required' }, 400);
  }

  if (!contentType.startsWith('audio/')) {
    return jsonResponse({ error: 'Invalid contentType: audio/* required' }, 400);
  }

  if (!Number.isSafeInteger(fileSizeBytes) || fileSizeBytes <= 0 || fileSizeBytes > MAX_TRACK_SIZE_BYTES) {
    return jsonResponse(
      { error: 'fileSizeBytes must be > 0 and <= 104,857,600 bytes (100 MB)' },
      400
    );
  }

  if (hasCover && (!Number.isSafeInteger(coverSizeBytes) || coverSizeBytes < 1 || coverSizeBytes > MAX_COVER_SIZE_BYTES)) {
    return jsonResponse({ error: 'Invalid cover size' }, 400);
  }
  const audioCandidate = 'audio/' + crypto.randomUUID() + '.' + sanitizeExtension(fileName);
  const coverCandidate = hasCover ? 'covers/' + crypto.randomUUID() + '.jpg' : null;
  const { data, error } = await auth.ctx.adminClient.rpc('reserve_sadify_import', {
    p_user: auth.ctx.userId, p_attempt: payload.attemptId ?? crypto.randomUUID(), p_hash: fileHash, p_audio: audioCandidate, p_cover: coverCandidate,
    p_audio_bytes: fileSizeBytes, p_cover_bytes: coverSizeBytes,
  });
  const reservation = Array.isArray(data) ? data[0] : data;
  if (error || !reservation) {
    if (error?.code === '23505') return jsonResponse({ error: 'Identical file is already in the catalogue', code: 'DUPLICATE' }, 409);
    if (error?.code === '55P03') return jsonResponse({ error: 'This file already has a pending upload', code: 'RESERVED' }, 409);
    if (error?.code === '23514') return jsonResponse({ error: 'Catalogue or storage quota exceeded', code: 'QUOTA' }, 409);
    return jsonResponse({ error: 'Unable to reserve upload quota' }, 503);
  }

  try {
    const r2 = createR2Client();
    const bucket = getR2BucketName();
    const { audio_key: audioKey, cover_key: coverKey } = reservation;
    const expiresIn = Math.min(PRESIGN_EXPIRY_SECONDS, Math.floor((Date.parse(reservation.expires_at) - Date.now()) / 1000) - 300);
    if (expiresIn < 1) return jsonResponse({ error: 'Upload reservation is expiring' }, 409);
    const sign = (key: string, content: string, length: number) => getSignedUrl(r2,
      new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: content, ContentLength: length, IfNoneMatch: '*' }),
      { expiresIn, signableHeaders: new Set(['content-type', 'content-length', 'if-none-match']) }
    );
    const [audioUploadUrl, coverUploadUrl] = await Promise.all([
      sign(audioKey, contentType, fileSizeBytes),
      coverKey ? sign(coverKey, 'image/jpeg', coverSizeBytes) : null,
    ]);
    return jsonResponse({ audioUploadUrl, audioKey, coverUploadUrl, coverKey });
  } catch {
    return jsonResponse({ error: 'Failed to generate presigned upload URL' }, 500);
  }
});
