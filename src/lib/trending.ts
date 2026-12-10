import { isSupabaseConfigured, supabase } from './supabase';

export const TRENDING_PLAYLIST_SYSTEM_KEY = 'sadify_trending';
export const CANONICAL_TRENDING_PLAYLIST_ID = '5ad1f400-0000-4000-8000-000000000001';

export interface ActiveTrendingItem {
  trending_id: string;
  song_id: string;
  announcement_message: string;
  duration_days: number;
  starts_at: string;
  expires_at: string;
  trending_playlist_id: string | null;
  server_now: string;
}

export type TrendingLifecycleStatus = 'active' | 'scheduled' | 'expired' | 'removed';

export interface TrendingAnalyticsRow {
  trending_id: string;
  song_id: string;
  title: string;
  artist: string;
  album: string;
  language: string;
  genre: string;
  cover_r2_key: string | null;
  duration_seconds: number;
  announcement_message: string;
  duration_days: number;
  starts_at: string;
  expires_at: string;
  removed_at: string | null;
  created_at: string;
  status: TrendingLifecycleStatus;
  plays_count: number;
  unique_listeners: number;
  downloads_count: number;
  impressions_count: number;
}

const SEEN_STORAGE_PREFIX = 'sadify_trending_seen_v1_';

interface StoredTrendingDismissal {
  dismissedFingerprint: string;
  seenEntryIds: string[];
}

export function buildTrendingFingerprint(items: readonly Pick<ActiveTrendingItem, 'trending_id'>[]): string {
  return [...items]
    .map((item) => item.trending_id)
    .sort()
    .join(',');
}

function readSeenState(userId: string): StoredTrendingDismissal {
  if (typeof window === 'undefined' || !userId) {
    return { dismissedFingerprint: '', seenEntryIds: [] };
  }
  try {
    const raw = window.localStorage.getItem(`${SEEN_STORAGE_PREFIX}${userId}`);
    if (!raw) return { dismissedFingerprint: '', seenEntryIds: [] };
    const parsed = JSON.parse(raw) as Partial<StoredTrendingDismissal>;
    return {
      dismissedFingerprint: typeof parsed.dismissedFingerprint === 'string' ? parsed.dismissedFingerprint : '',
      seenEntryIds: Array.isArray(parsed.seenEntryIds)
        ? parsed.seenEntryIds.filter((id): id is string => typeof id === 'string')
        : [],
    };
  } catch {
    return { dismissedFingerprint: '', seenEntryIds: [] };
  }
}

export function shouldShowTrendingPopup(
  items: readonly ActiveTrendingItem[],
  userId: string | null | undefined
): { shouldShow: boolean; fingerprint: string } {
  if (!userId || items.length === 0) {
    return { shouldShow: false, fingerprint: '' };
  }
  const fingerprint = buildTrendingFingerprint(items);
  const stored = readSeenState(userId);
  const seenSet = new Set(stored.seenEntryIds);
  const hasNewCampaign = items.some((item) => !seenSet.has(item.trending_id));
  return {
    shouldShow: hasNewCampaign,
    fingerprint,
  };
}

export function markTrendingPopupDismissed(
  items: readonly Pick<ActiveTrendingItem, 'trending_id'>[],
  userId: string | null | undefined
): void {
  if (typeof window === 'undefined' || !userId || items.length === 0) return;
  try {
    const prev = readSeenState(userId);
    const mergedSeen = Array.from(
      new Set([...prev.seenEntryIds, ...items.map((item) => item.trending_id)])
    ).slice(-120);
    const next: StoredTrendingDismissal = {
      dismissedFingerprint: buildTrendingFingerprint(items),
      seenEntryIds: mergedSeen,
    };
    window.localStorage.setItem(`${SEEN_STORAGE_PREFIX}${userId}`, JSON.stringify(next));
  } catch {
    // Ignore storage limits
  }
}

