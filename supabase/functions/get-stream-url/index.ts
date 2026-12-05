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

  try {
    const r2 = createR2Client();
    const bucket = getR2BucketName();

    // Batch cover URL request
    if (Array.isArray(payload.coverKeys)) {
      const uniqueKeys = Array.from(
        new Set(payload.coverKeys.map((k) => k?.trim()).filter((k): k is string => Boolean(k)))
      ).slice(0, 100);

      const coverUrls: Record<string, string> = {};
      await Promise.all(
        uniqueKeys.map(async (key) => {
          const cmd = new GetObjectCommand({ Bucket: bucket, Key: key });
          coverUrls[key] = await getSignedUrl(r2, cmd, { expiresIn: COVER_EXPIRY_SECONDS });
        })
      );

      if (!payload.audioKey) {
        return jsonResponse({ coverUrls });
      }

      const audioCmd = new GetObjectCommand({
        Bucket: bucket,
        Key: payload.audioKey.trim(),
      });
      const streamUrl = await getSignedUrl(r2, audioCmd, { expiresIn: AUDIO_EXPIRY_SECONDS });

      return jsonResponse({ streamUrl, coverUrls });
    }

    const audioKey = payload.audioKey?.trim();
    const coverKey = payload.coverKey?.trim() || null;

    if (!audioKey && !coverKey) {
      return jsonResponse({ error: 'audioKey, coverKey, or coverKeys is required' }, 400);
    }

    const streamUrl = audioKey
      ? await getSignedUrl(
          r2,
          new GetObjectCommand({ Bucket: bucket, Key: audioKey }),
          { expiresIn: AUDIO_EXPIRY_SECONDS }
        )
      : null;

    const coverUrl = coverKey
      ? await getSignedUrl(
          r2,
          new GetObjectCommand({ Bucket: bucket, Key: coverKey }),
          { expiresIn: COVER_EXPIRY_SECONDS }
        )
      : null;

    return jsonResponse({ streamUrl, coverUrl });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Failed to generate presigned stream URL' },
      500
    );
  }
});
