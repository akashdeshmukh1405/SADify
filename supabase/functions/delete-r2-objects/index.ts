import { DeleteObjectCommand } from 'npm:@aws-sdk/client-s3';
import {
  corsHeaders,
  createR2Client,
  getR2BucketName,
  jsonResponse,
  verifyCaller,
} from '../_shared/r2Client.ts';

interface DeleteR2ObjectsPayload {
  keys: string[];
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

  let payload: DeleteR2ObjectsPayload;
  try {
    payload = (await req.json()) as DeleteR2ObjectsPayload;
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload' }, 400);
  }

  if (!Array.isArray(payload.keys)) {
    return jsonResponse({ error: 'keys array is required' }, 400);
  }

  const sanitizedKeys = Array.from(
    new Set(
      payload.keys
        .map((k) => (typeof k === 'string' ? k.trim() : ''))
        .filter((k) => k.startsWith('audio/') || k.startsWith('covers/'))
    )
  );

  if (sanitizedKeys.length === 0) {
    return jsonResponse({ deleted: [] });
  }

  try {
    const r2 = createR2Client();
    const bucket = getR2BucketName();

    await Promise.all(
      sanitizedKeys.map((key) =>
        r2.send(
          new DeleteObjectCommand({
            Bucket: bucket,
            Key: key,
          })
        )
      )
    );

    return jsonResponse({ deleted: sanitizedKeys });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Failed to delete R2 objects' },
      500
    );
  }
});
