import { DEMO_CREDENTIALS, INITIAL_MOCK_USERS } from '../data/mockData';
import type { PasswordResetRequest, UserProfile } from '../types';

const devUsers: UserProfile[] = INITIAL_MOCK_USERS.map((u) => ({ ...u }));
const devPasswords: Record<string, string> = { ...DEMO_CREDENTIALS };
const devResetRequests: PasswordResetRequest[] = [];

function createDevTempPassword(length = 12): string {
  const pool = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$';
  const buf = new Uint32Array(length);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(buf);
  }
  return Array.from(buf, (n, idx) => pool[(n + idx * 7) % pool.length]).join('');
}

export function getDevPasswordResetRequests(): PasswordResetRequest[] {
  const now = Date.now();
  return devResetRequests.map((r) => ({
    ...r,
    status:
      r.status === 'approved' && r.temp_password_expires_at && Date.parse(r.temp_password_expires_at) < now
        ? 'expired'
        : r.status,
  }));
}

function normalizeDigits(input: string): string {
  const digits = input.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  return digits;
}

export function getDevUsers(): UserProfile[] {
  return devUsers.map((u) => ({ ...u }));
}

export function lookupDevUserByIdentifier(identifier: string): UserProfile | null {
  const cleaned = identifier.trim().toLowerCase();
  const digits = normalizeDigits(identifier);
  return (
    devUsers.find(
      (u) =>
        u.email.toLowerCase() === cleaned ||
        (digits.length === 10 && u.mobile_number === digits)
    ) ?? null
  );
}

export function verifyDevPassword(email: string, password: string): boolean {
  const expected = devPasswords[email.toLowerCase()];
  return Boolean(expected && expected === password);
}

export function registerDevPendingUser(input: {
  fullName: string;
  email: string;
  mobileNumber: string;
  password: string;
}): { ok: boolean; error?: string } {
  const normalizedEmail = input.email.trim().toLowerCase();
  const mobile = normalizeDigits(input.mobileNumber);

  if (devUsers.some((u) => u.email.toLowerCase() === normalizedEmail)) {
    return { ok: false, error: 'An account with this Email ID already exists.' };
  }
  if (devUsers.some((u) => u.mobile_number === mobile)) {
    return { ok: false, error: 'An account with this Mobile Number already exists.' };
  }

  devUsers.push({
    id: `user-${Date.now()}`,
    email: normalizedEmail,
    mobile_number: mobile,
    display_name: input.fullName.trim(),
    role: 'user',
    status: 'pending',
    is_active: true,
    created_at: new Date().toISOString(),
  });
  devPasswords[normalizedEmail] = input.password;
  return { ok: true };
}

export function approveDevUser(userId: string): UserProfile | null {
  const approvedCount = devUsers.filter((u) => u.status === 'approved').length;
  if (approvedCount >= 100) return null;
  const idx = devUsers.findIndex((u) => u.id === userId);
  if (idx < 0) return null;
  devUsers[idx] = { ...devUsers[idx], status: 'approved', is_active: true };
  return { ...devUsers[idx] };
}

export function rejectDevUser(userId: string): UserProfile | null {
  const idx = devUsers.findIndex((u) => u.id === userId);
  if (idx < 0) return null;
  devUsers[idx] = { ...devUsers[idx], status: 'rejected', is_active: false };
  return { ...devUsers[idx] };
}

export function toggleDevUserActive(userId: string): UserProfile | null {
  const idx = devUsers.findIndex((u) => u.id === userId);
  if (idx < 0) return null;
  if (devUsers[idx].role === 'admin') return null;
  devUsers[idx] = { ...devUsers[idx], is_active: !devUsers[idx].is_active };
  return { ...devUsers[idx] };
}

export function deleteDevUserPermanently(userId: string): boolean {
  const idx = devUsers.findIndex((u) => u.id === userId);
  if (idx < 0) return false;
  if (devUsers[idx].role === 'admin') return false;
  const email = devUsers[idx].email.toLowerCase();
  devUsers.splice(idx, 1);
  delete devPasswords[email];
  return true;
}

export function requestDevPasswordReset(identifier: string): void {
  const matched = lookupDevUserByIdentifier(identifier);
  if (!matched || matched.role === 'admin' || matched.status !== 'approved' || !matched.is_active) {
    return;
  }

  const nowMs = Date.now();
  const hasPending = devResetRequests.some(
    (r) => r.user_id === matched.id && r.status === 'pending'
  );
  if (hasPending) return;

  const recentWindow = devResetRequests.some(
    (r) =>
      r.user_id === matched.id &&
      nowMs - Date.parse(r.requested_at) < 15 * 60 * 1000
  );
  if (recentWindow) return;

  const nowIso = new Date(nowMs).toISOString();
  devResetRequests.unshift({
    id: `pwr-${nowMs}`,
    user_id: matched.id,
    submitted_identifier: identifier.trim(),
    status: 'pending',
    temp_password_expires_at: null,
    requested_at: nowIso,
    reviewed_by: null,
    reviewed_at: null,
    completed_at: null,
    admin_note: null,
    requester_name: matched.display_name,
    requester_email: matched.email,
    requester_mobile: matched.mobile_number,
  });

  const idx = devUsers.findIndex((u) => u.id === matched.id);
  if (idx >= 0) {
    devUsers[idx] = {
      ...devUsers[idx],
      password_reset_requested_at: nowIso,
    };
  }
}

