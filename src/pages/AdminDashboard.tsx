import { ReleaseManagement } from '../components/admin/ReleaseManagement';
import { AdminTrendingSection } from '../components/admin/AdminTrendingSection';
import { ThemeSettingsSection } from '../components/themes/ThemeSettingsSection';
import { canDeleteCatalogue, type CatalogueDeletionFailure, type CatalogueDeletionItem } from '../lib/catalogueDeletion';
import { SharedPlaylists } from '../components/playlists/SharedPlaylists';
import { AutoOrganizeLibrary } from '../components/admin/AutoOrganizeLibrary';
import { getSongLanguage, getSongMood, SONG_MOODS, UPLOAD_LANGUAGES, type SongMood } from '../lib/songClassification';
import {
  Activity,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  KeyRound,
  MessageSquarePlus,
  Pencil,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { useRef, useEffect, useMemo, useState, type FormEvent } from 'react';
import { StorageMeter } from '../components/admin/StorageMeter';
import { SystemDiagnosticsModal } from '../components/admin/SystemDiagnosticsModal';
import { UserAnalyticsSection } from '../components/admin/UserAnalyticsSection';
import { ArtworkTile } from '../components/common/ArtworkTile';
import { ErrorBoundary } from '../components/common/ErrorBoundary';
import { useAuth } from '../context/AuthContext';
import { useLibrary } from '../context/LibraryContext';
import { useNavigation } from '../context/NavigationContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { ADMIN_BOOTSTRAP_EMAIL, MAX_AUTHORIZED_USERS } from '../data/mockData';
import { formatBytesToMB } from '../lib/format';
import {
  SONG_GENRES,
  type PasswordResetRequest,
  type Song,
  type SongRequest,
  type UserProfile,
} from '../types';

const PAGE_SIZE = 15;
const catalogueControl = 'min-h-10 rounded-xl border border-white/10 bg-bg-primary px-3 text-xs font-semibold text-text-primary disabled:opacity-40';

const DAY_MS = 24 * 60 * 60 * 1000;

function generateTemporaryPassword(length = 10): string {
  const charset = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$';
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => charset[b % charset.length]).join('');
}

function getDueCountdown(createdAt: string, expectedBy: string): {
  label: string;
  urgent: boolean;
} {
  const now = Date.now();
  const createdMs = new Date(createdAt).getTime();
  const expectedMs = new Date(expectedBy).getTime();
  const ageDays = Number.isFinite(createdMs) ? (now - createdMs) / DAY_MS : 0;
  const daysLeft = Number.isFinite(expectedMs)
    ? Math.max(0, Math.ceil((expectedMs - now) / DAY_MS))
    : 4;

  if (ageDays >= 3 || daysLeft <= 1) {
    return {
      label: daysLeft === 0 ? 'Due soon • Action due today' : 'Due soon • 1 day left',
      urgent: true,
    };
  }

  return {
    label: `Action within 4 days — ${daysLeft} days left`,
    urgent: false,
  };
}

