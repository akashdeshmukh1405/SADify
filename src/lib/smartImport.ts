export type ImportFailure = {
  stage: string;
  reason: string;
  httpStatus?: number;
  errorCode?: string;
  canRecoverOwn?: boolean;
};

export function safeImportReason(reason: string): string {
  return reason
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"']+/gi, '[URL redacted]')
    .replace(/\b(?:Bearer|Basic)\s+\S+/gi, '[authorization redacted]')
    .replace(/\b(?:eyJ[\w-]+\.[\w-]+\.[\w-]*|sb_(?:secret|publishable)_[\w-]+|sbp_[\w-]+|(?:AKIA|ASIA)[A-Z0-9]{16})\b/g, '[credential redacted]')
    .replace(/\b(?:X-Amz-[\w-]+|[\w-]*(?:password|token|secret|api[_-]?key|access[_-]?key(?:[_-]?id)?|service[_-]?role[_-]?key|credential))["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s&,;]+)/gi, '[credential redacted]')
    .replace(/\s+/g, ' ').trim().slice(0, 500);
}

export function failedImportRows<T extends { status: string }>(rows: readonly T[]): T[] {
  return rows.filter((row) => row.status === 'Error' || row.status === 'Invalid File');
}

export function failedRetryIds(rows: readonly { id: string; status: string; file?: File }[]): string[] {
  return rows.filter((row) => row.status === 'Error' && row.file).map((row) => row.id);
}

export function describeImportFailure(row: { failure?: ImportFailure; reason?: string; status: string }): ImportFailure {
  return {
    stage: row.failure?.stage ? safeImportReason(row.failure.stage) : row.status === 'Invalid File' ? 'Validating audio' : 'Unknown (older import)',
    reason: safeImportReason(row.failure?.reason ?? row.reason ?? 'No error response was recorded.'),
    ...(typeof row.failure?.httpStatus === 'number' ? { httpStatus: row.failure.httpStatus } : {}),
    ...(row.failure?.errorCode ? { errorCode: safeImportReason(row.failure.errorCode) } : {}),
    ...(row.failure?.canRecoverOwn ? { canRecoverOwn: true } : {}),
  };
}

export function importOriginalFilename(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

export function failedImportCsv(rows: readonly {
  path: string; title: string; artist: string; size: number; status: string; reason?: string; failure?: ImportFailure;
}[]): string {
  const cell = (value: string | number) => {
    const text = String(value);
    return '"' + (/^\s*[=+\-@]|^[\t\r\n]/.test(text) ? "'" : '') + text.replace(/"/g, '""') + '"';
  };
  return [
    ['Title', 'Original filename', 'Artist', 'File size (bytes)', 'Failed stage', 'Failure reason', 'HTTP status', 'Error code'],
    ...failedImportRows(rows).map((row) => {
      const failure = describeImportFailure(row);
      return [
        row.title,
        importOriginalFilename(row.path),
        row.artist,
        row.size,
        failure.stage,
        failure.reason,
        failure.httpStatus ?? '',
        failure.errorCode ?? '',
      ];
    }),
  ].map((row) => row.map(cell).join(',')).join('\r\n');
}

export const MAX_IMPORT_FILES = 1000;
export const IMPORT_CONCURRENCY = 3;

export function hasUnfinishedImport(rows: readonly { status: string; selected?: boolean; reservationAudioKey?: string }[]) {
  return rows.some((row) => row.status === 'Uploading' ||
    ((row.status === 'Ready' || row.status === 'Error') && (row.selected !== false || Boolean(row.reservationAudioKey))));
}

export function summarizeImportProgress(rows: readonly {
  selected: boolean; status: string; size: number; coverSize: number;
  transfer?: { totalBytes: number; uploadedBytes: number };
  transferredBytes?: number; catalogueDuplicate?: boolean;
}[]) {
  let totalBytes = 0;
  let uploadedBytes = 0;
  let stagedBytes = 0;
  let selected = 0;
  let saved = 0;
  let queued = 0;
  let failed = 0;
  let uploading = 0;
  let duplicates = 0;
  let catalogueDuplicates = 0;
  for (const row of rows) {
    if (row.status === 'Duplicate Skipped') {
      duplicates++;
      if (row.catalogueDuplicate) catalogueDuplicates++;
      continue;
    }
    if (row.status === 'Invalid File' || (!row.selected && row.status === 'Ready')) continue;
    const bytes = row.transfer?.totalBytes ?? row.size + row.coverSize;
    selected++;
    totalBytes += bytes;
    uploadedBytes += row.transferredBytes ?? 0;
    if (row.status === 'Saved') { saved++; stagedBytes += bytes; }
    else {
      stagedBytes += Math.min(bytes, row.transfer?.uploadedBytes ?? 0);
      if (row.status === 'Ready') queued++;
      if (row.status === 'Error') failed++;
      if (row.status === 'Uploading') uploading++;
    }
  }
  const remainingBytes = totalBytes - stagedBytes;
  const percent = saved > 0 && !queued && !uploading && !failed ? 100
    : totalBytes ? Math.min(99, Math.floor(100 * stagedBytes / totalBytes)) : 0;
  return {
    totalBytes,
    uploadedBytes,
    remainingBytes,
    selected: selected + duplicates,
    saved,
    queued,
    failed,
    uploading,
    pending: queued + uploading,
    duplicates,
    reusedExisting: catalogueDuplicates,
    percent,
    allAlreadyExist: rows.length > 0 && catalogueDuplicates === rows.length,
  };
}

export function selectFitting<T>(items: T[], slots: number, bytes: number, size: (item: T) => number): T[] {
  const result: T[] = [];
  for (const item of items) {
    if (result.length >= slots) break;
    const cost = size(item);
    if (cost > bytes) continue;
    result.push(item);
    bytes -= cost;
  }
  return result;
}

export async function processImportQueue<T>(
  items: T[],
  take: (item: T) => Promise<void>,
  shouldStop: () => boolean,
  concurrency = IMPORT_CONCURRENCY
): Promise<void> {
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (!shouldStop() && cursor < items.length) {
      const item = items[cursor++];
      await take(item);
    }
  }));
}

export async function retryImport<T>(
  operation: () => Promise<T>,
  shouldRetry: (error: unknown) => boolean,
  wait: (ms: number) => Promise<unknown> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= 2 || !shouldRetry(error)) throw error;
      await wait(750 * 2 ** attempt);
      if (!shouldRetry(error)) throw error;
    }
  }
}