export function approveDevPasswordReset(
  requestId: string,
  expiryHours = 2
): {
  user: UserProfile;
  request: PasswordResetRequest;
  temporaryPassword: string;
  expiresAt: string;
} | null {
  const reqIdx = devResetRequests.findIndex((r) => r.id === requestId && r.status === 'pending');
  if (reqIdx < 0) return null;
  const req = devResetRequests[reqIdx];
  const uIdx = devUsers.findIndex((u) => u.id === req.user_id);
  if (uIdx < 0) return null;

  const temporaryPassword = createDevTempPassword(12);
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + expiryHours * 3600 * 1000).toISOString();

  devPasswords[devUsers[uIdx].email.toLowerCase()] = temporaryPassword;
  devUsers[uIdx] = {
    ...devUsers[uIdx],
    must_change_password: true,
    password_reset_requested_at: null,
    temp_password_expires_at: expiresAt,
  };
  devResetRequests[reqIdx] = {
    ...req,
    status: 'approved',
    reviewed_by: 'admin',
    reviewed_at: nowIso,
    temp_password_expires_at: expiresAt,
  };
  return {
    user: { ...devUsers[uIdx] },
    request: { ...devResetRequests[reqIdx] },
    temporaryPassword,
    expiresAt,
  };
}

export function declineDevPasswordReset(requestId: string, adminNote?: string): PasswordResetRequest | null {
  const reqIdx = devResetRequests.findIndex((r) => r.id === requestId);
  if (reqIdx < 0) return null;
  const req = devResetRequests[reqIdx];
  const nowIso = new Date().toISOString();
  devResetRequests[reqIdx] = {
    ...req,
    status: 'declined',
    reviewed_by: 'admin',
    reviewed_at: nowIso,
    admin_note: adminNote?.trim() || 'Declined by Admin',
  };
  const uIdx = devUsers.findIndex((u) => u.id === req.user_id);
  if (uIdx >= 0) {
    devUsers[uIdx] = { ...devUsers[uIdx], password_reset_requested_at: null };
  }
  return { ...devResetRequests[reqIdx] };
}

export function resetDevUserPassword(
  userId: string,
  tempPassword?: string
): { user: UserProfile; temporaryPassword: string; expiresAt: string } | null {
  const idx = devUsers.findIndex((u) => u.id === userId);
  if (idx < 0 || devUsers[idx].role === 'admin') return null;
  const email = devUsers[idx].email.toLowerCase();
  const pwd = tempPassword?.trim() || createDevTempPassword(12);
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 2 * 3600 * 1000).toISOString();
  devPasswords[email] = pwd;
  devUsers[idx] = {
    ...devUsers[idx],
    must_change_password: true,
    password_reset_requested_at: null,
    temp_password_expires_at: expiresAt,
  };
  const pendingIdx = devResetRequests.findIndex(
    (r) => r.user_id === userId && r.status === 'pending'
  );
  if (pendingIdx >= 0) {
    devResetRequests[pendingIdx] = {
      ...devResetRequests[pendingIdx],
      status: 'approved',
      reviewed_by: 'admin',
      reviewed_at: nowIso,
      temp_password_expires_at: expiresAt,
    };
  } else {
    devResetRequests.unshift({
      id: `pwr-${Date.now()}`,
      user_id: userId,
      submitted_identifier: devUsers[idx].email,
      status: 'approved',
      temp_password_expires_at: expiresAt,
      requested_at: nowIso,
      reviewed_by: 'admin',
      reviewed_at: nowIso,
      completed_at: null,
      admin_note: 'Direct admin-assisted reset',
      requester_name: devUsers[idx].display_name,
      requester_email: devUsers[idx].email,
      requester_mobile: devUsers[idx].mobile_number,
    });
  }
  return { user: { ...devUsers[idx] }, temporaryPassword: pwd, expiresAt };
}

export function completeDevMandatoryPasswordChange(
  userId: string,
  newPassword: string
): UserProfile | null {
  const idx = devUsers.findIndex((u) => u.id === userId);
  if (idx < 0) return null;
  const u = devUsers[idx];
  if (u.must_change_password && u.temp_password_expires_at && Date.parse(u.temp_password_expires_at) < Date.now()) {
    return null;
  }
  const email = u.email.toLowerCase();
  devPasswords[email] = newPassword;
  devUsers[idx] = {
    ...u,
    must_change_password: false,
    password_reset_requested_at: null,
    temp_password_expires_at: null,
  };
  const nowIso = new Date().toISOString();
  for (let i = 0; i < devResetRequests.length; i += 1) {
    if (
      devResetRequests[i].user_id === userId &&
      (devResetRequests[i].status === 'pending' || devResetRequests[i].status === 'approved')
    ) {
      devResetRequests[i] = {
        ...devResetRequests[i],
        status: 'completed',
        completed_at: nowIso,
      };
    }
  }
  return { ...devUsers[idx] };
}
