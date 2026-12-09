import { DeleteObjectCommand, ListObjectsV2Command } from 'npm:@aws-sdk/client-s3';
import {
  corsHeaders,
  createR2Client,
  getR2BucketName,
  jsonResponse,
  verifyCaller,
} from '../_shared/r2Client.ts';

interface DeleteR2ObjectsPayload {
  action?: 'delete_keys' | 'cleanup_orphans';
  keys?: string[];
  minAgeMinutes?: number;
}

const DELETE_BATCH_SIZE = 25;
const encoder = new TextEncoder();

function isMediaKey(key: unknown): key is string {
  return typeof key === 'string' && /^(?:audio|covers)\/.+$/.test(key) &&
    encoder.encode(key).length <= 1024;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const auth = await verifyCaller(req, { requireAdmin: true });
  if (!auth.ok) return auth.response;

  let payload: DeleteR2ObjectsPayload;
  try {
    payload = (await req.json()) as DeleteR2ObjectsPayload;
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload' }, 400);
  }
  if (!payload || typeof payload !== 'object' || (payload.action !== undefined &&
      payload.action !== 'delete_keys' && payload.action !== 'cleanup_orphans')) {
    return jsonResponse({ error: 'Invalid action' }, 400);
  }

  const sweep = payload.action === 'cleanup_orphans';
  const requested = payload.keys;
  if (!sweep && (!Array.isArray(requested) || requested.length > 100)) {
    return jsonResponse({ error: 'A keys array with at most 100 entries is required' }, 400);
  }
  const keys = [...new Set((Array.isArray(requested) ? requested : []).filter(isMediaKey))];
  if (!sweep && !keys.length) return jsonResponse({ deleted: [] });

  const db = auth.ctx.adminClient;
  const deleted = new Set<string>();
  const seenSizes = new Map<string, number>();
  let reclaimedBytes = 0;

  try {
    const r2 = createR2Client();
    const bucket = getR2BucketName();

    async function remove(input: string[] | null, observed = false): Promise<number> {
      const { data, error } = await db.rpc('claim_sadify_r2_deletions', {
        p_keys: input,
        p_observed: observed,
      });
      if (error || !Array.isArray(data)) throw new Error('Deletion claims unavailable');
      const claimed = data.map((row: { object_key: string }) => row.object_key);
      for (let offset = 0; offset < claimed.length; offset += DELETE_BATCH_SIZE) {
        const batch = claimed.slice(offset, offset + DELETE_BATCH_SIZE);
        const results = await Promise.allSettled(batch.map((key) =>
          r2.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
        ));
        if (results.some((result) => result.status === 'rejected')) throw new Error('R2 deletion failed');
        const { error: completeError } = await db.rpc('complete_sadify_r2_deletions', { p_keys: batch });
        if (completeError) throw new Error('Deletion acknowledgement failed');
        for (const key of batch) {
          if (!deleted.has(key)) reclaimedBytes += seenSizes.get(key) ?? 0;
          deleted.add(key);
        }
      }
      return claimed.length;
    }

    if (!sweep) {
      await remove(keys);
      return jsonResponse({ deleted: [...deleted], skipped: keys.filter((key) => !deleted.has(key)) });
    }

    // Retried claims and expired reservations can have no object in a bucket listing.
    for (let pass = 0; pass < 10; pass++) {
      if ((await remove(null)) < 500) break;
    }
    const minAgeMs = Math.max(15, Number(payload.minAgeMinutes ?? 30) || 30) * 60 * 1000;
    const cutoffMs = Date.now() - minAgeMs;
    let continuationToken: string | undefined;
    do {
      const page = await r2.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: continuationToken }));
      const candidates: string[] = [];
      for (const obj of page.Contents ?? []) {
        const key = obj.Key;
        if (!isMediaKey(key) || deleted.has(key) || !obj.LastModified || obj.LastModified.getTime() >= cutoffMs) continue;
        seenSizes.set(key, Math.max(0, Number(obj.Size ?? 0)));
        candidates.push(key);
      }
      // Bucket listing is candidate discovery only; it never authorizes deletion.
      for (let offset = 0; offset < candidates.length; offset += 100) {
        await remove(candidates.slice(offset, offset + 100), true);
      }
      if (page.IsTruncated && (!page.NextContinuationToken || page.NextContinuationToken === continuationToken)) {
        throw new Error('Invalid R2 listing continuation');
      }
      continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (continuationToken);
    return jsonResponse({ deleted: [...deleted], deletedCount: deleted.size, reclaimedBytes });
  } catch {
    return jsonResponse({ error: 'R2 cleanup incomplete. Retry cleanup safely.', deleted: [...deleted] }, 500);
  }
});
