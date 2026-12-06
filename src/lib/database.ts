import type { CatalogueDeletionKeys } from './catalogueDeletion';
import type {
  PasswordResetRequest,
  PasswordResetStatus,
  Playlist,
  Song,
  SongRequest,
  SongRequestStatus,
  StorageStats,
  UserApprovalStatus,
  UserProfile,
} from '../types';
import { isAuthOrRlsFailure, requestSessionRevalidation } from './authGuard';
import { isSupabaseConfigured, supabase } from './supabase';

export type SongSortField = 'newest' | 'title' | 'artist';

interface StorageStatsRpcRow {
  total_songs: number;
  total_bytes: number;
  max_storage_bytes: number;
  max_songs_limit: number;
  usage_percentage: number;
  is_warning: boolean;
}

interface PlaylistWithSongsRow {
  id: string;
  user_id: string;
  name: string;
  description: string | null;
  cover_r2_key: string | null;
  created_at: string;
  updated_at: string;
  playlist_songs: Array<{ song_id: string; position: number; created_at: string }> | null;
}

export type ManageUsersRequest =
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
      targetUserId: string;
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

export interface IdentifierLookupResult {
  email: string;
  status: UserApprovalStatus;
  is_active: boolean;
}

function assertConfigured(): void {
  if (!isSupabaseConfigured) {
    throw new Error('Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
  }
}

function throwIfError(error: unknown): void {
  if (!error) return;
  if (isAuthOrRlsFailure(error)) {
    requestSessionRevalidation(true);
  }
  throw error;
}

export async function checkRegistrationAvailability(
  email: string,
  mobileNumber: string
): Promise<{ email_taken: boolean; mobile_taken: boolean; error?: string }> {
  assertConfigured();
  const { data, error } = await supabase.functions.invoke('manage-users', {
    body: {
      action: 'check_registration_availability',
      email: email.trim().toLowerCase(),
      mobile_number: mobileNumber.trim(),
    },
  });

  if (error) {
    return { email_taken: false, mobile_taken: false };
  }

  const parsed = data as {
    email_taken?: boolean;
    mobile_taken?: boolean;
    error?: string;
  } | null;

  if (parsed?.error) {
    return { email_taken: false, mobile_taken: false, error: parsed.error };
  }

  return {
    email_taken: Boolean(parsed?.email_taken),
    mobile_taken: Boolean(parsed?.mobile_taken),
  };
}

export async function invokeLoginWithIdentifier(
  identifier: string,
  password: string
): Promise<{
  ok: boolean;
  session?: { access_token: string; refresh_token: string };
  user?: UserProfile;
  error?: string;
}> {
  assertConfigured();
  const { data, error } = await supabase.functions.invoke('manage-users', {
    body: {
      action: 'login_with_identifier',
      identifier: identifier.trim(),
      password,
    },
  });

  const parsed = data as {
    ok?: boolean;
    session?: { access_token: string; refresh_token: string };
    user?: UserProfile;
    error?: string;
  } | null;

  if (parsed?.error) {
    return { ok: false, error: parsed.error };
  }

  if (error) {
    // Parse HTTP 401/403/429 JSON error message if Supabase FunctionsHttpError wrapped response
    const errCtx = (error as { context?: Response }).context;
    if (errCtx && typeof errCtx.json === 'function') {
      try {
        const errBody = (await errCtx.json()) as { error?: string } | null;
        if (errBody?.error) {
          return { ok: false, error: errBody.error };
        }
      } catch {
        // ignore JSON parse errors
      }
    }
    return { ok: false, error: error.message || 'Unable to sign in.' };
  }

  if (!parsed?.session?.access_token || !parsed.session.refresh_token) {
    return { ok: false, error: 'Authentication session could not be established.' };
  }

  return {
    ok: true,
    session: parsed.session,
    user: parsed.user,
  };
}

const USER_SELECT_COLUMNS_EXPIRY =
  'id, email, mobile_number, display_name, role, status, is_active, must_change_password, password_reset_requested_at, temp_password_expires_at, created_at';
const USER_SELECT_COLUMNS_FULL =
  'id, email, mobile_number, display_name, role, status, is_active, must_change_password, password_reset_requested_at, created_at';
const USER_SELECT_COLUMNS_NO_RESET_REQ =
  'id, email, mobile_number, display_name, role, status, is_active, must_change_password, created_at';
const USER_SELECT_COLUMNS_CORE =
  'id, email, mobile_number, display_name, role, status, is_active, created_at';

const USER_SELECT_TIERS = [
  USER_SELECT_COLUMNS_EXPIRY,
  USER_SELECT_COLUMNS_FULL,
  USER_SELECT_COLUMNS_NO_RESET_REQ,
  USER_SELECT_COLUMNS_CORE,
] as const;

function isMissingColumnError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string };
  return e.code === '42703' || /column .* does not exist/i.test(e.message ?? '');
}

