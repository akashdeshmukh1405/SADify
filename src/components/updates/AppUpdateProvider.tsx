import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '../../context/AuthContext';
import { SadifyUpdates, displayEta, displayMB, displayTransferRate, releaseRequest, shouldOfferUpdate, type InstalledVersion, type Release, type UpdateProgress } from '../../lib/appReleases';
import { SadifyBrand } from '../layout/SidebarNav';

const primaryBtn = 'min-h-11 rounded-xl bg-accent-primary px-4 text-sm font-bold text-bg-primary transition-colors hover:bg-emerald-400 disabled:opacity-50';
const secondaryBtn = 'min-h-11 rounded-xl border border-white/15 bg-bg-primary px-4 text-sm font-semibold text-text-primary transition-colors hover:border-emerald-400/40 disabled:opacity-50';
const UpdateContext = createContext<{
  check: () => void;
  enabled: boolean;
  status: string;
  isUpdateDialogOpen: boolean;
  webRelease: Release | null;
  webLoading: boolean;
  webError: string;
  refreshWebRelease: () => void;
}>({
  check: () => {},
  enabled: false,
  status: '',
  isUpdateDialogOpen: false,
  webRelease: null,
  webLoading: false,
  webError: '',
  refreshWebRelease: () => {},
});

export function useAppUpdateDialogOpen(): boolean {
  return useContext(UpdateContext).isUpdateDialogOpen;
}

export function useWebApkUpdate() {
  const { webRelease, webLoading, webError, refreshWebRelease } = useContext(UpdateContext);
  return { webRelease, webLoading, webError, refreshWebRelease };
}

export function CheckForUpdates() {
  const { check, enabled, status } = useContext(UpdateContext);
  return enabled && <div className="space-y-1">
    <button type="button" className={secondaryBtn + ' border-emerald-400/40'} onClick={check}>Check for Updates</button>
    {status && <p role="status" className="text-sm text-text-muted">{status}</p>}
  </div>;
}

