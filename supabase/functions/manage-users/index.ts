// Supabase Edge Function: manage-users
// Public registration approval workflow, admin bootstrap, activation toggle, permanent delete & password reset.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const ADMIN_EMAIL = 'deshmukhakash137@gmail.com';
const ADMIN_MOBILE = '7498538728';
const ADMIN_NAME = 'Akash Deshmukh';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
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
      action: 'bootstrap_admin';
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

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Allow initial bootstrap_admin only if no approved admin exists yet OR caller is already an active admin
  if (payload.action === 'bootstrap_admin') {
    const { count: existingAdmins, error: adminCountErr } = await supabaseAdmin
      .from('users')
      .select('id', { count: 'exact', head: true })
      .eq('role', 'admin')
      .eq('status', 'approved');

    if (adminCountErr) {
      return jsonResponse({ error: adminCountErr.message }, 500);
    }

    if ((existingAdmins ?? 0) > 0) {
      const authHeader = req.headers.get('Authorization');
      if (!authHeader) {
        return jsonResponse({ error: 'Forbidden: admin already exists' }, 403);
      }
      const callerClient = createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: authHeader } },
      });
      const { data: callerData } = await callerClient.auth.getUser();
      const callerId = callerData.user?.id;
      if (!callerId) {
        return jsonResponse({ error: 'Forbidden' }, 403);
      }
      const { data: callerProfile } = await supabaseAdmin
        .from('users')
        .select('role, status, is_active')
        .eq('id', callerId)
        .single();
      if (
        !callerProfile ||
        callerProfile.role !== 'admin' ||
        callerProfile.status !== 'approved' ||
        callerProfile.is_active !== true
      ) {
        return jsonResponse({ error: 'Forbidden: active admin required' }, 403);
      }
    }

    const { data: authList, error: listErr } = await supabaseAdmin.auth.admin.listUsers({
      page: 1,
      perPage: 1000,
    });
    if (listErr) {
      return jsonResponse({ error: listErr.message }, 500);
    }

    let adminAuthUser = authList.users.find(
      (u) => u.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase()
    );

    if (!adminAuthUser) {
      const bootstrapPassword = Deno.env.get('ADMIN_BOOTSTRAP_PASSWORD')?.trim();
      if (!bootstrapPassword || bootstrapPassword.length < 10) {
        return jsonResponse(
          {
            error:
              'Create the admin user in Supabase Dashboard (Authentication -> Users) or set ADMIN_BOOTSTRAP_PASSWORD in Edge Function secrets before running bootstrap_admin.',
          },
          400
        );
      }
      const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
        email: ADMIN_EMAIL,
        password: bootstrapPassword,
        email_confirm: true,
        user_metadata: {
          display_name: ADMIN_NAME,
          mobile_number: ADMIN_MOBILE,
        },
      });
      if (createErr || !created.user) {
        return jsonResponse(
          { error: createErr?.message ?? 'Failed to bootstrap admin auth user' },
          500
        );
      }
      adminAuthUser = created.user;
    } else {
      await supabaseAdmin.auth.admin.updateUserById(adminAuthUser.id, {
        email_confirm: true,
        ban_duration: 'none',
      });
    }

    const { data: upsertedAdmin, error: upsertErr } = await supabaseAdmin
      .from('users')
      .upsert(
        {
          id: adminAuthUser.id,
          email: ADMIN_EMAIL,
          mobile_number: ADMIN_MOBILE,
          display_name: ADMIN_NAME,
          role: 'admin',
          status: 'approved',
          is_active: true,
        },
        { onConflict: 'id' }
      )
      .select('id, email, mobile_number, display_name, role, status, is_active, created_at')
      .single();

    if (upsertErr) {
      return jsonResponse({ error: upsertErr.message }, 500);
    }

    return jsonResponse({ user: upsertedAdmin });
  }

  // All other actions require an active, approved Admin JWT
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) {
    return jsonResponse({ error: 'Missing Authorization header' }, 401);
  }

  const callerClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
  });

  const {
    data: { user: caller },
    error: callerError,
  } = await callerClient.auth.getUser();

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
    const newPassword = payload.new_password?.trim();
    if (!newPassword || newPassword.length < 6) {
      return jsonResponse({ error: 'New password must be at least 6 characters' }, 400);
    }

    if (
      callerProfile.must_change_password &&
      callerProfile.temp_password_expires_at &&
      Date.parse(String(callerProfile.temp_password_expires_at)) < Date.now()
    ) {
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

    const { error: authPwdErr } = await supabaseAdmin.auth.admin.updateUserById(caller.id, {
      password: newPassword,
    });
    if (authPwdErr) {
      return jsonResponse({ error: authPwdErr.message }, 400);
    }

    // Revoke other active sessions for this user where supported by GoTrue
    const callerJwt = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (callerJwt) {
      try {
        await supabaseAdmin.auth.admin.signOut(callerJwt, 'others');
      } catch {
        // Non-fatal if GoTrue version rejects scoped admin signOut
      }
    }

    const nowIso = new Date().toISOString();
    let { data: updatedProfile, error: profileUpdateErr } = await supabaseAdmin
      .from('users')
      .update({
        must_change_password: false,
        password_reset_requested_at: null,
        temp_password_expires_at: null,
      })
      .eq('id', caller.id)
      .select(
        'id, email, mobile_number, display_name, role, status, is_active, must_change_password, password_reset_requested_at, temp_password_expires_at, created_at'
      )
      .single();

    if (
      profileUpdateErr &&
      (profileUpdateErr.code === '42703' ||
        /column .* does not exist/i.test(profileUpdateErr.message ?? ''))
    ) {
      const retry = await supabaseAdmin
        .from('users')
        .update({ must_change_password: false })
        .eq('id', caller.id)
        .select(
          'id, email, mobile_number, display_name, role, status, is_active, must_change_password, created_at'
        )
        .single();
      updatedProfile = retry.data;
      profileUpdateErr = retry.error;
    }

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

    if ((approvedCount ?? 0) >= 100) {
      return jsonResponse(
        { error: 'SADify strictly enforces a maximum limit of 100 approved users' },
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

    const { error: resetError } = await supabaseAdmin.auth.admin.updateUserById(targetUser.id, {
      password: tempPassword,
      email_confirm: true,
      ban_duration: 'none',
    });

    if (resetError) {
      return jsonResponse({ error: resetError.message }, 400);
    }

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

    const { error: resetError } = await supabaseAdmin.auth.admin.updateUserById(targetUserId, {
      password: tempPassword,
      email_confirm: true,
      ban_duration: 'none',
    });

    if (resetError) {
      return jsonResponse({ error: resetError.message }, 400);
    }

    let { data: updatedMember, error: flagErr } = await supabaseAdmin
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

    if (
      flagErr &&
      (flagErr.code === '42703' || /column .* does not exist/i.test(flagErr.message ?? ''))
    ) {
      const retry = await supabaseAdmin
        .from('users')
        .update({ must_change_password: true })
        .eq('id', targetUserId)
        .select(
          'id, email, mobile_number, display_name, role, status, is_active, must_change_password, created_at'
        )
        .single();
      updatedMember = retry.data;
      flagErr = retry.error;
    }

    if (flagErr) {
      return jsonResponse({ error: flagErr.message }, 500);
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