function normalizeUserProfile(row: UserProfile): UserProfile {
  return {
    ...row,
    must_change_password: Boolean(row.must_change_password ?? false),
    password_reset_requested_at: row.password_reset_requested_at ?? null,
    temp_password_expires_at: row.temp_password_expires_at ?? null,
  };
}

export async function requestAdminPasswordResetInDb(identifier: string): Promise<void> {
  assertConfigured();
  const { error } = await supabase.rpc('request_admin_password_reset', {
    identifier: identifier.trim(),
  });
  if (error) {
    const e = error as { code?: string; message?: string };
    if (e.code === 'PGRST202' || /could not find the function/i.test(e.message ?? '')) {
      console.warn(
        '[SADify Auth] request_admin_password_reset RPC missing (migration 009 pending).'
      );
      return;
    }
    throw error;
  }
}

export async function fetchUserProfile(userId: string): Promise<UserProfile | null> {
  assertConfigured();
  let lastError: unknown = null;

  for (let i = 0; i < USER_SELECT_TIERS.length; i += 1) {
    const columns = USER_SELECT_TIERS[i];
    const { data, error } = await supabase
      .from('users')
      .select(columns)
      .eq('id', userId)
      .maybeSingle();

    if (!error) {
      return data ? normalizeUserProfile(data as unknown as UserProfile) : null;
    }

    lastError = error;
    if (isMissingColumnError(error) && i < USER_SELECT_TIERS.length - 1) {
      console.warn(
        '[SADify Auth] Falling back to compatible public.users column list (migration 009 pending):',
        (error as { message?: string }).message
      );
      continue;
    }

    // Surface directly without triggering recursive session revalidation inside fetchUserProfile
    throw error;
  }

  throw lastError;
}

export async function fetchAuthorizedUsers(): Promise<UserProfile[]> {
  assertConfigured();
  let lastError: unknown = null;

  for (let i = 0; i < USER_SELECT_TIERS.length; i += 1) {
    const columns = USER_SELECT_TIERS[i];
    const { data, error } = await supabase
      .from('users')
      .select(columns)
      .order('created_at', { ascending: true });

    if (!error) {
      const rows = (data as unknown as UserProfile[]) ?? [];
      return rows.map(normalizeUserProfile);
    }

    lastError = error;
    if (isMissingColumnError(error) && i < USER_SELECT_TIERS.length - 1) {
      console.warn(
        '[SADify Admin] Falling back to compatible public.users column list:',
        (error as { message?: string }).message
      );
      continue;
    }

    throwIfError(error);
  }

  throw lastError;
}

/**
 * Fetches songs with pagination support, loading up to 5,000 tracks cleanly
 * in 1,000-row batches (PostgREST max page size).
 */
export async function fetchSongs(options?: {
  page?: number;
  pageSize?: number;
  sortBy?: SongSortField;
}): Promise<Song[]> {
  assertConfigured();

  const sortBy = options?.sortBy ?? 'newest';
  const orderCol =
    sortBy === 'title' ? 'title' : sortBy === 'artist' ? 'artist' : 'created_at';
  const ascending = sortBy !== 'newest';

  if (options?.page !== undefined && options?.pageSize !== undefined) {
    const from = options.page * options.pageSize;
    const to = from + options.pageSize - 1;
    const { data, error } = await supabase
      .from('songs')
      .select('*')
      .order(orderCol, { ascending }).order('id')
      .range(from, to);

    throwIfError(error);
    return (data as Song[]) ?? [];
  }

  const batchSize = 1000;
  const maxRows = 5000;
  const allSongs: Song[] = [];

  for (let offset = 0; offset < maxRows; offset += batchSize) {
    const { data, error } = await supabase
      .from('songs')
      .select('*')
      .order(orderCol, { ascending }).order('id')
      .range(offset, offset + batchSize - 1);

    throwIfError(error);
    const chunk = (data as Song[]) ?? [];
    allSongs.push(...chunk);
    if (chunk.length < batchSize) break;
  }

  return allSongs;
}