interface DroppedEntry {
  name: string;
  isFile: boolean;
  isDirectory: boolean;
  file: (resolve: (file: File) => void, reject: (reason: unknown) => void) => void;
  createReader: () => { readEntries(resolve: (entries: DroppedEntry[]) => void, reject: (error: unknown) => void): void };
}

export interface ImportFile { file: File; path: string }
export async function readDroppedImport(items: DataTransferItemList, fallback: FileList): Promise<ImportFile[]> {
  // Capture entries synchronously while the drop data store is readable.
  const files = Array.from(fallback);
  const entries = Array.from(items, (item) => item.webkitGetAsEntry?.() as DroppedEntry | null).filter((entry) => entry !== null);
  if (!entries.length) return files.map((file) => ({ file, path: file.name }));
  const result: ImportFile[] = [];
  async function visit(entry: DroppedEntry, parent: string): Promise<void> {
    const path = parent + entry.name;
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => entry.file(resolve, reject));
      result.push({ file, path });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) {
        const page = await new Promise<DroppedEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
        if (!page.length) return;
        for (const item of page) await visit(item, path + '/');
      }
    }
  }
  for (const entry of entries) await visit(entry, '');
  return result;
}

interface SavedImportRow {
  file?: File;
  coverBlob: Blob | null;
  coverPreviewUrl?: string | null;
  status: string;
  transfer?: unknown;
  selected?: boolean;
  reservationAudioKey?: string;
  reason?: string;
  failure?: ImportFailure;
}

export function serializeImportQueue<T extends SavedImportRow, Q extends { rows: T[] }>(queue: Q): string {
  return JSON.stringify({ ...queue, rows: queue.rows.map(({ file: _file, coverBlob: _cover, coverPreviewUrl: _url, transfer: _transfer, ...row }) =>
    ({ ...row, coverBlob: null, reason: row.reason === undefined ? undefined : safeImportReason(row.reason),
      failure: row.failure === undefined ? undefined : describeImportFailure(row) })) });
}

export function restoreImportQueue<T extends SavedImportRow, Q extends { rows: T[]; playlistPending?: boolean }>(json: string | null): Q | null {
  try {
    const saved = JSON.parse(json ?? 'null') as Q | null;
    return saved && Array.isArray(saved.rows) && (saved.playlistPending || hasUnfinishedImport(saved.rows) || failedImportRows(saved.rows).length > 0) ? { ...saved, rows: saved.rows.map((row) => ({
      ...row,
      file: undefined,
      reason: row.reason === undefined ? undefined : safeImportReason(row.reason),
      failure: row.failure === undefined ? undefined : describeImportFailure(row),
      status: row.status === 'Uploading' ? 'Ready' : row.status,
      transfer: undefined,
    })) } : null;
  } catch {
    return null;
  }
}

export function importPlaylistOrder(entries: Array<{ savedId?: string; catalogueId?: string; selected: boolean; importMetadata?: { disc?: number; track?: number } }>, includeExisting: boolean): string[] {
  return [...new Set(entries.filter((row) => row.savedId || (includeExisting && row.selected && row.catalogueId))
    .sort((a, b) => (a.importMetadata?.disc ?? 1) - (b.importMetadata?.disc ?? 1) ||
      (a.importMetadata?.track ?? Infinity) - (b.importMetadata?.track ?? Infinity))
    .map((row) => (row.savedId ?? row.catalogueId)!))];
}

async function openImportCovers(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('sadify-import-artwork', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('covers');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Import artwork store is blocked'));
  });
}

export async function saveImportCovers(queue: string, ids: string[], cover?: Blob): Promise<void> {
  if (!ids.length) return;
  const db = await openImportCovers();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('covers', 'readwrite');
      const store = tx.objectStore('covers');
      for (const id of ids) {
        if (cover) store.put(cover, queue + ':' + id);
        else store.delete(queue + ':' + id);
      }
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function loadImportCovers(queue: string, ids: string[]): Promise<Map<string, Blob>> {
  if (!ids.length) return new Map();
  const db = await openImportCovers();
  try {
    const store = db.transaction('covers').objectStore('covers');
    const entries = await Promise.all(ids.map((id) => new Promise<[string, Blob | undefined]>((resolve, reject) => {
      const request = store.get(queue + ':' + id);
      request.onsuccess = () => resolve([id, request.result instanceof Blob ? request.result : undefined]);
      request.onerror = () => reject(request.error);
    })));
    return new Map(entries.filter((entry): entry is [string, Blob] => Boolean(entry[1])));
  } finally {
    db.close();
  }
}
