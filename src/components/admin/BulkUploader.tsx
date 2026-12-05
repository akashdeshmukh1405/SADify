import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  ImagePlus,
  Loader2,
  Music2,
  Sparkles,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { useMemo, useState, type ChangeEvent, type DragEvent } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useLibrary } from '../../context/LibraryContext';
import { useNavigation } from '../../context/NavigationContext';
import { compressCoverImage } from '../../lib/audioMetadata';
import {
  buildCsvLookupMap,
  downloadSampleCsvTemplate,
  findMatchingCsvRow,
  parseCsvMetadata,
  type CsvMetadataRow,
} from '../../lib/csvMetadata';
import { formatBytesToMB, formatDuration } from '../../lib/format';
import {
  uploadTrackToR2,
  type StagedUploadItem,
  type StagedUploadStatus,
} from '../../lib/storageService';
import { validateUploadBatch, type ValidationItemStatus } from '../../lib/uploadValidator';
import { SONG_GENRES, SONG_LANGUAGES } from '../../types';
import { StorageMeter } from './StorageMeter';

const STATUS_BADGE_MAP: Record<StagedUploadStatus, string> = {
  Ready: 'bg-accent-primary/15 text-accent-primary border-accent-primary/30',
  'Duplicate Skipped': 'bg-amber-400/15 text-amber-300 border-amber-400/30',
  'Quota Exceeded': 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  'Invalid File': 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  Uploading: 'bg-accent-secondary/20 text-accent-secondary border-accent-secondary/40',
  Saved: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  Error: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
};

function mapValidationStatus(status: ValidationItemStatus): StagedUploadStatus {
  switch (status) {
    case 'READY':
      return 'Ready';
    case 'DUPLICATE_CATALOGUE':
    case 'DUPLICATE_BATCH':
      return 'Duplicate Skipped';
    case 'BLOCKED_QUOTA':
      return 'Quota Exceeded';
    case 'INVALID_TYPE':
      return 'Invalid File';
  }
}

