export interface CsvMetadataRow {
  filename: string;
  title: string;
  artist: string;
  album: string;
  language: string;
  genre: string;
}

export const SAMPLE_CSV_CONTENT = [
  'filename,title,artist,album,language,genre',
  '"Zingaat.mp3","Zingaat","Ajay-Atul","Sairat","Marathi","Party"',
  '"Kesariya.mp3","Kesariya","Arijit Singh & Pritam","Brahmastra","Hindi","Romantic"',
  '"Khalasi.m4a","Khalasi","Aditya Gadhvi","Coke Studio","Gujarati","Party"',
].join('\n');

/**
 * RFC-4180 compliant CSV parser supporting quoted fields, escaped quotes (""),
 * embedded commas/newlines inside quotes, and optional UTF-8 BOM.
 */
export function parseRfc4180Csv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') {
        i += 1;
      }
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some((cell) => cell.length > 0)) {
      rows.push(currentRow);
    }
  }

  return rows;
}

export function parseCsvMetadata(csvText: string): CsvMetadataRow[] {
  const matrix = parseRfc4180Csv(csvText);
  if (matrix.length < 2) return [];

  const headers = matrix[0].map((h) => h.trim().toLowerCase());
  const idxFilename = headers.indexOf('filename');
  const idxTitle = headers.indexOf('title');
  const idxArtist = headers.indexOf('artist');
  const idxAlbum = headers.indexOf('album');
  const idxLanguage = headers.indexOf('language');
  const idxGenre = headers.indexOf('genre');

  if (idxFilename === -1 && idxTitle === -1) {
    throw new Error('CSV must include "filename" and "title" header columns.');
  }

  const parsed: CsvMetadataRow[] = [];
  for (let i = 1; i < matrix.length; i += 1) {
    const row = matrix[i];
    const filename = idxFilename >= 0 ? (row[idxFilename] ?? '').trim() : '';
    const title = idxTitle >= 0 ? (row[idxTitle] ?? '').trim() : '';
    if (!filename && !title) continue;

    parsed.push({
      filename,
      title: title || filename.replace(/\.[^/.]+$/, ''),
      artist: idxArtist >= 0 ? (row[idxArtist] ?? '').trim() || 'Unknown Artist' : 'Unknown Artist',
      album: idxAlbum >= 0 ? (row[idxAlbum] ?? '').trim() || 'Single' : 'Single',
      language: idxLanguage >= 0 ? (row[idxLanguage] ?? '').trim() || 'Hindi' : 'Hindi',
      genre: idxGenre >= 0 ? (row[idxGenre] ?? '').trim() || 'General' : 'General',
    });
  }

  return parsed;
}

export function buildCsvLookupMap(rows: CsvMetadataRow[]): Map<string, CsvMetadataRow> {
  const map = new Map<string, CsvMetadataRow>();
  for (const row of rows) {
    const key = row.filename.trim().toLowerCase();
    if (key) {
      map.set(key, row);
      const base = key.replace(/\.[^/.]+$/, '');
      if (base && !map.has(base)) {
        map.set(base, row);
      }
    }
  }
  return map;
}

export function findMatchingCsvRow(
  lookup: Map<string, CsvMetadataRow>,
  audioFileName: string
): CsvMetadataRow | undefined {
  const lower = audioFileName.trim().toLowerCase();
  const exact = lookup.get(lower);
  if (exact) return exact;

  const base = lower.replace(/\.[^/.]+$/, '');
  return lookup.get(base);
}

export function downloadSampleCsvTemplate(): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blob = new Blob([SAMPLE_CSV_CONTENT], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = 'sadify_metadata_template.csv';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