export async function searchSongs(
  query: string,
  genre?: string | null,
  language?: string | null
): Promise<Song[]> {
  assertConfigured();

  let builder = supabase.from('songs').select('*');

  if (genre) {
    builder = builder.eq('genre', genre);
  }

  if (language) {
    builder = builder.eq('language', language);
  }

  const trimmed = query.trim();
  if (trimmed) {
    const escaped = trimmed.replace(/[%_,()]/g, ' ').trim();
    if (escaped) {
      builder = builder.or(
        `title.ilike.%${escaped}%,artist.ilike.%${escaped}%,album.ilike.%${escaped}%,language.ilike.%${escaped}%,genre.ilike.%${escaped}%`
      );
    }
  }

  const { data, error } = await builder.order('created_at', { ascending: false }).limit(200);
  throwIfError(error);
  return (data as Song[]) ?? [];
}

export async function fetchAdminCataloguePage(options: {
  query?: string;
  genre?: string | null;
  language?: string | null;
  page?: number;
  pageSize?: number;
}): Promise<{ songs: Song[]; totalCount: number }> {
  assertConfigured();

  const page = Math.max(0, options.page ?? 0);
  const pageSize = Math.max(1, Math.min(100, options.pageSize ?? 20));
  const from = page * pageSize;
  const to = from + pageSize - 1;

  let builder = supabase.from('songs').select('*', { count: 'exact' });

  if (options.genre) {
    builder = builder.eq('genre', options.genre);
  }

  if (options.language) {
    builder = builder.eq('language', options.language);
  }

  const trimmed = options.query?.trim() ?? '';
  if (trimmed) {
    const escaped = trimmed.replace(/[%_,()]/g, ' ').trim();
    if (escaped) {
      builder = builder.or(
        `title.ilike.%${escaped}%,artist.ilike.%${escaped}%,album.ilike.%${escaped}%,language.ilike.%${escaped}%`
      );
    }
  }

  const { data, count, error } = await builder
    .order('created_at', { ascending: false })
    .range(from, to);

  throwIfError(error);
  return {
    songs: (data as Song[]) ?? [],
    totalCount: count ?? 0,
  };
}

export async function getStorageStats(): Promise<StorageStats> {
  assertConfigured();
  const { data, error } = await supabase.rpc('get_storage_stats');
  throwIfError(error);

  const row = Array.isArray(data)
    ? (data[0] as StorageStatsRpcRow | undefined)
    : (data as StorageStatsRpcRow | null);

  if (!row) {
    return {
      total_songs: 0,
      max_songs: 5000,
      total_bytes: 0,
      quota_bytes: 9_800_000_000,
      usage_percentage: 0,
      is_warning: false,
    };
  }

  return {
    total_songs: Number(row.total_songs ?? 0),
    max_songs: Number(row.max_songs_limit ?? 5000),
    total_bytes: Number(row.total_bytes ?? 0),
    quota_bytes: Number(row.max_storage_bytes ?? 9_800_000_000),
    usage_percentage: Number(row.usage_percentage ?? 0),
    is_warning: Boolean(row.is_warning),
  };
}

export async function fetchFavorites(userId: string): Promise<string[]> {
  assertConfigured();
  const { data, error } = await supabase
    .from('favorites')
    .select('song_id')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  throwIfError(error);
  return (data ?? []).map((row: { song_id: string }) => row.song_id);
}

export async function toggleFavoriteInDb(
  userId: string,
  songId: string,
  currentlyLiked: boolean
): Promise<boolean> {
  assertConfigured();

  if (currentlyLiked) {
    const { error } = await supabase
      .from('favorites')
      .delete()
      .eq('user_id', userId)
      .eq('song_id', songId);
    throwIfError(error);
    return false;
  }

  const { error } = await supabase
    .from('favorites')
    .upsert({ user_id: userId, song_id: songId }, { onConflict: 'user_id,song_id' });
  throwIfError(error);
  return true;
}

