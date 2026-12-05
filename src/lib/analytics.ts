import type { Song, UserProfile } from '../types';
import { isSupabaseConfigured, supabase } from './supabase';

export type DevicePlatform = 'Android' | 'Web' | 'iOS';
export type UserLiveState = 'online' | 'listening' | 'idle' | 'offline';

export interface SongPlayDelta {
  song_id: string;
  play_count: number;
  listening_seconds: number;
}

export interface HeartbeatPayload {
  batchId: string;
  deviceId: string;
  platform: DevicePlatform;
  activeState: UserLiveState;
  activityDate: string;
  appDeltaSeconds: number;
  listeningDeltaSeconds: number;
  onlineListeningDeltaSeconds?: number;
  offlineListeningDeltaSeconds?: number;
  songsPlayedDelta: number;
  currentSongId: string | null;
  songPlays: SongPlayDelta[];
  isLogin?: boolean;
  isOfflineSync?: boolean;
  recordedAt?: string;
}

export interface PresenceEntry {
  user_id: string;
  device_id: string;
  platform: DevicePlatform;
  active_state: UserLiveState;
  current_song_id: string | null;
  last_seen_at: string;
}

export interface DailyBucketStat {
  key: string;
  label: string;
  appSeconds: number;
  listeningSeconds: number;
  onlineListeningSeconds: number;
  offlineListeningSeconds: number;
  songsPlayed: number;
  activeUsers: number;
}

export interface TopPlayedSongStat {
  song: Song;
  playCount: number;
  listeningSeconds: number;
  lastPlayedAt: string;
}

export interface UserActivityDetail {
  user: UserProfile;
  liveStatus: UserLiveState;
  platform: DevicePlatform;
  lastLoginAt: string | null;
  lastActiveAt: string | null;
  currentSessionSeconds: number;
  todayAppSeconds: number;
  todayListeningSeconds: number;
  todayOnlineListeningSeconds: number;
  todayOfflineListeningSeconds: number;
  lifetimeAppSeconds: number;
  lifetimeListeningSeconds: number;
  lifetimeOnlineListeningSeconds: number;
  lifetimeOfflineListeningSeconds: number;
  totalSongsPlayed: number;
  currentSongTitle: string | null;
  dailyHistory: Array<{
    date: string;
    appSeconds: number;
    listeningSeconds: number;
    onlineListeningSeconds: number;
    offlineListeningSeconds: number;
    songsPlayed: number;
  }>;
  weeklyHistory: Array<{
    weekLabel: string;
    appSeconds: number;
    listeningSeconds: number;
    onlineListeningSeconds: number;
    offlineListeningSeconds: number;
    songsPlayed: number;
  }>;
}

export interface AdminAnalyticsDashboardData {
  totalRegisteredUsers: number;
  approvedUsersCount: number;
  pendingUsersCount: number;
  onlineUsersCount: number;
  listeningUsersCount: number;
  idleUsersCount: number;
  offlineUsersCount: number;
  dailyActiveUsers: number;
  monthlyActiveUsers: number;
  totalAppSeconds: number;
  totalListeningSeconds: number;
  totalOnlineListeningSeconds: number;
  totalOfflineListeningSeconds: number;
  totalSongsPlayed: number;
  schemaWarning?: string | null;
  dailyChart: DailyBucketStat[];
  weeklyChart: DailyBucketStat[];
  monthlyChart: DailyBucketStat[];
  topSongs: TopPlayedSongStat[];
  userDetails: UserActivityDetail[];
}

interface SummaryRow {
  user_id: string;
  last_login_at: string | null;
  last_active_at: string | null;
  current_session_started_at: string | null;
  current_session_seconds: number;
  lifetime_app_seconds: number;
  lifetime_listening_seconds: number;
  lifetime_online_listening_seconds?: number;
  lifetime_offline_listening_seconds?: number;
  total_songs_played: number;
  platform: DevicePlatform | null;
  active_state: UserLiveState;
  current_song_id: string | null;
}