export function BulkUploader() {
  const { user } = useAuth();
  const { songs, storageStats, addSongs, refreshLibrary } = useLibrary();
  const { uploadPrefill, setUploadPrefill } = useNavigation();

  const [stagedItems, setStagedItems] = useState<StagedUploadItem[]>([]);
  const [validating, setValidating] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [batchArtist, setBatchArtist] = useState(() => uploadPrefill?.artistName || '');
  const [batchAlbum, setBatchAlbum] = useState('');
  const [batchLanguage, setBatchLanguage] = useState<string>(() => uploadPrefill?.language || 'Marathi');
  const [batchGenre, setBatchGenre] = useState<string>('Romantic');

  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [csvRows, setCsvRows] = useState<CsvMetadataRow[]>([]);
  const [csvError, setCsvError] = useState<string | null>(null);

  const readyItems = useMemo(
    () => stagedItems.filter((item) => item.status === 'Ready'),
    [stagedItems]
  );

  const quotaBlockedCount = useMemo(
    () => stagedItems.filter((item) => item.status === 'Quota Exceeded').length,
    [stagedItems]
  );

  const projectedAddedBytes = useMemo(
    () => readyItems.reduce((sum, item) => sum + item.file.size, 0),
    [readyItems]
  );

  const isStorageLocked =
    storageStats.total_bytes >= storageStats.quota_bytes ||
    storageStats.total_songs >= storageStats.max_songs;

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setNotice(null);
    setValidating(true);

    try {
      const files = Array.from(fileList);
      const localHashes = [
        ...songs.map((s) => s.file_hash),
        ...stagedItems
          .filter((item) => item.status === 'Ready' && item.fileHash)
          .map((item) => item.fileHash),
      ];

      const effectiveStats = {
        ...storageStats,
        total_bytes: storageStats.total_bytes + projectedAddedBytes,
        total_songs: storageStats.total_songs + readyItems.length,
      };

      const validation = await validateUploadBatch(files, effectiveStats, {
        existingLocalHashes: localHashes,
      });

      const csvLookup = buildCsvLookupMap(csvRows);

      const nextItems: StagedUploadItem[] = validation.items.map((entry, idx) => {
        const csvMatch = findMatchingCsvRow(csvLookup, entry.file.name);
        const coverBlob = entry.metadata?.coverBlob ?? null;
        const coverPreviewUrl = coverBlob ? URL.createObjectURL(coverBlob) : null;
        const useRequestPrefill = idx === 0 && stagedItems.length === 0 && Boolean(uploadPrefill);

        return {
          id: entry.id,
          file: entry.file,
          status: mapValidationStatus(entry.status),
          reason: entry.reason,
          title:
            (useRequestPrefill ? uploadPrefill?.songTitle : '') ||
            csvMatch?.title ||
            entry.metadata?.title ||
            entry.file.name,
          artist:
            (useRequestPrefill ? uploadPrefill?.artistName : '') ||
            csvMatch?.artist ||
            entry.metadata?.artist ||
            'Unknown Artist',
          album: csvMatch?.album || entry.metadata?.album || 'Single',
          language:
            (useRequestPrefill ? uploadPrefill?.language : '') ||
            csvMatch?.language ||
            entry.metadata?.language ||
            'Hindi',
          genre: csvMatch?.genre || entry.metadata?.genre || 'General',
          durationSeconds: entry.metadata?.durationSeconds ?? 0,
          fileHash: entry.metadata?.fileHash ?? '',
          coverBlob,
          coverPreviewUrl,
        };
      });

      setStagedItems((prev) => [...prev, ...nextItems]);
    } finally {
      setValidating(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    void handleFilesSelected(e.dataTransfer.files);
  };

  const handleCsvUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvError(null);
    setCsvFileName(file.name);

    try {
      const text = await file.text();
      const parsed = parseCsvMetadata(text);
      setCsvRows(parsed);

      if (parsed.length > 0 && stagedItems.length > 0) {
        const lookup = buildCsvLookupMap(parsed);
        let matchedCount = 0;
        setStagedItems((prev) =>
          prev.map((item) => {
            const match = findMatchingCsvRow(lookup, item.file.name);
            if (!match) return item;
            matchedCount += 1;
            return {
              ...item,
              title: match.title,
              artist: match.artist,
              album: match.album,
              language: match.language,
              genre: match.genre,
            };
          })
        );
        setNotice(`Matched ${matchedCount} staged track(s) from ${file.name}.`);
      }
    } catch (err) {
      setCsvError(err instanceof Error ? err.message : 'Unable to parse CSV file.');
      setCsvRows([]);
    }
  };

  const applyCsvToStaged = () => {
    if (csvRows.length === 0 || stagedItems.length === 0) return;
    const lookup = buildCsvLookupMap(csvRows);
    let matchedCount = 0;
    setStagedItems((prev) =>
      prev.map((item) => {
        const match = findMatchingCsvRow(lookup, item.file.name);
        if (!match) return item;
        matchedCount += 1;
        return {
          ...item,
          title: match.title,
          artist: match.artist,
          album: match.album,
          language: match.language,
          genre: match.genre,
        };
      })
    );
    setNotice(`Matched CSV metadata to ${matchedCount} staged track(s).`);
  };

  const applyBatchFields = () => {
    setStagedItems((prev) =>
      prev.map((item) => {
        if (item.status !== 'Ready') return item;
        return {
          ...item,
          artist: batchArtist.trim() || item.artist,
          album: batchAlbum.trim() || item.album,
          language: batchLanguage || item.language,
          genre: batchGenre || item.genre,
        };
      })
    );
    setNotice(`Applied ${batchLanguage} / ${batchGenre} to all Ready tracks.`);
  };

  const applyQuickLanguageAndGenre = (lang: string, genre: string) => {
    setBatchLanguage(lang);
    setBatchGenre(genre);
    setStagedItems((prev) =>
      prev.map((item) =>
        item.status === 'Ready' ? { ...item, language: lang, genre } : item
      )
    );
    setNotice(`Applied ${lang} • ${genre} to all staged tracks.`);
  };

  const handleBatchCoverUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const compressed = await compressCoverImage(file);
    const previewUrl = URL.createObjectURL(compressed);

    setStagedItems((prev) =>
      prev.map((item) =>
        item.status === 'Ready'
          ? { ...item, coverBlob: compressed, coverPreviewUrl: previewUrl }
          : item
      )
    );
    setNotice(
      `Applied compressed cover (${Math.round(compressed.size / 1024)} KB) to all Ready tracks.`
    );
  };

  const handleItemCoverUpload = async (id: string, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const compressed = await compressCoverImage(file);
    const previewUrl = URL.createObjectURL(compressed);

    setStagedItems((prev) =>
      prev.map((item) =>
        item.id === id
          ? { ...item, coverBlob: compressed, coverPreviewUrl: previewUrl }
          : item
      )
    );
  };

  const updateItemField = (
    id: string,
    field: 'title' | 'artist' | 'album' | 'language' | 'genre',
    value: string
  ) => {
    setStagedItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, [field]: value } : item))
    );
  };

  const removeItem = (id: string) => {
    setStagedItems((prev) => prev.filter((item) => item.id !== id));
  };

  const handleUploadAll = async () => {
    if (!user || readyItems.length === 0 || quotaBlockedCount > 0 || isStorageLocked) {
      return;
    }

    setUploading(true);
    setNotice(null);

    let savedCount = 0;
    const localCreated: Parameters<typeof addSongs>[0] = [];

    for (const item of readyItems) {
      setStagedItems((prev) =>
        prev.map((row) =>
          row.id === item.id ? { ...row, status: 'Uploading', progressPct: 0 } : row
        )
      );

      try {
        const { song } = await uploadTrackToR2(item, user.id, (pct) => {
          setStagedItems((prev) =>
            prev.map((row) => (row.id === item.id ? { ...row, progressPct: pct } : row))
          );
        });
        localCreated.push({
          title: song.title,
          artist: song.artist,
          album: song.album,
          language: song.language,
          genre: song.genre,
          duration_seconds: song.duration_seconds,
          audio_r2_key: song.audio_r2_key,
          cover_r2_key: song.cover_r2_key,
          file_size_bytes: song.file_size_bytes,
          file_hash: song.file_hash,
          stream_url: song.stream_url,
          cover_url: song.cover_url,
        });
        savedCount += 1;

        setStagedItems((prev) =>
          prev.map((row) =>
            row.id === item.id ? { ...row, status: 'Saved', progressPct: 100 } : row
          )
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Upload failed';
        setStagedItems((prev) =>
          prev.map((row) =>
            row.id === item.id ? { ...row, status: 'Error', reason: msg } : row
          )
        );
      }
    }

    if (localCreated.length > 0) {
      addSongs(localCreated);
      await refreshLibrary();
    }

    setUploading(false);
    setNotice(`Saved ${savedCount} of ${readyItems.length} track(s) to the catalogue.`);
  };

  const submitDisabled =
    uploading ||
    validating ||
    isStorageLocked ||
    quotaBlockedCount > 0 ||
    readyItems.length === 0;

  return (
    <div className="space-y-4">
      {/* Live Storage Quota Header with Projected Batch Usage */}
      <StorageMeter
        stats={storageStats}
        projectedAddedBytes={projectedAddedBytes}
        projectedAddedSongs={readyItems.length}
      />

      {uploadPrefill && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-accent-secondary/35 bg-accent-secondary/15 px-3.5 py-3 text-xs">
          <div className="min-w-0">
            <p className="font-semibold text-text-primary">
              Prefilled from Song Request: &ldquo;{uploadPrefill.songTitle}&rdquo;
            </p>
            <p className="text-[11px] text-text-muted">
              Language: {uploadPrefill.language}
              {uploadPrefill.artistName ? ` • Artist: ${uploadPrefill.artistName}` : ''} — drop or pick the audio file below to apply automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setUploadPrefill(null)}
            className="min-h-[34px] rounded-xl border border-white/10 bg-bg-primary px-2.5 text-[11px] font-semibold text-text-muted hover:text-text-primary"
          >
            Clear
          </button>
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 rounded-2xl border border-accent-primary/30 bg-accent-primary/15 px-3.5 py-3 text-xs font-medium text-accent-primary">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Multi-file Audio Dropzone */}
      <label
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
        className="flex cursor-pointer flex-col items-center justify-center rounded-3xl border border-dashed border-accent-primary/40 bg-bg-elevated p-6 text-center transition-colors hover:bg-bg-surface/60"
      >
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-primary/15 text-accent-primary">
          {validating ? (
            <Loader2 className="h-6 w-6 animate-spin" />
          ) : (
            <UploadCloud className="h-6 w-6" />
          )}
        </div>
        <p className="text-sm font-semibold text-text-primary">
          {validating ? 'Extracting metadata & checking SHA-256...' : 'Select Single or Bulk Audio Files'}
        </p>
        <p className="mt-1 text-xs text-text-muted">
          MP3, M4A, AAC, OGG, FLAC, WAV • Auto-reads ID3 tags, duration & SHA-256
        </p>
        <input
          type="file"
          accept="audio/*"
          multiple
          onChange={(e) => void handleFilesSelected(e.target.files)}
          className="sr-only"
        />
      </label>

      {/* CSV Bulk Metadata Matcher Bar */}
      <div className="space-y-3 rounded-3xl border border-white/5 bg-bg-elevated p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4 text-accent-secondary" />
            <h2 className="text-xs font-bold uppercase tracking-wider text-text-primary">
              CSV Bulk Metadata (Optional)
            </h2>
          </div>

          <button
            type="button"
            onClick={downloadSampleCsvTemplate}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/10 bg-bg-primary px-3 text-[11px] font-semibold text-text-primary hover:bg-bg-surface"
          >
            <Download className="h-3.5 w-3.5 text-accent-primary" />
            Template CSV
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-2xl border border-white/10 bg-bg-primary px-3 text-xs font-medium text-text-muted hover:text-text-primary">
            <FileSpreadsheet className="h-4 w-4 text-accent-secondary" />
            <span className="truncate">
              {csvFileName
                ? `${csvFileName} (${csvRows.length} rows)`
                : 'Attach metadata .csv (filename,title,artist,album,language,genre)'}
            </span>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => void handleCsvUpload(e)}
              className="sr-only"
            />
          </label>

          {csvRows.length > 0 && stagedItems.length > 0 && (
            <button
              type="button"
              onClick={applyCsvToStaged}
              className="min-h-[44px] rounded-2xl bg-accent-secondary px-4 text-xs font-semibold text-white hover:opacity-90"
            >
              Match CSV
            </button>
          )}
        </div>

        {csvError && (
          <p className="rounded-xl bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{csvError}</p>
        )}
      </div>

      {/* Apply Album & Artist to All Staged */}
      {stagedItems.length > 0 && (
        <div className="space-y-3 rounded-3xl border border-white/5 bg-bg-elevated p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-accent-primary" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-text-primary">
                Batch Quick-Fill
              </h2>
            </div>

            <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl border border-white/10 bg-bg-primary px-3 text-[11px] font-semibold text-text-primary hover:bg-bg-surface">
              <ImagePlus className="h-3.5 w-3.5 text-accent-secondary" />
              Batch Cover
              <input
                type="file"
                accept="image/*"
                onChange={(e) => void handleBatchCoverUpload(e)}
                className="sr-only"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={batchArtist}
              onChange={(e) => setBatchArtist(e.target.value)}
              placeholder="Artist (optional)"
              className="min-h-[42px] rounded-xl border border-white/10 bg-bg-primary px-2.5 text-xs text-text-primary focus:outline-none"
            />
            <input
              type="text"
              value={batchAlbum}
              onChange={(e) => setBatchAlbum(e.target.value)}
              placeholder="Album (optional)"
              className="min-h-[42px] rounded-xl border border-white/10 bg-bg-primary px-2.5 text-xs text-text-primary focus:outline-none"
            />
            <select
              value={batchLanguage}
              onChange={(e) => setBatchLanguage(e.target.value)}
              aria-label="Batch language"
              className="min-h-[42px] rounded-xl border border-white/10 bg-bg-primary px-2.5 text-xs text-text-primary focus:outline-none"
            >
              {SONG_LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  {lang}
                </option>
              ))}
            </select>
            <select
              value={batchGenre}
              onChange={(e) => setBatchGenre(e.target.value)}
              aria-label="Batch genre or mood"
              className="min-h-[42px] rounded-xl border border-white/10 bg-bg-primary px-2.5 text-xs text-text-primary focus:outline-none"
            >
              {SONG_GENRES.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {[
              { lang: 'Marathi', genre: 'Party' },
              { lang: 'Marathi', genre: 'Romantic' },
              { lang: 'Hindi', genre: 'Romantic' },
              { lang: 'Hindi', genre: 'Lo-Fi' },
              { lang: 'Gujarati', genre: 'Party' },
            ].map((preset) => (
              <button
                key={`${preset.lang}-${preset.genre}`}
                type="button"
                onClick={() => applyQuickLanguageAndGenre(preset.lang, preset.genre)}
                className="rounded-full border border-white/10 bg-bg-primary px-2.5 py-1 text-[11px] font-medium text-text-muted transition-colors hover:border-accent-primary/40 hover:text-accent-primary"
              >
                {preset.lang} • {preset.genre}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={applyBatchFields}
            className="min-h-[42px] w-full rounded-xl border border-accent-primary/30 bg-accent-primary/15 text-xs font-semibold text-accent-primary hover:bg-accent-primary/25"
          >
            Apply Language & Genre to All Staged
          </button>
        </div>
      )}

      {/* Staged Queue List */}
      {stagedItems.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-text-muted">
            <span>Staged Queue ({stagedItems.length})</span>
            <span>{readyItems.length} ready to upload</span>
          </div>

          {stagedItems.map((item) => (
            <div
              key={item.id}
              className="space-y-3 rounded-3xl border border-white/10 bg-bg-elevated p-3.5"
            >
              <div className="flex items-start gap-3">
                <label className="relative flex h-12 w-12 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-bg-primary">
                  {item.coverPreviewUrl ? (
                    <img
                      src={item.coverPreviewUrl}
                      alt={item.title}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Music2 className="h-5 w-5 text-text-muted" />
                  )}
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => void handleItemCoverUpload(item.id, e)}
                    className="sr-only"
                  />
                </label>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-semibold ${STATUS_BADGE_MAP[item.status]}`}
                    >
                      {item.status}
                    </span>
                    <span className="text-[11px] tabular-nums text-text-muted">
                      {formatBytesToMB(item.file.size)} • {formatDuration(item.durationSeconds)}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-xs font-medium text-text-primary">
                    {item.file.name}
                  </p>
                  {item.status === 'Uploading' && (
                    <div className="mt-2 space-y-1">
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-bg-primary">
                        <div
                          className="h-full bg-accent-primary transition-all duration-150"
                          style={{ width: `${item.progressPct ?? 0}%` }}
                        />
                      </div>
                      <p className="text-[10px] font-semibold tabular-nums text-accent-primary">
                        Uploading to R2... {item.progressPct ?? 0}%
                      </p>
                    </div>
                  )}
                  {item.reason && (
                    <p className="mt-0.5 text-[11px] text-amber-300">{item.reason}</p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => removeItem(item.id)}
                  aria-label={`Remove ${item.file.name}`}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-text-muted hover:bg-rose-500/15 hover:text-rose-400"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              {item.status === 'Ready' && (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={item.title}
                    onChange={(e) => updateItemField(item.id, 'title', e.target.value)}
                    placeholder="Title"
                    className="min-h-[40px] rounded-xl border border-white/10 bg-bg-primary px-2.5 text-xs text-text-primary focus:outline-none"
                  />
                  <input
                    type="text"
                    value={item.artist}
                    onChange={(e) => updateItemField(item.id, 'artist', e.target.value)}
                    placeholder="Artist"
                    className="min-h-[40px] rounded-xl border border-white/10 bg-bg-primary px-2.5 text-xs text-text-primary focus:outline-none"
                  />
                  <input
                    type="text"
                    value={item.album}
                    onChange={(e) => updateItemField(item.id, 'album', e.target.value)}
                    placeholder="Album"
                    className="col-span-2 min-h-[40px] rounded-xl border border-white/10 bg-bg-primary px-2.5 text-xs text-text-primary focus:outline-none"
                  />
                  <select
                    value={item.language}
                    onChange={(e) => updateItemField(item.id, 'language', e.target.value)}
                    aria-label={`Language for ${item.title}`}
                    required
                    className="min-h-[40px] rounded-xl border border-white/10 bg-bg-primary px-2.5 text-xs text-text-primary focus:outline-none"
                  >
                    {SONG_LANGUAGES.map((lang) => (
                      <option key={lang} value={lang}>
                        {lang}
                      </option>
                    ))}
                  </select>
                  <select
                    value={item.genre}
                    onChange={(e) => updateItemField(item.id, 'genre', e.target.value)}
                    aria-label={`Genre or mood for ${item.title}`}
                    required
                    className="min-h-[40px] rounded-xl border border-white/10 bg-bg-primary px-2.5 text-xs text-text-primary focus:outline-none"
                  >
                    {SONG_GENRES.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          ))}

          <button
            type="button"
            disabled={submitDisabled}
            onClick={() => void handleUploadAll()}
            className="min-h-[48px] w-full rounded-2xl bg-accent-primary px-4 text-sm font-semibold text-bg-primary transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isStorageLocked
              ? 'Upload Locked (Storage 100% Full)'
              : quotaBlockedCount > 0
                ? `Remove ${quotaBlockedCount} Quota-Exceeded File(s) to Upload`
                : uploading
                  ? 'Uploading & Saving...'
                  : `Upload ${readyItems.length} Ready Track${readyItems.length === 1 ? '' : 's'}`}
          </button>
        </div>
      )}
    </div>
  );
}
