import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useLibrary } from '../../context/LibraryContext';
import { applySongOrganization, readCatalogueAudioTags } from '../../lib/organizeLibrary';
import { buildCatalogueLanguageLookup, getSongLanguage, getSongMood, needsSongOrganization, proposeSongOrganization } from '../../lib/songClassification';
import { isSupabaseConfigured } from '../../lib/supabase';
import type { Song } from '../../types';

type Proposal = { song: Song; updates: ReturnType<typeof proposeSongOrganization> };
const batchSize = 25;
const button = 'min-h-10 rounded-xl border border-emerald-400/40 px-3 text-sm text-emerald-200 disabled:opacity-40';

export function AutoOrganizeLibrary() {
  const { user, isAdmin } = useAuth();
  const { songs, refreshLibrary } = useLibrary();
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [reviewed, setReviewed] = useState(new Set<string>());
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [message, setMessage] = useState('');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  if (!isAdmin || user?.role !== 'admin' || !user.is_active || user.status !== 'approved' || user.must_change_password || !isSupabaseConfigured) return null;
  const candidates = songs.filter((song) => {
    const needs = needsSongOrganization(song);
    return !reviewed.has(song.id) && (needs.missingLanguage || needs.missingMood);
  });

  async function scan() {
    if (controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setConfirmed(false);
    setProposals([]);
    const chunk = candidates.slice(0, batchSize);
    const catalogueLanguage = buildCatalogueLanguageLookup(songs);
    let unreadable = 0;
    const next: Proposal[] = [];
    try {
      for (const song of chunk) {
        if (abort.signal.aborted) return;
        setMessage('Reviewing ' + song.title);
        const needs = needsSongOrganization(song);
        const languageHint = catalogueLanguage(song);
        let updates = proposeSongOrganization(song, undefined, languageHint);
        const suggested = { ...song, ...updates };
        if ((needs.missingLanguage && (!song.language || getSongLanguage(song) === 'Unknown') && !song.import_metadata?.embeddedLanguage) ||
            (needs.missingMood && getSongMood(suggested) === 'General')) {
          try {
            const audio = await readCatalogueAudioTags(song, AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]));
            if (audio) updates = proposeSongOrganization(song, audio, languageHint);
          } catch { unreadable++; }
        }
        if (Object.keys(updates).length) next.push({ song, updates });
      }
      if (abort.signal.aborted) return;
      setReviewed((previous) => new Set([...previous, ...chunk.map((song) => song.id)]));
      setProposals(next);
      setMessage(next.length + ' changes suggested for ' + chunk.length + ' songs.' + (unreadable ? ' Audio tags were unavailable for ' + unreadable + ' songs.' : ''));
    } finally {
      controller.current = null;
      setBusy(false);
    }
  }

  async function apply() {
    if (!confirmed || controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    let saved = 0;
    let skipped = 0;
    try {
      for (const { song, updates } of proposals) {
        if (abort.signal.aborted) return;
        try {
          if (await applySongOrganization(song, updates)) saved++; else skipped++;
        } catch { skipped++; }
      }
      await refreshLibrary();
      setMessage(saved + ' saved. ' + skipped + ' could not be applied. Scan again to review any remaining changes.');
      setProposals([]);
      setConfirmed(false);
    } finally {
      controller.current = null;
      setBusy(false);
    }
  }

  return <details className="space-y-3 rounded-2xl border border-white/10 bg-bg-elevated p-4">
    <summary className="cursor-pointer font-semibold">Auto Organize Library</summary>
    <p className="text-sm text-text-muted">Review language and mood suggestions for up to {batchSize} existing songs at a time.</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={button} disabled={busy || !candidates.length || proposals.length > 0} onClick={() => void scan()}>Preview next {Math.min(candidates.length, batchSize)} songs</button>
      <button type="button" className={button} disabled={busy} onClick={() => { setReviewed(new Set()); setProposals([]); setConfirmed(false); setMessage(''); }}>Reset review</button>
    </div>
    {message && <p role="status" className="text-sm">{message}</p>}
    {proposals.length > 0 && <>
      <ul className="max-h-80 space-y-2 overflow-y-auto">{proposals.map(({ song, updates }) => <li key={song.id} className="rounded-xl bg-bg-primary p-2 text-sm">
        <strong>{song.title}</strong>
        {updates.language && <p>Language · {song.language?.trim() || 'Missing'} → {updates.language}</p>}
        {updates.import_metadata && <p>Mood · {song.import_metadata?.mood || 'Missing'} → {updates.import_metadata.mood}</p>}
      </li>)}</ul>
      <label className="flex gap-2 text-sm"><input type="checkbox" disabled={busy} checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />Confirm the {proposals.length} proposed changes</label>
      <button type="button" className={button} disabled={busy || !confirmed} onClick={() => void apply()}>Apply All</button>
    </>}
  </details>;
}
