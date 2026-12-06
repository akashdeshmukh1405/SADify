// Supabase Edge Function: manage-users
// Public registration approval workflow, activation toggle, permanent delete & password reset.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const ADMIN_EMAIL = 'deshmukhakash137@gmail.com';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function generateSecureTempPassword(length = 12): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%&*';
  const all = upper + lower + digits + symbols;

  const pick = (pool: string): string => {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return pool[buf[0] % pool.length];
  };

  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  while (chars.length < length) {
    chars.push(pick(all));
  }

  // Fisher-Yates shuffle using CSPRNG
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    const j = buf[0] % (i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return chars.join('');
}

type ManageUsersPayload =
  | {
      action: 'login_with_identifier';
      identifier: string;
      password: string;
    }
  | {
      action: 'check_registration_availability';
      email: string;
      mobile_number: string;
    }
  | {
      action: 'approve_user';
      user_id: string;
    }
  | {
      action: 'reject_user';
      user_id: string;
    }
  | {
      action: 'toggle_active';
      user_id: string;
      is_active?: boolean;
    }
  | {
      action: 'delete_user_permanently';
      targetUserId?: string;
      user_id?: string;
    }
  | {
      action: 'reset_password';
      user_id: string;
      password?: string;
      expiry_hours?: number;
    }
  | {
      action: 'approve_password_reset';
      request_id: string;
      expiry_hours?: number;
      admin_note?: string;
    }
  | {
      action: 'decline_password_reset';
      request_id: string;
      admin_note?: string;
    }
  | {
      action: 'complete_mandatory_password_change';
      current_password: string;
      new_password: string;
    };

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return jsonResponse({ error: 'Missing Supabase server environment variables' }, 500);
  }

  let payload: ManageUsersPayload;
  try {
    payload = (await req.json()) as ManageUsersPayload;
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body' }, 400);
  }

  if (!payload || typeof payload.action !== 'string') {
    return jsonResponse({ error: 'Invalid action' }, 400);
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  async function sha256Hex(input: string): Promise<string> {
    const bytes = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 32);
  }

  // Global and normalized subject buckets do not trust request-supplied IP headers.
  function normalizeMobile(input: string): string {
    const digits = input.replace(/[^0-9]/g, '');
    return digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
  }

  async function enforceRateLimit(scopes: Array<[string, number]>): Promise<Response | null> {
    const results = await Promise.all(scopes.map(([key, max]) =>
      supabaseAdmin.rpc('check_and_record_auth_attempt', {
        p_scope_key: key, p_max_attempts: max, p_window_seconds: 900, p_reset: false,
      })
    ));
    const rows = results.map(({ data }) => Array.isArray(data) ? data[0] : data);
    if (results.some(({ error }) => error) || rows.some((row) => typeof row?.allowed !== 'boolean')) {
      return jsonResponse({ error: 'Authentication service temporarily unavailable' }, 503);
    }
    if (rows.some((row) => !row.allowed)) {
      return jsonResponse({ error: 'Too many attempts. Please wait a few minutes and try again.' }, 429);
    }
    return null;
  }

  // Rate-limited Email or Mobile login without anonymous account enumeration / PII leaks
  if (payload.action === 'login_with_identifier') {
    const identifier = typeof payload.identifier === 'string' ? payload.identifier.trim().toLowerCase() : '';
    const password = typeof payload.password === 'string' ? payload.password : '';
    if (!identifier || identifier.length > 254 || !password || password.length > 1024) {
      return jsonResponse({ error: 'Enter your Email ID or Mobile Number and password.' }, 400);
    }

    const mobile = normalizeMobile(identifier);
    const subject = identifier.includes('@') ? identifier : mobile;
    const idHash = await sha256Hex(subject);
    const limit = await enforceRateLimit([['login_global', 100], ['login_id:' + idHash, 8]]);
    if (limit) return limit;

    const { data: lookupData, error: lookupErr } = await supabaseAdmin.rpc(
      'lookup_email_by_identifier',
      { identifier }
    );
    const lookupRow = Array.isArray(lookupData) ? lookupData[0] : lookupData;
    const resolvedEmail = !lookupErr && lookupRow?.email ? String(lookupRow.email) : null;

    if (!resolvedEmail) {
      return jsonResponse({ error: 'Invalid login credentials.' }, 401);
    }

    const accountHash = await sha256Hex(resolvedEmail.toLowerCase());
    const accountScope = 'login_account:' + accountHash;
    const accountLimit = await enforceRateLimit([[accountScope, 8]]);
    if (accountLimit) return accountLimit;

    const authClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: signInData, error: signInErr } = await authClient.auth.signInWithPassword({
      email: resolvedEmail,
      password,
    });

    if (signInErr || !signInData.session || !signInData.user) {
      return jsonResponse({ error: 'Invalid login credentials.' }, 401);
    }

    await Promise.all([accountScope, 'login_id:' + idHash].map((key) =>
      supabaseAdmin.rpc('check_and_record_auth_attempt', {
        p_scope_key: key, p_max_attempts: 8, p_window_seconds: 900, p_reset: true,
      })
    ));

    const { data: profile } = await supabaseAdmin
      .from('users')
      .select(
        'id, email, mobile_number, display_name, role, status, is_active, must_change_password, password_reset_requested_at, temp_password_expires_at, created_at'
      )
      .eq('id', signInData.user.id)
      .maybeSingle();

    if (!profile) {
      return jsonResponse({ error: 'Access suspended or unauthorized. Contact Akash.' }, 403);
    }
    if (profile.status === 'pending') {
      return jsonResponse({ error: 'Your account is pending approval by Akash.' }, 403);
    }
    if (profile.status === 'rejected') {
      return jsonResponse(
        { error: 'Your registration request was declined. Contact Akash.' },
        403
      );
    }
    if (profile.status !== 'approved' || profile.is_active !== true) {
      return jsonResponse({ error: 'Access suspended or unauthorized. Contact Akash.' }, 403);
    }
    if (
      profile.must_change_password &&
      !(Date.parse(String(profile.temp_password_expires_at)) > Date.now())
    ) {
      return jsonResponse(
        {
          error:
            'Your temporary password has expired. Please submit a new Forgot Password request to Akash.',
        },
        403
      );
    }

    return jsonResponse({
      ok: true,
      session: {
        access_token: signInData.session.access_token,
        refresh_token: signInData.session.refresh_token,
        expires_in: signInData.session.expires_in,
        expires_at: signInData.session.expires_at,
        token_type: signInData.session.token_type,
      },
      user: profile,
    });
  }

  if (payload.action === 'check_registration_availability') {
    const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
    const rawMobile = typeof payload.mobile_number === 'string' ? payload.mobile_number.trim() : '';
    const mobile = normalizeMobile(rawMobile);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || rawMobile.length > 32 || mobile.length !== 10) {
      return jsonResponse({ error: 'Valid email and mobile number are required' }, 400);
    }
    const emailHash = await sha256Hex(email);
    const mobileHash = await sha256Hex(mobile);
    const limit = await enforceRateLimit([['reg_global', 100], ['reg_email:' + emailHash, 15], ['reg_mobile:' + mobileHash, 15]]);
    if (limit) return limit;

    const { data, error } = await supabaseAdmin.rpc('check_registration_availability', {
      check_email: email,
      check_mobile: mobile,
    });
    if (error) {
      return jsonResponse({ error: error.message }, 500);
    }
    const row = Array.isArray(data) ? data[0] : data;
    return jsonResponse({
      ok: true,
      email_taken: Boolean(row?.email_taken),
      mobile_taken: Boolean(row?.mobile_taken),
    });
  }

  // All other actions require an active, approved Admin JWT
  const authHeader = req.headers.get('Authorization');
  const callerJwt = authHeader?.match(/^Bearer\s+([^\s,]+)$/i)?.[1];
  if (!callerJwt) {
    return jsonResponse({ error: 'Bearer token required' }, 401);
  }

  const callerClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
  });

  const {
    data: { user: caller },
    error: callerError,
  } = await callerClient.auth.getUser(callerJwt);

  if (callerError || !caller) {
    return jsonResponse({ error: 'Invalid or expired JWT' }, 401);
  }

  const { data: callerProfile, error: profileError } = await supabaseAdmin
    .from('users')
    .select('id, email, role, status, is_active, must_change_password, temp_password_expires_at')
    .eq('id', caller.id)
    .single();

  if (
    profileError ||
    !callerProfile ||
    callerProfile.status !== 'approved' ||
    callerProfile.is_active !== true
  ) {
    return jsonResponse({ error: 'Forbidden: active approved account required' }, 403);
  }

  // Approved active members must be able to change their own temporary password
  if (payload.action === 'complete_mandatory_password_change') {
    if (callerProfile.must_change_password !== true) {
      return jsonResponse({ error: 'No mandatory password change is pending' }, 403);
    }
    const currentPassword = typeof payload.current_password === 'string' ? payload.current_password : '';
    const newPassword = typeof payload.new_password === 'string' ? payload.new_password.trim() : '';
    if (!currentPassword || currentPassword.length > 1024 || newPassword === currentPassword) {
      return jsonResponse({ error: 'Enter your current temporary password and choose a different new password' }, 400);
    }
    if (newPassword.length < 6 || new TextEncoder().encode(newPassword).length > 72) {
      return jsonResponse({ error: 'New password must be at least 6 characters and at most 72 UTF-8 bytes' }, 400);
    }

    if (!(Date.parse(String(callerProfile.temp_password_expires_at)) > Date.now())) {
      await supabaseAdmin
        .from('password_reset_requests')
        .update({ status: 'expired' })
        .eq('user_id', caller.id)
        .eq('status', 'approved');
      return jsonResponse(
        {
          error:
            'Your temporary password has expired. Please submit a new Forgot Password request to Akash.',
        },
        403
      );
    }

    const limit = await enforceRateLimit([['password_change:' + caller.id, 8]]);
    if (limit) return limit;
    const proofClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: proof, error: proofError } = await proofClient.auth.signInWithPassword({
      email: callerProfile.email, password: currentPassword,
    });
    if (proofError || proof.user?.id !== caller.id || !proof.session) {
      return jsonResponse({ error: 'Invalid temporary password' }, 401);
    }

    const { error: revokeError } = await supabaseAdmin.auth.admin.signOut(proof.session.access_token, 'global');
    if (revokeError) {
      return jsonResponse({ error: 'Could not revoke existing sessions. Try the password change again.' }, 503);
    }

    const { error: authPwdErr } = await supabaseAdmin.auth.admin.updateUserById(caller.id, {
      password: newPassword,
    });
    if (authPwdErr) {
      return jsonResponse({ error: 'The new password was rejected' }, 400);
    }

    const nowIso = new Date().toISOString();
    const { data: updatedProfile, error: profileUpdateErr } = await supabaseAdmin
      .from('users')
      .update({
        must_change_password: false,
        password_reset_requested_at: null,
        temp_password_expires_at: null,
      })
      .eq('id', caller.id)
      .eq('must_change_password', true)
      .eq('temp_password_expires_at', callerProfile.temp_password_expires_at)
      .select(
        'id, email, mobile_number, display_name, role, status, is_active, must_change_password, password_reset_requested_at, temp_password_expires_at, created_at'
      )
      .single();

    if (profileUpdateErr) {
      return jsonResponse({ error: profileUpdateErr.message }, 500);
    }

    // Complete open password reset requests in audit history without touching passwords
    await supabaseAdmin
      .from('password_reset_requests')
      .update({ status: 'completed', completed_at: nowIso })
      .eq('user_id', caller.id)
      .in('status', ['pending', 'approved']);

    return jsonResponse({ ok: true, user: updatedProfile });
  }

  if (callerProfile.role !== 'admin' || callerProfile.must_change_password === true) {
    return jsonResponse({ error: 'Forbidden: active approved admin role required' }, 403);
  }

  if (payload.action === 'approve_user') {
    const targetUserId = payload.user_id?.trim();
    if (!targetUserId) {
      return jsonResponse({ error: 'user_id is required' }, 400);
    }

    const { count: approvedCount, error: countError } = await supabaseAdmin
      .from('users')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'approved');

    if (countError) {
      return jsonResponse({ error: countError.message }, 500);
    }

    if ((approvedCount ?? 0) >= 15) {
      return jsonResponse(
        { error: 'SADify strictly enforces a maximum limit of 15 approved users' },
        400
      );
    }

    const { error: confirmErr } = await supabaseAdmin.auth.admin.updateUserById(targetUserId, {
      email_confirm: true,
      ban_duration: 'none',
    });

    if (confirmErr) {
      return jsonResponse({ error: confirmErr.message }, 400);
    }

    const { data: approvedUser, error: approveErr } = await supabaseAdmin
      .from('users')
      .update({ status: 'approved', is_active: true })
      .eq('id', targetUserId)
      .select('id, email, mobile_number, display_name, role, status, is_active, created_at')
      .single();

    if (approveErr) {
      return jsonResponse({ error: approveErr.message }, 400);
    }

    return jsonResponse({ user: approvedUser });
  }

  if (payload.action === 'reject_user') {
    const targetUserId = payload.user_id?.trim();
    if (!targetUserId) {
      return jsonResponse({ error: 'user_id is required' }, 400);
    }

    if (targetUserId === caller.id) {
      return jsonResponse({ error: 'Admin cannot reject their own account' }, 400);
    }

    const { data: rejectedUser, error: rejectErr } = await supabaseAdmin
      .from('users')
      .update({ status: 'rejected', is_active: false })
      .eq('id', targetUserId)
      .select('id, email, mobile_number, display_name, role, status, is_active, created_at')
      .single();

    if (rejectErr) {
      return jsonResponse({ error: rejectErr.message }, 400);
    }

    await supabaseAdmin.auth.admin.updateUserById(targetUserId, {
      ban_duration: '876000h',
    });

    return jsonResponse({ user: rejectedUser });
  }

  if (payload.action === 'toggle_active') {
    const targetUserId = payload.user_id?.trim();
    if (!targetUserId) {
      return jsonResponse({ error: 'user_id is required' }, 400);
    }

    const { data: targetUser, error: fetchError } = await supabaseAdmin
      .from('users')
      .select('id, email, role, is_active')
      .eq('id', targetUserId)
      .single();

    if (fetchError || !targetUser) {
      return jsonResponse({ error: 'Target user not found' }, 404);
    }

    if (
      targetUserId === caller.id ||
      targetUser.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase() ||
      targetUser.role === 'admin'
    ) {
      return jsonResponse({ error: 'Admin cannot deactivate their own admin account' }, 400);
    }

    const nextActive =
      typeof payload.is_active === 'boolean' ? payload.is_active : !targetUser.is_active;

    const { data: updatedUser, error: updateError } = await supabaseAdmin
      .from('users')
      .update({ is_active: nextActive })
      .eq('id', targetUserId)
      .select('id, email, mobile_number, display_name, role, status, is_active, created_at')
      .single();

    if (updateError) {
      return jsonResponse({ error: updateError.message }, 400);
    }

    return jsonResponse({ user: updatedUser });
  }

  if (payload.action === 'delete_user_permanently') {
    const targetUserId = (payload.targetUserId ?? payload.user_id)?.trim();
    if (!targetUserId) {
      return jsonResponse({ error: 'targetUserId is required' }, 400);
    }

    const { data: targetUser, error: targetErr } = await supabaseAdmin
      .from('users')
      .select('id, email, role')
      .eq('id', targetUserId)
      .maybeSingle();

    if (targetErr) {
      return jsonResponse({ error: targetErr.message }, 500);
    }

    if (
      targetUserId === caller.id ||
      targetUser?.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase() ||
      targetUser?.role === 'admin'
    ) {
      return jsonResponse({ error: 'Admin cannot delete their own admin account' }, 400);
    }

    // 1. Delete all personal data belonging to targetUserId
    const { error: rpErr } = await supabaseAdmin
      .from('recently_played')
      .delete()
      .eq('user_id', targetUserId);
    if (rpErr) {
      return jsonResponse({ error: rpErr.message }, 500);
    }

    const { error: favErr } = await supabaseAdmin
      .from('favorites')
      .delete()
      .eq('user_id', targetUserId);
    if (favErr) {
      return jsonResponse({ error: favErr.message }, 500);
    }

    const { error: plErr } = await supabaseAdmin
      .from('playlists')
      .delete()
      .eq('user_id', targetUserId);
    if (plErr) {
      return jsonResponse({ error: plErr.message }, 500);
    }

    const { error: userRowErr } = await supabaseAdmin
      .from('users')
      .delete()
      .eq('id', targetUserId);
    if (userRowErr) {
      return jsonResponse({ error: userRowErr.message }, 500);
    }

    // 2. Delete user from Supabase Auth so email, mobile number & slot are completely released
    const { error: authDeleteErr } = await supabaseAdmin.auth.admin.deleteUser(targetUserId);
    if (authDeleteErr && !authDeleteErr.message.toLowerCase().includes('not found')) {
      return jsonResponse({ error: authDeleteErr.message }, 500);
    }

    const { count: approvedCount, error: countErr } = await supabaseAdmin
      .from('users')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'approved');

    if (countErr) {
      return jsonResponse({ error: countErr.message }, 500);
    }

    return jsonResponse({
      ok: true,
      deletedUserId: targetUserId,
      approvedCount: approvedCount ?? 0,
    });
  }

  if (payload.action === 'approve_password_reset') {
    const requestId = payload.request_id?.trim();
    if (!requestId) {
      return jsonResponse({ error: 'request_id is required' }, 400);
    }

    const { data: reqRow, error: reqFetchErr } = await supabaseAdmin
      .from('password_reset_requests')
      .select('id, user_id, status')
      .eq('id', requestId)
      .single();

    if (reqFetchErr || !reqRow) {
      return jsonResponse({ error: 'Password reset request not found' }, 404);
    }

    if (reqRow.status !== 'pending') {
      return jsonResponse(
        { error: `Password reset request is already ${reqRow.status}` },
        400
      );
    }

    const { data: targetUser, error: targetErr } = await supabaseAdmin
      .from('users')
      .select('id, email, role, status, is_active')
      .eq('id', reqRow.user_id)
      .single();

    if (targetErr || !targetUser) {
      return jsonResponse({ error: 'Member account not found' }, 404);
    }

    if (
      targetUser.role === 'admin' ||
      targetUser.id === caller.id ||
      targetUser.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase()
    ) {
      return jsonResponse({ error: 'Admin password cannot be reset via member reset flow' }, 403);
    }

    if (targetUser.status !== 'approved' || targetUser.is_active !== true) {
      return jsonResponse(
        { error: 'Only approved active members can receive a temporary password' },
        403
      );
    }

    const tempPassword = generateSecureTempPassword(12);
    const expiryHours = Math.max(1, Math.min(24, Number(payload.expiry_hours ?? 2) || 2));
    const nowIso = new Date().toISOString();
    const expiresAtIso = new Date(Date.now() + expiryHours * 3600 * 1000).toISOString();

    const { data: updatedMember, error: flagErr } = await supabaseAdmin
      .from('users')
      .update({
        must_change_password: true,
        password_reset_requested_at: null,
        temp_password_expires_at: expiresAtIso,
      })
      .eq('id', targetUser.id)
      .select(
        'id, email, mobile_number, display_name, role, status, is_active, must_change_password, password_reset_requested_at, temp_password_expires_at, created_at'
      )
      .single();

    if (flagErr) {
      return jsonResponse({ error: flagErr.message }, 500);
    }

    const { error: resetError } = await supabaseAdmin.auth.admin.updateUserById(targetUser.id, {
      password: tempPassword,
      email_confirm: true,
      ban_duration: 'none',
    });

    if (resetError) {
      return jsonResponse({ error: resetError.message }, 400);
    }


    const { data: updatedRequest, error: reqUpdateErr } = await supabaseAdmin
      .from('password_reset_requests')
      .update({
        status: 'approved',
        reviewed_by: caller.id,
        reviewed_at: nowIso,
        temp_password_expires_at: expiresAtIso,
        admin_note: payload.admin_note?.trim().slice(0, 240) || null,
      })
      .eq('id', requestId)
      .select('*')
      .single();

    if (reqUpdateErr) {
      return jsonResponse({ error: reqUpdateErr.message }, 500);
    }

    return jsonResponse({
      ok: true,
      user: updatedMember,
      request: updatedRequest,
      temporaryPassword: tempPassword,
      expiresAt: expiresAtIso,
    });
  }

  if (payload.action === 'decline_password_reset') {
    const requestId = payload.request_id?.trim();
    if (!requestId) {
      return jsonResponse({ error: 'request_id is required' }, 400);
    }

    const { data: reqRow, error: reqFetchErr } = await supabaseAdmin
      .from('password_reset_requests')
      .select('id, user_id, status')
      .eq('id', requestId)
      .single();

    if (reqFetchErr || !reqRow) {
      return jsonResponse({ error: 'Password reset request not found' }, 404);
    }

    const nowIso = new Date().toISOString();
    const { data: updatedRequest, error: updateErr } = await supabaseAdmin
      .from('password_reset_requests')
      .update({
        status: 'declined',
        reviewed_by: caller.id,
        reviewed_at: nowIso,
        admin_note: payload.admin_note?.trim().slice(0, 240) || 'Declined by Admin',
      })
      .eq('id', requestId)
      .select('*')
      .single();

    if (updateErr) {
      return jsonResponse({ error: updateErr.message }, 500);
    }

    await supabaseAdmin
      .from('users')
      .update({ password_reset_requested_at: null })
      .eq('id', reqRow.user_id);

    return jsonResponse({ ok: true, request: updatedRequest });
  }

  if (payload.action === 'reset_password') {
    const targetUserId = payload.user_id?.trim();
    const suppliedPassword = payload.password?.trim();
    if (!targetUserId) {
      return jsonResponse({ error: 'user_id is required' }, 400);
    }
    if (suppliedPassword !== undefined && suppliedPassword.length < 6) {
      return jsonResponse(
        { error: 'Temporary password (min 6 characters) is required' },
        400
      );
    }

    const { data: targetUser, error: targetErr } = await supabaseAdmin
      .from('users')
      .select('id, email, role, status, is_active')
      .eq('id', targetUserId)
      .single();

    if (targetErr || !targetUser) {
      return jsonResponse({ error: 'Member account not found' }, 404);
    }

    if (
      targetUser.role === 'admin' ||
      targetUser.id === caller.id ||
      targetUser.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase()
    ) {
      return jsonResponse({ error: 'Admin password cannot be reset via member reset flow' }, 403);
    }

    const tempPassword = suppliedPassword || generateSecureTempPassword(12);
    const expiryHours = Math.max(1, Math.min(24, Number(payload.expiry_hours ?? 2) || 2));
    const nowIso = new Date().toISOString();
    const expiresAtIso = new Date(Date.now() + expiryHours * 3600 * 1000).toISOString();

    const { data: updatedMember, error: flagErr } = await supabaseAdmin
      .from('users')
      .update({
        must_change_password: true,
        password_reset_requested_at: null,
        temp_password_expires_at: expiresAtIso,
      })
      .eq('id', targetUserId)
      .select(
        'id, email, mobile_number, display_name, role, status, is_active, must_change_password, password_reset_requested_at, temp_password_expires_at, created_at'
      )
      .single();

    if (flagErr) {
      return jsonResponse({ error: flagErr.message }, 500);
    }

    const { error: resetError } = await supabaseAdmin.auth.admin.updateUserById(targetUserId, {
      password: tempPassword,
      email_confirm: true,
      ban_duration: 'none',
    });

    if (resetError) {
      return jsonResponse({ error: resetError.message }, 400);
    }


    // Update pending reset request if one exists, otherwise insert an audit record (never store password)
    const { data: existingPending } = await supabaseAdmin
      .from('password_reset_requests')
      .select('id')
      .eq('user_id', targetUserId)
      .eq('status', 'pending')
      .maybeSingle();

    if (existingPending?.id) {
      await supabaseAdmin
        .from('password_reset_requests')
        .update({
          status: 'approved',
          reviewed_by: caller.id,
          reviewed_at: nowIso,
          temp_password_expires_at: expiresAtIso,
        })
        .eq('id', existingPending.id);
    } else {
      await supabaseAdmin
        .from('password_reset_requests')
        .insert({
          user_id: targetUserId,
          submitted_identifier: targetUser.email,
          status: 'approved',
          requested_at: nowIso,
          reviewed_by: caller.id,
          reviewed_at: nowIso,
          temp_password_expires_at: expiresAtIso,
          admin_note: 'Direct admin-assisted reset',
        });
    }

    return jsonResponse({
      ok: true,
      user: updatedMember,
      temporaryPassword: tempPassword,
      expiresAt: expiresAtIso,
    });
  }

  return jsonResponse({ error: 'Unsupported action' }, 400);
});