export async function fetchUserPlaylists(userId: string): Promise<Playlist[]> {
  assertConfigured();
  const { data, error } = await supabase
    .from('playlists')
    .select(
      'id, user_id, name, description, cover_r2_key, created_at, updated_at, playlist_songs(song_id, position, created_at)'
    )
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  throwIfError(error);

  const rows = (data as PlaylistWithSongsRow[]) ?? [];
  return rows.map((row) => {
    const sortedSongs = [...(row.playlist_songs ?? [])].sort((a, b) =>
      a.position !== b.position
        ? a.position - b.position
        : a.created_at.localeCompare(b.created_at)
    );
    const songIds = sortedSongs.map((item) => item.song_id);
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      owner_id: row.user_id,
      cover_r2_key: row.cover_r2_key,
      song_ids: songIds,
      song_count: songIds.length,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  });
}

export async function createPlaylistInDb(input: {
  userId: string;
  name: string;
  description: string | null;
}): Promise<Playlist> {
  assertConfigured();
  const { data, error } = await supabase
    .from('playlists')
    .insert({
      user_id: input.userId,
      name: input.name.trim(),
      description: input.description?.trim() || null,
    })
    .select('id, user_id, name, description, cover_r2_key, created_at, updated_at')
    .single();

  throwIfError(error);
  const row = data as {
    id: string;
    user_id: string;
    name: string;
    description: string | null;
    cover_r2_key: string | null;
    created_at: string;
    updated_at: string;
  };

  return {
    id: row.id,
    name: row.name,
    description: row.description,
    owner_id: row.user_id,
    cover_r2_key: row.cover_r2_key,
    song_ids: [],
    song_count: 0,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function addSongsToPlaylistInDb(input: {
  playlistId: string;
  songIds: string[];
  userId: string;
  startingPosition?: number;
}): Promise<void> {
  assertConfigured();
  if (input.songIds.length === 0) return;

  const basePos = input.startingPosition ?? 0;
  const rows = input.songIds.map((songId, idx) => ({
    playlist_id: input.playlistId,
    song_id: songId,
    user_id: input.userId,
    position: basePos + idx,
  }));

  const { error } = await supabase
    .from('playlist_songs')
    .upsert(rows, { onConflict: 'playlist_id,song_id' });
  throwIfError(error);
}

export async function removeSongFromPlaylistInDb(input: {
  playlistId: string;
  songId: string;
  userId?: string;
}): Promise<void> {
  assertConfigured();
  let query = supabase
    .from('playlist_songs')
    .delete()
    .eq('playlist_id', input.playlistId)
    .eq('song_id', input.songId);
  if (input.userId) {
    query = query.eq('user_id', input.userId);
  }
  const { error } = await query;
  throwIfError(error);
}

export async function reorderPlaylistSongsInDb(input: {
  playlistId: string;
  userId: string;
  orderedSongIds: string[];
}): Promise<void> {
  assertConfigured();
  if (input.orderedSongIds.length === 0) return;

  const uniqueOrderedIds = Array.from(new Set(input.orderedSongIds));
  const rows = uniqueOrderedIds.map((songId, index) => ({
    playlist_id: input.playlistId,
    song_id: songId,
    user_id: input.userId,
    position: index,
  }));

  const { error } = await supabase
    .from('playlist_songs')
    .upsert(rows, { onConflict: 'playlist_id,song_id' });
  throwIfError(error);

  await supabase
    .from('playlists')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', input.playlistId)
    .eq('user_id', input.userId);
}

export async function renamePlaylistInDb(input: {
  playlistId: string;
  userId?: string;
  name: string;
  description: string | null;
}): Promise<void> {
  assertConfigured();
  let query = supabase
    .from('playlists')
    .update({
      name: input.name.trim(),
      description: input.description?.trim() || null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.playlistId);
  if (input.userId) {
    query = query.eq('user_id', input.userId);
  }
  const { error } = await query;
  throwIfError(error);
}

export async function deletePlaylistInDb(
  playlistIdOrInput: string | { playlistId: string; userId?: string }
): Promise<void> {
  assertConfigured();
  const playlistId =
    typeof playlistIdOrInput === 'string' ? playlistIdOrInput : playlistIdOrInput.playlistId;
  const userId =
    typeof playlistIdOrInput === 'string' ? undefined : playlistIdOrInput.userId;
  let query = supabase.from('playlists').delete().eq('id', playlistId);
  if (userId) {
    query = query.eq('user_id', userId);
  }
  const { error } = await query;
  throwIfError(error);
}

export async function fetchRecentlyPlayedIds(userId: string): Promise<string[]> {
  assertConfigured();
  const { data, error } = await supabase
    .from('recently_played')
    .select('song_id')
    .eq('user_id', userId)
    .order('played_at', { ascending: false })
    .limit(50);

  throwIfError(error);
  const seen = new Set<string>();
  const uniqueIds: string[] = [];
  for (const row of (data ?? []) as Array<{ song_id: string }>) {
    if (!seen.has(row.song_id)) {
      seen.add(row.song_id);
      uniqueIds.push(row.song_id);
    }
  }
  return uniqueIds;
}

/**
 * Logs a play event to `recently_played` and keeps history capped to the latest 50 rows per user.
 */
export async function logRecentlyPlayed(userId: string, songId: string): Promise<void> {
  assertConfigured();
  const { error: insertError } = await supabase.from('recently_played').insert({
    user_id: userId,
    song_id: songId,
  });
  if (insertError) throw insertError;

  const { data: overflow, error: fetchError } = await supabase
    .from('recently_played')
    .select('id')
    .eq('user_id', userId)
    .order('played_at', { ascending: false })
    .range(50, 199);

  if (fetchError || !overflow || overflow.length === 0) return;

  const idsToDelete = (overflow as Array<{ id: string }>).map((r) => r.id);
  await supabase.from('recently_played').delete().in('id', idsToDelete);
}

export async function updateSongMetadataInDb(
  songId: string,
  updates: Partial<Pick<Song, 'title' | 'artist' | 'album' | 'language' | 'genre' | 'import_metadata'>>
): Promise<void> {
  assertConfigured();
  const { error } = await supabase.from('songs').update(updates).eq('id', songId);
  throwIfError(error);
}

export async function deleteSongsInDb(ids: string[]): Promise<{ deleted: CatalogueDeletionKeys[]; blockedIds: string[] }> {
  assertConfigured();
  const { data, error } = await supabase.from('songs').delete().in('id', ids).select('id,audio_r2_key,cover_r2_key');
  throwIfError(error);
  const deleted = (data ?? []) as CatalogueDeletionKeys[];
  const removed = new Set(deleted.map((row) => row.id));
  const unconfirmed = ids.filter((id) => !removed.has(id));
  if (!unconfirmed.length) return { deleted, blockedIds: [] };

  // A retry can find a row already absent after an interrupted response.
  // An active member can still see a row whose DELETE was filtered by RLS.
  const remaining = await supabase.from('songs').select('id').in('id', unconfirmed);
  throwIfError(remaining.error);
  return { deleted, blockedIds: (remaining.data ?? []).map((row) => row.id) };
}

export async function invokeManageUsers(payload: ManageUsersRequest): Promise<{
  ok: boolean;
  user?: UserProfile;
  request?: PasswordResetRequest;
  temporaryPassword?: string;
  expiresAt?: string;
  approvedCount?: number;
  error?: string;
}> {
  assertConfigured();
  const { data, error } = await supabase.functions.invoke('manage-users', {
    body: payload,
  });

  if (error) {
    return { ok: false, error: error.message || 'Edge Function invocation failed.' };
  }

  const parsed = data as {
    user?: UserProfile;
    request?: PasswordResetRequest;
    temporaryPassword?: string;
    expiresAt?: string;
    approvedCount?: number;
    error?: string;
    ok?: boolean;
  } | null;
  if (parsed?.error) {
    return { ok: false, error: parsed.error };
  }

  return {
    ok: true,
    user: parsed?.user,
    request: parsed?.request,
    temporaryPassword: parsed?.temporaryPassword,
    expiresAt: parsed?.expiresAt,
    approvedCount: parsed?.approvedCount,
  };
}

interface PasswordResetRequestRow {
  id: string;
  user_id: string;
  submitted_identifier: string;
  status: PasswordResetStatus;
  temp_password_expires_at: string | null;
  requested_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  completed_at: string | null;
  admin_note: string | null;
  users?:
    | { display_name?: string; email?: string; mobile_number?: string }
    | Array<{ display_name?: string; email?: string; mobile_number?: string }>
    | null;
}

export async function fetchPasswordResetRequests(): Promise<PasswordResetRequest[]> {
  assertConfigured();
  const { data, error } = await supabase
    .from('password_reset_requests')
    .select(
      'id, user_id, submitted_identifier, status, temp_password_expires_at, requested_at, reviewed_by, reviewed_at, completed_at, admin_note, users!password_reset_requests_user_id_fkey(display_name, email, mobile_number)'
    )
    .order('requested_at', { ascending: false })
    .limit(100);

  if (error) {
    const e = error as { code?: string; message?: string };
    if (
      e.code === '42P01' ||
      e.code === 'PGRST205' ||
      /does not exist|schema cache/i.test(e.message ?? '')
    ) {
      return [];
    }
    throwIfError(error);
  }

  return ((data as PasswordResetRequestRow[]) ?? []).map((row) => {
    const joined = Array.isArray(row.users) ? row.users[0] : row.users;
    const expired =
      row.status === 'approved' &&
      row.temp_password_expires_at &&
      Date.parse(row.temp_password_expires_at) < Date.now();
    return {
      id: row.id,
      user_id: row.user_id,
      submitted_identifier: row.submitted_identifier,
      status: expired ? 'expired' : row.status,
      temp_password_expires_at: row.temp_password_expires_at,
      requested_at: row.requested_at,
      reviewed_by: row.reviewed_by,
      reviewed_at: row.reviewed_at,
      completed_at: row.completed_at,
      admin_note: row.admin_note,
      requester_name: joined?.display_name,
      requester_email: joined?.email,
      requester_mobile: joined?.mobile_number,
    };
  });
}

interface SongRequestRow {
  id: string;
  user_id: string;
  song_title: string;
  artist_name: string | null;
  language: string | null;
  user_note: string | null;
  status: SongRequestStatus;
  expected_by: string;
  created_at: string;
  resolved_at: string | null;
  users?:
    | { display_name?: string; email?: string; mobile_number?: string }
    | Array<{ display_name?: string; email?: string; mobile_number?: string }>
    | null;
}

function mapSongRequestRow(row: SongRequestRow): SongRequest {
  const joinedUser = Array.isArray(row.users) ? row.users[0] : row.users;
  return {
    id: row.id,
    user_id: row.user_id,
    song_title: row.song_title,
    artist_name: row.artist_name,
    language: row.language || 'Hindi',
    user_note: row.user_note,
    status: row.status,
    expected_by: row.expected_by,
    created_at: row.created_at,
    resolved_at: row.resolved_at,
    requester_name: joinedUser?.display_name,
    requester_email: joinedUser?.email,
    requester_mobile: joinedUser?.mobile_number,
  };
}

export async function fetchSongRequests(options: {
  isAdmin: boolean;
  userId: string;
}): Promise<SongRequest[]> {
  assertConfigured();
  let query = supabase
    .from('song_requests')
    .select(
      'id, user_id, song_title, artist_name, language, user_note, status, expected_by, created_at, resolved_at, users(display_name, email, mobile_number)'
    )
    .order('created_at', { ascending: false })
    .limit(100);

  if (!options.isAdmin) {
    query = query.eq('user_id', options.userId);
  }

  const { data, error } = await query;
  throwIfError(error);
  return ((data as SongRequestRow[]) ?? []).map(mapSongRequestRow);
}

export async function createSongRequestInDb(input: {
  userId: string;
  songTitle: string;
  artistName?: string | null;
  language?: string;
  userNote?: string | null;
}): Promise<SongRequest> {
  assertConfigured();
  const { data, error } = await supabase
    .from('song_requests')
    .insert({
      user_id: input.userId,
      song_title: input.songTitle.trim(),
      artist_name: input.artistName?.trim() || null,
      language: input.language?.trim() || 'Hindi',
      user_note: input.userNote?.trim() || null,
    })
    .select(
      'id, user_id, song_title, artist_name, language, user_note, status, expected_by, created_at, resolved_at, users(display_name, email, mobile_number)'
    )
    .single();

  throwIfError(error);
  return mapSongRequestRow(data as SongRequestRow);
}

export async function updateSongRequestStatusInDb(input: {
  requestId: string;
  status: 'added' | 'declined';
}): Promise<SongRequest> {
  assertConfigured();
  const { data, error } = await supabase
    .from('song_requests')
    .update({
      status: input.status,
      resolved_at: new Date().toISOString(),
    })
    .eq('id', input.requestId)
    .select(
      'id, user_id, song_title, artist_name, language, user_note, status, expected_by, created_at, resolved_at, users(display_name, email, mobile_number)'
    )
    .single();

  throwIfError(error);
  return mapSongRequestRow(data as SongRequestRow);
}
