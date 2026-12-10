import { CalendarClock, Clock, Eye, Flame, Pencil, Plus, RefreshCw, Search, Trash2, Users } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useLibrary } from '../../context/LibraryContext';
import { getSongLanguage, getSongMood, songSearchText } from '../../lib/songClassification';
import {
  fetchTrendingAnalytics,
  formatRemainingTrendingWindow,
  updateTrendingSong,
  upsertTrendingSongs,
  type ActiveTrendingItem,
  type TrendingAnalyticsRow,
  type TrendingLifecycleStatus,
} from '../../lib/trending';
import type { Song } from '../../types';
import { ArtworkTile } from '../common/ArtworkTile';
import { useTrending } from '../trending/TrendingAnnouncementProvider';

const DURATION_PRESETS = [1, 3, 7, 15] as const;

function toLocalDateTimeInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown';
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function AdminTrendingSection() {
  const { user, isAdmin, isOfflineSession } = useAuth();
  const { songs } = useLibrary();
  const { refreshTrending, openTrendingPreview } = useTrending();

  const canManage = Boolean(
    user && isAdmin && user.status === 'approved' && user.is_active && !user.must_change_password && !isOfflineSession
  );

  const [rows, setRows] = useState<TrendingAnalyticsRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [savingBatch, setSavingBatch] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Composer state
  const [songQuery, setSongQuery] = useState('');
  const [selectedSongIds, setSelectedSongIds] = useState<string[]>([]);
  const [durationMode, setDurationMode] = useState<'preset' | 'custom'>('preset');
  const [durationDays, setDurationDays] = useState<number>(3);
  const [customDaysInput, setCustomDaysInput] = useState('5');
  const [publishMode, setPublishMode] = useState<'now' | 'schedule'>('now');
  const [scheduledLocal, setScheduledLocal] = useState(() => toLocalDateTimeInput(new Date(Date.now() + 3_600_000)));
  const [announcementMessage, setAnnouncementMessage] = useState('');

  // History / Analytics filter & inline edit
  const [statusTab, setStatusTab] = useState<'all' | TrendingLifecycleStatus>('all');
  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const [editDaysInput, setEditDaysInput] = useState('3');
  const [editStartLocal, setEditStartLocal] = useState('');
  const [editMessage, setEditMessage] = useState('');

  const loadAnalytics = useCallback(async () => {
    if (!canManage) return;
    setLoading(true);
    setError('');
    try {
      const data = await fetchTrendingAnalytics();
      setRows(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load trending analytics.');
    } finally {
      setLoading(false);
    }
  }, [canManage]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const effectiveDuration = useMemo(() => {
    if (durationMode === 'preset') return durationDays;
    const parsed = Number(customDaysInput);
    return Number.isFinite(parsed) && parsed > 0 && parsed <= 365 ? parsed : 3;
  }, [durationMode, durationDays, customDaysInput]);

  const filteredCatalogue = useMemo(() => {
    const q = songQuery.trim().toLowerCase();
    const list = q ? songs.filter((song) => songSearchText(song).includes(q)) : songs;
    return list.slice(0, 60);
  }, [songs, songQuery]);

  const songMap = useMemo(() => new Map(songs.map((song) => [song.id, song])), [songs]);

  const summary = useMemo(() => {
    return rows.reduce(
      (acc, row) => {
        if (row.status === 'active') acc.active += 1;
        else if (row.status === 'scheduled') acc.scheduled += 1;
        else if (row.status === 'expired') acc.expired += 1;
        acc.plays += row.plays_count;
        acc.downloads += row.downloads_count;
        acc.impressions += row.impressions_count;
        return acc;
      },
      { active: 0, scheduled: 0, expired: 0, plays: 0, downloads: 0, impressions: 0 }
    );
  }, [rows]);

  const filteredRows = useMemo(() => {
    if (statusTab === 'all') return rows;
    return rows.filter((row) => row.status === statusTab);
  }, [rows, statusTab]);

  if (!canManage) return null;

  const toggleSongSelection = (songId: string) => {
    setSelectedSongIds((prev) =>
      prev.includes(songId) ? prev.filter((id) => id !== songId) : [...prev, songId]
    );
  };

  const handlePreviewPopup = () => {
    const targetIds = selectedSongIds.length > 0
      ? selectedSongIds
      : rows.filter((r) => r.status === 'active').map((r) => r.song_id);
    if (targetIds.length === 0) {
      setError('Select at least one song (or have an active trending song) to preview the popup.');
      return;
    }
    setError('');
    const now = Date.now();
    const startsAt = publishMode === 'schedule' && scheduledLocal ? new Date(scheduledLocal) : new Date(now);
    const startMs = Number.isNaN(startsAt.getTime()) ? now : startsAt.getTime();
    const expiresAt = new Date(startMs + effectiveDuration * 86_400_000).toISOString();
    const items: ActiveTrendingItem[] = targetIds.map((songId, index) => ({
      trending_id: `preview-${index}-${songId}`,
      song_id: songId,
      announcement_message: announcementMessage.trim(),
      duration_days: effectiveDuration,
      starts_at: new Date(startMs).toISOString(),
      expires_at: expiresAt,
      trending_playlist_id: '5ad1f400-0000-4000-8000-000000000001',
      server_now: new Date(now).toISOString(),
    }));
    openTrendingPreview(items);
  };

  const handlePublish = async () => {
    if (selectedSongIds.length === 0 || savingBatch) return;
    if (durationMode === 'custom') {
      const parsed = Number(customDaysInput);
      if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 365) {
        setError('Custom trending duration must be between 0.1 and 365 days.');
        return;
      }
    }
    let startsAtIso: string | null = null;
    if (publishMode === 'schedule') {
      const parsedDate = new Date(scheduledLocal);
      if (Number.isNaN(parsedDate.getTime())) {
        setError('Enter a valid schedule date and time.');
        return;
      }
      startsAtIso = parsedDate.toISOString();
    }

    setSavingBatch(true);
    setError('');
    setNotice('');
    try {
      await upsertTrendingSongs({
        songIds: selectedSongIds,
        durationDays: effectiveDuration,
        startsAtIso,
        announcementMessage: announcementMessage.trim(),
      });
      await Promise.all([loadAnalytics(), refreshTrending()]);
      setNotice(
        publishMode === 'schedule'
          ? `Scheduled ${selectedSongIds.length} ${selectedSongIds.length === 1 ? 'song' : 'songs'} for trending (${effectiveDuration}d).`
          : `Published ${selectedSongIds.length} ${selectedSongIds.length === 1 ? 'song' : 'songs'} as trending for ${effectiveDuration} ${effectiveDuration === 1 ? 'day' : 'days'}.`
      );
      setSelectedSongIds([]);
      setAnnouncementMessage('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save trending songs.');
    } finally {
      setSavingBatch(false);
    }
  };

  const handleQuickExtend = async (row: TrendingAnalyticsRow, extraDays: number) => {
    setBusyId(row.trending_id);
    setError('');
    setNotice('');
    try {
      const baseEnd = Math.max(Date.now(), new Date(row.expires_at).getTime());
      const nextExpireIso = new Date(baseEnd + extraDays * 86_400_000).toISOString();
      await updateTrendingSong({
        trendingId: row.trending_id,
        startsAtIso: row.status === 'expired' ? new Date(row.starts_at).toISOString() : undefined,
        expiresAtIso: nextExpireIso,
      });
      await Promise.all([loadAnalytics(), refreshTrending()]);
      setNotice(`Extended "${row.title}" by ${extraDays}d.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to extend trending duration.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveTrending = async (row: TrendingAnalyticsRow) => {
    setBusyId(row.trending_id);
    setError('');
    setNotice('');
    try {
      await updateTrendingSong({ trendingId: row.trending_id, remove: true });
      await Promise.all([loadAnalytics(), refreshTrending()]);
      setNotice(`Removed "${row.title}" from Trending (song kept in library, favorites, and offline downloads).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove trending entry.');
    } finally {
      setBusyId(null);
    }
  };

  const openEditor = (row: TrendingAnalyticsRow) => {
    setEditingRowId(row.trending_id);
    setEditDaysInput(String(row.duration_days || 3));
    setEditStartLocal(toLocalDateTimeInput(new Date(row.starts_at)));
    setEditMessage(row.announcement_message ?? '');
  };

  const saveRowEdit = async (row: TrendingAnalyticsRow) => {
    const parsedDays = Number(editDaysInput);
    if (!Number.isFinite(parsedDays) || parsedDays <= 0 || parsedDays > 365) {
      setError('Duration must be between 0.1 and 365 days.');
      return;
    }
    const parsedStart = new Date(editStartLocal);
    if (Number.isNaN(parsedStart.getTime())) {
      setError('Invalid start date/time.');
      return;
    }
    setBusyId(row.trending_id);
    setError('');
    try {
      await updateTrendingSong({
        trendingId: row.trending_id,
        startsAtIso: parsedStart.toISOString(),
        durationDays: parsedDays,
        announcementMessage: editMessage.trim(),
      });
      setEditingRowId(null);
      await Promise.all([loadAnalytics(), refreshTrending()]);
      setNotice(`Updated trending window for "${row.title}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update trending entry.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section
      aria-label="Trending Songs Management"
      className="space-y-4 rounded-3xl border border-white/10 bg-bg-elevated p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Flame className="h-5 w-5 text-accent-primary" />
            <h2 className="text-base font-bold text-text-primary">Trending Songs & Announcements</h2>
          </div>
          <p className="mt-0.5 text-xs text-text-muted">
            Publish or schedule trending hits with automatic server expiry. Active songs sync automatically into SADify Trending and user popups.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAnalytics()}
          disabled={loading}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/10 bg-bg-primary px-3 text-xs font-semibold text-text-primary hover:border-accent-primary/40 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Analytics summary strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-2xl border border-white/10 bg-bg-primary p-3">
          <p className="text-[11px] text-text-muted">Active</p>
          <p className="mt-1 text-lg font-bold text-accent-primary">{summary.active}</p>
        </div>
        <div className="rounded-2xl border border-white/10 bg-bg-primary p-3">
          <p className="text-[11px] text-text-muted">Scheduled</p>
          <p className="mt-1 text-lg font-bold text-text-primary">{summary.scheduled}</p>
        </div>
        <div className="rounded-2xl border border-white/10 bg-bg-primary p-3">
          <p className="text-[11px] text-text-muted">Expired</p>
          <p className="mt-1 text-lg font-bold text-text-muted">{summary.expired}</p>
        </div>
        <div className="rounded-2xl border border-white/10 bg-bg-primary p-3">
          <p className="text-[11px] text-text-muted">Trending Plays</p>
          <p className="mt-1 text-lg font-bold text-text-primary">{summary.plays}</p>
        </div>
        <div className="rounded-2xl border border-white/10 bg-bg-primary p-3">
          <p className="text-[11px] text-text-muted">Completed Downloads</p>
          <p className="mt-1 text-lg font-bold text-text-primary">{summary.downloads}</p>
        </div>
        <div className="rounded-2xl border border-white/10 bg-bg-primary p-3">
          <p className="text-[11px] text-text-muted">Popup Impressions</p>
          <p className="mt-1 text-lg font-bold text-text-primary">{summary.impressions}</p>
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </p>
      )}
      {notice && (
        <p className="rounded-xl border border-accent-primary/30 bg-accent-primary/10 px-3 py-2 text-xs text-text-primary">
          {notice}
        </p>
      )}

      {/* Multi-song Trending Composer */}
      <div className="space-y-3 rounded-2xl border border-white/10 bg-bg-primary p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-text-primary">Add or Schedule Trending Songs</h3>
          <span className="text-xs font-medium text-accent-primary">
            {selectedSongIds.length} selected
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex min-w-[200px] flex-1 items-center gap-2 rounded-xl border border-white/10 bg-bg-elevated px-3">
            <Search className="h-4 w-4 shrink-0 text-text-muted" />
            <input
              type="text"
              value={songQuery}
              onChange={(e) => setSongQuery(e.target.value)}
              placeholder="Search catalogue by title, artist, album, language..."
              aria-label="Search songs to mark as trending"
              className="min-h-[40px] w-full bg-transparent text-xs text-text-primary placeholder:text-text-muted focus:outline-none"
            />
          </div>
          {selectedSongIds.length > 0 && (
            <button
              type="button"
              onClick={() => setSelectedSongIds([])}
              className="min-h-[40px] rounded-xl border border-white/10 bg-bg-elevated px-3 text-xs font-medium text-text-muted hover:text-text-primary"
            >
              Clear selection
            </button>
          )}
        </div>

        <div className="grid max-h-56 grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
          {filteredCatalogue.map((song) => {
            const checked = selectedSongIds.includes(song.id);
            return (
              <label
                key={song.id}
                className={`flex cursor-pointer items-center gap-2.5 rounded-xl border p-2 text-left transition-colors ${
                  checked
                    ? 'border-accent-primary bg-accent-primary/15 text-text-primary'
                    : 'border-white/10 bg-bg-elevated text-text-muted hover:text-text-primary'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleSongSelection(song.id)}
                  className="shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-text-primary">{song.title}</p>
                  <p className="truncate text-[11px] text-text-muted">
                    {song.artist} · {getSongLanguage(song)} · {getSongMood(song)}
                  </p>
                </div>
              </label>
            );
          })}
          {filteredCatalogue.length === 0 && (
            <p className="col-span-full py-3 text-center text-xs text-text-muted">
              No matching songs found in catalogue.
            </p>
          )}
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          {/* Duration selector */}
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-text-primary">Trending Duration</span>
            <div className="flex flex-wrap gap-1.5">
              {DURATION_PRESETS.map((days) => {
                const active = durationMode === 'preset' && durationDays === days;
                return (
                  <button
                    key={days}
                    type="button"
                    onClick={() => {
                      setDurationMode('preset');
                      setDurationDays(days);
                    }}
                    className={`min-h-[38px] rounded-xl border px-3 text-xs font-semibold transition-colors ${
                      active
                        ? 'border-accent-primary bg-accent-primary text-bg-primary'
                        : 'border-white/10 bg-bg-elevated text-text-primary hover:border-accent-primary/40'
                    }`}
                  >
                    {days} {days === 1 ? 'Day' : 'Days'}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setDurationMode('custom')}
                className={`min-h-[38px] rounded-xl border px-3 text-xs font-semibold transition-colors ${
                  durationMode === 'custom'
                    ? 'border-accent-primary bg-accent-primary text-bg-primary'
                    : 'border-white/10 bg-bg-elevated text-text-primary hover:border-accent-primary/40'
                }`}
              >
                Custom
              </button>
            </div>
            {durationMode === 'custom' && (
              <label className="flex items-center gap-2 text-xs text-text-muted">
                <span>Days (0.1 - 365):</span>
                <input
                  type="number"
                  min="0.1"
                  max="365"
                  step="0.5"
                  value={customDaysInput}
                  onChange={(e) => setCustomDaysInput(e.target.value)}
                  className="min-h-[36px] w-24 rounded-xl border border-white/10 bg-bg-elevated px-2.5 text-xs text-text-primary"
                />
              </label>
            )}
          </div>

          {/* Publish Now vs Schedule */}
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-text-primary">Publication Timing</span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setPublishMode('now')}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors ${
                  publishMode === 'now'
                    ? 'border-accent-primary bg-accent-primary text-bg-primary'
                    : 'border-white/10 bg-bg-elevated text-text-primary hover:border-accent-primary/40'
                }`}
              >
                <Flame className="h-3.5 w-3.5" />
                Publish Now
              </button>
              <button
                type="button"
                onClick={() => setPublishMode('schedule')}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors ${
                  publishMode === 'schedule'
                    ? 'border-accent-primary bg-accent-primary text-bg-primary'
                    : 'border-white/10 bg-bg-elevated text-text-primary hover:border-accent-primary/40'
                }`}
              >
                <CalendarClock className="h-3.5 w-3.5" />
                Schedule Future
              </button>
            </div>
            {publishMode === 'schedule' && (
              <input
                type="datetime-local"
                value={scheduledLocal}
                onChange={(e) => setScheduledLocal(e.target.value)}
                aria-label="Scheduled publish date and time"
                className="min-h-[38px] w-full rounded-xl border border-white/10 bg-bg-elevated px-3 text-xs text-text-primary"
              />
            )}
          </div>
        </div>

        <label className="grid gap-1 text-xs">
          <span className="font-semibold text-text-primary">Optional Announcement Message</span>
          <input
            type="text"
            maxLength={500}
            value={announcementMessage}
            onChange={(e) => setAnnouncementMessage(e.target.value)}
            placeholder="Example: Fresh monsoon hits handpicked by Akash!"
            className="min-h-[40px] rounded-xl border border-white/10 bg-bg-elevated px-3 text-xs text-text-primary placeholder:text-text-muted"
          />
        </label>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handlePreviewPopup}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-white/15 bg-bg-elevated px-4 text-xs font-semibold text-text-primary hover:border-accent-primary/50"
          >
            <Eye className="h-4 w-4 text-accent-primary" />
            Preview Popup
          </button>
          <button
            type="button"
            disabled={selectedSongIds.length === 0 || savingBatch}
            onClick={() => void handlePublish()}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-accent-primary px-4 text-xs font-bold text-bg-primary transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            <Plus className="h-4 w-4" />
            {savingBatch
              ? 'Saving...'
              : publishMode === 'schedule'
                ? 'Schedule Trending'
                : 'Publish Trending'}
          </button>
        </div>
      </div>

      {/* Trending Lifecycle & Analytics Table */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-text-primary">Trending Lifecycle & Analytics</h3>
          <div className="flex flex-wrap gap-1.5">
            {(['all', 'active', 'scheduled', 'expired', 'removed'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusTab(tab)}
                className={`min-h-[34px] rounded-xl px-2.5 text-[11px] font-semibold capitalize transition-colors ${
                  statusTab === tab
                    ? 'bg-accent-primary text-bg-primary'
                    : 'bg-bg-primary text-text-muted hover:text-text-primary'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        {filteredRows.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-white/10 p-4 text-center text-xs text-text-muted">
            {loading ? 'Loading trending analytics...' : 'No trending records in this category yet.'}
          </p>
        ) : (
          <div className="space-y-2">
            {filteredRows.map((row) => {
              const songObj: Song | undefined = songMap.get(row.song_id);
              const isBusy = busyId === row.trending_id;
              const isEditing = editingRowId === row.trending_id;
              return (
                <div
                  key={row.trending_id}
                  className="space-y-2 rounded-2xl border border-white/10 bg-bg-primary p-3"
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <ArtworkTile
                      song={songObj ?? { title: row.title, cover_r2_key: row.cover_r2_key }}
                      size="sm"
                      className="shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-xs font-bold text-text-primary">{row.title}</p>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                            row.status === 'active'
                              ? 'bg-accent-primary/20 text-accent-primary'
                              : row.status === 'scheduled'
                                ? 'bg-amber-500/20 text-amber-200'
                                : 'bg-white/10 text-text-muted'
                          }`}
                        >
                          {row.status}
                        </span>
                        {row.status === 'active' && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-text-muted">
                            <Clock className="h-3 w-3" />
                            {formatRemainingTrendingWindow(row.expires_at)}
                          </span>
                        )}
                      </div>
                      <p className="truncate text-[11px] text-text-muted">
                        {row.artist} · {formatDateTime(row.starts_at)} → {formatDateTime(row.expires_at)} ({row.duration_days}d)
                      </p>
                      {row.announcement_message && (
                        <p className="mt-0.5 truncate text-[11px] text-text-primary/80">
                          “{row.announcement_message}”
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-text-muted tabular-nums">
                      <span>Plays: <strong className="text-text-primary">{row.plays_count}</strong></span>
                      <span className="inline-flex items-center gap-1">
                        <Users className="h-3 w-3" />
                        <strong className="text-text-primary">{row.unique_listeners}</strong>
                      </span>
                      <span>Downloads: <strong className="text-text-primary">{row.downloads_count}</strong></span>
                      <span>Impressions: <strong className="text-text-primary">{row.impressions_count}</strong></span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleQuickExtend(row, 1)}
                      className="min-h-[34px] rounded-xl border border-white/10 bg-bg-elevated px-2.5 text-[11px] font-medium text-text-primary hover:border-accent-primary/40 disabled:opacity-40"
                    >
                      +1d
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleQuickExtend(row, 3)}
                      className="min-h-[34px] rounded-xl border border-white/10 bg-bg-elevated px-2.5 text-[11px] font-medium text-text-primary hover:border-accent-primary/40 disabled:opacity-40"
                    >
                      +3d
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleQuickExtend(row, 7)}
                      className="min-h-[34px] rounded-xl border border-white/10 bg-bg-elevated px-2.5 text-[11px] font-medium text-text-primary hover:border-accent-primary/40 disabled:opacity-40"
                    >
                      +7d
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => isEditing ? setEditingRowId(null) : openEditor(row)}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-white/10 bg-bg-elevated px-2.5 text-[11px] font-medium text-text-primary hover:border-accent-primary/40"
                    >
                      <Pencil className="h-3 w-3" />
                      {isEditing ? 'Close' : 'Edit'}
                    </button>
                    {row.status !== 'removed' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleRemoveTrending(row)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-rose-500/30 bg-rose-500/10 px-2.5 text-[11px] font-medium text-rose-200 hover:bg-rose-500/20 disabled:opacity-40"
                      >
                        <Trash2 className="h-3 w-3" />
                        Remove
                      </button>
                    )}
                  </div>

                  {isEditing && (
                    <div className="grid gap-2 rounded-xl border border-white/10 bg-bg-elevated p-2.5 sm:grid-cols-3">
                      <label className="grid gap-1 text-[11px]">
                        <span className="text-text-muted">Start Time</span>
                        <input
                          type="datetime-local"
                          value={editStartLocal}
                          onChange={(e) => setEditStartLocal(e.target.value)}
                          className="min-h-[34px] rounded-lg border border-white/10 bg-bg-primary px-2 text-xs text-text-primary"
                        />
                      </label>
                      <label className="grid gap-1 text-[11px]">
                        <span className="text-text-muted">Duration (days)</span>
                        <input
                          type="number"
                          min="0.1"
                          max="365"
                          step="0.5"
                          value={editDaysInput}
                          onChange={(e) => setEditDaysInput(e.target.value)}
                          className="min-h-[34px] rounded-lg border border-white/10 bg-bg-primary px-2 text-xs text-text-primary"
                        />
                      </label>
                      <label className="grid gap-1 text-[11px]">
                        <span className="text-text-muted">Announcement Message</span>
                        <input
                          type="text"
                          maxLength={500}
                          value={editMessage}
                          onChange={(e) => setEditMessage(e.target.value)}
                          className="min-h-[34px] rounded-lg border border-white/10 bg-bg-primary px-2 text-xs text-text-primary"
                        />
                      </label>
                      <div className="sm:col-span-3 flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => void saveRowEdit(row)}
                          disabled={isBusy}
                          className="min-h-[34px] rounded-xl bg-accent-primary px-3 text-xs font-bold text-bg-primary disabled:opacity-40"
                        >
                          Save Window
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
