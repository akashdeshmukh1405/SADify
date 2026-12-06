import { getSongLanguage } from '../../lib/songClassification';
import {
  Activity,
  BarChart3,
  ChevronDown,
  ChevronUp,
  Clock,
  Headphones,
  Monitor,
  Music2,
  RefreshCw,
  Smartphone,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useLibrary } from '../../context/LibraryContext';
import { subscribeToPresenceState } from '../../lib/activityTracker';
import {
  fetchAdminAnalyticsData,
  type AdminAnalyticsDashboardData,
  type DailyBucketStat,
  type DevicePlatform,
  type PresenceEntry,
  type UserLiveState,
} from '../../lib/analytics';
import { isSupabaseConfigured } from '../../lib/supabase';
import { ArtworkTile } from '../common/ArtworkTile';

type ChartPeriod = 'daily' | 'weekly' | 'monthly';

function formatHumanSeconds(totalSeconds: number): string {
  const secs = Math.max(0, Math.floor(totalSeconds));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}h ${remMins}m` : `${hrs}h`;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Never';
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function renderStatusBadge(status: UserLiveState) {
  switch (status) {
    case 'listening':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-primary/20 px-2.5 py-0.5 text-[10px] font-semibold text-accent-primary">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-primary" />
          Listening
        </span>
      );
    case 'online':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          Online
        </span>
      );
    case 'idle':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400/15 px-2.5 py-0.5 text-[10px] font-semibold text-amber-300">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
          Idle
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-bg-surface px-2.5 py-0.5 text-[10px] font-semibold text-text-muted">
          <span className="h-1.5 w-1.5 rounded-full bg-slate-500" />
          Offline
        </span>
      );
  }
}

function renderPlatformBadge(platform: DevicePlatform) {
  const Icon = platform === 'Web' ? Monitor : Smartphone;
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-bg-elevated px-2 py-0.5 text-[10px] font-medium text-text-muted">
      <Icon className="h-3 w-3" />
      {platform}
    </span>
  );
}

export function UserAnalyticsSection() {
  const { isAdmin } = useAuth();
  const { users, songs } = useLibrary();

  const [presenceByUser, setPresenceByUser] = useState<Record<string, PresenceEntry[]>>({});
  const [analytics, setAnalytics] = useState<AdminAnalyticsDashboardData | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [chartPeriod, setChartPeriod] = useState<ChartPeriod>('daily');
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);

  const loadAnalytics = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchAdminAnalyticsData({
        users: users ?? [],
        songs: songs ?? [],
        presenceByUser: presenceByUser ?? {},
      });
      setAnalytics(data);
    } catch (err) {
      const errObj = err as { message?: string; code?: string } | null;
      const msg =
        err instanceof Error
          ? err.message
          : errObj?.message
            ? `${errObj.code ? `${errObj.code}: ` : ''}${errObj.message}`
            : 'Unable to load analytics.';
      console.error('[SADify Admin Analytics] Failed to load analytics:', err);
      setErrorMsg(msg);
    } finally {
      setLoading(false);
    }
  }, [isAdmin, users, songs, presenceByUser]);

  // Subscribe to shared Realtime Presence snapshot maintained by activityTracker
  useEffect(() => {
    if (!isAdmin || !isSupabaseConfigured) return;
    return subscribeToPresenceState((grouped) => {
      setPresenceByUser(grouped);
    });
  }, [isAdmin]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  useEffect(() => {
    if (!isAdmin) return;
    const timer = window.setInterval(() => {
      void loadAnalytics();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [isAdmin, loadAnalytics]);

  const activeChartBuckets: DailyBucketStat[] = useMemo(() => {
    if (!analytics) return [];
    if (chartPeriod === 'weekly') return analytics.weeklyChart;
    if (chartPeriod === 'monthly') return analytics.monthlyChart;
    return analytics.dailyChart;
  }, [analytics, chartPeriod]);

  const maxChartSeconds = useMemo(() => {
    let maxVal = 60;
    for (const b of activeChartBuckets) {
      maxVal = Math.max(
        maxVal,
        b.appSeconds,
        b.onlineListeningSeconds,
        b.offlineListeningSeconds
      );
    }
    return maxVal;
  }, [activeChartBuckets]);

  if (!isAdmin) return null;

  return (
    <section className="space-y-4 rounded-3xl border border-white/5 bg-bg-elevated p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-accent-primary" />
          <div>
            <h2 className="text-sm font-bold text-text-primary">Live User Analytics</h2>
            <p className="text-[11px] text-text-muted">
              Realtime presence, online & offline listening, and Media3 background analytics
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void loadAnalytics()}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/10 bg-bg-primary px-3 text-xs font-medium text-text-primary hover:bg-bg-surface disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {errorMsg && (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {errorMsg}
        </p>
      )}

      {analytics?.schemaWarning && (
        <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
          {analytics.schemaWarning}
        </p>
      )}

      {!analytics && loading && !errorMsg && (
        <div className="rounded-2xl border border-white/5 bg-bg-primary px-4 py-6 text-center text-xs text-text-muted">
          Loading live user analytics...
        </div>
      )}

      {analytics && (
        <>
          {/* Global KPI Overview Grid */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-2xl border border-white/5 bg-bg-primary p-3">
              <p className="text-[11px] text-text-muted">Registered Users</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-text-primary">
                {analytics.totalRegisteredUsers}
              </p>
              <p className="text-[10px] text-amber-300">
                {analytics.pendingUsersCount} pending approval
              </p>
            </div>

            <div className="rounded-2xl border border-white/5 bg-bg-primary p-3">
              <p className="text-[11px] text-text-muted">Online / Listening</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-accent-primary">
                {analytics.onlineUsersCount} / {analytics.listeningUsersCount}
              </p>
              <p className="text-[10px] text-text-muted">
                {analytics.offlineUsersCount} offline • {analytics.idleUsersCount} idle
              </p>
            </div>

            <div className="rounded-2xl border border-white/5 bg-bg-primary p-3">
              <p className="text-[11px] text-text-muted">DAU / MAU</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-text-primary">
                {analytics.dailyActiveUsers} / {analytics.monthlyActiveUsers}
              </p>
              <p className="text-[10px] text-text-muted">Daily & 30-day active</p>
            </div>

            <div className="rounded-2xl border border-white/5 bg-bg-primary p-3">
              <p className="text-[11px] text-text-muted">Total App Usage</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-[#818CF8]">
                {formatHumanSeconds(analytics.totalAppSeconds)}
              </p>
              <p className="text-[10px] text-text-muted">Active foreground time</p>
            </div>

            <div className="rounded-2xl border border-white/5 bg-bg-primary p-3">
              <p className="text-[11px] text-text-muted">Online Listening</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-emerald-400">
                {formatHumanSeconds(analytics.totalOnlineListeningSeconds)}
              </p>
              <p className="text-[10px] text-text-muted">Streamed with internet</p>
            </div>

            <div className="rounded-2xl border border-white/5 bg-bg-primary p-3">
              <p className="text-[11px] text-text-muted">Offline Listening</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-amber-400">
                {formatHumanSeconds(analytics.totalOfflineListeningSeconds)}
              </p>
              <p className="text-[10px] text-text-muted">Downloaded without internet</p>
            </div>

            <div className="rounded-2xl border border-white/5 bg-bg-primary p-3">
              <p className="text-[11px] text-text-muted">Combined Lifetime Listening</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-accent-primary">
                {formatHumanSeconds(analytics.totalListeningSeconds)}
              </p>
              <p className="text-[10px] text-text-muted">Online + Offline total</p>
            </div>

            <div className="rounded-2xl border border-white/5 bg-bg-primary p-3">
              <p className="text-[11px] text-text-muted">Total Songs Played</p>
              <p className="mt-1 text-lg font-bold tabular-nums text-accent-secondary">
                {analytics.totalSongsPlayed.toLocaleString()}
              </p>
              <p className="text-[10px] text-text-muted">Online + Offline plays</p>
            </div>
          </div>

          {/* Daily / Weekly / Monthly Activity Charts */}
          <div className="space-y-3 rounded-2xl border border-white/5 bg-bg-primary p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BarChart3 className="h-4 w-4 text-accent-secondary" />
                <h3 className="text-xs font-bold text-text-primary">Activity Breakdown</h3>
              </div>

              <div className="flex gap-1 rounded-xl border border-white/10 bg-bg-elevated p-0.5">
                {(
                  [
                    { id: 'daily', label: 'Daily' },
                    { id: 'weekly', label: 'Weekly' },
                    { id: 'monthly', label: 'Monthly' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setChartPeriod(tab.id)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      chartPeriod === tab.id
                        ? 'bg-accent-primary text-bg-primary'
                        : 'text-text-muted hover:text-text-primary'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-[11px] text-text-muted">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#6366F1]" />
                App Usage
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#10B981]" />
                Online Listening
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#F59E0B]" />
                Offline Listening
              </span>
            </div>

            <div className="flex h-40 items-end gap-1.5 overflow-x-auto pb-1 pt-2">
              {activeChartBuckets.map((bucket) => {
                const appHeightPct = Math.max(
                  bucket.appSeconds > 0 ? 6 : 2,
                  Math.round((bucket.appSeconds / maxChartSeconds) * 100)
                );
                const onlineHeightPct = Math.max(
                  bucket.onlineListeningSeconds > 0 ? 6 : 2,
                  Math.round((bucket.onlineListeningSeconds / maxChartSeconds) * 100)
                );
                const offlineHeightPct = Math.max(
                  bucket.offlineListeningSeconds > 0 ? 6 : 2,
                  Math.round((bucket.offlineListeningSeconds / maxChartSeconds) * 100)
                );
                return (
                  <div
                    key={bucket.key}
                    title={`${bucket.label}: App ${formatHumanSeconds(bucket.appSeconds)}, Online ${formatHumanSeconds(bucket.onlineListeningSeconds)}, Offline ${formatHumanSeconds(bucket.offlineListeningSeconds)} (Combined ${formatHumanSeconds(bucket.listeningSeconds)}), ${bucket.songsPlayed} plays, ${bucket.activeUsers} active users`}
                    className="flex min-w-[40px] flex-1 flex-col items-center gap-1.5"
                  >
                    <div className="flex h-28 w-full items-end justify-center gap-0.5">
                      <div
                        className="w-2 rounded-t bg-[#6366F1]/85 transition-all"
                        style={{ height: `${appHeightPct}%` }}
                      />
                      <div
                        className="w-2 rounded-t bg-[#10B981] transition-all"
                        style={{ height: `${onlineHeightPct}%` }}
                      />
                      <div
                        className="w-2 rounded-t bg-[#F59E0B] transition-all"
                        style={{ height: `${offlineHeightPct}%` }}
                      />
                    </div>
                    <span className="truncate text-[9px] text-text-muted">{bucket.label}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Most Played Songs */}
          <div className="space-y-2.5 rounded-2xl border border-white/5 bg-bg-primary p-3.5">
            <div className="flex items-center gap-2">
              <Music2 className="h-4 w-4 text-accent-primary" />
              <h3 className="text-xs font-bold text-text-primary">Most Played Songs</h3>
            </div>

            {analytics.topSongs.length === 0 ? (
              <p className="py-3 text-center text-xs text-text-muted">
                No song play counts recorded yet.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                {analytics.topSongs.map((entry, idx) => (
                  <div
                    key={entry.song.id}
                    className="flex items-center gap-2.5 rounded-xl border border-white/5 bg-bg-elevated px-2.5 py-2"
                  >
                    <span className="w-5 text-center text-xs font-bold text-accent-primary">
                      #{idx + 1}
                    </span>
                    <ArtworkTile song={entry.song} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-text-primary">
                        {entry.song.title}
                      </p>
                      <p className="truncate text-[11px] text-text-muted">
                        {entry.song.artist} • {getSongLanguage(entry.song)}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-xs font-bold tabular-nums text-accent-primary">
                        {entry.playCount} plays
                      </p>
                      <p className="text-[10px] tabular-nums text-text-muted">
                        {formatHumanSeconds(entry.listeningSeconds)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Individual User Analytics */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-accent-primary" />
                <h3 className="text-xs font-bold text-text-primary">
                  Individual User Analytics ({analytics.userDetails.length})
                </h3>
              </div>
            </div>

            <div className="space-y-2">
              {analytics.userDetails.map((detail) => {
                const isExpanded = expandedUserId === detail.user.id;
                return (
                  <div
                    key={detail.user.id}
                    className="rounded-2xl border border-white/5 bg-bg-primary p-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="truncate text-sm font-bold text-text-primary">
                            {detail.user.display_name}
                          </p>
                          {renderStatusBadge(detail.liveStatus)}
                          {renderPlatformBadge(detail.platform)}
                        </div>
                        {detail.currentSongTitle && (
                          <p className="mt-1 flex items-center gap-1 truncate text-[11px] font-medium text-accent-primary">
                            <Headphones className="h-3 w-3 shrink-0" />
                            Listening: {detail.currentSongTitle}
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          setExpandedUserId((prev) =>
                            prev === detail.user.id ? null : detail.user.id
                          )
                        }
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-white/10 bg-bg-elevated px-2.5 text-[11px] font-medium text-text-muted hover:text-text-primary"
                      >
                        History
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>

                    <div className="mt-2.5 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-3 lg:grid-cols-5">
                      <div className="rounded-xl bg-bg-elevated px-2.5 py-2">
                        <p className="text-[10px] text-text-muted">Today Listening</p>
                        <p className="mt-0.5 font-semibold tabular-nums text-accent-primary">
                          {formatHumanSeconds(detail.todayListeningSeconds)}
                        </p>
                        <p className="text-[10px] tabular-nums text-text-muted">
                          <span className="text-emerald-400">
                            On {formatHumanSeconds(detail.todayOnlineListeningSeconds)}
                          </span>{' '}
                          •{' '}
                          <span className="text-amber-400">
                            Off {formatHumanSeconds(detail.todayOfflineListeningSeconds)}
                          </span>
                        </p>
                      </div>

                      <div className="rounded-xl bg-bg-elevated px-2.5 py-2">
                        <p className="text-[10px] text-text-muted">Lifetime Listening</p>
                        <p className="mt-0.5 font-semibold tabular-nums text-accent-primary">
                          {formatHumanSeconds(detail.lifetimeListeningSeconds)}
                        </p>
                        <p className="text-[10px] tabular-nums text-text-muted">
                          <span className="text-emerald-400">
                            On {formatHumanSeconds(detail.lifetimeOnlineListeningSeconds)}
                          </span>{' '}
                          •{' '}
                          <span className="text-amber-400">
                            Off {formatHumanSeconds(detail.lifetimeOfflineListeningSeconds)}
                          </span>
                        </p>
                      </div>

                      <div className="rounded-xl bg-bg-elevated px-2.5 py-2">
                        <p className="text-[10px] text-text-muted">App Usage (Today / Life)</p>
                        <p className="mt-0.5 font-semibold tabular-nums text-text-primary">
                          {formatHumanSeconds(detail.todayAppSeconds)} /{' '}
                          {formatHumanSeconds(detail.lifetimeAppSeconds)}
                        </p>
                      </div>

                      <div className="rounded-xl bg-bg-elevated px-2.5 py-2">
                        <p className="text-[10px] text-text-muted">Session / Plays</p>
                        <p className="mt-0.5 font-semibold tabular-nums text-text-primary">
                          {formatHumanSeconds(detail.currentSessionSeconds)} •{' '}
                          {detail.totalSongsPlayed} plays
                        </p>
                      </div>

                      <div className="col-span-2 rounded-xl bg-bg-elevated px-2.5 py-2 sm:col-span-1">
                        <p className="flex items-center gap-1 text-[10px] text-text-muted">
                          <Clock className="h-3 w-3" />
                          Last Active
                        </p>
                        <p className="mt-0.5 truncate font-semibold text-text-primary">
                          {formatDateTime(detail.lastActiveAt)}
                        </p>
                      </div>
                    </div>

                    <p className="mt-2 text-[10px] text-text-muted">
                      Last login: {formatDateTime(detail.lastLoginAt)}
                    </p>

                    {isExpanded && (
                      <div className="mt-3 grid gap-3 border-t border-white/5 pt-3 sm:grid-cols-2">
                        <div>
                          <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                            Daily History (Last 7 Days)
                          </p>
                          {detail.dailyHistory.length === 0 ? (
                            <p className="text-[11px] text-text-muted">No daily activity yet.</p>
                          ) : (
                            <div className="space-y-1">
                              {detail.dailyHistory.map((d) => (
                                <div
                                  key={d.date}
                                  className="flex flex-wrap items-center justify-between gap-1 rounded-lg bg-bg-elevated px-2.5 py-1.5 text-[11px]"
                                >
                                  <span className="text-text-muted">{d.date}</span>
                                  <span className="tabular-nums text-text-primary">
                                    App {formatHumanSeconds(d.appSeconds)} •{' '}
                                    <span className="text-emerald-400">
                                      On {formatHumanSeconds(d.onlineListeningSeconds)}
                                    </span>{' '}
                                    /{' '}
                                    <span className="text-amber-400">
                                      Off {formatHumanSeconds(d.offlineListeningSeconds)}
                                    </span>{' '}
                                    ({d.songsPlayed} plays)
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div>
                          <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                            Weekly History (Last 4 Weeks)
                          </p>
                          {detail.weeklyHistory.length === 0 ? (
                            <p className="text-[11px] text-text-muted">No weekly activity yet.</p>
                          ) : (
                            <div className="space-y-1">
                              {detail.weeklyHistory.map((w) => (
                                <div
                                  key={w.weekLabel}
                                  className="flex flex-wrap items-center justify-between gap-1 rounded-lg bg-bg-elevated px-2.5 py-1.5 text-[11px]"
                                >
                                  <span className="text-text-muted">Wk {w.weekLabel}</span>
                                  <span className="tabular-nums text-text-primary">
                                    App {formatHumanSeconds(w.appSeconds)} •{' '}
                                    <span className="text-emerald-400">
                                      On {formatHumanSeconds(w.onlineListeningSeconds)}
                                    </span>{' '}
                                    /{' '}
                                    <span className="text-amber-400">
                                      Off {formatHumanSeconds(w.offlineListeningSeconds)}
                                    </span>{' '}
                                    ({w.songsPlayed} plays)
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
