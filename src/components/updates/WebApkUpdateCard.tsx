import { Capacitor } from '@capacitor/core';
import { AlertCircle, CheckCircle2, Download, Loader2, RefreshCw, ShieldCheck, Smartphone } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';
import { displayMB, isAppleMobileDevice, releaseRequest } from '../../lib/appReleases';
import { useWebApkUpdate } from './AppUpdateProvider';

type DownloadState = 'idle' | 'downloading' | 'started' | 'expired' | 'error';

export function WebApkUpdateCard({ placement = 'home' }: { placement?: 'home' | 'profile' }) {
  const { user, isOfflineSession } = useAuth();
  const { isOffline } = useNetworkStatus();
  const { webRelease, webLoading, webError, refreshWebRelease } = useWebApkUpdate();
  const [downloadState, setDownloadState] = useState<DownloadState>('idle');
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [expiresSeconds, setExpiresSeconds] = useState(300);
  const [errorMessage, setErrorMessage] = useState('');
  const expiryTimer = useRef<number | null>(null);
  const activeReleaseId = useRef<string | null>(null);

  const isNative = Capacitor.isNativePlatform();
  const isAppleMobile = isAppleMobileDevice();
  const eligible = Boolean(
    !isNative &&
      user &&
      user.status === 'approved' &&
      user.is_active &&
      !user.must_change_password
  );

  useEffect(() => {
    const nextId = webRelease?.id ?? null;
    if (activeReleaseId.current !== nextId) {
      activeReleaseId.current = nextId;
      if (expiryTimer.current !== null) {
        window.clearTimeout(expiryTimer.current);
        expiryTimer.current = null;
      }
      setDownloadState('idle');
      setDownloadUrl(null);
      setErrorMessage('');
    }
  }, [webRelease?.id]);

  useEffect(() => {
    return () => {
      if (expiryTimer.current !== null) {
        window.clearTimeout(expiryTimer.current);
      }
    };
  }, []);

  if (!eligible) return null;

  if (isAppleMobile) {
    if (placement === 'home' && !webRelease) return null;
    return (
      <section
        aria-label="SADify Web App Updates"
        className="rounded-3xl border border-white/10 bg-bg-elevated p-4 text-text-primary shadow-lg"
      >
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-emerald-400/25 bg-emerald-500/15 text-emerald-300">
            <Smartphone className="h-5 w-5" aria-hidden />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <h2 className="text-sm font-bold text-text-primary">SADify Web App on iPhone &amp; iPad</h2>
            <p className="text-xs leading-relaxed text-text-muted">
              Android APK downloads are disabled on iOS and iPadOS devices. Your SADify web app updates automatically whenever the latest web version loads.
            </p>
          </div>
        </div>
      </section>
    );
  }

  if (webLoading && !webRelease) {
    if (placement === 'home') return null;
    return (
      <section
        aria-label="Android App Update"
        className="rounded-3xl border border-white/10 bg-bg-elevated p-4 text-xs text-text-muted"
      >
        <div className="flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin text-emerald-400" aria-hidden />
          <span>Checking for Android app updates...</span>
        </div>
      </section>
    );
  }

  if (webError && !webRelease) {
    if (placement === 'home') return null;
    return (
      <section
        aria-label="Android App Update"
        className="rounded-3xl border border-rose-500/25 bg-bg-elevated p-4 text-xs text-text-primary"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-rose-200">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
            <span>{webError}</span>
          </div>
          <button
            type="button"
            onClick={refreshWebRelease}
            disabled={isOffline || isOfflineSession}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-white/15 bg-bg-primary px-3 text-xs font-semibold text-text-primary hover:border-emerald-400/40 disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            Retry
          </button>
        </div>
      </section>
    );
  }

  if (!webRelease) return null;

  const isNetworkBlocked = isOffline || isOfflineSession || !navigator.onLine;
  const apkFileName = `SADify-v${webRelease.version_name}.apk`;

  const handleDownload = async () => {
    if (downloadState === 'downloading') return;
    if (isNetworkBlocked) {
      setDownloadState('error');
      setErrorMessage('You are offline. Reconnect to the internet and tap Retry.');
      return;
    }

    if (expiryTimer.current !== null) {
      window.clearTimeout(expiryTimer.current);
      expiryTimer.current = null;
    }

    setDownloadState('downloading');
    setDownloadUrl(null);
    setErrorMessage('');

    try {
      const response = await releaseRequest<{ url: string; expiresIn?: number }>({
        action: 'download',
        id: webRelease.id,
        webDownload: true,
      });

      if (!response?.url) {
        throw new Error('Secure download URL was not returned.');
      }

      const ttlSeconds = Number.isInteger(response.expiresIn) && (response.expiresIn ?? 0) > 0 ? response.expiresIn! : 300;
      setExpiresSeconds(ttlSeconds);
      setDownloadUrl(response.url);
      setDownloadState('started');

      const anchor = document.createElement('a');
      anchor.href = response.url;
      anchor.download = apkFileName;
      anchor.rel = 'noopener noreferrer';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);

      expiryTimer.current = window.setTimeout(() => {
        expiryTimer.current = null;
        setDownloadUrl(null);
        setDownloadState('expired');
        setErrorMessage('Your 5-minute secure download link expired. Tap Retry for a fresh link.');
      }, Math.max(10_000, (ttlSeconds - 5) * 1000));
    } catch (err) {
      setDownloadUrl(null);
      setDownloadState('error');
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to start the APK download. Please retry.'
      );
    }
  };

  return (
    <section
      aria-label="Android App Update Available"
      className="rounded-3xl border border-emerald-400/30 bg-bg-elevated p-4 text-text-primary shadow-xl md:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-emerald-400/30 bg-emerald-500/15 text-emerald-300">
            <Smartphone className="h-5 w-5" aria-hidden />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-extrabold text-text-primary md:text-lg">
                Android App Update Available
              </h2>
              <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
                {webRelease.status === 'draft' ? 'Private Preview' : 'Latest APK'}
              </span>
            </div>
            <p className="mt-0.5 text-sm font-semibold text-emerald-300">
              SADify v{webRelease.version_name}{' '}
              <span className="font-normal text-text-muted">
                · Download size: {displayMB(webRelease.apk_size)}
              </span>
            </p>
          </div>
        </div>

        {webRelease.published_at && (
          <span className="text-xs text-text-muted">
            Released {new Date(webRelease.published_at).toLocaleDateString()}
          </span>
        )}
      </div>

      <div className="mt-3 rounded-2xl border border-white/10 bg-bg-primary/70 p-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-accent-primary">What&apos;s New</h3>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-text-primary">
          {webRelease.notes || 'Bug fixes and performance improvements.'}
        </p>
      </div>

      {downloadState === 'started' && downloadUrl && (
        <div
          role="status"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-100"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden />
            <span>
              Starting download for <strong>{apkFileName}</strong> (secure link expires in{' '}
              {Math.max(1, Math.round(expiresSeconds / 60))} minutes).
            </span>
          </div>
          <a
            href={downloadUrl}
            download={apkFileName}
            rel="noopener noreferrer"
            className="font-bold text-emerald-300 underline hover:text-emerald-200"
          >
            Tap here if download didn&apos;t start
          </a>
        </div>
      )}

      {(downloadState === 'error' || downloadState === 'expired') && errorMessage && (
        <div
          role="alert"
          className="mt-3 flex items-center gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
          <span>{errorMessage}</span>
        </div>
      )}

      {isNetworkBlocked && downloadState === 'idle' && (
        <p role="status" className="mt-3 text-xs text-amber-300">
          Offline mode active. Connect to the internet to download the Android APK.
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void handleDownload()}
          disabled={downloadState === 'downloading' || isNetworkBlocked}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-accent-primary px-5 text-sm font-bold text-bg-primary transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {downloadState === 'downloading' ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              Preparing Secure Download...
            </>
          ) : downloadState === 'error' || downloadState === 'expired' ? (
            <>
              <RefreshCw className="h-4 w-4" aria-hidden />
              Retry Download
            </>
          ) : (
            <>
              <Download className="h-4 w-4" aria-hidden />
              Download Android APK
            </>
          )}
        </button>

        <span className="inline-flex items-center gap-1.5 text-[11px] text-text-muted">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" aria-hidden />
          SHA-256: <code className="break-all">{webRelease.sha256.slice(0, 12)}…{webRelease.sha256.slice(-8)}</code>
        </span>
      </div>

      <p className="mt-3 text-xs leading-relaxed text-text-muted">
        <strong className="text-text-primary">Install over your existing SADify app. Do not uninstall</strong>{' '}
        or clear app data — your login session, downloaded songs, playlists, and favorites will remain intact. After downloading, open <strong className="text-text-primary">{apkFileName}</strong> from your browser Downloads and tap <strong className="text-text-primary">Update</strong>.
      </p>
    </section>
  );
}
