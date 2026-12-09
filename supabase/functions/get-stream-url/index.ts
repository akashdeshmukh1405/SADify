import { GetObjectCommand } from 'npm:@aws-sdk/client-s3';
import { getSignedUrl } from 'npm:@aws-sdk/s3-request-presigner';
import {
  corsHeaders,
  createR2Client,
  getR2BucketName,
  jsonResponse,
  verifyCaller,
} from '../_shared/r2Client.ts';

interface GetStreamUrlPayload {
  audioKey?: string;
  coverKey?: string | null;
  coverKeys?: string[];
}

const AUDIO_EXPIRY_SECONDS = 7200; // 2 hours (supports HTTP Range requests on R2)
const COVER_EXPIRY_SECONDS = 21600; // 6 hours

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const auth = await verifyCaller(req, { requireAdmin: false });
  if (!auth.ok) {
    return auth.response;
  }

  let payload: GetStreamUrlPayload;
  try {
    payload = (await req.json()) as GetStreamUrlPayload;
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload' }, 400);
  }

  if (!payload || typeof payload !== 'object') return jsonResponse({ error: 'Invalid JSON payload' }, 400);
  const audioKey = typeof payload.audioKey === 'string' ? payload.audioKey.trim() : '';
  const coverKey = typeof payload.coverKey === 'string' ? payload.coverKey.trim() : '';
  const batch = Array.isArray(payload.coverKeys);
  if (batch && payload.coverKeys!.length > 100) return jsonResponse({ error: 'At most 100 cover keys are allowed' }, 400);
  const coverKeys = batch
    ? [...new Set(payload.coverKeys!.map((key) => typeof key === 'string' ? key.trim() : ''))]
    : coverKey ? [coverKey] : [];
  if (!audioKey && !coverKeys.length && !batch) return jsonResponse({ error: 'A media key is required' }, 400);
  if (audioKey.length > 1024 || coverKeys.some((key) => !key || key.length > 1024)) {
    return jsonResponse({ error: 'Invalid media key' }, 400);
  }

  try {
    // Use the caller's RLS policies for both catalogue and private playlist covers.
    const caller = auth.ctx.callerClient;
    const [audio, songCovers, playlistCovers, sharedCovers] = await Promise.all([
      audioKey ? caller.from('songs').select('audio_r2_key').eq('audio_r2_key', audioKey).maybeSingle() : null,
      coverKeys.length ? caller.from('songs').select('cover_r2_key').in('cover_r2_key', coverKeys) : null,
      coverKeys.length ? caller.from('playlists').select('cover_r2_key').in('cover_r2_key', coverKeys) : null,
      coverKeys.length ? caller.from('shared_playlists').select('cover_r2_key').in('cover_r2_key', coverKeys) : null,
    ]);
    if (audio?.error || songCovers?.error || playlistCovers?.error || sharedCovers?.error) {
      return jsonResponse({ error: 'Media authorization lookup failed' }, 503);
    }
    const allowedCovers = new Set([
      ...(songCovers?.data ?? []),
      ...(playlistCovers?.data ?? []).filter((row) => row.cover_r2_key?.startsWith('covers/')),
      ...(sharedCovers?.data ?? []).filter((row) => row.cover_r2_key?.startsWith('covers/')),
    ].map((row) => row.cover_r2_key));
    if ((audioKey && !audio?.data) || (!batch && coverKey && !allowedCovers.has(coverKey))) {
      return jsonResponse({ error: 'Media not found' }, 404);
    }

    const r2 = createR2Client();
    const bucket = getR2BucketName();
    const sign = (key: string, expiresIn: number) => getSignedUrl(r2, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn });
    const streamUrl = audioKey ? await sign(audioKey, AUDIO_EXPIRY_SECONDS) : null;
    if (batch) {
      const entries = await Promise.all(coverKeys.filter((key) => allowedCovers.has(key)).map(async (key) =>
        [key, await sign(key, COVER_EXPIRY_SECONDS)] as const
      ));
      const coverUrls = Object.fromEntries(entries);
      return jsonResponse(audioKey ? { streamUrl, coverUrls } : { coverUrls });
    }
    const coverUrl = coverKey ? await sign(coverKey, COVER_EXPIRY_SECONDS) : null;
    return jsonResponse({ streamUrl, coverUrl });
  } catch {
    return jsonResponse({ error: 'Failed to generate presigned stream URL' }, 500);
  }
});
