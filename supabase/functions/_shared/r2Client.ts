import { S3Client } from 'npm:@aws-sdk/client-s3';
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export function getR2BucketName(): string {
  return Deno.env.get('R2_BUCKET_NAME')?.trim() || 'sadify-media';
}

export function createR2Client(): S3Client {
  const accountId = Deno.env.get('R2_ACCOUNT_ID')?.trim();
  const accessKeyId = Deno.env.get('R2_ACCESS_KEY_ID')?.trim();
  const secretAccessKey = Deno.env.get('R2_SECRET_ACCESS_KEY')?.trim();

  if (!accountId || !accessKeyId || !secretAccessKey) {
    throw new Error(
      'Missing R2 environment secrets (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY).'
    );
  }

  return new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });
}

export interface VerifiedCallerContext {
  userId: string;
  role: 'admin' | 'user';
  isActive: boolean;
  callerClient: SupabaseClient;
  adminClient: SupabaseClient;
}

export async function verifyCaller(
  req: Request,
  options?: { requireAdmin?: boolean }
): Promise<{ ok: true; ctx: VerifiedCallerContext } | { ok: false; response: Response }> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return {
      ok: false,
      response: jsonResponse({ error: 'Missing Supabase environment variables' }, 500),
    };
  }

  const authHeader = req.headers.get('Authorization');
  const token = authHeader?.match(/^Bearer\s+([^\s,]+)$/i)?.[1];
  if (!token) {
    return {
      ok: false,
      response: jsonResponse({ error: 'Missing Authorization header' }, 401),
    };
  }

  const callerClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
  });

  const {
    data: { user },
    error: authError,
  } = await callerClient.auth.getUser(token);

  if (authError || !user) {
    return {
      ok: false,
      response: jsonResponse({ error: 'Invalid or expired JWT' }, 401),
    };
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: profile, error: profileError } = await adminClient
    .from('users')
    .select('id, role, status, is_active, must_change_password')
    .eq('id', user.id)
    .single();

  if (profileError || !profile) {
    return {
      ok: false,
      response: jsonResponse({ error: 'Forbidden: approved active user account required' }, 403),
    };
  }

  if (profile.status === 'pending') {
    return {
      ok: false,
      response: jsonResponse({ error: 'Forbidden: account is pending admin approval' }, 403),
    };
  }

  if (profile.status === 'rejected') {
    return {
      ok: false,
      response: jsonResponse({ error: 'Forbidden: account registration was declined' }, 403),
    };
  }

  if (profile.status !== 'approved' || profile.is_active !== true) {
    return {
      ok: false,
      response: jsonResponse({ error: 'Forbidden: approved active user account required' }, 403),
    };
  }

  if (profile.must_change_password === true) {
    return {
      ok: false,
      response: jsonResponse(
        { error: 'Forbidden: mandatory password change required before accessing protected resources' },
        403
      ),
    };
  }

  if (options?.requireAdmin && profile.role !== 'admin') {
    return {
      ok: false,
      response: jsonResponse({ error: 'Forbidden: active admin role required' }, 403),
    };
  }

  return {
    ok: true,
    ctx: {
      userId: user.id,
      role: profile.role === 'admin' ? 'admin' : 'user',
      isActive: true,
      callerClient,
      adminClient,
    },
  };
}