export function AppUpdateProvider({ children }: { children: ReactNode }) {
  const { user, isOfflineSession } = useAuth();
  const android = Capacitor.getPlatform() === 'android';
  const eligible = Boolean(user?.status === 'approved' && user.is_active && !user.must_change_password);
  const enabled = Boolean(android && eligible);
  const webEnabled = Boolean(!Capacitor.isNativePlatform() && eligible && !isOfflineSession);
  const [offer, setOffer] = useState<{ release: Release; installed: InstalledVersion } | null>(null);
  const [status, setStatus] = useState('');
  const [failure, setFailure] = useState('');
  const [download, setDownload] = useState<UpdateProgress | null>(null);
  const [phase, setPhase] = useState<'offer' | 'downloading' | 'ready' | 'installing'>('offer');
  const [online, setOnline] = useState(navigator.onLine);
  const [webRelease, setWebRelease] = useState<Release | null>(null);
  const [webLoading, setWebLoading] = useState(false);
  const [webError, setWebError] = useState('');
  const lastCheck = useRef(0);
  const checking = useRef(false);
  const webChecking = useRef(false);
  const operation = useRef(0);
  // Session-only dismissal: prevents nagging during the current session while re-showing on next fresh app launch.
  const sessionDismissed = useRef<Record<number, number>>({});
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
    setWebRelease(null);
    setWebError('');
    setWebLoading(false);
    operation.current++;
    if (android) void SadifyUpdates.cancel().catch(() => undefined);
  }, [android, enabled, user?.id]);

  const loadWebRelease = useCallback(async () => {
    if (!webEnabled || webChecking.current) return;
    if (!navigator.onLine) {
      setWebError('Connect to the internet to check for Android updates.');
      return;
    }
    const owner = user?.id;
    webChecking.current = true;
    setWebLoading(true);
    setWebError('');
    try {
      const { release } = await releaseRequest<{ release: Release | null }>({ action: 'web_latest' });
      if (activeAccount.current !== owner) return;
      setWebRelease(release ?? null);
    } catch {
      if (activeAccount.current === owner) {
        setWebError('Unable to check for Android updates right now.');
      }
    } finally {
      webChecking.current = false;
      if (activeAccount.current === owner) setWebLoading(false);
    }
  }, [user?.id, webEnabled]);

  useEffect(() => {
    if (!webEnabled || !online) return;
    void loadWebRelease();
  }, [loadWebRelease, online, webEnabled]);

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
        action: 'latest', sdk: installed.sdk, installedName: installed.versionName, installedCode: installed.versionCode,
      });
      if (activeAccount.current !== owner) return;
      if (release) {
        try { localStorage.removeItem('sadify-update-dismissed:' + release.version_code); } catch { /* ignore */ }
      }
      const dismissedAt = release ? (sessionDismissed.current[release.version_code] ?? 0) : 0;
      if (release && shouldOfferUpdate(installed, release, dismissedAt, Date.now(), manual)) {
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
    if (!enabled || offer || !online || isOfflineSession) return;
    void check();
    const listener = App.addListener('appStateChange', ({ isActive }) => { if (isActive) void check(); });
    return () => { void listener.then(handle => handle.remove()).catch(() => undefined); };
  }, [check, enabled, isOfflineSession, offer, online]);

  useEffect(() => { if (visible && dialog.current && !dialog.current.open) dialog.current.showModal(); }, [visible]);

  async function stop() {
    ++operation.current;
    await SadifyUpdates.cancel().catch(() => undefined);
    setPhase('offer');
    setDownload(null);
  }

  function dismiss() {
    if (!canDismiss) return;
    if (offer) sessionDismissed.current[offer.release.version_code] = Date.now();
    void stop();
    setOffer(null);
  }

  async function install(release: Release) {
    const attempt = operation.current;
    setPhase('installing');
    setFailure('');
    try {
      const result = await SadifyUpdates.install({ versionName: release.version_name, versionCode: release.version_code });
      if (operation.current !== attempt) return;
      if (result.permissionRequired) {
        setFailure('Allow SADify to install apps in Android Settings, then return and tap Install.');
        setPhase('ready');
      } else if (result.cancelled) {
        setFailure('Installation was cancelled. Tap Update Now or Retry when ready.');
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
        action: 'download', id: release.id, sdk: installed.sdk, installedCode: installed.versionCode,
      });
      if (attempt !== operation.current) return;
      await SadifyUpdates.download({ url, size: release.apk_size, sha256: release.sha256, versionCode: release.version_code, versionName: release.version_name });
      if (attempt === operation.current) await install(release);
    } catch (error) {
      if (attempt !== operation.current) return;
      setFailure(error instanceof Error ? error.message : 'Download failed. Retry for a fresh link.');
      setPhase('offer');
    } finally { await listener?.remove().catch(() => undefined); }
  }

  const pct = download && download.total > 0 ? Math.min(100, Math.floor((download.received / download.total) * 100)) : 0;
  const eta = download ? displayEta(download.received, download.total, download.bytesPerSecond) : '';

  return <UpdateContext.Provider value={{
    enabled,
    check: () => void check(true),
    status,
    isUpdateDialogOpen: visible,
    webRelease,
    webLoading,
    webError,
    refreshWebRelease: () => void loadWebRelease(),
  }}>
    {children}
    {visible && offer && <dialog ref={dialog} aria-labelledby="sadify-update-title"
      onCancel={(event) => { event.preventDefault(); if (phase !== 'installing') dismiss(); }}
      className="m-auto max-h-[85dvh] w-[min(92vw,440px)] overflow-auto rounded-3xl border border-emerald-400/35 bg-bg-elevated p-5 text-text-primary shadow-2xl backdrop:bg-black/75">
      <div className="mb-3 flex items-center justify-between gap-2">
        <SadifyBrand />
        <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
          {offer.release.mandatory ? 'Required' : 'New Version'}
        </span>
      </div>

      <h2 id="sadify-update-title" className="text-xl font-extrabold text-text-primary">
        {offer.release.mandatory ? 'Update Required' : 'Update Available'}
      </h2>

      <div className="my-3 grid grid-cols-2 gap-2 rounded-2xl border border-white/10 bg-bg-primary p-3 text-xs">
        <div>
          <span className="block text-text-muted">Current version</span>
          <strong className="text-sm text-text-primary">v{offer.installed.versionName} (code {offer.installed.versionCode})</strong>
        </div>
        <div>
          <span className="block text-text-muted">Latest version</span>
          <strong className="text-sm text-emerald-300">v{offer.release.version_name} (code {offer.release.version_code})</strong>
        </div>
        <div className="col-span-2 border-t border-white/10 pt-2 text-text-muted">
          Download size: <strong className="text-text-primary">{displayMB(offer.release.apk_size)}</strong>
          {offer.release.published_at && ' · Published ' + new Date(offer.release.published_at).toLocaleDateString()}
        </div>
      </div>

      <div className="rounded-2xl border border-white/10 bg-bg-primary/70 p-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-accent-primary">What&apos;s New</h3>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm text-text-primary">
          {offer.release.notes || 'Bug fixes, playlist improvements, and stability updates.'}
        </p>
      </div>

      {download && <div className="my-3 space-y-1.5 rounded-2xl border border-emerald-500/30 bg-bg-primary p-3" role="status">
        <div className="flex items-center justify-between text-xs font-semibold">
          <span className="text-emerald-300">Downloading APK…</span>
          <span className="tabular-nums text-emerald-200">{pct}%</span>
        </div>
        <progress max={download.total} value={download.received} className="sadify-import-progress block h-2 w-full" aria-label="APK download progress" />
        <p className="text-xs text-text-muted tabular-nums">
          {displayMB(download.received)} / {displayMB(download.total)} · {displayTransferRate(download.bytesPerSecond)}
          {eta ? ` · ${eta}` : ''}
        </p>
      </div>}

      {failure && <p role="alert" className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-200">{failure}</p>}

      <div className="mt-4 flex flex-wrap gap-2">
        {phase === 'downloading' ? (
          <button type="button" className={secondaryBtn} onClick={() => { void stop(); setFailure('Download cancelled. Tap Retry when ready.'); }}>
            Cancel
          </button>
        ) : (
          <button type="button" className={primaryBtn + ' flex-1'} disabled={phase === 'installing'} onClick={() => void (phase === 'ready' ? install(offer.release) : update())}>
            {phase === 'ready' ? 'Install' : phase === 'installing' ? 'Opening Installer...' : failure ? 'Retry' : 'Update Now'}
          </button>
        )}
        {canDismiss && phase !== 'installing' && (
          <button type="button" className={secondaryBtn} onClick={dismiss}>Later</button>
        )}
      </div>
    </dialog>}
  </UpdateContext.Provider>;
}
