import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { Flame, FolderPlus, ListMusic, Music2, Search } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLibrary } from '../../context/LibraryContext';
import { useNavigation } from '../../context/NavigationContext';
import { compressCoverImage, extractAudioMetadata, type ExtractedAudioMetadata } from '../../lib/audioMetadata';
import { buildCsvLookupMap, downloadSampleCsvTemplate, findMatchingCsvRow, parseCsvMetadata } from '../../lib/csvMetadata';
import { formatDuration } from '../../lib/format';
import { MAX_IMPORT_FILES, describeImportFailure, failedImportCsv, failedImportRows, failedRetryIds, importOriginalFilename, safeImportReason, hasUnfinishedImport, importPlaylistOrder, loadImportCovers, processImportQueue, readDroppedImport, restoreImportQueue, retryImport, saveImportCovers, selectFitting, serializeImportQueue, summarizeImportProgress, type ImportFailure, type ImportFile } from '../../lib/smartImport';
import { deleteCatalogueMedia, ImportUploadError, uploadSharedPlaylistCover, uploadTrackToR2, type StagedUploadItem, type UploadProgress } from '../../lib/storageService';
import { isCanonicalTrendingPlaylist, listSharedPlaylists, saveSharedPlaylist, writeSharedTracks, type SharedPlaylist } from '../../lib/sharedPlaylists';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { upsertTrendingSongs } from '../../lib/trending';
import { isAllowedAudioFile, lookupImportHashes, possibleDuplicateKey } from '../../lib/uploadValidator';
import type { Song } from '../../types';
import { asSongMood, asUploadLanguage, buildCatalogueLanguageLookup, classifySong, SONG_MOODS, UPLOAD_LANGUAGES, type SongMood } from '../../lib/songClassification';
import { useTrending } from '../trending/TrendingAnnouncementProvider';
import { StorageMeter } from './StorageMeter';

type Entry = Omit<StagedUploadItem, 'file'> & {
  file?: File;
  path: string;
  size: number;
  coverSize: number;
  selected: boolean;
  possibleDuplicate?: string;
  possibleApproved?: boolean;
  catalogueId?: string;
  savedId?: string;
  reservationAudioKey?: string;
  artworkOverride?: boolean;
  languageOverride?: boolean;
  moodOverride?: boolean;
  detectedLanguage?: string;
  detectedMood?: SongMood;
  transfer?: UploadProgress;
  transferredBytes?: number;
  catalogueDuplicate?: boolean;
  trendingOverride?: 'inherit' | 'yes' | 'no';
  trendingDurationDays?: number;
  failure?: ImportFailure;
};

type Capacity = {
  total_songs: number;
  total_bytes: number;
  pending_songs: number;
  pending_bytes: number;
  max_songs: number;
  max_bytes: number;
  resumable_attempts: string[];
};

type DestinationMode = 'none' | 'shared-new' | 'shared-existing';

type Snapshot = {
  rows: Entry[];
  folder: string;
  playlistId: string;
  playlistName: string;
  playlistDescription?: string;
  playlistLanguage?: string;
  playlistCategory?: string;
  batchLanguage?: string;
  batchMood?: SongMood | 'Mixed' | '';
  sharedDraftId?: string;
  playlistPending?: boolean;
  sharedLinkedIds?: string[];
  sharedAlreadyPresentIds?: string[];
  includeExisting?: boolean;
  folderSuggestedName?: string;
};

const controls = 'min-h-[38px] rounded-xl border border-white/10 bg-bg-primary px-3 text-sm text-text-primary disabled:opacity-40';
const rowHeight = 72;
const batchLanguages = ['Hindi', 'Marathi', 'Gujarati', 'English', 'Punjabi', 'Other', 'Mixed'] as const;
const batchCategories = ['General', 'Romantic', 'Sad', 'Motivational', 'DJ / Dance', 'Party', 'Lo-Fi', 'Devotional', 'Chill', 'Mixed'] as const;
const categoryLabel = (mood: string) => (mood === 'DJ / Dance' ? 'DJ/Dance' : mood);
const transferSize = (bytes: number) => bytes >= 1e9 ? (bytes / 1e9).toFixed(2) + ' GB' : (bytes / 1e6).toFixed(2) + ' MB';
const canEdit = (row: Entry) => row.status === 'Ready' || row.status === 'Error';
const rowMood = (row: Entry) => asSongMood(row.importMetadata?.mood) ?? asSongMood(row.genre) ?? 'General';
const withMood = (row: Entry, mood: SongMood) => ({ ...(row.importMetadata ?? { artists: row.artist ? [row.artist] : [], albumArtist: '', format: '' }), mood });

function modeForPlaylistId(playlistId: string): DestinationMode {
  if (playlistId === 'shared-new') return 'shared-new';
  if (playlistId.startsWith('shared:')) return 'shared-existing';
  return 'none';
}

function readQueue(key: string): Snapshot {
  try {
    const saved = restoreImportQueue<Entry, Snapshot>(localStorage.getItem(key));
    if (saved) return saved;
  } catch { /* a fresh queue is available if browser storage is disabled */ }
  return { rows: [], folder: '', playlistId: '', playlistName: '' };
}

function Thumbnail({ blob }: { blob: Blob | null }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (!blob || !image.current) return;
    const objectUrl = URL.createObjectURL(blob);
    image.current.src = objectUrl;
    return () => URL.revokeObjectURL(objectUrl);
  }, [blob]);
  return blob
    ? <img ref={image} alt="" className="h-11 w-11 shrink-0 rounded-lg object-cover" />
    : <span aria-hidden className="h-11 w-11 shrink-0 rounded-lg bg-emerald-950" />;
}

export function SmartBulkImport() {
  const { user } = useAuth();
  return user?.role === 'admin' && user.is_active && user.status === 'approved' && !user.must_change_password
    ? <ImportWorkspace key={user.id} userId={user.id} /> : null;
}