interface DailyRow {
  user_id: string;
  activity_date: string;
  app_usage_seconds: number;
  listening_seconds: number;
  online_listening_seconds?: number;
  offline_listening_seconds?: number;
  songs_played: number;
  platform: DevicePlatform | null;
}

interface SessionRow {
  user_id: string;
  device_id: string;
  platform: DevicePlatform;
  session_started_at: string;
  last_heartbeat_at: string;
  active_state: UserLiveState;
  current_song_id: string | null;
}

interface SongStatRow {
  song_id: string;
  play_count: number;
  total_listening_seconds: number;
  last_played_at: string;
}

const STALE_SESSION_MS = 180_000; // 3 minutes without heartbeat = offline

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getMondayKey(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  const diff = (dt.getDay() + 6) % 7;
  dt.setDate(dt.getDate() - diff);
  return toIsoDate(dt);
}

function isMissingAnalyticsSchemaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string };
  const msg = (e.message ?? '').toLowerCase();
  return (
    e.code === 'PGRST205' ||
    e.code === 'PGRST202' ||
    e.code === '42P01' ||
    e.code === '42703' ||
    msg.includes('could not find the table') ||
    msg.includes('could not find the function') ||
    msg.includes('does not exist')
  );
}

export async function recordActivityHeartbeat(payload: HeartbeatPayload): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  const totalListening = Math.max(0, Math.round(payload.listeningDeltaSeconds));
  const onlineListening =
    payload.onlineListeningDeltaSeconds !== undefined
      ? Math.max(0, Math.round(payload.onlineListeningDeltaSeconds))
      : payload.isOfflineSync
        ? 0
        : totalListening;
  const offlineListening =
    payload.offlineListeningDeltaSeconds !== undefined
      ? Math.max(0, Math.round(payload.offlineListeningDeltaSeconds))
      : payload.isOfflineSync
        ? totalListening
        : 0;

  const { error } = await supabase.rpc('record_activity_heartbeat', {
    p_batch_id: payload.batchId,
    p_device_id: payload.deviceId,
    p_platform: payload.platform,
    p_active_state: payload.activeState,
    p_activity_date: payload.activityDate,
    p_app_delta_seconds: Math.max(0, Math.round(payload.appDeltaSeconds)),
    p_listening_delta_seconds: totalListening,
    p_songs_played_delta: Math.max(0, Math.round(payload.songsPlayedDelta)),
    p_current_song_id: payload.currentSongId,
    p_song_plays: payload.songPlays,
    p_is_login: Boolean(payload.isLogin),
    p_is_offline_sync: Boolean(payload.isOfflineSync),
    p_online_listening_delta_seconds: onlineListening,
    p_offline_listening_delta_seconds: offlineListening,
    p_recorded_at: payload.recordedAt ?? null,
  });
  if (error) {
    if (isMissingAnalyticsSchemaError(error)) {
      console.warn('[SADify Analytics] Analytics RPC skipped (migration 006/008 pending):', error.message);
      return false;
    }
    throw error;
  }
  return true;
}

export async function markDeviceOffline(deviceId: string): Promise<void> {
  if (!isSupabaseConfigured) return;
  try {
    await supabase.rpc('mark_user_offline', { p_device_id: deviceId });
  } catch {
    // Non-fatal on shutdown
  }
}

