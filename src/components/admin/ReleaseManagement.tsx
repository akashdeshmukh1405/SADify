import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../../context/AuthContext';
import { displayMB, releaseRequest, type Release } from '../../lib/appReleases';

type VersionReport = { version_name: string; version_code: number; reported_at: string; users: { display_name: string } };
type PreviewTester = { id: string; display_name: string; email: string; role: string };
type ReleaseProof = { versionName: string; versionCode: number; sha256: string };
const control = 'min-h-11 min-w-0 max-w-full rounded-xl border border-white/15 bg-bg-primary px-3 py-1 text-sm disabled:opacity-50';
const actionClass = control + ' text-emerald-200';

export function ReleaseManagement() {
  const { user, isAdmin, isOfflineSession } = useAuth();
  const enabled = Boolean(isAdmin && user?.status === 'approved' && user.is_active && !user.must_change_password && !isOfflineSession);
  const [open, setOpen] = useState(false);
  const [releases, setReleases] = useState<Release[]>([]);
  const [versions, setVersions] = useState<VersionReport[]>([]);
  const [testers, setTesters] = useState<PreviewTester[]>([]);
  const [previewChoice, setPreviewChoice] = useState<Record<string, string>>({});
  const [page, setPage] = useState(0);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [notes, setNotes] = useState('');
  const [apk, setApk] = useState<File | null>(null);
  const [proof, setProof] = useState<File | null>(null);
  const [inspection, setInspection] = useState<ReleaseProof | null>(null);
  const [mandatory, setMandatory] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function load() {
    const result = await releaseRequest<{ releases: Release[]; versions: VersionReport[]; testers?: PreviewTester[] }>({ action: 'history', page });
    setReleases(result.releases);
    setVersions(result.versions);
    setTesters(result.testers ?? []);
    const map: Record<string, string> = {};
    for (const rel of result.releases) {
      map[rel.id] = rel.preview_user_id ?? '';
    }
    setPreviewChoice(map);
  }
  useEffect(() => {
    if (open && enabled) void load().catch(() => setMessage('Release history unavailable.'));
  }, [open, enabled, page]); // eslint-disable-line react-hooks/exhaustive-deps

  async function inspect(file: File | null) {
    setProof(file);
    setInspection(null);
    if (!file || file.size > 4096) return;
    try {
      const value = JSON.parse(await file.text());
      if (typeof value.versionName !== 'string' || !Number.isInteger(value.versionCode) || !/^[a-f0-9]{64}$/.test(value.sha256)) return;
      setInspection(value);
      setName(value.versionName);
      setCode(String(value.versionCode));
    } catch { setMessage('The release proof is not valid JSON.'); }
  }

  async function perform(work: () => Promise<void>, success: string) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try { await work(); setMessage(success); await load(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Release request failed.'); }
    finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!apk || !proof || !inspection || apk.size > 16 * 1024 * 1024) return;
    const formElement = event.currentTarget;
    void perform(async () => {
      const body = new FormData();
      body.set('apk',apk);
      body.set('proof',await proof.text());
      body.set('versionName',name.trim());
      body.set('versionCode',code.trim());
      body.set('notes',notes.trim());
      await releaseRequest(body);
      formElement.reset();
      setApk(null); setProof(null); setInspection(null); setName(''); setCode(''); setNotes('');
    }, 'Draft saved. Publish it when ready.');
  }

  if (!enabled) return null;
  return <details className="rounded-2xl border border-white/10 p-3" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">App Updates</summary>
    <div className="mt-3 space-y-4">
      <form onSubmit={submit} className="space-y-2 rounded-xl bg-bg-elevated p-3">
        <h2 className="font-semibold">Upload a release draft</h2>
        <p className="text-sm text-text-muted">Choose a signed APK and the release proof made with the release tooling.</p>
        <div className="grid min-w-0 gap-2 sm:grid-cols-2">
          <label className="grid gap-1">Signed APK<input type="file" className={control} accept=".apk" disabled={busy} onChange={e=>setApk(e.target.files?.[0] ?? null)} /></label>
          <label className="grid gap-1">Release proof<input type="file" className={control} accept=".json" disabled={busy} onChange={e=>void inspect(e.target.files?.[0] ?? null)} /></label>
          <label className="grid gap-1">Version name<input className={control} value={name} onChange={e=>setName(e.target.value)} required disabled={busy} /></label>
          <label className="grid gap-1">Version code<input className={control} type="number" min={1} value={code} onChange={e=>setCode(e.target.value)} required disabled={busy} /></label>
        </div>
        <label className="grid gap-1">Release notes<textarea className={control} maxLength={5000} value={notes} onChange={e=>setNotes(e.target.value)} disabled={busy} /></label>
        {apk && <p>APK size: {displayMB(apk.size)}{apk.size > 16 * 1024 * 1024 && ' (exceeds the 16 MiB limit)'}</p>}
        {inspection && <p className="break-all text-sm">Expected SHA-256: {inspection.sha256}</p>}
        <button type="submit" className={actionClass} disabled={busy || !apk || apk.size > 16 * 1024 * 1024 || !inspection}>Save draft</button>
      </form>
      {message && <p role="status" className="text-sm text-emerald-200">{message}</p>}
      <h2 className="font-semibold">Release history</h2>
      {releases.map(release=><article key={release.id} className="space-y-2 rounded-xl border border-white/10 p-3">
        <h3 className="font-semibold">{release.version_name} ({release.version_code}) · {release.status}</h3>
        <p className="break-all text-xs text-text-muted">{displayMB(release.apk_size)} · SHA-256 {release.sha256}
          {release.published_at && ' · ' + new Date(release.published_at).toLocaleDateString()}</p>
        {release.notes && <p className="whitespace-pre-wrap break-words text-sm">{release.notes}</p>}
        {release.status === 'draft' && <div className="space-y-2 rounded-lg border border-emerald-500/20 bg-bg-primary p-2.5 text-xs">
          <label className="block"><input type="checkbox" disabled={busy} checked={mandatory[release.id] ?? false}
            onChange={e=>setMandatory(current=>({ ...current, [release.id]:e.target.checked }))} /> Require this update while online</label>
          <div className="flex flex-wrap items-center gap-2">
            <select
              className={control + ' text-xs'}
              aria-label="Controlled preview tester"
              disabled={busy}
              value={previewChoice[release.id] ?? release.preview_user_id ?? ''}
              onChange={(e) => setPreviewChoice((curr) => ({ ...curr, [release.id]: e.target.value }))}
            >
              <option value="">Not targeted (draft hidden from all users)</option>
              {testers.map((tester) => (
                <option key={tester.id} value={tester.id}>
                  {tester.display_name} ({tester.role})
                </option>
              ))}
            </select>
            <button
              type="button"
              className={actionClass + ' text-xs'}
              disabled={busy}
              onClick={() => void perform(
                () => releaseRequest({ action: 'set_preview', id: release.id, previewUserId: (previewChoice[release.id] ?? '') || null }),
                (previewChoice[release.id] ?? '') ? 'Controlled tester preview updated (not visible to other users).' : 'Preview targeting cleared.'
              )}
            >
              Save preview tester
            </button>
          </div>
          {release.preview_user_id && <p className="text-emerald-300">Active private preview for selected test account only.</p>}
        </div>}
        {(['publish','withdraw','cleanup'] as const).filter(action => action === 'publish' ? release.status === 'draft' :
          action === 'withdraw' ? release.status === 'published' : ['draft','withdrawn','uploading','deleting'].includes(release.status))
          .map(action => <button key={action} className={actionClass+' mr-2'} disabled={busy} onClick={() => {
            const label = action === 'cleanup' ? 'Remove the unpublished APK file' : action === 'publish' ? 'Publish this release' : 'Withdraw this release';
            if (window.confirm(label + '?')) void perform(() => releaseRequest({ action, id:release.id, mandatory:mandatory[release.id] }), 'Release updated.');
          }}>{action === 'cleanup' ? 'Clean up APK' : action === 'publish' ? 'Publish' : 'Withdraw'}</button>)}
      </article>)}
      <div className="flex gap-2">
        <button className={control} disabled={busy || page === 0} onClick={()=>setPage(page-1)}>Previous</button>
        <button className={control} disabled={busy || releases.length < 30} onClick={()=>setPage(page+1)}>Next</button>
      </div>
      <h2 className="font-semibold">Last reported Android versions</h2>
      <ul className="space-y-1 text-sm">
        {versions.map((item, index)=><li key={index} className="break-words">{item.users.display_name} · {item.version_name} ({item.version_code}) · {new Date(item.reported_at).toLocaleString()}</li>)}
      </ul>
    </div>
  </details>;
}