export function formatRemainingTrendingWindow(expiresAtIso: string, referenceIso?: string): string {
  const end = new Date(expiresAtIso).getTime();
  const now = referenceIso ? new Date(referenceIso).getTime() : Date.now();
  const diffMs = Math.max(0, end - now);
  if (diffMs <= 0) return 'Ended';
  const totalMins = Math.ceil(diffMs / 60_000);
  if (totalMins < 60) return `${totalMins}m left`;
  const totalHours = Math.floor(totalMins / 60);
  if (totalHours < 24) return `${totalHours}h left`;
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return remHours > 0 ? `${days}d ${remHours}h left` : `${days}d left`;
}

export async function fetchActiveTrending(): Promise<ActiveTrendingItem[]> {
  if (!isSupabaseConfigured) return [];
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return [];
  const { data, error } = await supabase.rpc('sadify_get_active_trending');
  if (error) throw new Error(error.message);
  return ((data ?? []) as ActiveTrendingItem[]).map((row) => ({
    ...row,
    duration_days: Number(row.duration_days ?? 0),
  }));
}

export async function recordTrendingImpressions(
  trendingIds: string[],
  fingerprint: string
): Promise<void> {
  if (!isSupabaseConfigured || !trendingIds.length || !fingerprint) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  try {
    await supabase.rpc('sadify_record_trending_impressions', {
      p_trending_ids: trendingIds,
      p_fingerprint: fingerprint,
    });
  } catch {
    // Non-fatal telemetry failure must not block listening
  }
}

export async function recordTrendingEvent(
  songId: string,
  eventType: 'play' | 'download_completed',
  eventKey: string
): Promise<void> {
  if (!isSupabaseConfigured || !songId || !eventKey) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  try {
    await supabase.rpc('sadify_record_trending_event', {
      p_song_id: songId,
      p_event_type: eventType,
      p_event_key: eventKey,
    });
  } catch {
    // Non-fatal analytics tracking
  }
}

export async function upsertTrendingSongs(input: {
  songIds: string[];
  durationDays: number;
  startsAtIso?: string | null;
  announcementMessage?: string;
}): Promise<void> {
  if (!isSupabaseConfigured) throw new Error('Supabase configuration required.');
  const { error } = await supabase.rpc('sadify_upsert_trending_songs', {
    p_song_ids: input.songIds,
    p_duration_days: input.durationDays,
    p_starts_at: input.startsAtIso ?? null,
    p_announcement_message: input.announcementMessage ?? '',
  });
  if (error) throw new Error(error.message);
}

export async function updateTrendingSong(input: {
  trendingId: string;
  startsAtIso?: string | null;
  expiresAtIso?: string | null;
  durationDays?: number | null;
  announcementMessage?: string | null;
  remove?: boolean;
}): Promise<void> {
  if (!isSupabaseConfigured) throw new Error('Supabase configuration required.');
  const { error } = await supabase.rpc('sadify_update_trending_song', {
    p_trending_id: input.trendingId,
    p_starts_at: input.startsAtIso ?? null,
    p_expires_at: input.expiresAtIso ?? null,
    p_duration_days: input.durationDays ?? null,
    p_announcement_message: input.announcementMessage ?? null,
    p_remove: Boolean(input.remove),
  });
  if (error) throw new Error(error.message);
}

export async function fetchTrendingAnalytics(): Promise<TrendingAnalyticsRow[]> {
  if (!isSupabaseConfigured) return [];
  const { data, error } = await supabase.rpc('sadify_get_trending_analytics');
  if (error) throw new Error(error.message);
  return ((data ?? []) as TrendingAnalyticsRow[]).map((row) => ({
    ...row,
    duration_days: Number(row.duration_days ?? 0),
    plays_count: Number(row.plays_count ?? 0),
    unique_listeners: Number(row.unique_listeners ?? 0),
    downloads_count: Number(row.downloads_count ?? 0),
    impressions_count: Number(row.impressions_count ?? 0),
  }));
}