export async function fetchAdminAnalyticsData(options: {
  users: UserProfile[];
  songs: Song[];
  presenceByUser: Record<string, PresenceEntry[]>;
}): Promise<AdminAnalyticsDashboardData> {
  const { users, songs, presenceByUser } = options;
  const now = new Date();
  const nowMs = now.getTime();
  const todayKey = toIsoDate(now);

  const monthAgo = new Date(now);
  monthAgo.setDate(monthAgo.getDate() - 29);
  const thirtyDaysAgoKey = toIsoDate(monthAgo);

  const querySince = new Date(now);
  querySince.setDate(querySince.getDate() - 180);
  const sinceKey = toIsoDate(querySince);

  let summaries: SummaryRow[] = [];
  let dailyRows: DailyRow[] = [];
  let sessionRows: SessionRow[] = [];
  let songStatRows: SongStatRow[] = [];
  let schemaWarning: string | null = null;

  if (isSupabaseConfigured) {
    const [sumRes, dayRes, sesRes, songRes] = await Promise.all([
      supabase.from('user_activity_summary').select('*'),
      supabase
        .from('user_activity_daily')
        .select('*')
        .gte('activity_date', sinceKey)
        .order('activity_date', { ascending: false }),
      supabase.from('user_activity_sessions').select('*'),
      supabase
        .from('song_play_stats')
        .select('*')
        .order('play_count', { ascending: false })
        .limit(20),
    ]);

    const errors = [sumRes.error, dayRes.error, sesRes.error, songRes.error].filter(Boolean);
    const nonSchemaError = errors.find((e) => !isMissingAnalyticsSchemaError(e));
    if (nonSchemaError) {
      throw nonSchemaError;
    }

    if (errors.length > 0) {
      schemaWarning =
        'Analytics database tables are not active yet. Run migrations 006_user_activity_analytics.sql and 008_offline_listening_analytics.sql in Supabase SQL Editor to persist usage history.';
      console.warn('[SADify Admin Analytics] Using live presence fallback (migrations 006/008 pending).');
    }

    summaries = sumRes.error ? [] : (sumRes.data as SummaryRow[]) ?? [];
    dailyRows = dayRes.error ? [] : (dayRes.data as DailyRow[]) ?? [];
    sessionRows = sesRes.error ? [] : (sesRes.data as SessionRow[]) ?? [];
    songStatRows = songRes.error ? [] : (songRes.data as SongStatRow[]) ?? [];
  }

  const songMap = new Map(songs.map((s) => [s.id, s]));
  const summaryMap = new Map(summaries.map((s) => [s.user_id, s]));

  const sessionsByUser = new Map<string, SessionRow[]>();
  for (const row of sessionRows) {
    const list = sessionsByUser.get(row.user_id) ?? [];
    list.push(row);
    sessionsByUser.set(row.user_id, list);
  }

  const dailyByUser = new Map<string, DailyRow[]>();
  for (const row of dailyRows) {
    const list = dailyByUser.get(row.user_id) ?? [];
    list.push(row);
    dailyByUser.set(row.user_id, list);
  }

  const approvedUsers = users.filter((u) => u.status === 'approved');
  const pendingUsers = users.filter((u) => u.status === 'pending');

  let onlineUsersCount = 0;
  let listeningUsersCount = 0;
  let idleUsersCount = 0;
  let offlineUsersCount = 0;
  let totalAppSeconds = 0;
  let totalListeningSeconds = 0;
  let totalOnlineListeningSeconds = 0;
  let totalOfflineListeningSeconds = 0;
  let totalSongsPlayed = 0;

  const getDailyOnlineSeconds = (row: DailyRow | undefined): number => {
    if (!row) return 0;
    if (typeof row.online_listening_seconds === 'number') {
      return Math.max(0, row.online_listening_seconds);
    }
    return Math.max(0, Number(row.listening_seconds ?? 0) - Number(row.offline_listening_seconds ?? 0));
  };

  const getDailyOfflineSeconds = (row: DailyRow | undefined): number =>
    Math.max(0, Number(row?.offline_listening_seconds ?? 0));

  const userDetails: UserActivityDetail[] = approvedUsers.map((member) => {
    const summary = summaryMap.get(member.id);
    const livePresences = presenceByUser[member.id] ?? [];
    const userSessions = (sessionsByUser.get(member.id) ?? []).filter((s) => {
      const hbMs = new Date(s.last_heartbeat_at).getTime();
      return Number.isFinite(hbMs) && nowMs - hbMs <= STALE_SESSION_MS && s.active_state !== 'offline';
    });

    // Prioritize real-time Supabase Presence, falling back strictly to non-stale heartbeats
    let liveStatus: UserLiveState = 'offline';
    let livePlatform: DevicePlatform = summary?.platform || 'Web';
    let currentSongId = summary?.current_song_id ?? null;
    let currentSessionSeconds = 0;

    if (livePresences.length > 0) {
      const listeningEntry = livePresences.find((p) => p.active_state === 'listening');
      const onlineEntry = livePresences.find((p) => p.active_state === 'online');
      const picked = listeningEntry ?? onlineEntry ?? livePresences[0];
      liveStatus = picked.active_state === 'offline' ? 'offline' : picked.active_state;
      livePlatform = picked.platform || livePlatform;
      currentSongId = picked.current_song_id ?? currentSongId;
    } else if (userSessions.length > 0) {
      const sorted = [...userSessions].sort(
        (a, b) => new Date(b.last_heartbeat_at).getTime() - new Date(a.last_heartbeat_at).getTime()
      );
      const picked =
        sorted.find((s) => s.active_state === 'listening') ??
        sorted.find((s) => s.active_state === 'online') ??
        sorted[0];
      liveStatus = picked.active_state;
      livePlatform = picked.platform;
      currentSongId = picked.current_song_id;
    }

    if (liveStatus !== 'offline') {
      if (userSessions.length > 0) {
        const latestSession = [...userSessions].sort(
          (a, b) => new Date(b.last_heartbeat_at).getTime() - new Date(a.last_heartbeat_at).getTime()
        )[0];
        const startedMs = new Date(latestSession.session_started_at).getTime();
        currentSessionSeconds = Number.isFinite(startedMs)
          ? Math.max(0, Math.floor((nowMs - startedMs) / 1000))
          : summary?.current_session_seconds ?? 0;
      } else {
        currentSessionSeconds = summary?.current_session_seconds ?? 0;
      }
    }

    if (liveStatus === 'listening') {
      listeningUsersCount += 1;
      onlineUsersCount += 1;
    } else if (liveStatus === 'online') {
      onlineUsersCount += 1;
    } else if (liveStatus === 'idle') {
      idleUsersCount += 1;
    } else {
      offlineUsersCount += 1;
    }

    const memberDaily = dailyByUser.get(member.id) ?? [];
    const todayRow = memberDaily.find((r) => r.activity_date === todayKey);

    const weekTotals = new Map<
      string,
      { app: number; listen: number; onlineListen: number; offlineListen: number; songs: number }
    >();
    for (const r of memberDaily) {
      const wk = getMondayKey(r.activity_date);
      const cur = weekTotals.get(wk) ?? {
        app: 0,
        listen: 0,
        onlineListen: 0,
        offlineListen: 0,
        songs: 0,
      };
      cur.app += r.app_usage_seconds;
      cur.listen += r.listening_seconds;
      cur.onlineListen += getDailyOnlineSeconds(r);
      cur.offlineListen += getDailyOfflineSeconds(r);
      cur.songs += r.songs_played;
      weekTotals.set(wk, cur);
    }

    const lifetimeApp = Number(summary?.lifetime_app_seconds ?? 0);
    const lifetimeListen = Number(summary?.lifetime_listening_seconds ?? 0);
    const lifetimeOfflineListen = Number(summary?.lifetime_offline_listening_seconds ?? 0);
    const lifetimeOnlineListen =
      summary?.lifetime_online_listening_seconds !== undefined
        ? Number(summary.lifetime_online_listening_seconds)
        : Math.max(0, lifetimeListen - lifetimeOfflineListen);
    const lifetimeSongs = Number(summary?.total_songs_played ?? 0);

    totalAppSeconds += lifetimeApp;
    totalListeningSeconds += lifetimeListen;
    totalOnlineListeningSeconds += lifetimeOnlineListen;
    totalOfflineListeningSeconds += lifetimeOfflineListen;
    totalSongsPlayed += lifetimeSongs;

    const currentSongTitle =
      liveStatus === 'listening' && currentSongId ? songMap.get(currentSongId)?.title ?? null : null;

    return {
      user: member,
      liveStatus,
      platform: livePlatform,
      lastLoginAt: summary?.last_login_at ?? null,
      lastActiveAt: summary?.last_active_at ?? null,
      currentSessionSeconds,
      todayAppSeconds: todayRow?.app_usage_seconds ?? 0,
      todayListeningSeconds: todayRow?.listening_seconds ?? 0,
      todayOnlineListeningSeconds: getDailyOnlineSeconds(todayRow),
      todayOfflineListeningSeconds: getDailyOfflineSeconds(todayRow),
      lifetimeAppSeconds: lifetimeApp,
      lifetimeListeningSeconds: lifetimeListen,
      lifetimeOnlineListeningSeconds: lifetimeOnlineListen,
      lifetimeOfflineListeningSeconds: lifetimeOfflineListen,
      totalSongsPlayed: lifetimeSongs,
      currentSongTitle,
      dailyHistory: memberDaily.slice(0, 7).map((r) => ({
        date: r.activity_date,
        appSeconds: r.app_usage_seconds,
        listeningSeconds: r.listening_seconds,
        onlineListeningSeconds: getDailyOnlineSeconds(r),
        offlineListeningSeconds: getDailyOfflineSeconds(r),
        songsPlayed: r.songs_played,
      })),
      weeklyHistory: Array.from(weekTotals.entries())
        .sort((a, b) => b[0].localeCompare(a[0]))
        .slice(0, 4)
        .map(([wk, val]) => ({
          weekLabel: wk,
          appSeconds: val.app,
          listeningSeconds: val.listen,
          onlineListeningSeconds: val.onlineListen,
          offlineListeningSeconds: val.offlineListen,
          songsPlayed: val.songs,
        })),
    };
  });

  // Sort online/listening first, then most recently active
  const statusRank: Record<UserLiveState, number> = {
    listening: 0,
    online: 1,
    idle: 2,
    offline: 3,
  };
  userDetails.sort((a, b) => {
    const rankDiff = statusRank[a.liveStatus] - statusRank[b.liveStatus];
    if (rankDiff !== 0) return rankDiff;
    return (b.lastActiveAt ?? '').localeCompare(a.lastActiveAt ?? '');
  });

  // DAU & MAU from daily rollup
  const dauUsers = new Set<string>();
  const mauUsers = new Set<string>();
  for (const r of dailyRows) {
    if (r.app_usage_seconds > 0 || r.listening_seconds > 0 || r.songs_played > 0) {
      if (r.activity_date === todayKey) dauUsers.add(r.user_id);
      if (r.activity_date >= thirtyDaysAgoKey) mauUsers.add(r.user_id);
    }
  }
  for (const detail of userDetails) {
    if (detail.liveStatus === 'online' || detail.liveStatus === 'listening') {
      dauUsers.add(detail.user.id);
      mauUsers.add(detail.user.id);
    }
  }

  // Daily chart (last 14 days)
  const dailyChart: DailyBucketStat[] = [];
  for (let i = 13; i >= 0; i -= 1) {
    const dt = new Date(now);
    dt.setDate(dt.getDate() - i);
    const key = toIsoDate(dt);
    const rows = dailyRows.filter((r) => r.activity_date === key);
    const label = dt.toLocaleDateString([], { month: 'short', day: 'numeric' });
    dailyChart.push({
      key,
      label,
      appSeconds: rows.reduce((s, r) => s + r.app_usage_seconds, 0),
      listeningSeconds: rows.reduce((s, r) => s + r.listening_seconds, 0),
      onlineListeningSeconds: rows.reduce((s, r) => s + getDailyOnlineSeconds(r), 0),
      offlineListeningSeconds: rows.reduce((s, r) => s + getDailyOfflineSeconds(r), 0),
      songsPlayed: rows.reduce((s, r) => s + r.songs_played, 0),
      activeUsers: new Set(rows.map((r) => r.user_id)).size,
    });
  }

  // Weekly chart (last 8 weeks)
  const weeklyChart: DailyBucketStat[] = [];
  for (let w = 7; w >= 0; w -= 1) {
    const dt = new Date(now);
    dt.setDate(dt.getDate() - w * 7);
    const weekStartKey = getMondayKey(toIsoDate(dt));
    const endDt = new Date(weekStartKey);
    endDt.setDate(endDt.getDate() + 6);
    const weekEndKey = toIsoDate(endDt);
    const rows = dailyRows.filter(
      (r) => r.activity_date >= weekStartKey && r.activity_date <= weekEndKey
    );
    const label = new Date(weekStartKey).toLocaleDateString([], { month: 'short', day: 'numeric' });
    weeklyChart.push({
      key: weekStartKey,
      label,
      appSeconds: rows.reduce((s, r) => s + r.app_usage_seconds, 0),
      listeningSeconds: rows.reduce((s, r) => s + r.listening_seconds, 0),
      onlineListeningSeconds: rows.reduce((s, r) => s + getDailyOnlineSeconds(r), 0),
      offlineListeningSeconds: rows.reduce((s, r) => s + getDailyOfflineSeconds(r), 0),
      songsPlayed: rows.reduce((s, r) => s + r.songs_played, 0),
      activeUsers: new Set(rows.map((r) => r.user_id)).size,
    });
  }

  // Monthly chart (last 6 months)
  const monthlyChart: DailyBucketStat[] = [];
  for (let m = 5; m >= 0; m -= 1) {
    const dt = new Date(now.getFullYear(), now.getMonth() - m, 1);
    const ym = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    const rows = dailyRows.filter((r) => r.activity_date.startsWith(ym));
    const label = dt.toLocaleDateString([], { month: 'short', year: '2-digit' });
    monthlyChart.push({
      key: ym,
      label,
      appSeconds: rows.reduce((s, r) => s + r.app_usage_seconds, 0),
      listeningSeconds: rows.reduce((s, r) => s + r.listening_seconds, 0),
      onlineListeningSeconds: rows.reduce((s, r) => s + getDailyOnlineSeconds(r), 0),
      offlineListeningSeconds: rows.reduce((s, r) => s + getDailyOfflineSeconds(r), 0),
      songsPlayed: rows.reduce((s, r) => s + r.songs_played, 0),
      activeUsers: new Set(rows.map((r) => r.user_id)).size,
    });
  }

  const topSongs: TopPlayedSongStat[] = songStatRows
    .map((row) => {
      const song = songMap.get(row.song_id);
      if (!song) return null;
      return {
        song,
        playCount: Number(row.play_count ?? 0),
        listeningSeconds: Number(row.total_listening_seconds ?? 0),
        lastPlayedAt: row.last_played_at,
      };
    })
    .filter((x): x is TopPlayedSongStat => Boolean(x))
    .slice(0, 10);

  return {
    totalRegisteredUsers: users.length,
    approvedUsersCount: approvedUsers.length,
    pendingUsersCount: pendingUsers.length,
    onlineUsersCount,
    listeningUsersCount,
    idleUsersCount,
    offlineUsersCount,
    dailyActiveUsers: dauUsers.size,
    monthlyActiveUsers: mauUsers.size,
    totalAppSeconds,
    totalListeningSeconds,
    totalOnlineListeningSeconds,
    totalOfflineListeningSeconds,
    totalSongsPlayed,
    schemaWarning,
    dailyChart,
    weeklyChart,
    monthlyChart,
    topSongs,
    userDetails,
  };
}
