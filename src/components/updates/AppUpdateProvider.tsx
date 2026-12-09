import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '../../context/AuthContext';
import { SadifyUpdates, displayMB, releaseRequest, shouldOfferUpdate, type InstalledVersion, type Release, type UpdateProgress } from '../../lib/appReleases';

const button = 'min-h-11 rounded-xl border border-emerald-400/40 bg-bg-elevated px-4 text-sm font-semibold disabled:opacity-50';
const UpdateContext = createContext({ check: () => {}, enabled: false, status: '' });

export function CheckForUpdates() {
  const { check, enabled, status } = useContext(UpdateContext);
  return enabled && <div className="space-y-1">
    <button type="button" className={button} onClick={check}>Check for Updates</button>
    {status && <p role="status" className="text-sm text-text-muted">{status}</p>}
  </div>;
}

export function AppUpdateProvider({ children }: { children: ReactNode }) {
  const { user, isOfflineSession } = useAuth();
  const android = Capacitor.getPlatform() === 'android';
  const enabled = Boolean(android && user?.status === 'approved' && user.is_active && !user.must_change_password);
  const [offer, setOffer] = useState<{ release: Release; installed: InstalledVersion } | null>(null);
  const [status, setStatus] = useState('');
  const [failure, setFailure] = useState('');
  const [download, setDownload] = useState<UpdateProgress | null>(null);
  const [phase, setPhase] = useState<'offer' | 'downloading' | 'ready' | 'installing'>('offer');
  const [online, setOnline] = useState(navigator.onLine);
  const lastCheck = useRef(0);
  const checking = useRef(false);
  const operation = useRef(0);
  const activeAccount = useRef(user?.id);
  activeAccount.current = user?.id;
  const dialog = useRef<HTMLDialogElement>(null);
  const canDismiss = !offer?.release.mandatory || Boolean(failure) || !online || isOfflineSession;
  const visible = Boolean(enabled && offer);

  useEffect(() => {
    const connection = () => setOnline(navigator.onLine);
    window.addEventListener('online', connection);
    window.addEventListener('offline', connection);
    return () => {
      window.removeEventListener('online', connection);
      window.removeEventListener('offline', connection);
    };
  }, []);
  useEffect(() => {
    lastCheck.current = 0;
    setOffer(null);
    setStatus('');
    setPhase('offer');
    operation.current++;
    if (android) void SadifyUpdates.cancel().catch(() => undefined);
  }, [android, enabled, user?.id]);

  const check = useCallback(async (manual = false) => {
    if (!enabled || checking.current) return;
    if (isOfflineSession || !navigator.onLine) {
      if (manual) setStatus('Connect to the internet to check for updates.');
      return;
    }
    if (!manual && Date.now() - lastCheck.current < 120000) return;
    lastCheck.current = Date.now();
    checking.current = true;
    const owner = user?.id;
    if (manual) setStatus('Checking for updates...');
    try {
      const installed = await SadifyUpdates.installedVersion();
      const { release } = await releaseRequest<{ release: Release | null }>({
        action:'latest', sdk:installed.sdk, installedName:installed.versionName, installedCode:installed.versionCode,
      });
      if (activeAccount.current !== owner) return;
      let dismissed = 0;
      try { dismissed = release ? Number(localStorage.getItem('sadify-update-dismissed:' + release.version_code)) : 0; } catch { /* preference unavailable */ }
      if (release && shouldOfferUpdate(installed, release, dismissed, Date.now(), manual)) {
        setOffer({ release, installed });
        setPhase('offer');
        setFailure('');
        setDownload(null);
        if (manual) setStatus('');
      } else if (manual) setStatus('SADify is up to date.');
    } catch {
      if (manual && activeAccount.current === owner) setStatus('Updates are unavailable. Try again later.');
    } finally { checking.current = false; }
  }, [enabled, isOfflineSession, user?.id]);

  useEffect(() => {
    if (!enabled || offer) return;
    void check();
    const listener = App.addListener('appStateChange', ({ isActive }) => { if (isActive) void check(); });
    return () => { void listener.then(handle => handle.remove()).catch(() => undefined); };
  }, [check, enabled, offer]);

  useEffect(() => { if (visible && dialog.current && !dialog.current.open) dialog.current.showModal(); }, [visible]);
  async function stop() {
    ++operation.current;
    await SadifyUpdates.cancel().catch(() => undefined);
    setPhase('offer');
    setDownload(null);
  }
  function dismiss() {
    if (!canDismiss) return;
    if (offer) try { localStorage.setItem('sadify-update-dismissed:' + offer.release.version_code, String(Date.now())); } catch { /* preference unavailable */ }
    void stop();
    setOffer(null);
  }
  async function install(release: Release) {
    const attempt = operation.current;
    setPhase('installing');
    setFailure('');
    try {
      const result = await SadifyUpdates.install({ versionName:release.version_name, versionCode:release.version_code });
      if (operation.current !== attempt) return;
      if (result.permissionRequired) {
        setFailure('Allow SADify to install apps in Android Settings, then return and tap Install.');
        setPhase('ready');
      } else if (result.cancelled) {
        setFailure('Installation was cancelled. Download again to retry.');
        setPhase('offer');
      } else setPhase('ready');
    } catch (error) {
      if (operation.current !== attempt) return;
      setFailure(error instanceof Error ? error.message : 'Android could not start installation.');
      setPhase('offer');
    }
  }
  async function update() {
    if (!offer || phase === 'downloading' || phase === 'installing') return;
    if (!navigator.onLine) { setFailure('Connect to the internet to download this update.'); return; }
    const { release, installed } = offer;
    const attempt = ++operation.current;
    setPhase('downloading');
    setFailure('');
    setDownload(null);
    let listener;
    try {
      listener = await SadifyUpdates.addListener('progress', value => { if (attempt === operation.current) setDownload(value); });
      const { url } = await releaseRequest<{ url: string }>({
        action:'download', id:release.id, sdk:installed.sdk, installedCode:installed.versionCode,
      });
      if (attempt !== operation.current) return;
      await SadifyUpdates.download({ url, size:release.apk_size, sha256:release.sha256, versionCode:release.version_code, versionName:release.version_name });
      if (attempt === operation.current) await install(release);
    } catch (error) {
      if (attempt !== operation.current) return;
      setFailure(error instanceof Error ? error.message : 'Download failed. Retry for a fresh link.');
      setPhase('offer');
    } finally { await listener?.remove().catch(() => undefined); }
  }

  return <UpdateContext.Provider value={{ enabled, check:() => void check(true), status }}>
    {children}
    {visible && offer && <dialog ref={dialog} aria-labelledby="sadify-update-title"
      onCancel={(event) => { event.preventDefault(); if (phase !== 'installing') dismiss(); }}
      className="m-auto max-h-[80dvh] w-[min(92vw,440px)] overflow-auto rounded-3xl border border-emerald-400/30 bg-bg-elevated p-5 text-text-primary shadow-2xl backdrop:bg-black/70">
      <h2 id="sadify-update-title" className="text-xl font-bold text-emerald-200">{offer.release.mandatory ? 'SADify update required' : 'SADify update available'}</h2>
      <p className="my-2 text-sm text-text-muted">{offer.installed.versionName} → {offer.release.version_name} · {displayMB(offer.release.apk_size)}
        {offer.release.published_at && ' · ' + new Date(offer.release.published_at).toLocaleDateString()}</p>
      <h3 className="font-semibold">Release notes</h3>
      <p className="mt-1 whitespace-pre-wrap break-words text-sm">{offer.release.notes || 'No release notes provided.'}</p>
      {download && <div className="my-3" role="status">
        <progress max={download.total} value={download.received} className="w-full" aria-label="APK download progress" />
        <p>{Math.floor(download.received / download.total * 100)}% · {displayMB(download.received)} / {displayMB(download.total)} · {displayMB(download.bytesPerSecond)}/s</p>
      </div>}
      {failure && <p role="alert" className="my-2 text-sm text-rose-300">{failure}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        {phase === 'downloading' ? <button className={button} onClick={() => { void stop(); setFailure("Download cancelled. Choose Retry when ready."); }}>Cancel download</button> :
          <button className={button} disabled={phase === 'installing'} onClick={() => void (phase === 'ready' ? install(offer.release) : update())}>
            {phase === 'ready' ? 'Install' : phase === 'installing' ? 'Installing...' : failure ? 'Retry' : 'Update Now'}
          </button>}
        {canDismiss && phase !== 'installing' && <button className={button} onClick={dismiss}>Maybe Later</button>}
      </div>
    </dialog>}
  </UpdateContext.Provider>;
}