function formatRequestedAt(isoDate?: string): string {
  if (!isoDate) return 'Just now';
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return 'Unknown';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AdminDashboard() {
  const { isAdmin, user: currentUser } = useAuth();
  const {
    songs = [],
    users = [],
    songRequests = [],
    passwordResetRequests = [],
    storageStats,
    loading: libraryLoading,
    refreshLibrary,
    approveUser,
    rejectUser,
    toggleUserActive,
    deleteUserPermanently,
    resetUserPassword,
    approvePasswordResetRequest,
    declinePasswordResetRequest,
    updateSong,
    deleteCatalogueSongs,
    resolveSongRequest,
  } = useLibrary();
  const { navigate, replace } = useNavigation();
  const { isOffline } = useNetworkStatus();

  const [songQuery, setSongQuery] = useState('');
  const [genreFilter, setGenreFilter] = useState<string>('');
  const [page, setPage] = useState(0);

  const [userActionBusyId, setUserActionBusyId] = useState<string | null>(null);
  const [userError, setUserError] = useState<string | null>(null);
  const [userNotice, setUserNotice] = useState<string | null>(null);

  const [resetTarget, setResetTarget] = useState<UserProfile | null>(null);
  const [resetPasswordInput, setResetPasswordInput] = useState('');
  const [resetBusy, setResetBusy] = useState(false);

  const [resetReqBusyId, setResetReqBusyId] = useState<string | null>(null);
  const [resetReqError, setResetReqError] = useState<string | null>(null);
  const [resetReqNotice, setResetReqNotice] = useState<string | null>(null);
  const [issuedResetCred, setIssuedResetCred] = useState<{
    memberName: string;
    email: string;
    mobileNumber: string;
    temporaryPassword: string;
    expiresAt?: string;
  } | null>(null);
  const [copiedTempPwd, setCopiedTempPwd] = useState(false);

  const [editingSong, setEditingSong] = useState<Song | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editArtist, setEditArtist] = useState('');
  const [editAlbum, setEditAlbum] = useState('');
  const [editLanguage, setEditLanguage] = useState<string>('Unknown');
  const [editMood, setEditMood] = useState<SongMood>('General');
  const [editMoodChanged, setEditMoodChanged] = useState(false);
  const [editGenre, setEditGenre] = useState('General');
  const [savingEdit, setSavingEdit] = useState(false);

  const [selectedSongs, setSelectedSongs] = useState(new Set<string>());
  const [deleteConfirmation, setDeleteConfirmation] = useState<CatalogueDeletionItem[]>([]);
  const [deleteProgress, setDeleteProgress] = useState({ total: 0, succeeded: 0, failed: 0 });
  const [deleteFailures, setDeleteFailures] = useState<CatalogueDeletionFailure[]>([]);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const deletionRunning = useRef(false);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const canDelete = Boolean(isAdmin && canDeleteCatalogue(currentUser));
  useEffect(() => {
    const dialog = deleteDialog.current;
    if (deleteConfirmation.length && !dialog?.open) dialog?.showModal();
    if (!deleteConfirmation.length && dialog?.open) dialog.close();
  }, [canDelete, deleteConfirmation.length]);
  useEffect(() => {
    setSelectedSongs(new Set());
    setDeleteConfirmation([]);
    setDeleteFailures([]);
    setDeleteProgress({ total: 0, succeeded: 0, failed: 0 });
  }, [currentUser?.id]);
  const [deletingUser, setDeletingUser] = useState<UserProfile | null>(null);
  const [deletingUserBusy, setDeletingUserBusy] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [requestActionBusyId, setRequestActionBusyId] = useState<string | null>(null);
  const [requestNotice, setRequestNotice] = useState<string | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);

  const pendingSongRequests = useMemo(
    () => songRequests.filter((r) => r.status === 'pending'),
    [songRequests]
  );
  const resolvedSongRequests = useMemo(
    () => songRequests.filter((r) => r.status !== 'pending').slice(0, 6),
    [songRequests]
  );

  const pendingUsers = useMemo(
    () => users.filter((u) => u.status === 'pending'),
    [users]
  );
  const approvedUsers = useMemo(
    () => users.filter((u) => u.status === 'approved'),
    [users]
  );

  const pendingPasswordResetRequests = useMemo(
    () => passwordResetRequests.filter((r) => r.status === 'pending'),
    [passwordResetRequests]
  );
  const auditPasswordResetRequests = useMemo(
    () => passwordResetRequests.filter((r) => r.status !== 'pending').slice(0, 12),
    [passwordResetRequests]
  );

  const genres = useMemo(
    () => Array.from(new Set(songs.map((s) => s.genre).filter(Boolean))).sort(),
    [songs]
  );

  const localFilteredSongs = useMemo(() => {
    const q = songQuery.trim().toLowerCase();
    return songs.filter((s) => {
      if (genreFilter && s.genre !== genreFilter) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.artist.toLowerCase().includes(q) ||
        s.album?.toLowerCase().includes(q) ||
        getSongLanguage(s).toLowerCase().includes(q)
      );
    });
  }, [songs, songQuery, genreFilter]);

  const totalMatching = localFilteredSongs.length;
  const totalPages = Math.max(1, Math.ceil(totalMatching / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages - 1);
  const displayedSongs = localFilteredSongs.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const selectedTargets = useMemo(() => songs.filter((song) => selectedSongs.has(song.id)), [songs, selectedSongs]);
  const selectedOutsideFilter = selectedTargets.length - localFilteredSongs.filter((song) => selectedSongs.has(song.id)).length;

  if (!isAdmin) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-6 text-center">
        <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-400">
          <ShieldAlert className="h-7 w-7" />
        </div>
        <h1 className="text-lg font-bold text-text-primary">Admin Access Required</h1>
        <p className="mt-1 text-xs text-text-muted">
          Only authorized admins can manage storage, users, and the shared catalogue.
        </p>
        <button
          type="button"
          onClick={() => replace('HomeDashboard')}
          className="mt-5 min-h-[44px] rounded-2xl bg-accent-primary px-5 text-xs font-semibold text-bg-primary"
        >
          Back to Home
        </button>
      </div>
    );
  }

  const handleApprove = async (member: UserProfile) => {
    setUserError(null);
    setUserNotice(null);
    setUserActionBusyId(member.id);
    const res = await approveUser(member.id);
    setUserActionBusyId(null);

    if (!res.ok) {
      setUserError(res.error ?? 'Failed to approve user.');
      return;
    }
    setUserNotice(`Approved ${member.display_name} (${member.mobile_number}).`);
  };

  const handleReject = async (member: UserProfile) => {
    setUserError(null);
    setUserNotice(null);
    setUserActionBusyId(member.id);
    const res = await rejectUser(member.id);
    setUserActionBusyId(null);

    if (!res.ok) {
      setUserError(res.error ?? 'Failed to reject request.');
      return;
    }
    setUserNotice(`Declined registration request from ${member.display_name}.`);
  };

  const handleToggleActive = async (member: UserProfile) => {
    setUserError(null);
    setUserNotice(null);
    setUserActionBusyId(member.id);
    const res = await toggleUserActive(member.id);
    setUserActionBusyId(null);
    if (!res.ok) {
      setUserError(res.error ?? 'Unable to update account status.');
    }
  };

  const handleConfirmDeleteUser = async () => {
    if (!deletingUser) return;
    setUserError(null);
    setUserNotice(null);
    setDeletingUserBusy(true);
    const res = await deleteUserPermanently(deletingUser.id);
    setDeletingUserBusy(false);

    if (!res.ok) {
      setUserError(res.error ?? 'Failed to permanently delete user.');
      setDeletingUser(null);
      return;
    }

    setUserNotice(`Permanently deleted ${deletingUser.display_name} and freed 1 user slot.`);
    setDeletingUser(null);
  };

  const handleResetPassword = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!resetTarget) return;
    setUserError(null);
    setUserNotice(null);
    setResetBusy(true);

    const res = await resetUserPassword(resetTarget.id, resetPasswordInput || undefined);
    setResetBusy(false);

    if (!res.ok) {
      setUserError(res.error ?? 'Failed to reset password.');
      return;
    }

    const issuedPwd = res.temporaryPassword || resetPasswordInput.trim();
    if (issuedPwd) {
      setCopiedTempPwd(false);
      setIssuedResetCred({
        memberName: resetTarget.display_name,
        email: resetTarget.email,
        mobileNumber: resetTarget.mobile_number,
        temporaryPassword: issuedPwd,
        expiresAt: res.expiresAt,
      });
    }

    setUserNotice(
      `Temporary password set for ${resetTarget.display_name}. They will be forced to set a new password on next login.`
    );
    setResetPasswordInput('');
    setResetTarget(null);
  };

  const handleApprovePasswordResetRequest = async (req: PasswordResetRequest) => {
    setResetReqError(null);
    setResetReqNotice(null);
    setResetReqBusyId(req.id);
    const res = await approvePasswordResetRequest(req.id);
    setResetReqBusyId(null);

    if (!res.ok) {
      setResetReqError(res.error ?? 'Unable to approve password reset request.');
      return;
    }

    if (res.temporaryPassword) {
      setCopiedTempPwd(false);
      setIssuedResetCred({
        memberName: req.requester_name || req.submitted_identifier,
        email: req.requester_email || req.submitted_identifier,
        mobileNumber: req.requester_mobile || '',
        temporaryPassword: res.temporaryPassword,
        expiresAt: res.expiresAt,
      });
    }

    setResetReqNotice(
      `Generated expiring temporary password for ${req.requester_name || req.submitted_identifier}.`
    );
  };

  const handleDeclinePasswordResetRequest = async (req: PasswordResetRequest) => {
    setResetReqError(null);
    setResetReqNotice(null);
    setResetReqBusyId(req.id);
    const res = await declinePasswordResetRequest(req.id);
    setResetReqBusyId(null);

    if (!res.ok) {
      setResetReqError(res.error ?? 'Unable to decline password reset request.');
      return;
    }

    setResetReqNotice(
      `Declined password reset request from ${req.requester_name || req.submitted_identifier}.`
    );
  };

  const handleMarkAddedAndUpload = async (req: SongRequest) => {
    setRequestError(null);
    setRequestNotice(null);
    setRequestActionBusyId(req.id);
    try {
      await resolveSongRequest({ requestId: req.id, status: 'added' });
      navigate('UploadSongsScreen', {
        uploadPrefill: {
          requestId: req.id,
          songTitle: req.song_title,
          artistName: req.artist_name ?? '',
          language: req.language || 'Hindi',
        },
      });
    } catch (err) {
      setRequestError(err instanceof Error ? err.message : 'Unable to mark song request added.');
    } finally {
      setRequestActionBusyId(null);
    }
  };

  const handleDeclineSongRequest = async (req: SongRequest) => {
    setRequestError(null);
    setRequestNotice(null);
    setRequestActionBusyId(req.id);
    try {
      await resolveSongRequest({ requestId: req.id, status: 'declined' });
      setRequestNotice(`Declined song request "${req.song_title}".`);
    } catch (err) {
      setRequestError(err instanceof Error ? err.message : 'Unable to decline song request.');
    } finally {
      setRequestActionBusyId(null);
    }
  };

  const openEditModal = (song: Song) => {
    setEditingSong(song);
    setEditTitle(song.title);
    setEditArtist(song.artist);
    setEditAlbum(song.album);
    setEditLanguage(getSongLanguage(song));
    setEditMood(getSongMood(song));
    setEditMoodChanged(false);
    setEditGenre(song.genre);
  };

  const handleSaveEdit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editingSong) return;
    setSavingEdit(true);
    try {
      const previous = editingSong.import_metadata;
      const importMetadata = {
        ...(previous ?? { artists: editingSong.artist ? [editingSong.artist] : [], albumArtist: '', format: '' }),
        mood: editMoodChanged ? editMood : previous?.mood,
        classification: { ...previous?.classification, languageManual: editLanguage !== 'Unknown' || previous?.classification?.languageManual, moodManual: editMoodChanged || previous?.classification?.moodManual },
      };
      await updateSong(editingSong.id, {
        title: editTitle.trim() || editingSong.title,
        artist: editArtist.trim() || editingSong.artist,
        album: editAlbum.trim() || editingSong.album,
        language: editLanguage,
        import_metadata: importMetadata,
        genre: editGenre.trim() || editingSong.genre,
      });
      setEditingSong(null);
    } finally {
      setSavingEdit(false);
    }
  };

  const selectSongs = (targets: Song[]) => {
    setSelectedSongs((ids) => new Set([...ids, ...targets.map((song) => song.id)]));
  };

  const confirmDeleteSongs = (targets: Song[]) => {
    if (canDelete && !isOffline && !deletionRunning.current && !deleteFailures.length) {
      setDeleteConfirmation(targets.map((song) => ({ song, phase: 'catalogue' })));
    }
  };

  const runDelete = async (items: CatalogueDeletionItem[], retry = false) => {
    if (!items.length || !canDelete || isOffline || deletionRunning.current) return;
    deletionRunning.current = true;
    setDeletingBusy(true);
    setDeleteConfirmation([]);
    setDeleteFailures([]);
    const previousSuccesses = retry ? deleteProgress.succeeded : 0;
    const total = previousSuccesses + items.length;
    setDeleteProgress({ total, succeeded: previousSuccesses, failed: 0 });
    const attempted = new Set(items.map(({ song }) => song.id));
    setSelectedSongs((ids) => new Set([...ids].filter((id) => !attempted.has(id))));
    try {
      const result = await deleteCatalogueSongs(items, ({ succeeded, failed }) => setDeleteProgress({ total, succeeded: previousSuccesses + succeeded, failed }));
      setDeleteFailures(result.failed);
    } finally {
      deletionRunning.current = false;
      setDeletingBusy(false);
    }
  };

  return (
    <div className="space-y-5 px-4 pb-8 pt-4 md:px-6 lg:px-8">
      <header className="flex items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-accent-secondary">
            Admin Console
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-text-primary">Dashboard</h1>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setDiagnosticsOpen(true)}
            aria-label="Run System Health Check"
            className="flex h-11 w-11 items-center justify-center rounded-2xl border border-accent-secondary/30 bg-accent-secondary/15 text-accent-secondary hover:bg-accent-secondary/25"
          >
            <Activity className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={isOffline || libraryLoading}
            onClick={() => void refreshLibrary()}
            aria-label="Refresh admin stats"
            className="flex h-11 w-11 items-center justify-center rounded-2xl border border-white/10 bg-bg-elevated text-text-muted hover:bg-bg-surface hover:text-text-primary disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${libraryLoading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            disabled={isOffline}
            onClick={() => navigate('UploadSongsScreen')}
            className="flex min-h-[44px] items-center gap-2 rounded-2xl bg-accent-primary px-4 text-xs font-semibold text-bg-primary transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            <Upload className="h-4 w-4" />
            Upload Songs
          </button>
        </div>
      </header>

      {isOffline && (
        <div className="rounded-2xl border border-amber-400/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          Admin console is viewing cached offline data. User approvals, password resets, song edits, and uploads are paused until internet returns.
        </div>
      )}

      <button
        type="button"
        onClick={() => setDiagnosticsOpen(true)}
        className="flex min-h-[46px] w-full items-center justify-between rounded-2xl border border-accent-secondary/25 bg-accent-secondary/10 px-4 text-xs font-semibold text-text-primary transition-colors hover:bg-accent-secondary/20"
      >
        <span className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-accent-secondary" />
          Run System Health Check
        </span>
        <span className="text-[11px] text-accent-secondary">Auth • RLS • R2 • Media3</span>
      </button>

      {/* Live Storage Meter */}
      <StorageMeter stats={storageStats} />
      <ThemeSettingsSection mode="admin" />
      <AdminTrendingSection />
      <ReleaseManagement />
      <AutoOrganizeLibrary />
      <details className="space-y-3 rounded-2xl border border-white/10 p-3"><summary className="cursor-pointer font-semibold">Shared playlist management</summary><SharedPlaylists manage /></details>

      {/* Live User Activity & Listening Analytics */}
      <ErrorBoundary compact title="Live User Analytics Unavailable" onReset={() => void refreshLibrary()}>
        <UserAnalyticsSection />
      </ErrorBoundary>

      {/* Song Requests Queue */}
      <section className="space-y-3 rounded-3xl border border-white/5 bg-bg-elevated p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MessageSquarePlus className="h-4 w-4 text-accent-primary" />
            <h2 className="text-sm font-bold text-text-primary">Song Requests</h2>
          </div>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
              pendingSongRequests.length > 0
                ? 'bg-accent-primary/20 text-accent-primary'
                : 'bg-bg-surface text-text-muted'
            }`}
          >
            {pendingSongRequests.length}{' '}
            {pendingSongRequests.length === 1 ? 'New Request' : 'New Requests'}
          </span>
        </div>

        {requestNotice && (
          <p className="rounded-xl border border-accent-primary/30 bg-accent-primary/10 px-3 py-2 text-xs text-accent-primary">
            {requestNotice}
          </p>
        )}

        {requestError && (
          <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {requestError}
          </p>
        )}

        {pendingSongRequests.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/10 bg-bg-primary/60 px-3.5 py-4 text-center text-xs text-text-muted">
            No pending song requests right now.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {pendingSongRequests.map((req) => {
              const busy = requestActionBusyId === req.id;
              const requesterProfile = users.find((u) => u.id === req.user_id);
              const requesterName =
                req.requester_name || requesterProfile?.display_name || 'SADify Member';
              const requesterContact =
                req.requester_mobile ||
                requesterProfile?.mobile_number ||
                req.requester_email ||
                requesterProfile?.email ||
                '';
              const countdown = getDueCountdown(req.created_at, req.expected_by);

              return (
                <div
                  key={req.id}
                  className="flex flex-col justify-between gap-3 rounded-2xl border border-accent-primary/20 bg-bg-primary p-3.5"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="truncate text-sm font-bold text-text-primary">
                            {req.song_title}
                          </p>
                          <span className="rounded-full bg-accent-primary/15 px-2 py-0.5 text-[10px] font-semibold text-accent-primary">
                            {req.language || 'Hindi'}
                          </span>
                        </div>
                        {req.artist_name && (
                          <p className="truncate text-xs text-text-muted">{req.artist_name}</p>
                        )}
                      </div>

                      <span
                        className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                          countdown.urgent
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-amber-400/15 text-amber-300'
                        }`}
                      >
                        {countdown.label}
                      </span>
                    </div>

                    {req.user_note && (
                      <p className="rounded-xl bg-bg-elevated px-2.5 py-1.5 text-xs italic text-text-muted">
                        &ldquo;{req.user_note}&rdquo;
                      </p>
                    )}

                    <p className="text-[11px] text-text-muted">
                      Requested by{' '}
                      <span className="font-semibold text-text-primary">{requesterName}</span>
                      {requesterContact ? ` • ${requesterContact}` : ''}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleMarkAddedAndUpload(req)}
                      className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#10B981] px-3 text-xs font-semibold text-[#0B0D12] transition-opacity hover:opacity-90 disabled:opacity-40"
                    >
                      <Check className="h-4 w-4" />
                      Upload & Mark Added
                    </button>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeclineSongRequest(req)}
                      className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/15 px-3 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/25 disabled:opacity-40"
                    >
                      <X className="h-4 w-4" />
                      Decline
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {resolvedSongRequests.length > 0 && (
          <div className="border-t border-white/5 pt-2.5">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              Recently Resolved
            </p>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {resolvedSongRequests.map((req) => (
                <div
                  key={req.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-bg-primary/60 px-3 py-2 text-xs"
                >
                  <span className="truncate font-medium text-text-primary">{req.song_title}</span>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      req.status === 'added'
                        ? 'bg-accent-primary/15 text-accent-primary'
                        : 'bg-rose-500/15 text-rose-300'
                    }`}
                  >
                    {req.status === 'added' ? 'Added ✓' : 'Declined'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Password Reset Requests Panel (Admin-Assisted Recovery + Audit Log) */}
      <section className="space-y-3 rounded-3xl border border-white/5 bg-bg-elevated p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-bold text-text-primary">Password Reset Requests</h2>
          </div>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
              pendingPasswordResetRequests.length > 0
                ? 'bg-amber-400/20 text-amber-300'
                : 'bg-bg-surface text-text-muted'
            }`}
          >
            {pendingPasswordResetRequests.length} Pending
          </span>
        </div>

        <p className="rounded-xl border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-[11px] leading-relaxed text-amber-200">
          Security Check: Verify the member&apos;s identity personally (phone call or direct
          message) before approving. Generated temporary passwords expire in 2 hours and require an
          immediate password change on login.
        </p>

        {resetReqNotice && (
          <p className="rounded-xl border border-accent-primary/30 bg-accent-primary/10 px-3 py-2 text-xs text-accent-primary">
            {resetReqNotice}
          </p>
        )}

        {resetReqError && (
          <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {resetReqError}
          </p>
        )}

        {pendingPasswordResetRequests.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/10 bg-bg-primary/60 px-3.5 py-4 text-center text-xs text-text-muted">
            No pending password reset requests right now.
          </div>
        ) : (
          <div className="space-y-2.5">
            {pendingPasswordResetRequests.map((req) => {
              const busy = resetReqBusyId === req.id;
              return (
                <div
                  key={req.id}
                  className="space-y-3 rounded-2xl border border-amber-400/25 bg-bg-primary p-3.5"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="truncate text-sm font-semibold text-text-primary">
                        {req.requester_name || req.submitted_identifier}
                      </p>
                      <span className="rounded-full bg-amber-400/20 px-2.5 py-0.5 text-[10px] font-semibold uppercase text-amber-300">
                        {req.status}
                      </span>
                    </div>
                    {req.requester_email && (
                      <p className="truncate text-xs text-text-muted">{req.requester_email}</p>
                    )}
                    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-text-muted">
                      {req.requester_mobile && (
                        <>
                          <Phone className="h-3 w-3 text-accent-primary" />
                          <span className="tabular-nums">{req.requester_mobile}</span>
                          <span>•</span>
                        </>
                      )}
                      <span>Submitted: {req.submitted_identifier}</span>
                      <span>•</span>
                      <span>Requested {formatRequestedAt(req.requested_at)}</span>
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleApprovePasswordResetRequest(req)}
                      className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#10B981] px-3 text-xs font-semibold text-[#0B0D12] transition-opacity hover:opacity-90 disabled:opacity-40"
                    >
                      <KeyRound className="h-4 w-4" />
                      {busy ? 'Generating...' : 'Approve & Generate Temp Password'}
                    </button>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeclinePasswordResetRequest(req)}
                      className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/15 px-3 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/25 disabled:opacity-40"
                    >
                      <X className="h-4 w-4" />
                      Decline
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {auditPasswordResetRequests.length > 0 && (
          <div className="border-t border-white/5 pt-2.5">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-text-muted">
              Reset Audit History (No Passwords Stored)
            </p>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {auditPasswordResetRequests.map((req) => (
                <div
                  key={req.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-bg-primary/60 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-text-primary">
                      {req.requester_name || req.submitted_identifier}
                    </p>
                    <p className="truncate text-[10px] text-text-muted">
                      {formatRequestedAt(req.completed_at || req.reviewed_at || req.requested_at)}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${
                      req.status === 'completed'
                        ? 'bg-accent-primary/15 text-accent-primary'
                        : req.status === 'approved'
                          ? 'bg-indigo-500/20 text-indigo-300'
                          : req.status === 'expired'
                            ? 'bg-amber-400/20 text-amber-300'
                            : 'bg-rose-500/15 text-rose-300'
                    }`}
                  >
                    {req.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* User Management Panel: Pending Approval Requests + Approved Members */}
      <section className="space-y-4 rounded-3xl border border-white/5 bg-bg-elevated p-4">
        {/* Pending Approval Requests */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-amber-400" />
              <h2 className="text-sm font-bold text-text-primary">Pending Approval Requests</h2>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                pendingUsers.length > 0
                  ? 'bg-amber-400/20 text-amber-300'
                  : 'bg-bg-surface text-text-muted'
              }`}
            >
              {pendingUsers.length} Pending
            </span>
          </div>

          {userNotice && (
            <p className="rounded-xl border border-accent-primary/30 bg-accent-primary/10 px-3 py-2 text-xs text-accent-primary">
              {userNotice}
            </p>
          )}

          {userError && !resetTarget && (
            <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {userError}
            </p>
          )}

          {pendingUsers.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/10 bg-bg-primary/60 px-3.5 py-4 text-center text-xs text-text-muted">
              No pending registration requests right now.
            </div>
          ) : (
            <div className="space-y-2.5">
              {pendingUsers.map((applicant) => {
                const busy = userActionBusyId === applicant.id;
                const capReached = approvedUsers.length >= MAX_AUTHORIZED_USERS;
                return (
                  <div
                    key={applicant.id}
                    className="space-y-3 rounded-2xl border border-amber-400/20 bg-bg-primary p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-text-primary">
                          {applicant.display_name}
                        </p>
                        <p className="truncate text-xs text-text-muted">{applicant.email}</p>
                        <p className="mt-1 flex items-center gap-1.5 text-xs text-text-muted">
                          <Phone className="h-3.5 w-3.5 text-accent-primary" />
                          <span className="tabular-nums">{applicant.mobile_number}</span>
                          <span>•</span>
                          <span>{formatRequestedAt(applicant.created_at)}</span>
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={busy || capReached}
                        onClick={() => void handleApprove(applicant)}
                        className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#10B981] px-3 text-xs font-semibold text-[#0B0D12] transition-opacity hover:opacity-90 disabled:opacity-40"
                      >
                        <Check className="h-4 w-4" />
                        Accept
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleReject(applicant)}
                        className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/15 px-3 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/25 disabled:opacity-40"
                      >
                        <X className="h-4 w-4" />
                        Reject
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="border-t border-white/5 pt-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-accent-secondary" />
              <h2 className="text-sm font-bold text-text-primary">Approved Members</h2>
            </div>
            <span className="rounded-full bg-bg-surface px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-text-muted">
              {approvedUsers.length} / {MAX_AUTHORIZED_USERS} Slots Used
            </span>
          </div>

          <div className="space-y-2">
            {approvedUsers.map((member) => {
              const isSelfAdmin =
                member.id === currentUser?.id ||
                member.role === 'admin' ||
                (member.email ?? '').toLowerCase() === ADMIN_BOOTSTRAP_EMAIL;
              const busy = userActionBusyId === member.id;
              return (
                <div
                  key={member.id}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-white/5 bg-bg-primary px-3 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="truncate text-sm font-semibold text-text-primary">
                        {member.display_name}
                      </p>
                      <span className="rounded-full bg-bg-surface px-2 py-0.5 text-[10px] font-semibold uppercase text-text-muted">
                        {member.role}
                      </span>
                      {member.password_reset_requested_at && (
                        <span className="rounded-full bg-amber-400/20 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                          Reset Requested
                        </span>
                      )}
                      {member.must_change_password && (
                        <span className="rounded-full bg-indigo-500/20 px-2 py-0.5 text-[10px] font-semibold text-indigo-300">
                          Temp Password
                        </span>
                      )}
                    </div>
                    <p className="truncate text-xs text-text-muted">{member.email}</p>
                    <p className="text-[11px] tabular-nums text-text-muted">
                      {member.mobile_number}
                    </p>
                  </div>

                  {isSelfAdmin ? (
                    <span className="rounded-xl bg-accent-secondary/15 px-3 py-2 text-xs font-semibold text-accent-secondary">
                      Admin
                    </span>
                  ) : (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setUserError(null);
                          setResetPasswordInput('');
                          setResetTarget(member);
                        }}
                        aria-label={`Reset password for ${member.display_name}`}
                        className="flex h-10 w-10 items-center justify-center rounded-xl text-text-muted transition-colors hover:bg-bg-surface hover:text-text-primary"
                      >
                        <KeyRound className="h-4 w-4" />
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleActive(member)}
                        className={`min-h-[40px] rounded-xl px-3 text-xs font-semibold transition-colors disabled:opacity-50 ${
                          member.is_active
                            ? 'bg-amber-400/15 text-amber-300 hover:bg-amber-400/25'
                            : 'bg-accent-primary/15 text-accent-primary hover:bg-accent-primary/25'
                        }`}
                      >
                        {member.is_active ? 'Deactivate' : 'Activate'}
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setDeletingUser(member)}
                        aria-label={`Permanently delete ${member.display_name}`}
                        className="flex h-10 w-10 items-center justify-center rounded-xl text-text-muted transition-colors hover:bg-rose-500/15 hover:text-rose-400 disabled:opacity-50"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Manage Catalogue (Search + Genre Filter + Pagination) */}
      <section className="space-y-3 rounded-3xl border border-white/5 bg-bg-elevated p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-text-primary">Manage Catalogue</h2>
          <span className="text-xs text-text-muted">
            {libraryLoading ? 'Loading...' : `${totalMatching} matching`}
          </span>
        </div>

        <div className="flex gap-2">
          <div className="flex min-h-[44px] flex-1 items-center gap-2 rounded-xl border border-white/10 bg-bg-primary px-3">
            <Search className="h-4 w-4 shrink-0 text-text-muted" />
            <input
              type="text"
              value={songQuery}
              onChange={(e) => {
                setSongQuery(e.target.value);
                setPage(0);
              }}
              placeholder="Search title, artist, album, language..."
              className="w-full bg-transparent text-xs text-text-primary placeholder:text-text-muted/60 focus:outline-none"
            />
          </div>

          <select
            value={genreFilter}
            onChange={(e) => {
              setGenreFilter(e.target.value);
              setPage(0);
            }}
            aria-label="Filter catalogue by genre"
            className="min-h-[44px] rounded-xl border border-white/10 bg-bg-primary px-2.5 text-xs text-text-primary focus:outline-none"
          >
            <option value="">All Genres</option>
            {genres.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </div>

        {canDelete && <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-emerald-200" aria-live="polite">{selectedTargets.length} selected{selectedOutsideFilter > 0 && ' · ' + selectedOutsideFilter + ' outside current filters'}</span>
            <button type="button" className={catalogueControl} title="Select songs on this page" disabled={deletingBusy || !displayedSongs.length} onClick={() => selectSongs(displayedSongs)}>Select All</button>
            <button type="button" className={catalogueControl} disabled={deletingBusy || !selectedSongs.size} onClick={() => setSelectedSongs(new Set())}>Deselect All</button>
            <button type="button" className={catalogueControl} disabled={deletingBusy || libraryLoading || !localFilteredSongs.length} onClick={() => setSelectedSongs(new Set(localFilteredSongs.map((song) => song.id)))}>Select All Filtered Songs</button>
            <button type="button" className={catalogueControl + ' border-rose-400/30 text-rose-200'} disabled={deletingBusy || isOffline || !selectedTargets.length || deleteFailures.length > 0} onClick={() => confirmDeleteSongs(selectedTargets)}>Delete Selected</button>
          </div>
          {deleteProgress.total > 0 && <div className="space-y-1 rounded-xl border border-white/10 p-2 text-xs" aria-busy={deletingBusy}>
            <p role="status">{deleteProgress.succeeded + deleteProgress.failed} of {deleteProgress.total} processed · {deleteProgress.succeeded} successful · {deleteProgress.failed} failed</p>
            <progress aria-label="Catalogue deletion progress" className="w-full accent-emerald-400" max={deleteProgress.total} value={deleteProgress.succeeded + deleteProgress.failed} />
            {deleteFailures.length > 0 && <div className="space-y-2">
              <details><summary className="cursor-pointer">Show failed deletions</summary>
                <ul className="mt-2 max-h-40 overflow-y-auto">{deleteFailures.map(({ song, reason }) => <li key={song.id}>{song.title} · {reason}</li>)}</ul>
              </details>
              <button type="button" className={catalogueControl} disabled={isOffline || deletingBusy} onClick={() => void runDelete(deleteFailures, true)}>Retry Failed</button>
              <button type="button" className={catalogueControl + ' ml-2'} disabled={deletingBusy} onClick={() => { setDeleteFailures([]); setDeleteProgress({ total: 0, succeeded: 0, failed: 0 }); }}>Dismiss Results</button>
            </div>}
          </div>}
        </div>}

        <div className="space-y-2">
          {displayedSongs.length === 0 ? (
            <p className="py-6 text-center text-xs text-text-muted">
              No tracks match your current filter.
            </p>
          ) : (
            displayedSongs.map((song) => (
              <div
                key={song.id}
                className="flex items-center gap-2.5 rounded-2xl border border-white/5 bg-bg-primary p-2.5"
              >
                {canDelete && <label className="flex min-h-11 min-w-8 shrink-0 cursor-pointer items-center justify-center">
                  <input type="checkbox" className="h-4 w-4 accent-emerald-400" aria-label={'Select ' + song.title} disabled={deletingBusy} checked={selectedSongs.has(song.id)} onChange={(event) => {
                    const checked = event.target.checked;
                    setSelectedSongs((ids) => {
                      const next = new Set(ids);
                      if (checked) next.add(song.id); else next.delete(song.id);
                      return next;
                    });
                  }} />
                </label>}
                <ArtworkTile song={song} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-text-primary">{song.title}</p>
                  <p className="truncate text-[11px] text-text-muted">
                    {song.artist} • {getSongLanguage(song)} • {getSongMood(song)} •{' '}
                    {formatBytesToMB(song.file_size_bytes)}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => openEditModal(song)}
                  aria-label={`Edit ${song.title}`}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-text-muted transition-colors hover:bg-bg-surface hover:text-text-primary"
                >
                  <Pencil className="h-4 w-4" />
                </button>

                {canDelete && <button
                  type="button"
                  disabled={deletingBusy || isOffline || deleteFailures.length > 0}
                  onClick={() => confirmDeleteSongs([song])}
                  aria-label={`Delete ${song.title}`}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-text-muted transition-colors hover:bg-rose-500/15 hover:text-rose-400"
                >
                  <Trash2 className="h-4 w-4" />
                </button>}
              </div>
            ))
          )}
        </div>

        {totalPages > 1 && (
          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              disabled={currentPage === 0}
              onClick={() => setPage(currentPage - 1)}
              className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-white/10 bg-bg-primary px-3 text-xs font-medium text-text-primary disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
              Prev
            </button>

            <span className="text-xs tabular-nums text-text-muted">
              Page {currentPage + 1} of {totalPages}
            </span>

            <button
              type="button"
              disabled={currentPage + 1 >= totalPages}
              onClick={() => setPage(currentPage + 1)}
              className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-white/10 bg-bg-primary px-3 text-xs font-medium text-text-primary disabled:opacity-40"
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </section>

      {/* Set Temporary Password Modal (Admin-Assisted Reset) */}
      {resetTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Set temporary password"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 backdrop-blur-sm sm:items-center"
        >
          <div className="w-full max-w-sm rounded-3xl border border-white/10 bg-bg-elevated p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-text-primary">Set Temporary Password</h3>
                <p className="text-xs text-text-muted">
                  {resetTarget.display_name} ({resetTarget.email})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="flex h-11 w-11 items-center justify-center rounded-xl text-text-muted hover:bg-bg-surface"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleResetPassword(e)} className="space-y-3">
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label className="text-xs text-text-muted" htmlFor="reset-password-input">
                    Temporary Password (leave blank for server CSPRNG)
                  </label>
                  <button
                    type="button"
                    onClick={() => setResetPasswordInput(generateTemporaryPassword(12))}
                    className="inline-flex items-center gap-1 rounded-lg bg-accent-primary/15 px-2.5 py-1 text-[11px] font-semibold text-accent-primary hover:bg-accent-primary/25"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Preview Random
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="reset-password-input"
                    type="text"
                    minLength={6}
                    value={resetPasswordInput}
                    onChange={(e) => setResetPasswordInput(e.target.value)}
                    placeholder="Auto-generate 12-char secure temp password"
                    className="min-h-[44px] w-full rounded-xl border border-white/10 bg-bg-primary px-3 font-mono text-sm text-text-primary focus:outline-none"
                  />
                  {resetPasswordInput && (
                    <button
                      type="button"
                      onClick={() => void navigator.clipboard?.writeText(resetPasswordInput)}
                      aria-label="Copy temporary password"
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-bg-primary text-text-muted hover:text-text-primary"
                    >
                      <Copy className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-text-muted">
                  Share this temporary password privately with the member. They will be required to
                  set a permanent password right after logging in.
                </p>
              </div>

              {userError && (
                <p className="rounded-xl bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {userError}
                </p>
              )}

              <button
                type="submit"
                disabled={resetBusy}
                className="min-h-[46px] w-full rounded-2xl bg-accent-secondary text-sm font-semibold text-white disabled:opacity-50"
              >
                {resetBusy ? 'Updating...' : 'Set Temporary Password'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* One-Time Temporary Password Share Modal (Never stored in DB or localStorage) */}
      {issuedResetCred && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Share temporary password"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-4 backdrop-blur-sm sm:items-center"
        >
          <div className="w-full max-w-sm rounded-3xl border border-accent-primary/30 bg-bg-elevated p-5 shadow-2xl">
            <div className="mb-3 flex items-start justify-between gap-2">
              <div>
                <span className="rounded-full bg-accent-primary/15 px-2.5 py-0.5 text-[10px] font-bold uppercase text-accent-primary">
                  One-Time Display
                </span>
                <h3 className="mt-1.5 text-base font-bold text-text-primary">
                  Temporary Password Ready
                </h3>
                <p className="text-xs text-text-muted">
                  For {issuedResetCred.memberName} ({issuedResetCred.email})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIssuedResetCred(null)}
                aria-label="Close temporary password dialog"
                className="flex h-10 w-10 items-center justify-center rounded-xl text-text-muted hover:bg-bg-surface"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-2xl border border-white/10 bg-bg-primary p-3.5">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                Temporary Password
              </p>
              <div className="flex items-center justify-between gap-2">
                <code className="select-all font-mono text-base font-bold tracking-wide text-accent-primary">
                  {issuedResetCred.temporaryPassword}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(issuedResetCred.temporaryPassword);
                    setCopiedTempPwd(true);
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-accent-primary/15 px-3 text-xs font-semibold text-accent-primary hover:bg-accent-primary/25"
                >
                  {copiedTempPwd ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedTempPwd ? 'Copied' : 'Copy'}
                </button>
              </div>
              {issuedResetCred.expiresAt && (
                <p className="mt-2 text-[11px] text-amber-300">
                  Expires {formatRequestedAt(issuedResetCred.expiresAt)} • Member must create a new
                  password on login.
                </p>
              )}
            </div>

            <p className="mt-3 text-[11px] leading-relaxed text-text-muted">
              Share this credential privately with the verified member{issuedResetCred.mobileNumber ? ` (${issuedResetCred.mobileNumber})` : ''}. Once closed, it is cleared from memory and cannot be retrieved.
            </p>

            <button
              type="button"
              onClick={() => setIssuedResetCred(null)}
              className="mt-4 min-h-[44px] w-full rounded-2xl bg-accent-primary text-sm font-semibold text-bg-primary"
            >
              Done &amp; Clear from Screen
            </button>
          </div>
        </div>
      )}

      {/* Edit Song Metadata Modal */}
      {editingSong && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit song metadata"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 backdrop-blur-sm sm:items-center"
        >
          <div className="w-full max-w-sm rounded-3xl border border-white/10 bg-bg-elevated p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-text-primary">Edit Metadata</h3>
              <button
                type="button"
                onClick={() => setEditingSong(null)}
                className="flex h-11 w-11 items-center justify-center rounded-xl text-text-muted hover:bg-bg-surface"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveEdit(e)} className="space-y-3">
              <div>
                <label className="mb-1 block text-xs text-text-muted" htmlFor="edit-title">
                  Title
                </label>
                <input
                  id="edit-title"
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-white/10 bg-bg-primary px-3 text-sm text-text-primary focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-text-muted" htmlFor="edit-artist">
                  Artist
                </label>
                <input
                  id="edit-artist"
                  type="text"
                  required
                  value={editArtist}
                  onChange={(e) => setEditArtist(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-white/10 bg-bg-primary px-3 text-sm text-text-primary focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-text-muted" htmlFor="edit-album">
                  Album
                </label>
                <input
                  id="edit-album"
                  type="text"
                  value={editAlbum}
                  onChange={(e) => setEditAlbum(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-white/10 bg-bg-primary px-3 text-sm text-text-primary focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs text-text-muted" htmlFor="edit-language">
                    Language
                  </label>
                  <select
                    id="edit-language"
                    value={editLanguage}
                    onChange={(e) => setEditLanguage(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-white/10 bg-bg-primary px-3 text-sm text-text-primary focus:outline-none"
                  >
                    {UPLOAD_LANGUAGES.map((lang) => (
                      <option key={lang} value={lang}>
                        {lang}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs text-text-muted" htmlFor="edit-genre">
                    Genre / Mood
                  </label>
                  <select
                    id="edit-genre"
                    value={editGenre}
                    onChange={(e) => setEditGenre(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-white/10 bg-bg-primary px-3 text-sm text-text-primary focus:outline-none"
                  >
                    {SONG_GENRES.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="grid gap-1 text-sm">Mood
                <select value={editMood} onChange={(event) => { setEditMood(event.target.value as SongMood); setEditMoodChanged(true); }} className="rounded-xl bg-bg-primary p-2">
                  {SONG_MOODS.map((mood) => <option key={mood}>{mood}</option>)}
                </select>
              </label>
              <button
                type="submit"
                disabled={savingEdit}
                className="min-h-[46px] w-full rounded-2xl bg-accent-primary text-sm font-semibold text-bg-primary disabled:opacity-50"
              >
                {savingEdit ? 'Saving...' : 'Save Changes'}
              </button>
            </form>
          </div>
        </div>
      )}

      {canDelete && <dialog ref={deleteDialog} aria-labelledby="catalogue-delete-title" onCancel={() => setDeleteConfirmation([])}
        className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-3xl border border-white/10 bg-bg-elevated p-5 text-text-primary shadow-2xl backdrop:bg-black/70">
        <h3 id="catalogue-delete-title" className="text-base font-bold">{deleteConfirmation.length === 1 ? 'Delete Song?' : 'Delete Selected Songs?'}</h3>
        <p className="mt-2 text-sm text-text-muted">{deleteConfirmation.length === 1
          ? 'Are you sure you want to permanently delete ' + deleteConfirmation[0].song.title + '?'
          : 'Are you sure you want to permanently delete these ' + deleteConfirmation.length + ' songs?'}</p>
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button type="button" autoFocus className={catalogueControl} onClick={() => setDeleteConfirmation([])}>Cancel</button>
          <button type="button" disabled={deletingBusy || isOffline || !deleteConfirmation.length} onClick={() => void runDelete(deleteConfirmation)}
            className="min-h-11 rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white disabled:opacity-40">
            {deleteConfirmation.length === 1 ? 'Delete Song' : 'Delete Songs'}
          </button>
        </div>
      </dialog>}

      {/* Permanent Delete User Confirmation Dialog */}
      {deletingUser && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm permanent user deletion"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-sm rounded-3xl border border-white/10 bg-bg-elevated p-5 shadow-2xl">
            <h3 className="text-base font-bold text-text-primary">Permanently Delete User?</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-text-muted">
              Permanently delete{' '}
              <span className="font-semibold text-text-primary">{deletingUser.display_name}</span>?
              This will erase all their playlists, favorites, and history from the database and free
              up 1 user slot.
            </p>
            <div className="mt-5 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={deletingUserBusy}
                onClick={() => setDeletingUser(null)}
                className="min-h-[44px] rounded-2xl border border-white/10 bg-bg-primary text-xs font-semibold text-text-primary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingUserBusy}
                onClick={() => void handleConfirmDeleteUser()}
                className="min-h-[44px] rounded-2xl bg-rose-500 text-xs font-semibold text-white disabled:opacity-50"
              >
                {deletingUserBusy ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}

      <SystemDiagnosticsModal
        open={diagnosticsOpen}
        onClose={() => setDiagnosticsOpen(false)}
      />
    </div>
  );
}