function ImportWorkspace({ userId }: { userId: string }) {
  const { songs, storageStats, addSongs, refreshLibrary, createPlaylist, addSongsToPlaylistBatch } = useLibrary();
  const { uploadPrefill, setUploadPrefill } = useNavigation();
  const { refreshTrending } = useTrending();
  const queueKey = 'sadify-smart-import-v1:' + userId;
  const [initial] = useState(() => readQueue(queueKey));
  const [rows, setRows] = useState(initial.rows);
  const current = useRef(initial.rows);
  const [folder, setFolder] = useState(initial.folder);
  const [folderSuggestedName, setFolderSuggestedName] = useState(initial.folderSuggestedName ?? '');
  const [playlistId, setPlaylistId] = useState(initial.playlistId);
  const [playlistName, setPlaylistName] = useState(initial.playlistName);
  const [playlistDescription, setPlaylistDescription] = useState(initial.playlistDescription ?? '');
  const [playlistCoverBlob, setPlaylistCoverBlob] = useState<Blob | null>(null);
  const [playlistSearchQuery, setPlaylistSearchQuery] = useState('');
  const [batchLanguageChoice, setBatchLanguage] = useState(() => {
    if (initial.batchLanguage === 'Mixed') return 'Mixed';
    const language = asUploadLanguage(initial.batchLanguage ?? uploadPrefill?.language);
    return language && language !== 'Unknown' ? language : '';
  });
  const [batchMoodChoice, setBatchMood] = useState<SongMood | 'Mixed' | ''>(initial.batchMood === 'Mixed' ? 'Mixed' : asSongMood(initial.batchMood) ?? '');
  const [playlistLanguage, setPlaylistLanguage] = useState(() => initial.playlistLanguage || (initial.batchLanguage && initial.batchLanguage !== 'Unknown' ? initial.batchLanguage : 'Mixed'));
  const [playlistCategory, setPlaylistCategory] = useState(() => initial.playlistCategory || (initial.batchMood ? initial.batchMood : 'Mixed'));
  const [playlistLangManual, setPlaylistLangManual] = useState(() => Boolean(initial.playlistLanguage));
  const [playlistCatManual, setPlaylistCatManual] = useState(() => Boolean(initial.playlistCategory));

  const batchLanguage = batchLanguageChoice === 'Mixed' ? '' : batchLanguageChoice;
  const batchMood = batchMoodChoice === 'Mixed' ? '' : batchMoodChoice;
  const [includeExisting, setIncludeExisting] = useState(() => initial.includeExisting ?? Boolean(initial.playlistId));
  const [markTrending, setMarkTrending] = useState(false);
  const [trendingDurationMode, setTrendingDurationMode] = useState<'preset' | 'custom'>('preset');
  const [trendingDays, setTrendingDays] = useState(3);
  const [trendingCustomDays, setTrendingCustomDays] = useState('5');
  const [trendingMessage, setTrendingMessage] = useState('');
  const [sharedPlaylists, setSharedPlaylists] = useState<SharedPlaylist[]>([]);
  const [sharedLoadFailed, setSharedLoadFailed] = useState(false);
  const playlistSync = useRef({
    draftId: initial.sharedDraftId,
    pending: Boolean(initial.playlistPending),
    linked: initial.sharedLinkedIds ?? [],
    alreadyPresent: initial.sharedAlreadyPresentIds ?? [],
  });
  const [linkedCount, setLinkedCount] = useState(initial.sharedLinkedIds?.length ?? 0);
  const [alreadyPresentCount, setAlreadyPresentCount] = useState(initial.sharedAlreadyPresentIds?.length ?? 0);
  const [capacity, setCapacity] = useState<Capacity>();
  const [scanning, setScanning] = useState('');
  const [notice, setNotice] = useState('');
  const [failureNotice, setFailureNotice] = useState('');
  const [persistenceError, setPersistenceError] = useState(false);
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(() => initial.rows.some((row) => Boolean(row.reservationAudioKey) && row.status === 'Ready'));
  const [online, setOnline] = useState(navigator.onLine);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('All');
  const [sort, setSort] = useState('Folder order');
  const [scrollTop, setScrollTop] = useState(0);
  const [editId, setEditId] = useState('');
  const trackEditor = useRef<HTMLDetailsElement>(null);
  const [csvRows, setCsvRows] = useState<ReturnType<typeof parseCsvMetadata>>([]);
  const [batch, setBatch] = useState({ artist: '', album: '' });
  const [overwrite, setOverwrite] = useState(false);
  const [speed, setSpeed] = useState(0);
  const [cleanupBusy, setCleanupBusy] = useState(false);
  const busy = useRef(false);
  const stopped = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const autoResume = useRef(false);
  const retryOnly = useRef<Set<string> | undefined>(undefined);

  const destinationMode = modeForPlaylistId(playlistId);

  const latestOptions = useRef({
    folder,
    folderSuggestedName,
    playlistId,
    playlistName,
    playlistDescription,
    playlistLanguage,
    playlistCategory,
    batchLanguage: batchLanguageChoice,
    batchMood: batchMoodChoice,
    includeExisting,
  });

  useEffect(() => {
    let active = true;
    listSharedPlaylists().then(
      (items) => { if (active) { setSharedPlaylists(items); setSharedLoadFailed(false); } },
      () => { if (active) setSharedLoadFailed(true); }
    );
    return () => { active = false; };
  }, []);

  function persist(next: Entry[]) {
    try {
      localStorage.setItem(queueKey, serializeImportQueue({
        ...latestOptions.current,
        sharedDraftId: playlistSync.current.draftId,
        playlistPending: playlistSync.current.pending,
        sharedLinkedIds: playlistSync.current.linked,
        sharedAlreadyPresentIds: playlistSync.current.alreadyPresent,
        rows: next,
      }));
      setPersistenceError(false);
    } catch { setPersistenceError(true); }
  }

  function update(change: (previous: Entry[]) => Entry[], save = true) {
    const next = change(current.current);
    current.current = next;
    setRows(next);
    if (save) persist(next);
  }
  function patch(id: string, change: Partial<Entry>, save = true) {
    update((entries) => entries.map((entry) => entry.id === id ? { ...entry, ...change } : entry), save);
  }

  useEffect(() => {
    latestOptions.current = {
      folder,
      folderSuggestedName,
      playlistId,
      playlistName,
      playlistDescription,
      playlistLanguage,
      playlistCategory,
      batchLanguage: batchLanguageChoice,
      batchMood: batchMoodChoice,
      includeExisting,
    };
    persist(current.current);
  }, [folder, folderSuggestedName, playlistId, playlistName, playlistDescription, playlistLanguage, playlistCategory, batchLanguageChoice, batchMoodChoice, includeExisting]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const offline = () => {
      if (controller.current && !stopped.current) autoResume.current = true;
      setOnline(false);
      stopped.current = true;
      setPaused(true);
    };
    const connected = () => setOnline(true);
    const saveInterruptedQueue = () => { if (controller.current) persist(current.current); };
    window.addEventListener('offline', offline);
    window.addEventListener('online', connected);
    window.addEventListener('pagehide', saveInterruptedQueue);
    return () => {
      stopped.current = true;
      controller.current?.abort();
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', connected);
      window.removeEventListener('pagehide', saveInterruptedQueue);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (online && !running && !scanning && autoResume.current) {
      autoResume.current = false;
      void upload(retryOnly.current);
    }
  }, [online, running, scanning]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!running) return;
    const measuredBytes = () => current.current.reduce((bytes, row) =>
      bytes + (row.status === 'Duplicate Skipped' ? 0 : row.transferredBytes ?? 0), 0);
    let previousBytes = measuredBytes();
    let previousTime = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const bytes = measuredBytes();
      setSpeed(Math.max(0, bytes - previousBytes) * 1000 / Math.max(1, now - previousTime));
      previousBytes = bytes;
      previousTime = now;
    }, 750);
    return () => window.clearInterval(timer);
  }, [running]);

  useEffect(() => {
    if (editId) trackEditor.current?.querySelector('summary')?.focus();
  }, [editId]);

  function selectDestination(nextPlaylistId: string, nextDisplayName?: string) {
    playlistSync.current = { pending: false, draftId: undefined, linked: [], alreadyPresent: [] };
    setLinkedCount(0);
    setAlreadyPresentCount(0);
    setPlaylistId(nextPlaylistId);
    const hasDestination = Boolean(nextPlaylistId);
    setIncludeExisting(hasDestination);
    if (nextDisplayName !== undefined) setPlaylistName(nextDisplayName);
    else if (nextPlaylistId === 'shared-new' && !playlistName.trim() && folder) {
      setPlaylistName(folder);
      setFolderSuggestedName(folder);
    }
    update((items) => items.map((row) =>
      row.status === 'Duplicate Skipped' && row.catalogueDuplicate
        ? { ...row, selected: hasDestination }
        : row
    ));
  }

  async function loadCapacity(): Promise<Capacity> {
    if (!isSupabaseConfigured) return {
      total_songs: storageStats.total_songs, total_bytes: storageStats.total_bytes,
      pending_songs: 0, pending_bytes: 0, max_songs: storageStats.max_songs, max_bytes: storageStats.quota_bytes, resumable_attempts: [],
    };
    const { data, error } = await supabase.functions.invoke('get-upload-url', { body: { action: 'get_import_capacity' } });
    if (error || !data) throw new Error('Unable to check import capacity. Check your admin session and the database migration.');
    const result = Object.fromEntries(['total_songs', 'total_bytes', 'pending_songs', 'pending_bytes', 'max_songs', 'max_bytes']
      .map((field) => [field, Number(data[field])])) as Omit<Capacity, 'resumable_attempts'>;
    if (Object.values(result).some((value) => !Number.isSafeInteger(value) || value < 0)) throw new Error('Import capacity returned invalid values.');
    const limits = { ...result, resumable_attempts: Array.isArray(data.resumable_attempts) ? data.resumable_attempts : [] };
    setCapacity(limits);
    return limits;
  }

  async function scan(input: () => Promise<ImportFile[]>) {
    if (busy.current) return;
    busy.current = true;
    setScanning('Reading folders...');
    setNotice('');
    let worker: Worker | undefined;
    try {
      const picked = await input();
      const candidates = picked.filter(({ file }) => isAllowedAudioFile(file));
      if (candidates.length && current.current.length && !hasUnfinishedImport(current.current) && !playlistSync.current.pending) {
        clearCompleted(true, { keepDestination: true });
      }
      const restoring = current.current.some((row) => !row.file && row.fileHash && !['Saved', 'Duplicate Skipped'].includes(row.status));
      const slots = MAX_IMPORT_FILES - current.current.length;
      const files = candidates.slice(0, restoring ? MAX_IMPORT_FILES : Math.max(0, slots));
      if (!files.length) {
        setNotice(candidates.length ? 'This import already has 1,000 tracks. Clear completed tracks before starting another import.' : 'No supported audio found.');
        return;
      }
      const root = files[0].path.split('/');
      const nextFolder = root.length > 1 ? root[0] : '';
      if (nextFolder && !restoring) {
        setFolder(nextFolder);
        if (!latestOptions.current.playlistName.trim() || latestOptions.current.playlistName === latestOptions.current.folderSuggestedName) {
          setPlaylistName(nextFolder);
          setFolderSuggestedName(nextFolder);
        }
      }
      try { worker = new Worker(new URL('../../lib/audioMetadata.worker.ts', import.meta.url), { type: 'module' }); }
      catch { /* sequential fallback for environments without workers */ }
      const read = async (file: File): Promise<ExtractedAudioMetadata> => {
        const parser = worker;
        if (!parser) return extractAudioMetadata(file);
        const answer = await new Promise<{ metadata?: ExtractedAudioMetadata; error?: string } | null>((resolve) => {
          const timeout = window.setTimeout(() => resolve(null), 30_000);
          parser.onmessage = ({ data }) => { window.clearTimeout(timeout); resolve(data); };
          parser.onerror = () => { window.clearTimeout(timeout); resolve(null); };
          parser.postMessage(file);
        });
        if (answer?.metadata) return answer.metadata;
        if (answer?.error) throw new Error(answer.error);
        worker?.terminate();
        worker = undefined;
        return extractAudioMetadata(file);
      };
      const csv = buildCsvLookupMap(csvRows);
      const catalogueLanguage = buildCatalogueLanguageLookup(songs);
      const staged: Entry[] = [];
      for (const { file, path } of files) {
        if (staged.length % 5 === 0) setScanning('Scanning ' + (staged.length + 1) + ' of ' + files.length + ' audio files');
        try {
          const metadata = await read(file);
          const { coverBlob, fileHash, durationSeconds, title, artist, album, genre, language, mood, fileSize: _size, ...extra } = metadata;
          const match = findMatchingCsvRow(csv, file.name);
          const request = staged.length === 0 && current.current.length === 0 ? uploadPrefill : undefined;
          const cover = coverBlob ? await compressCoverImage(coverBlob).catch(() => null) : null;
          const detected = classifySong({ language, mood, genre, title, album, path, catalogueLanguage: catalogueLanguage({ title, album, artist }) });
          staged.push({
            id: crypto.randomUUID(),
            path,
            file,
            size: file.size,
            coverSize: cover?.size ?? 0,
            detectedLanguage: detected.language,
            detectedMood: detected.mood,
            fileHash,
            durationSeconds,
            title: request?.songTitle || match?.title || title,
            artist: request?.artistName || match?.artist || artist,
            album: match?.album || album,
            genre: genre || match?.genre || '',
            language: batchLanguage || detected.language,
            coverBlob: cover,
            importMetadata: { ...extra, embeddedLanguage: language, embeddedMood: mood, mood: batchMood || detected.mood },
            status: 'Ready',
            selected: true,
          });
        } catch (error) {
          staged.push({
            id: crypto.randomUUID(),
            path,
            file,
            size: file.size,
            coverSize: 0,
            fileHash: '',
            durationSeconds: 0,
            title: file.name,
            artist: '',
            album: '',
            genre: '',
            language: '',
            coverBlob: null,
            status: 'Invalid File',
            failure: { stage: 'Validating audio', reason: safeImportReason(error instanceof Error ? error.message : 'Unreadable audio') },
            selected: false,
          });
        }
      }

      setScanning('Checking catalogue duplicates...');
      const context = await lookupImportHashes([...new Set(staged.map((row) => row.fileHash).filter(Boolean))], songs)
        .catch(() => undefined);
      const dedup = new Set(current.current.map((row) => row.fileHash).filter(Boolean));
      const restoredCovers = await loadImportCovers(queueKey, current.current.filter((row) => row.artworkOverride && !row.file && row.status !== 'Saved').map((row) => row.id)).catch(() => new Map<string, Blob>());
      const stagedByHash = new Map(staged.filter((row) => row.fileHash).map((row) => [row.fileHash, row]));
      const possible = new Map<string, { title: string; duration: number }[]>();
      const remember = (title: string, artist: string, duration: number) => {
        if (!artist) return;
        const key = possibleDuplicateKey(title, artist);
        const entries = possible.get(key) ?? [];
        entries.push({ title, duration });
        possible.set(key, entries);
      };
      for (const song of songs) remember(song.title, song.artist, song.duration_seconds);
      for (const row of current.current) remember(row.title, row.artist, row.durationSeconds);

      const reuseForPlaylist = Boolean(latestOptions.current.playlistId) && latestOptions.current.includeExisting;
      update((previous) => {
        const restored = previous.map((row) => {
          if (row.file || row.status === 'Saved' || row.status === 'Duplicate Skipped') return row;
          const match = stagedByHash.get(row.fileHash);
          if (!match) return row;
          const known = context?.get(row.fileHash);
          if (known && known.audio_r2_key === row.reservationAudioKey) return { ...row, status: 'Saved' as const, savedId: known.id, reason: undefined, failure: undefined };
          const cover = restoredCovers.get(row.id) ?? match.coverBlob;
          return known ? {
            ...row,
            status: 'Duplicate Skipped' as const,
            catalogueDuplicate: true,
            catalogueId: known.id,
            selected: reuseForPlaylist,
            transfer: undefined,
            transferredBytes: 0,
            reason: 'Already in catalogue (reusable for playlist)',
            failure: undefined,
          } : { ...row, file: match.file, coverBlob: cover, coverSize: cover?.size ?? 0 };
        });
        if (restoring) return restored;
        return [...restored, ...staged.map((row): Entry => {
          if (!row.fileHash) return row;
          const known = context?.get(row.fileHash);
          if (known || dedup.has(row.fileHash)) {
            const isCatDup = Boolean(known);
            return {
              ...row,
              coverBlob: null,
              catalogueId: known?.id,
              catalogueDuplicate: isCatDup,
              status: 'Duplicate Skipped',
              selected: isCatDup ? reuseForPlaylist : false,
              reason: known?.title ?? 'Identical file in this import',
            };
          }
          dedup.add(row.fileHash);
          const similar = row.artist ? possible.get(possibleDuplicateKey(row.title, row.artist))?.find((entry) => Math.abs(entry.duration - row.durationSeconds) <= 2) : undefined;
          remember(row.title, row.artist, row.durationSeconds);
          return similar ? { ...row, possibleDuplicate: similar.title, selected: false } : row;
        })];
      });
      const details = [
        candidates.length + ' audio files detected; ' + (picked.length - candidates.length) + ' unrelated files ignored.',
        candidates.length > files.length ? 'Only the first ' + files.length + ' audio files were scanned. Import the remainder separately.' : '',
        restoring ? 'Remaining queue items were matched by SHA-256. Unmatched items still need their source files.' : '',
        context ? '' : 'Catalogue duplicate preview unavailable. Upload still checks the reservation and catalogue on the server.',
      ];
      setNotice(details.filter(Boolean).join(' '));
      await loadCapacity().catch(() => undefined);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to scan the selection.');
    } finally {
      worker?.terminate();
      busy.current = false;
      setScanning('');
    }
  }

  function clearCompleted(startNew = false, opts?: { keepDestination?: boolean }) {
    const removed = current.current.filter((row) => startNew || ['Saved', 'Duplicate Skipped'].includes(row.status));
    const ids = new Set(removed.map((row) => row.id));
    if (startNew) {
      setFolder('');
      setFolderSuggestedName('');
      if (!opts?.keepDestination) {
        setPlaylistName('');
        setPlaylistDescription('');
        setPlaylistCoverBlob(null);
        setPlaylistId('');
        setIncludeExisting(false);
        latestOptions.current = {
          ...latestOptions.current,
          folder: '',
          folderSuggestedName: '',
          playlistId: '',
          playlistName: '',
          playlistDescription: '',
          includeExisting: false,
        };
      } else {
        latestOptions.current = { ...latestOptions.current, folder: '', folderSuggestedName: '' };
      }
      playlistSync.current = { pending: false, draftId: undefined, linked: [], alreadyPresent: [] };
      setLinkedCount(0);
      setAlreadyPresentCount(0);
      setPaused(false);
      autoResume.current = false;
      retryOnly.current = undefined;
    }
    update((items) => items.filter((row) => !ids.has(row.id)));
    setSpeed(0);
    setNotice('');
    setFailureNotice('');
    setEditId('');
    setSearch('');
    setFilter('All');
    setScrollTop(0);
    void saveImportCovers(queueKey, removed.filter((row) => row.artworkOverride).map((row) => row.id)).catch(() => undefined);
  }

  function pick(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? [], (file) => ({ file, path: file.webkitRelativePath || file.name }));
    event.target.value = '';
    if (files.length) void scan(async () => files);
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    if (busy.current) return;
    const files = readDroppedImport(event.dataTransfer.items, event.dataTransfer.files);
    void scan(() => files);
  }

  async function upload(only?: Set<string>, forceRecoverOwn = false) {
    if (busy.current || !navigator.onLine) return;
    if (navigator.locks) {
      await navigator.locks.request(queueKey, { ifAvailable: true }, async (lock) => {
        if (lock) await runUpload(only, forceRecoverOwn);
        else setNotice('An import is already running for this account in another tab.');
      });
    } else await runUpload(only, forceRecoverOwn);
  }

  async function runUpload(only?: Set<string>, forceRecoverOwn = false) {
    if (busy.current || !navigator.onLine) return;
    busy.current = true;
    stopped.current = false;
    retryOnly.current = only;
    const abort = new AbortController();
    controller.current = abort;
    setRunning(true);
    setPaused(false);
    setSpeed(0);
    const sharedDestination = playlistId.startsWith('shared:') || playlistId === 'shared-new';
    const saved: Array<{ row: Entry; song: Song }> = [];
    let attempted = 0;
    try {
      if (playlistId === 'shared-new' && !playlistName.trim()) {
        throw new Error('Enter a SADify playlist name before uploading.');
      }
      const limits = await loadCapacity();
      const eligible = current.current.filter((row) =>
        (only ? only.has(row.id) && (row.status === 'Error' || row.status === 'Ready') : row.status === 'Ready' && row.selected) &&
        row.file && (!row.possibleDuplicate || row.possibleApproved));
      const resumable = new Set(limits.resumable_attempts);
      const fit = [
        ...eligible.filter((row) => resumable.has(row.id)),
        ...selectFitting(
          eligible.filter((row) => !resumable.has(row.id)),
          Math.max(0, limits.max_songs - limits.total_songs - limits.pending_songs),
          Math.max(0, limits.max_bytes - limits.total_bytes - limits.pending_bytes),
          (row) => row.size + row.coverSize
        ),
      ];
      attempted = fit.length;
      if (!fit.length && !(playlistId && current.current.some((row) => row.savedId || (includeExisting && row.selected && row.catalogueId)))) {
        setNotice('No selected tracks are ready and within the available quota.');
        return;
      }
      if (sharedDestination) {
        playlistSync.current.pending = true;
        if (playlistId === 'shared-new') playlistSync.current.draftId ??= crypto.randomUUID();
        persist(current.current);
      }
      await processImportQueue(fit, async (row) => {
        if (!row.file) return;
        const file = row.file;
        const shouldRecoverOwn = forceRecoverOwn || Boolean(only && row.failure?.errorCode === 'RESERVED' && row.failure?.canRecoverOwn !== false);
        patch(row.id, { status: 'Uploading', transfer: undefined, reason: undefined }, false);
        try {
          const { song } = await retryImport(
            () => uploadTrackToR2({
              ...row,
              file,
              language: row.languageOverride ? row.language : batchLanguage || row.language,
              importMetadata: {
                ...withMood(row, row.moodOverride ? rowMood(row) : batchMood || rowMood(row)),
                classification: {
                  languageManual: row.languageOverride || Boolean(batchLanguage),
                  moodManual: row.moodOverride || Boolean(batchMood),
                },
              },
            }, userId, (transfer) => {
              update((items) => items.map((item) => item.id === row.id
                ? { ...item, transfer, transferredBytes: (item.transferredBytes ?? 0) + transfer.sentBytes }
                : item), false);
            }, abort.signal,
              (reservationAudioKey) => patch(row.id, { reservationAudioKey }),
              shouldRecoverOwn ? { replaceOwnPending: true } : undefined),
            (error) => !abort.signal.aborted && !stopped.current && navigator.onLine &&
              (error instanceof ImportUploadError ? ((error.status ?? 0) >= 500 || error.status === 429 ||
                ['TRANSPORT_ERROR', 'TRANSPORT_TIMEOUT', 'RequestExpired', 'ExpiredToken'].includes(error.code ?? '')) : /network|timeout|HTTP (403|429|5\d\d)/i.test(String(error)))
          );
          const localSong = !isSupabaseConfigured ? (addSongs([song])[0] ?? song) : song;
          saved.push({ row, song: localSong });
          patch(row.id, {
            status: 'Saved',
            savedId: localSong.id,
            coverBlob: null,
            language: localSong.language,
            importMetadata: localSong.import_metadata,
            coverSize: localSong.cover_size_bytes ?? row.coverSize,
            transfer: undefined,
            failure: undefined,
          });
          if (row.artworkOverride) void saveImportCovers(queueKey, [row.id]).catch(() => undefined);
        } catch (error) {
          const latest = current.current.find((item) => item.id === row.id);
          const uploadError = error instanceof ImportUploadError ? error : undefined;
          if (uploadError?.code === 'DUPLICATE' || uploadError?.code === '23505') {
            const existing = await lookupImportHashes([row.fileHash], songs).catch(() => undefined);
            const match = existing?.get(row.fileHash);
            if (match && match.audio_r2_key === latest?.reservationAudioKey) {
              patch(row.id, { status: 'Saved', savedId: match.id, reason: undefined, failure: undefined, transfer: undefined, coverBlob: null });
              if (row.artworkOverride) void saveImportCovers(queueKey, [row.id]).catch(() => undefined);
              await refreshLibrary().catch(() => undefined);
              return;
            }
            if (match || uploadError.code === 'DUPLICATE') {
              patch(row.id, {
                status: 'Duplicate Skipped',
                catalogueDuplicate: true,
                transfer: undefined,
                transferredBytes: 0,
                reason: 'Identical file is already in the catalogue',
                failure: undefined,
                catalogueId: match?.id,
                selected: Boolean(playlistId && includeExisting),
              });
              return;
            }
          }
          const reason = safeImportReason([
            error instanceof Error ? error.message : 'Upload failed without an error response.',
            uploadError?.status && 'HTTP ' + uploadError.status,
            uploadError?.code && 'Code ' + uploadError.code,
          ].filter(Boolean).join(' · '));
          const failure: ImportFailure = {
            stage: latest?.transfer?.stage ?? 'Preparing',
            reason,
            httpStatus: uploadError?.status,
            errorCode: uploadError?.code,
            canRecoverOwn: uploadError?.canRecoverOwn,
          };
          if (abort.signal.aborted) {
            patch(row.id, { status: row.status, reason: row.reason, failure: row.failure });
          } else {
            patch(row.id, { status: 'Error', reason, failure });
            if (!navigator.onLine && autoResume.current) retryOnly.current = new Set([
              ...current.current.filter((item) => item.status === 'Ready' && item.selected && (!only || only.has(item.id))).map((item) => item.id),
              ...(retryOnly.current ?? []), row.id,
            ]);
          }
        }
      }, () => stopped.current || abort.signal.aborted || !navigator.onLine);

      if (saved.length && isSupabaseConfigured) await refreshLibrary().catch(() => undefined);
      const additions = importPlaylistOrder(current.current, includeExisting);
      let addedNowCount = 0;
      let skippedExistingMembershipCount = 0;

      if (playlistId && additions.length && navigator.onLine && !abort.signal.aborted) {
        let target = playlistId;
        if (sharedDestination) {
          let existingMembership = new Set<string>();
          if (target === 'shared-new') {
            const id = playlistSync.current.draftId!;
            let uploadedCover: { coverKey: string; coverSizeBytes: number } | undefined;
            if (playlistCoverBlob) {
              uploadedCover = await uploadSharedPlaylistCover(playlistCoverBlob);
            }
            try {
              await saveSharedPlaylist(id, {
                name: playlistName.trim(),
                description: playlistDescription.trim(),
                language: playlistLanguage || batchLanguage || 'Mixed',
                category: playlistCategory || batchMood || 'Mixed',
                cover_song_id: null,
                ...(uploadedCover ? { cover_r2_key: uploadedCover.coverKey, cover_size_bytes: uploadedCover.coverSizeBytes } : {}),
              }, true);
            } catch (saveErr) {
              if (uploadedCover) await deleteCatalogueMedia([uploadedCover.coverKey]).catch(() => undefined);
              throw saveErr;
            }
            target = 'shared:' + id;
            setPlaylistId(target);
            setPlaylistCoverBlob(null);
            latestOptions.current = { ...latestOptions.current, playlistId: target };
            persist(current.current);
          } else {
            const targetObj = sharedPlaylists.find((item) => 'shared:' + item.id === target);
            existingMembership = new Set(targetObj?.song_ids ?? []);
          }

          const linked = new Set(playlistSync.current.linked);
          const alreadyKnownInPlaylist = new Set(playlistSync.current.alreadyPresent);
          const toAppend: string[] = [];
          for (const songId of additions) {
            if (linked.has(songId)) continue;
            if (existingMembership.has(songId)) {
              alreadyKnownInPlaylist.add(songId);
            } else {
              toAppend.push(songId);
            }
          }

          if (toAppend.length) {
            await writeSharedTracks(target.slice('shared:'.length), toAppend);
          }
          addedNowCount = toAppend.length;
          skippedExistingMembershipCount = alreadyKnownInPlaylist.size;
          playlistSync.current.linked = [...new Set([...linked, ...toAppend])];
          playlistSync.current.alreadyPresent = [...alreadyKnownInPlaylist];
          playlistSync.current.pending = false;
          setLinkedCount(playlistSync.current.linked.length);
          setAlreadyPresentCount(playlistSync.current.alreadyPresent.length);
          persist(current.current);
          await listSharedPlaylists().then(setSharedPlaylists).catch(() => undefined);
        } else if (target === 'new') {
          if (!playlistName.trim()) throw new Error('Enter a playlist name to add imported tracks.');
          target = (await createPlaylist({ name: playlistName.trim(), ownerId: userId, description: null })).id;
          setPlaylistId(target);
          latestOptions.current = { ...latestOptions.current, playlistId: target };
          persist(current.current);
          await addSongsToPlaylistBatch(target, additions);
          addedNowCount = additions.length;
        } else {
          await addSongsToPlaylistBatch(target, additions);
          addedNowCount = additions.length;
        }
      }
      if (sharedDestination && !additions.length) {
        playlistSync.current.pending = false;
        persist(current.current);
      }
      await loadCapacity().catch(() => undefined);
      let trendingAddedCount = 0;
      let trendingErrorNote = '';
      if (navigator.onLine && !abort.signal.aborted) {
        const parsedBatchDays = trendingDurationMode === 'custom' ? Number(trendingCustomDays) : trendingDays;
        const batchDurationDays =
          Number.isFinite(parsedBatchDays) && parsedBatchDays > 0 && parsedBatchDays <= 365 ? parsedBatchDays : 3;

        const targetBySongId = new Map<string, number>();
        for (const item of saved) {
          const override = item.row.trendingOverride ?? 'inherit';
          const enabled = override === 'yes' || (override === 'inherit' && markTrending);
          if (enabled) {
            const d = item.row.trendingDurationDays;
            targetBySongId.set(item.song.id, Number.isFinite(d) && d! > 0 && d! <= 365 ? d! : batchDurationDays);
          }
        }
        if (includeExisting) {
          for (const row of current.current) {
            if (row.status === 'Duplicate Skipped' && row.catalogueDuplicate && row.catalogueId && row.selected) {
              const override = row.trendingOverride ?? 'inherit';
              const enabled = override === 'yes' || (override === 'inherit' && markTrending);
              if (enabled && !targetBySongId.has(row.catalogueId)) {
                const d = row.trendingDurationDays;
                targetBySongId.set(row.catalogueId, Number.isFinite(d) && d! > 0 && d! <= 365 ? d! : batchDurationDays);
              }
            }
          }
        }

        if (targetBySongId.size > 0) {
          const byDuration = new Map<number, string[]>();
          for (const [songId, days] of targetBySongId.entries()) {
            const list = byDuration.get(days) ?? [];
            list.push(songId);
            byDuration.set(days, list);
          }
          try {
            for (const [days, ids] of byDuration.entries()) {
              await upsertTrendingSongs({
                songIds: ids,
                durationDays: days,
                announcementMessage: trendingMessage.trim(),
              });
            }
            await refreshTrending();
            trendingAddedCount = targetBySongId.size;
          } catch (trendErr) {
            trendingErrorNote = ' Trending update failed: ' + (trendErr instanceof Error ? trendErr.message : 'try again in Admin Trending.');
          }
        }
      }
      const trendingNote = trendingAddedCount > 0
        ? ` Marked ${trendingAddedCount} as Trending.`
        : trendingErrorNote;
      const summary = summarizeImportProgress(current.current);
      if (summary.allAlreadyExist && !playlistId && !trendingAddedCount) {
        setNotice(trendingErrorNote.trim());
      } else if (saved.length) {
        setNotice(
          'Saved ' + saved.length + ' of ' + attempted + ' attempted tracks. ' +
          (eligible.length - fit.length > 0 ? (eligible.length - fit.length) + ' did not fit this run. ' : '') +
          (playlistId ? `${addedNowCount} added to playlist${skippedExistingMembershipCount ? `, ${skippedExistingMembershipCount} already present` : ''}.` : '') +
          trendingNote
        );
      } else if (playlistId && (addedNowCount > 0 || skippedExistingMembershipCount > 0)) {
        setNotice(`Playlist updated: ${addedNowCount} existing catalogue songs added${skippedExistingMembershipCount ? `, ${skippedExistingMembershipCount} already present` : ''}. No duplicate audio uploaded.${trendingNote}`);
      } else if (trendingAddedCount > 0) {
        setNotice(`Marked ${trendingAddedCount} existing catalogue songs as Trending.${trendingErrorNote}`);
      } else {
        setNotice('No songs were saved in this run. Check the queue for details.' + trendingErrorNote);
      }
    } catch (error) {
      setNotice((saved.length ? 'Saved ' + saved.length + ' tracks. ' : '') + (error instanceof Error ? safeImportReason(error.message) : 'Import failed.'));
    } finally {
      controller.current = null;
      busy.current = false;
      setRunning(false);
    }
  }

  async function cleanup() {
    setCleanupBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke('delete-r2-objects', { body: { action: 'cleanup_orphans' } });
      if (error) throw new Error('Cleanup failed. Check the admin session and try again.');
      await loadCapacity();
      setNotice('Removed ' + (data?.deletedCount ?? 0) + ' abandoned media objects and refreshed available storage.');
    } catch (error) { setNotice(String(error)); }
    finally { setCleanupBusy(false); }
  }

  const visible = useMemo(() => {
    const match = search.trim().toLowerCase();
    return rows.filter((row) => (filter === 'All' || (filter === 'Possible duplicate' ? row.possibleDuplicate : filter === row.status)) &&
      [row.title, row.artist, row.album, row.path, row.language].some((field) => field.toLowerCase().includes(match)))
      .sort((a, b) => {
        if (sort === 'Title') return a.title.localeCompare(b.title);
        if (sort === 'Size') return b.size - a.size;
        if (sort === 'Track number') return (a.importMetadata?.disc ?? 1) - (b.importMetadata?.disc ?? 1) ||
          (a.importMetadata?.track ?? Infinity) - (b.importMetadata?.track ?? Infinity);
        return 0;
      });
  }, [rows, search, filter, sort]);

  const filteredExistingPlaylists = useMemo(() => {
    const manualPlaylists = sharedPlaylists.filter((item) => !isCanonicalTrendingPlaylist(item));
    const q = playlistSearchQuery.trim().toLowerCase();
    if (!q) return manualPlaylists;
    return manualPlaylists.filter((item) =>
      [item.name, item.language, item.category, item.description].some((field) => field.toLowerCase().includes(q))
    );
  }, [sharedPlaylists, playlistSearchQuery]);

  const selectedSharedPlaylist = sharedPlaylists.find((item) => 'shared:' + item.id === playlistId);
  const destinationLabel = destinationMode === 'none'
    ? 'No Playlist'
    : destinationMode === 'shared-new'
      ? `Create New SADify Playlist: ${playlistName.trim() || 'Untitled Playlist'}`
      : `Existing SADify Playlist: ${selectedSharedPlaylist?.name || playlistName || 'Selected Playlist'}`;

  const editRow = rows.find((row) => row.id === editId);
  const invalid = rows.filter((row) => row.status === 'Invalid File').length;
  const possibleCount = rows.filter((row) => row.possibleDuplicate && !row.possibleApproved).length;
  const progress = summarizeImportProgress(rows);
  const unfinished = hasUnfinishedImport(rows);
  const showProgress = progress.selected > 0 || running;
  const transferring = rows.some((row) => row.status === 'Uploading' &&
    (row.transfer?.stage === 'Uploading audio' || row.transfer?.stage === 'Uploading artwork'));
  const showSpeed = running && transferring && speed > 0;
  const failures = failedImportRows(rows);
  const retryable = failedRetryIds(rows).length > 0;
  const canRetry = !running && !scanning && online;
  const ready = rows.filter((row) => row.status === 'Ready' && Boolean(row.file) && (!row.possibleDuplicate || row.possibleApproved));
  const selected = ready.filter((row) => row.selected);
  const reusableDuplicates = rows.filter((row) => row.status === 'Duplicate Skipped' && row.catalogueDuplicate && row.catalogueId && row.selected);
  const canUpdatePlaylist = Boolean(playlistId && rows.some((row) => row.savedId || (includeExisting && row.selected && row.catalogueId)));
  const uploading = rows.filter((row) => row.status === 'Uploading');
  const sourceMissing = rows.filter((row) => row.fileHash && !row.file && ['Ready', 'Error'].includes(row.status)).length;
  const sizeOf = (row: Entry) => row.size + row.coverSize;
  const sumSize = (list: Entry[]) => list.reduce((total, row) => total + sizeOf(row), 0);
  const available = Math.max(0, (capacity?.max_bytes ?? storageStats.quota_bytes) - (capacity?.total_bytes ?? storageStats.total_bytes) - (capacity?.pending_bytes ?? 0));
  const slots = Math.max(0, (capacity?.max_songs ?? storageStats.max_songs) - (capacity?.total_songs ?? storageStats.total_songs) - (capacity?.pending_songs ?? 0));
  const resumable = new Set(capacity?.resumable_attempts ?? []);
  const fit = [...selected.filter((row) => resumable.has(row.id)), ...selectFitting(selected.filter((row) => !resumable.has(row.id)), slots, available, sizeOf)];

  const first = Math.min(Math.max(0, visible.length - 1), Math.max(0, Math.floor(scrollTop / rowHeight) - 3));
  const displayed = visible.slice(first, first + 15);
  const trackOptions = ['title', 'artist', 'album'] as const;

  const destinationSummary = useMemo(() => {
    const existingSet = new Set(selectedSharedPlaylist?.song_ids ?? []);
    const reusedRows = rows.filter((row) => row.status === 'Duplicate Skipped' && row.catalogueDuplicate && row.catalogueId);
    const reusedSelected = reusedRows.filter((row) => includeExisting && row.selected);
    const projectedAlready = destinationMode === 'shared-existing'
      ? Math.max(alreadyPresentCount, reusedSelected.filter((row) => existingSet.has(row.catalogueId!)).length)
      : alreadyPresentCount;
    return {
      reusedSelectedCount: reusedSelected.length,
      reusedTotalCount: reusedRows.length,
      addedCount: linkedCount,
      alreadyPresentCount: projectedAlready,
    };
  }, [rows, selectedSharedPlaylist, includeExisting, destinationMode, linkedCount, alreadyPresentCount]);

  return (
    <section className="min-w-0 space-y-4 rounded-3xl bg-bg-elevated p-3 sm:p-5">
      {/* 1. Language & 2. Category — Always visible */}
      <fieldset disabled={running || Boolean(scanning)} className="grid grid-cols-1 gap-3 rounded-2xl border border-white/10 bg-bg-primary p-3.5 sm:grid-cols-2">
        <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
          <span>1. Language</span>
          <select
            className={controls + ' w-full min-w-0'}
            aria-label="Language"
            value={batchLanguageChoice}
            onChange={(event) => {
              const language = batchLanguages.find((value) => value === event.target.value) ?? '';
              setBatchLanguage(language);
              if (!playlistLangManual) setPlaylistLanguage(language || 'Mixed');
              update((items) => items.map((row) => canEdit(row) && !row.languageOverride
                ? { ...row, language: (language === 'Mixed' ? '' : language) || row.detectedLanguage || asUploadLanguage(row.language) || 'Unknown' }
                : row));
            }}
          >
            <option value="">Auto Detect</option>
            {batchLanguages.map((language) => <option key={language} value={language}>{language}</option>)}
          </select>
        </label>
        <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
          <span>2. Category</span>
          <select
            className={controls + ' w-full min-w-0'}
            aria-label="Category"
            value={batchMoodChoice}
            onChange={(event) => {
              const raw = event.target.value;
              const mood = asSongMood(raw) ?? '';
              setBatchMood(raw === 'Mixed' ? 'Mixed' : mood);
              if (!playlistCatManual) setPlaylistCategory(raw === 'Mixed' ? 'Mixed' : (mood || 'Mixed'));
              update((items) => items.map((row) => canEdit(row) && !row.moodOverride
                ? { ...row, importMetadata: withMood(row, mood || row.detectedMood || rowMood(row)) }
                : row));
            }}
          >
            <option value="">Auto Detect</option>
            {batchCategories.map((mood) => <option key={mood} value={mood}>{categoryLabel(mood)}</option>)}
          </select>
        </label>
      </fieldset>

      {/* 3. SADify Playlist Destination — Always prominently visible before and during upload */}
      <fieldset disabled={running || Boolean(scanning)} aria-label="SADify Playlist Destination" className="min-w-0 space-y-3 rounded-2xl border border-emerald-500/25 bg-bg-primary p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ListMusic className="h-4 w-4 text-accent-primary" />
            <span className="text-sm font-semibold text-text-primary">3. SADify Playlist Destination</span>
          </div>
          <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
            {destinationLabel}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Playlist destination mode">
          <button
            type="button"
            role="radio"
            aria-checked={destinationMode === 'none'}
            onClick={() => selectDestination('', '')}
            className={`min-h-[48px] rounded-xl border p-3 text-left transition-colors ${
              destinationMode === 'none'
                ? 'border-accent-primary bg-accent-primary/15 text-text-primary'
                : 'border-white/10 bg-bg-elevated text-text-muted hover:text-text-primary'
            }`}
          >
            <span className="block text-xs font-bold">No Playlist</span>
            <span className="mt-0.5 block text-[11px] opacity-80">Upload to main catalogue only</span>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={destinationMode === 'shared-new'}
            onClick={() => selectDestination('shared-new')}
            className={`min-h-[48px] rounded-xl border p-3 text-left transition-colors ${
              destinationMode === 'shared-new'
                ? 'border-accent-primary bg-accent-primary/15 text-text-primary'
                : 'border-white/10 bg-bg-elevated text-text-muted hover:text-text-primary'
            }`}
          >
            <span className="flex items-center gap-1.5 text-xs font-bold">
              <FolderPlus className="h-3.5 w-3.5" />
              Create New SADify Playlist
            </span>
            <span className="mt-0.5 block text-[11px] opacity-80">New curated playlist for all users</span>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={destinationMode === 'shared-existing'}
            onClick={() => {
              const firstExisting = sharedPlaylists[0];
              selectDestination(firstExisting ? 'shared:' + firstExisting.id : 'shared:', firstExisting?.name ?? '');
            }}
            className={`min-h-[48px] rounded-xl border p-3 text-left transition-colors ${
              destinationMode === 'shared-existing'
                ? 'border-accent-primary bg-accent-primary/15 text-text-primary'
                : 'border-white/10 bg-bg-elevated text-text-muted hover:text-text-primary'
            }`}
          >
            <span className="block text-xs font-bold">Add to Existing SADify Playlist</span>
            <span className="mt-0.5 block text-[11px] opacity-80">{sharedPlaylists.length} curated playlists</span>
          </button>
        </div>

        {destinationMode === 'shared-new' && (
          <div className="space-y-3 rounded-xl border border-emerald-500/20 bg-bg-elevated p-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="grid min-w-0 gap-1 text-xs font-semibold sm:col-span-2">
                <span>Playlist name</span>
                <input
                  className={controls + ' w-full min-w-0'}
                  aria-label="Playlist name"
                  maxLength={120}
                  placeholder={folder ? folder : 'e.g. Hindi Romantic Hits'}
                  value={playlistName}
                  onChange={(e) => setPlaylistName(e.target.value)}
                />
              </label>

              <label className="grid min-w-0 gap-1 text-xs font-semibold sm:col-span-2">
                <span>Description (optional)</span>
                <textarea
                  rows={2}
                  className={controls + ' w-full min-w-0 py-2'}
                  aria-label="Playlist description"
                  maxLength={1000}
                  placeholder="Describe this SADify playlist..."
                  value={playlistDescription}
                  onChange={(e) => setPlaylistDescription(e.target.value)}
                />
              </label>

              <label className="grid min-w-0 gap-1 text-xs font-semibold">
                <span>Playlist language</span>
                <select
                  className={controls + ' w-full min-w-0'}
                  aria-label="New playlist language"
                  value={playlistLanguage}
                  onChange={(e) => { setPlaylistLanguage(e.target.value); setPlaylistLangManual(true); }}
                >
                  {batchLanguages.map((lang) => <option key={lang} value={lang}>{lang}</option>)}
                </select>
              </label>

              <label className="grid min-w-0 gap-1 text-xs font-semibold">
                <span>Playlist category</span>
                <select
                  className={controls + ' w-full min-w-0'}
                  aria-label="New playlist category"
                  value={playlistCategory}
                  onChange={(e) => { setPlaylistCategory(e.target.value); setPlaylistCatManual(true); }}
                >
                  {batchCategories.map((cat) => <option key={cat} value={cat}>{categoryLabel(cat)}</option>)}
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Thumbnail blob={playlistCoverBlob} />
              <div className="flex flex-wrap gap-2">
                <label className={controls + ' inline-flex cursor-pointer items-center text-xs'}>
                  {playlistCoverBlob ? 'Change Cover Image' : 'Optional Cover Image'}
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      try {
                        setPlaylistCoverBlob(await compressCoverImage(file));
                      } catch {
                        setNotice('Unable to read the selected playlist cover image.');
                      }
                    }}
                  />
                </label>
                {playlistCoverBlob && (
                  <button type="button" className={controls + ' text-xs'} onClick={() => setPlaylistCoverBlob(null)}>
                    Remove Cover
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {destinationMode === 'shared-existing' && (
          <div className="space-y-2.5 rounded-xl border border-emerald-500/20 bg-bg-elevated p-3">
            <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-bg-primary px-3">
              <Search className="h-3.5 w-3.5 shrink-0 text-text-muted" />
              <input
                type="text"
                className="min-h-[38px] w-full bg-transparent text-xs text-text-primary placeholder:text-text-muted focus:outline-none"
                aria-label="Search existing SADify playlists"
                placeholder="Search by playlist name, language, or category..."
                value={playlistSearchQuery}
                onChange={(e) => setPlaylistSearchQuery(e.target.value)}
              />
            </div>

            {sharedLoadFailed ? (
              <p className="text-xs text-rose-300">Unable to load existing SADify playlists. Refresh or upload without a playlist.</p>
            ) : filteredExistingPlaylists.length === 0 ? (
              <p className="rounded-xl border border-dashed border-white/10 p-3 text-center text-xs text-text-muted">
                {sharedPlaylists.length === 0
                  ? 'No existing SADify playlists yet. Switch to Create New SADify Playlist to create one.'
                  : 'No SADify playlists match your search.'}
              </p>
            ) : (
              <div className="grid max-h-52 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2" role="listbox" aria-label="Existing SADify playlists">
                {filteredExistingPlaylists.map((item) => {
                  const active = playlistId === 'shared:' + item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => selectDestination('shared:' + item.id, item.name)}
                      className={`flex min-w-0 items-center justify-between gap-2 rounded-xl border p-2.5 text-left transition-colors ${
                        active
                          ? 'border-accent-primary bg-accent-primary/15 text-text-primary'
                          : 'border-white/10 bg-bg-primary text-text-muted hover:text-text-primary'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-text-primary">{item.name}</p>
                        <p className="truncate text-[11px] text-text-muted">
                          {item.language} · {categoryLabel(item.category)} · {item.song_ids.length} {item.song_ids.length === 1 ? 'song' : 'songs'}
                        </p>
                      </div>
                      {active && <span className="shrink-0 rounded-full bg-accent-primary px-2 py-0.5 text-[10px] font-bold text-bg-primary">Selected</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {destinationMode !== 'none' && (
          <label className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
            <input
              type="checkbox"
              checked={includeExisting}
              onChange={(e) => {
                const nextChecked = e.target.checked;
                setIncludeExisting(nextChecked);
                update((items) => items.map((row) =>
                  row.status === 'Duplicate Skipped' && row.catalogueDuplicate
                    ? { ...row, selected: nextChecked }
                    : row
                ));
              }}
            />
            <span>
              Reuse matching existing catalogue songs in this playlist without re-uploading audio
              {destinationSummary.reusedTotalCount > 0 ? ` (${destinationSummary.reusedTotalCount} matched)` : ''}
            </span>
          </label>
        )}
      </fieldset>

      {/* 4. Trending Option (Explicit Yes/No, defaults to No, 3 days default when Yes) */}
      <fieldset disabled={running || Boolean(scanning)} aria-label="Trending promotion option" className="min-w-0 space-y-2.5 rounded-2xl border border-white/10 bg-bg-primary p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-text-primary">
            <Flame className="h-4 w-4 text-accent-primary" />
            <span>4. Mark Uploaded Songs as Trending</span>
          </div>
          <div className="inline-flex rounded-xl border border-white/10 bg-bg-elevated p-0.5" role="group" aria-label="Mark as trending Yes or No">
            <button
              type="button"
              aria-pressed={!markTrending}
              onClick={() => setMarkTrending(false)}
              className={`min-h-[32px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                !markTrending
                  ? 'bg-accent-primary text-bg-primary'
                  : 'text-text-muted hover:text-text-primary'
              }`}
            >
              No (Default)
            </button>
            <button
              type="button"
              aria-pressed={markTrending}
              onClick={() => {
                setMarkTrending(true);
                if (!trendingDays) setTrendingDays(3);
              }}
              className={`min-h-[32px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                markTrending
                  ? 'bg-accent-primary text-bg-primary'
                  : 'text-text-muted hover:text-text-primary'
              }`}
            >
              Yes
            </button>
          </div>
        </div>
        <p className="text-xs text-text-muted">
          Defaults to No for both single-song and bulk uploads. When Yes is selected, each song gets its own independent expiry timer (3 days default) and can also be customized per track via Edit.
        </p>
        {markTrending && (
          <div className="space-y-2.5 pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {[1, 3, 7, 15].map((days) => {
                const active = trendingDurationMode === 'preset' && trendingDays === days;
                return (
                  <button
                    key={days}
                    type="button"
                    onClick={() => {
                      setTrendingDurationMode('preset');
                      setTrendingDays(days);
                    }}
                    className={`min-h-[34px] rounded-xl border px-3 text-xs font-semibold ${
                      active
                        ? 'border-accent-primary bg-accent-primary text-bg-primary'
                        : 'border-white/10 bg-bg-elevated text-text-primary'
                    }`}
                  >
                    {days} {days === 1 ? 'Day' : 'Days'}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setTrendingDurationMode('custom')}
                className={`min-h-[34px] rounded-xl border px-3 text-xs font-semibold ${
                  trendingDurationMode === 'custom'
                    ? 'border-accent-primary bg-accent-primary text-bg-primary'
                    : 'border-white/10 bg-bg-elevated text-text-primary'
                }`}
              >
                Custom
              </button>
              {trendingDurationMode === 'custom' && (
                <input
                  type="number"
                  min="0.1"
                  max="365"
                  step="0.5"
                  value={trendingCustomDays}
                  onChange={(e) => setTrendingCustomDays(e.target.value)}
                  aria-label="Custom trending duration in days"
                  className="min-h-[34px] w-24 rounded-xl border border-white/10 bg-bg-elevated px-2.5 text-xs text-text-primary"
                />
              )}
            </div>
            <input
              type="text"
              maxLength={500}
              value={trendingMessage}
              onChange={(e) => setTrendingMessage(e.target.value)}
              placeholder="Optional trending announcement message..."
              className="min-h-[38px] w-full rounded-xl border border-white/10 bg-bg-elevated px-3 text-xs text-text-primary placeholder:text-text-muted"
            />
          </div>
        )}
      </fieldset>

      {uploadPrefill && <p>Prefill: {uploadPrefill.songTitle} <button className={controls} onClick={() => setUploadPrefill(null)}>Clear</button></p>}

      <div onDragOver={(e) => e.preventDefault()} onDrop={drop} className="space-y-3 rounded-2xl border border-dashed border-emerald-500/40 p-4">
        <h2 className="font-semibold">Add songs</h2>
        <p className="text-sm text-text-muted">Drop files or folders here. Up to 1,000 songs per batch.</p>
        <div className="flex flex-wrap gap-2">
          <label className={controls + ' inline-flex cursor-pointer items-center has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-40 focus-within:ring-2 focus-within:ring-emerald-400'}>
            Select Folder<input className="sr-only" type="file" multiple {...{ webkitdirectory: '' }} disabled={running || Boolean(scanning)} onChange={pick} />
          </label>
          <label className={controls + ' inline-flex cursor-pointer items-center has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-40 focus-within:ring-2 focus-within:ring-emerald-400'}>
            Select Songs<input className="sr-only" type="file" multiple accept="audio/*,.mp3,.m4a,.flac,.wav" disabled={running || Boolean(scanning)} onChange={pick} />
          </label>
        </div>
        <details className="text-sm"><summary className="cursor-pointer text-text-muted">Advanced Settings</summary>
          <div className="mt-2 flex flex-wrap gap-2">
            <button className={controls} onClick={downloadSampleCsvTemplate}>CSV template</button>
            <label className={controls + ' inline-flex cursor-pointer items-center'}>
              Match CSV metadata<input className="sr-only" type="file" accept=".csv,text/csv" disabled={running || Boolean(scanning)} onChange={async (event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                try {
                  const parsed = parseCsvMetadata(await file.text());
                  setCsvRows(parsed);
                  const lookup = buildCsvLookupMap(parsed);
                  update((items) => items.map((row) => {
                    const match = findMatchingCsvRow(lookup, row.path.split('/').at(-1) ?? row.path);
                    if (!match || row.status !== 'Ready') return row;
                    const title = match.title || row.title;
                    const album = match.album || row.album;
                    const genre = row.genre || match.genre || '';
                    const detected = classifySong({ title, album, genre, path: row.path, language: row.importMetadata?.embeddedLanguage, mood: row.importMetadata?.embeddedMood });
                    return {
                      ...row,
                      title,
                      album,
                      genre,
                      artist: match.artist || row.artist,
                      detectedLanguage: detected.language,
                      detectedMood: detected.mood,
                      language: row.languageOverride ? row.language : batchLanguage || detected.language,
                      importMetadata: withMood(row, row.moodOverride ? rowMood(row) : batchMood || detected.mood),
                    };
                  }));
                } catch { setNotice('Unable to read the CSV file.'); }
              }} />
            </label>
          </div>
        </details>
        <p className="text-xs text-text-muted">If folder selection is unavailable, use multiple files or drop folders.</p>
      </div>

      {(scanning || notice) && <p role="status" className="text-sm text-emerald-200">{scanning || notice}</p>}
      {persistenceError && <p role="alert">Queue storage is unavailable. Keep this page open while importing.</p>}
      {sourceMissing > 0 && <p role="alert">Reselect the folder or files to restore access to {sourceMissing} unfinished tracks.</p>}
      {!online && <p role="alert">Offline. The queue will wait for you to resume when connected.</p>}

      <h2 className="font-semibold">Song preview</h2>
      {!rows.length && <p className="text-sm text-text-muted">Selected songs will appear here with their artwork and metadata.</p>}
      {rows.length > 0 && <>
        <div className="space-y-1 text-sm">
          <p>{progress.selected} selected · {transferSize(progress.totalBytes)}{folder ? ' · ' + folder : ''}</p>
          {(invalid > 0 || possibleCount > 0) && <p className="text-xs text-text-muted">{invalid} invalid · {possibleCount} possible duplicates to review</p>}
        </div>

        <details className="text-xs text-text-muted"><summary className="cursor-pointer">Storage and catalogue capacity</summary>
          <StorageMeter
            stats={{
              ...storageStats,
              total_bytes: (capacity?.total_bytes ?? storageStats.total_bytes) + (capacity?.pending_bytes ?? 0),
              total_songs: (capacity?.total_songs ?? storageStats.total_songs) + (capacity?.pending_songs ?? 0),
            }}
            projectedAddedBytes={sumSize(fit.filter((row) => !resumable.has(row.id)))}
            projectedAddedSongs={fit.filter((row) => !resumable.has(row.id)).length}
          />
        </details>

        {fit.length < selected.length && <p role="alert">The selection exceeds available storage or catalogue slots. This run will only take the tracks that fit.</p>}

        <details className="text-sm"><summary className="cursor-pointer text-text-muted">Advanced Batch Settings</summary>
          <fieldset disabled={running || Boolean(scanning)} className="mt-2 flex flex-wrap gap-2">
            {(['artist', 'album'] as const).map((field) => <input className={controls} key={field} placeholder={'Bulk ' + field} value={batch[field]} onChange={(event) => setBatch({ ...batch, [field]: event.target.value })} />)}
            <label><input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} /> Replace existing metadata</label>
            <button className={controls} onClick={() => update((items) => items.map((row) => {
              if (!row.selected || row.status !== 'Ready') return row;
              const next = { ...row };
              for (const key of ['artist', 'album'] as const) if (batch[key].trim() && (overwrite || !row[key])) next[key] = batch[key].trim();
              if (next.artist !== row.artist && next.importMetadata) next.importMetadata = { ...next.importMetadata, artists: next.artist.split(',').map((name) => name.trim()).filter(Boolean) };
              return next;
            }))}>Apply to selected</button>
            <label className={controls + ' inline-flex cursor-pointer items-center'}>Batch Cover
              <input type="file" accept="image/*" className="sr-only" onChange={async (e) => {
                const file = e.target.files?.[0]; if (!file) return;
                try {
                  const blob = await compressCoverImage(file);
                  const ids = current.current.filter((row) => row.selected && row.status === 'Ready' && (overwrite || !row.coverBlob)).map((row) => row.id);
                  const keys = new Set(ids);
                  update((items) => items.map((row) => keys.has(row.id) ? { ...row, coverBlob: blob, coverSize: blob.size, artworkOverride: true } : row));
                  await saveImportCovers(queueKey, ids, blob).catch(() => setNotice('Cover was applied, but could not be saved for reload.'));
                } catch { setNotice('Unable to read the cover image.'); }
              }} />
            </label>
          </fieldset>
        </details>

        <details className="text-sm"><summary className="cursor-pointer text-text-muted">Preview options</summary>
          <div className="mt-2 flex flex-wrap gap-2">
            <input className={controls + ' min-w-0 max-w-full'} placeholder="Search tracks" value={search} onChange={(e) => { setSearch(e.target.value); setScrollTop(0); }} />
            <select className={controls} aria-label="Filter by status" value={filter} onChange={(e) => { setFilter(e.target.value); setScrollTop(0); }}>
              {['All', 'Ready', 'Duplicate Skipped', 'Possible duplicate', 'Invalid File', 'Error', 'Saved'].map((name) => <option key={name}>{name}</option>)}
            </select>
            <select className={controls} aria-label="Sort tracks" value={sort} onChange={(e) => { setSort(e.target.value); setScrollTop(0); }}>
              {['Folder order', 'Title', 'Size', 'Track number'].map((name) => <option key={name}>{name}</option>)}
            </select>
            <button className={controls} disabled={running || Boolean(scanning)} onClick={() => update((items) => items.map((row) =>
              (canEdit(row) && (!row.possibleDuplicate || row.possibleApproved)) || (row.catalogueDuplicate && Boolean(playlistId) && includeExisting)
                ? { ...row, selected: true }
                : row
            ))}>Select All</button>
            <button className={controls} disabled={running || Boolean(scanning)} onClick={() => update((items) => items.map((row) => row.status === 'Saved' ? row : { ...row, selected: false }))}>Deselect All</button>
            <button className={controls} disabled={running || Boolean(scanning) || !rows.some((row) => row.selected && row.status !== 'Saved')} onClick={() => {
              const removed = current.current.filter((row) => row.selected && row.status !== 'Saved');
              const ids = new Set(removed.map((row) => row.id));
              update((items) => items.filter((row) => !ids.has(row.id)));
              void saveImportCovers(queueKey, removed.filter((row) => row.artworkOverride).map((row) => row.id)).catch(() => undefined);
            }}>Remove Selected</button>
          </div>
        </details>

        <div key={search + filter + sort} className="max-h-[520px] overflow-y-auto" onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}>
          <div style={{ height: visible.length * rowHeight, position: 'relative' }}>
            {displayed.map((row, index) => <article key={row.id} style={{ top: (first + index) * rowHeight, height: rowHeight }} className="absolute inset-x-0 flex items-center gap-2 border-b border-white/10">
              <input type="checkbox" aria-label={'Select ' + row.title} checked={row.selected} disabled={running || Boolean(scanning) || row.status === 'Saved'}
                onChange={(e) => patch(row.id, { selected: e.target.checked })} />
              <Thumbnail blob={row.coverBlob} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{row.title}</p>
                <p className="truncate text-xs text-text-muted">{[row.artist || 'Unknown artist', asUploadLanguage(row.language) || 'Unknown', categoryLabel(rowMood(row))].filter(Boolean).join(' · ')}</p>
                <p className="truncate text-xs text-text-muted" title={row.reason}>{row.status === 'Uploading' ? row.transfer?.stage || 'Preparing' : row.status}{row.possibleDuplicate ? ' · Possible match: ' + row.possibleDuplicate : ''}{row.reason ? ' · ' + row.reason : ''}</p>
              </div>
              <button className={controls + ' shrink-0 px-2'} disabled={running || Boolean(scanning) || !canEdit(row)} onClick={() => setEditId(row.id)}>Edit</button>
            </article>)}
          </div>
        </div>

        {editRow && canEdit(editRow) && <details key={editRow.id} ref={trackEditor} open className="rounded-2xl border border-white/10 p-3">
          <summary className="cursor-pointer text-sm">Edit {editRow.title}</summary>
          <fieldset disabled={running || Boolean(scanning)} className="mt-3 grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1">Language <select className={controls} value={asUploadLanguage(editRow.language) ?? 'Unknown'} onChange={(e) => patch(editRow.id, { language: e.target.value, languageOverride: true })}>
              {UPLOAD_LANGUAGES.map((language) => <option key={language}>{language}</option>)}
            </select></label>
            <label className="grid gap-1">Mood / Category <select className={controls} value={rowMood(editRow)} onChange={(e) => patch(editRow.id, { importMetadata: withMood(editRow, asSongMood(e.target.value) ?? 'General'), moodOverride: true })}>
              {SONG_MOODS.map((mood) => <option key={mood} value={mood}>{categoryLabel(mood)}</option>)}
            </select></label>
            <label className="grid gap-1">Trending (Per Song) <select className={controls} value={editRow.trendingOverride ?? 'inherit'} onChange={(e) => {
              const nextOverride = e.target.value as 'inherit' | 'yes' | 'no';
              patch(editRow.id, {
                trendingOverride: nextOverride,
                ...(nextOverride === 'yes' && !editRow.trendingDurationDays ? { trendingDurationDays: 3 } : {}),
              });
            }}>
              <option value="inherit">Use upload default ({markTrending ? `Yes · ${trendingDurationMode === 'custom' ? trendingCustomDays : trendingDays}d` : 'No'})</option>
              <option value="yes">Yes — Mark Trending</option>
              <option value="no">No — Do not trend</option>
            </select></label>
            {(editRow.trendingOverride === 'yes' || ((editRow.trendingOverride ?? 'inherit') === 'inherit' && markTrending)) && (
              <label className="grid gap-1">Song Trending Duration (days) <input
                className={controls}
                type="number"
                min={0.1}
                max={365}
                step={0.5}
                value={editRow.trendingDurationDays ?? (trendingDurationMode === 'custom' ? Number(trendingCustomDays) || 3 : trendingDays)}
                onChange={(e) => {
                  const val = e.target.valueAsNumber;
                  patch(editRow.id, { trendingDurationDays: Number.isFinite(val) && val > 0 ? val : 3 });
                }}
              /></label>
            )}
            <button type="button" className={controls} onClick={() => patch(editRow.id, { language: batchLanguage || editRow.detectedLanguage || asUploadLanguage(editRow.language) || 'Unknown', languageOverride: false, importMetadata: withMood(editRow, batchMood || editRow.detectedMood || rowMood(editRow)), moodOverride: false, trendingOverride: 'inherit', trendingDurationDays: undefined })}>Use batch defaults</button>
            <details className="min-w-0 sm:col-span-2"><summary className="cursor-pointer text-sm text-text-muted">Advanced Settings</summary>
              <div className="mt-3 grid min-w-0 gap-2 [&_input]:max-w-full">
                <p className="text-sm text-text-muted">Embedded genre: {editRow.genre || 'Unavailable'} · {formatDuration(editRow.durationSeconds)}</p>
                {trackOptions.map((field) => <label key={field}>{field} <input className={controls} value={editRow[field]} onChange={(e) => {
                  const value = e.target.value;
                  patch(editRow.id, field === 'artist' && editRow.importMetadata ? {
                    artist: value,
                    importMetadata: { ...editRow.importMetadata, artists: value.split(',').map((name) => name.trim()).filter(Boolean) },
                  } : { [field]: value });
                }} /></label>)}
                {editRow.importMetadata && <>
                  <label>Album artist <input className={controls} value={editRow.importMetadata.albumArtist} onChange={(e) => {
                    if (editRow.importMetadata) patch(editRow.id, { importMetadata: { ...editRow.importMetadata, albumArtist: e.target.value } });
                  }} /></label>
                  {(['year', 'track', 'disc'] as const).map((field) => <label key={field}>{field} <input className={controls} type="number" min={1}
                    value={editRow.importMetadata?.[field] ?? ''} onChange={(e) => {
                      const value = e.target.valueAsNumber;
                      if (editRow.importMetadata) patch(editRow.id, { importMetadata: { ...editRow.importMetadata, [field]: Number.isSafeInteger(value) && value > 0 ? value : undefined } });
                    }} /></label>)}
                </>}
                <p className="text-xs text-text-muted">{editRow.importMetadata && [editRow.importMetadata.albumArtist, editRow.importMetadata.year,
                  editRow.importMetadata.track && 'Track ' + editRow.importMetadata.track, editRow.importMetadata.disc && 'Disc ' + editRow.importMetadata.disc,
                  editRow.importMetadata.bitrate && Math.round(editRow.importMetadata.bitrate / 1000) + ' kbps', editRow.importMetadata.format].filter(Boolean).join(' · ')}</p>
                <label>Replace cover <input className={controls} type="file" accept="image/*" onChange={async (e) => {
                  const file = e.target.files?.[0]; if (!file) return;
                  try {
                    const coverBlob = await compressCoverImage(file);
                    patch(editRow.id, { coverBlob, coverSize: coverBlob.size, artworkOverride: true });
                    await saveImportCovers(queueKey, [editRow.id], coverBlob).catch(() => setNotice('Cover was applied, but could not be saved for reload.'));
                  }
                  catch { setNotice('Unable to read the cover image.'); }
                }} /></label>
              </div></details>
            {editRow.possibleDuplicate && <label><input type="checkbox" checked={Boolean(editRow.possibleApproved)} onChange={(e) => patch(editRow.id, { possibleApproved: e.target.checked, selected: e.target.checked })} /> Import after reviewing possible duplicate</label>}
            <button className={controls} onClick={() => setEditId('')}>Done</button>
          </fieldset>
        </details>}

        <div className="flex flex-wrap gap-2">
          {unfinished && rows.some((row) => ['Saved', 'Duplicate Skipped', 'Invalid File'].includes(row.status)) &&
            <button type="button" className={controls} disabled={running || Boolean(scanning)} onClick={() => clearCompleted()}>Clear Completed</button>}
          <button type="button" className={controls} disabled={running || Boolean(scanning)} onClick={() => {
            if ((!unfinished && !playlistSync.current.pending) || window.confirm('Discard the unfinished upload queue and start a new import? Songs already saved will stay in the library.')) clearCompleted(true);
          }}>Start New Import</button>
        </div>

        {canUpdatePlaylist && !selected.length && (
          <button className={controls + ' border-emerald-400/50 bg-emerald-400/15 font-semibold text-emerald-200'} disabled={running || Boolean(scanning) || !online} onClick={() => void upload()}>
            {reusableDuplicates.length > 0
              ? `Add ${reusableDuplicates.length} Existing Songs to SADify Playlist`
              : 'Add saved or selected existing songs to playlist'}
          </button>
        )}

        {progress.allAlreadyExist && !playlistId && (
          <p role="status" className="rounded-xl border border-emerald-400/25 p-3 text-sm text-emerald-100">
            All songs already exist. No new songs uploaded. Select a SADify Playlist above to add these existing tracks without re-uploading audio.
          </p>
        )}

        {showProgress && <section aria-label="Upload progress" className="sticky bottom-0 z-10 max-h-[55dvh] space-y-2 overflow-y-auto rounded-2xl border border-emerald-500/35 bg-bg-primary p-3 shadow-2xl sm:max-h-none sm:p-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-semibold">Upload progress</h2>
            <span className="text-xl font-bold tabular-nums text-emerald-300">{progress.percent}%</span>
          </div>
          <progress aria-label="Overall upload progress" value={progress.percent} max={100} className="sadify-import-progress block h-2 w-full" />
          <div className="grid grid-cols-2 gap-1.5 text-xs text-text-muted tabular-nums sm:grid-cols-4">
            <span>Total selected: <strong className="text-text-primary">{progress.selected}</strong></span>
            <span>Newly uploaded: <strong className="text-emerald-300">{progress.saved}</strong></span>
            <span>Existing reused: <strong className="text-text-primary">{destinationSummary.reusedSelectedCount}</strong></span>
            <span>Pending: <strong className="text-text-primary">{progress.pending}</strong></span>
            {playlistId && <span>Added to playlist: <strong className="text-emerald-300">{destinationSummary.addedCount}</strong></span>}
            {playlistId && <span>Already in playlist: <strong className="text-text-primary">{destinationSummary.alreadyPresentCount}</strong></span>}
            <span>Failed: <strong className={progress.failed ? 'text-rose-300' : 'text-text-primary'}>{progress.failed}</strong></span>
            <span>Skipped duplicates: <strong className="text-text-primary">{progress.duplicates}</strong></span>
          </div>
          <p className="text-xs text-text-muted tabular-nums">{transferSize(progress.totalBytes)} batch size · {transferSize(progress.uploadedBytes)} transferred · {transferSize(progress.remainingBytes)} remaining</p>
          {showSpeed && <p className="text-xs text-text-muted tabular-nums">{transferSize(speed)}/s
            {progress.remainingBytes > 0 && ' · ' + formatDuration(Math.ceil(progress.remainingBytes / speed)) + ' estimated transfer time'}
          </p>}
          <p role="status" className="text-xs text-text-muted">
            {progress.queued} queued · {progress.uploading} uploading · {progress.saved} newly saved · {progress.failed} failed · {progress.duplicates} duplicates skipped
            {paused ? (running ? ' · Pausing after active files' : ' · Paused') : progress.percent === 100 ? ' · Completed' : ''}
          </p>
          {uploading.length > 0 && <ul aria-label="Active songs" className="space-y-0.5 text-xs">
            {uploading.map((row) => <li key={row.id} className="flex justify-between gap-2"><span className="truncate" title={row.title}>{row.title}</span>
              <span className="shrink-0 text-emerald-200">{row.transfer?.stage ?? 'Preparing'}</span></li>)}
          </ul>}
          <div className="flex flex-wrap gap-1.5">
            <button className={controls + ' border-emerald-400/50 bg-emerald-400/15 font-semibold text-emerald-200'} disabled={running || Boolean(scanning) || !online || (!selected.length && !canUpdatePlaylist)} onClick={() => void upload()}>Upload All</button>
            <button className={controls} disabled={!running || paused} onClick={() => { stopped.current = true; setPaused(true); }}>Pause</button>
            <button className={controls} disabled={running || !paused || !online || (!selected.length && !retryable)} onClick={() => void upload(retryOnly.current)}>Resume</button>
            <button className={controls} disabled={!running} onClick={() => { autoResume.current = false; stopped.current = true; controller.current?.abort(); setPaused(true); }}>Cancel</button>
          </div>
        </section>}

        {failures.length > 0 && <section aria-labelledby="failed-import-heading" className="min-w-0 space-y-3 rounded-2xl border border-emerald-500/25 bg-bg-primary p-3 sm:p-4">
          <h2 id="failed-import-heading" className="font-semibold">Failed Songs ({failures.length})</h2>
          {!running && !paused && !progress.queued && <p role="status" className="text-sm text-emerald-100">
            {progress.saved || progress.failed
              ? 'Import completed with errors: ' + progress.saved + ' saved, ' + failures.length + ' failed.'
              : 'No songs were uploaded. Check the audio validation errors below.'}
          </p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={controls} onClick={() => {
              const names = failures.map((row) => row.title || importOriginalFilename(row.path)).join('\n');
              void navigator.clipboard?.writeText(names).then(
                () => setFailureNotice('Copied failed song names.'),
                () => setFailureNotice('Clipboard access failed. Download the CSV instead.'),
              );
              if (!navigator.clipboard) setFailureNotice('Clipboard unavailable. Download the CSV instead.');
            }}>Copy Failed Song Names</button>
            <button type="button" className={controls} onClick={() => {
              const url = URL.createObjectURL(new Blob(['\uFEFF', failedImportCsv(failures)], { type: 'text/csv;charset=utf-8' }));
              const link = document.createElement('a');
              link.href = url;
              link.download = 'sadify-failed-songs.csv';
              link.click();
              window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            }}>Download Failed Songs Report as CSV</button>
            <button type="button" className={controls} disabled={!canRetry || !retryable} onClick={() => void upload(new Set(failedRetryIds(current.current)), true)}>
              Retry All Failed
            </button>
          </div>
          {failureNotice && <p role="status" className="text-sm text-text-muted">{failureNotice}</p>}
          <ul className="max-h-[45dvh] space-y-2 overflow-y-auto">
            {failures.map((row) => {
              const failure = describeImportFailure(row);
              return <li key={row.id} className="min-w-0 space-y-2 rounded-xl border border-white/10 p-3 [overflow-wrap:anywhere]">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 className="text-sm font-semibold">{row.title || importOriginalFilename(row.path)}</h3>
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    {failure.httpStatus && <span className="rounded bg-rose-500/20 px-2 py-0.5 font-semibold text-rose-200">HTTP {failure.httpStatus}</span>}
                    {failure.errorCode && <span className="rounded bg-amber-500/20 px-2 py-0.5 font-semibold text-amber-200">Code {failure.errorCode}</span>}
                  </div>
                </div>
                <p className="text-xs text-text-muted">{importOriginalFilename(row.path)} · {row.artist || 'Unknown artist'} · {transferSize(row.size)}</p>
                <p className="text-xs text-emerald-300">Destination: {destinationLabel}</p>
                <p className="text-sm text-emerald-100">Stage: {failure.stage}</p>
                <p className="text-sm text-text-muted">{failure.reason}</p>
                {failure.errorCode === 'RESERVED' && (
                  <p className="text-xs text-amber-200">
                    <Music2 className="mr-1 inline h-3.5 w-3.5" />
                    Recovery ready: clicking Retry will safely retire any expired or previous own reservation for this track without creating duplicate catalogue entries.
                  </p>
                )}
                {!row.file && row.status === 'Error' && (
                  <p className="text-xs text-text-muted">Reselect the original file or folder to enable retry (required by browser security for local files).</p>
                )}
                {row.status === 'Invalid File' && <p className="text-xs text-text-muted">Select a valid audio file to import this song.</p>}
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={controls} disabled={!canRetry || !failedRetryIds([row]).length}
                    onClick={() => void upload(new Set(failedRetryIds([row])), true)}>Retry</button>
                  <button type="button" className={controls} disabled={running || Boolean(scanning)} onClick={() => {
                    update((items) => items.filter((item) => item.id !== row.id));
                    if (row.artworkOverride) void saveImportCovers(queueKey, [row.id]).catch(() => undefined);
                    setFailureNotice('');
                  }}>Remove Failed Song from Queue</button>
                </div>
              </li>;
            })}
          </ul>
        </section>}
      </>}
      {isSupabaseConfigured && <button className={controls} disabled={running || cleanupBusy || !online} onClick={() => void cleanup()}>Clean abandoned uploads</button>}
    </section>
  );
}
