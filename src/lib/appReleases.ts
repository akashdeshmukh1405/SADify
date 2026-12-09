import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { supabase } from './supabase';

export type InstalledVersion = { versionName: string; versionCode: number; sdk: number };
export type Release = {
  id: string; version_name: string; version_code: number; min_sdk: number; apk_size: number;
  sha256: string; notes: string; mandatory: boolean; published_at?: string; status: string; preview_user_id?: string | null;
};
export type UpdateProgress = { received: number; total: number; bytesPerSecond: number };
export const SadifyUpdates = registerPlugin<{
  installedVersion(): Promise<InstalledVersion>;
  download(options: { url: string; size: number; sha256: string; versionCode: number; versionName: string }): Promise<void>;
  cancel(): Promise<void>;
  install(options: { versionCode: number; versionName: string }): Promise<{ permissionRequired?: boolean; cancelled?: boolean }>;
  addListener(event: 'progress', callback: (progress: UpdateProgress) => void): Promise<PluginListenerHandle>;
}>('SadifyUpdates');

export async function releaseRequest<T>(body: Record<string, unknown> | FormData): Promise<T> {
  const { data, error } = await supabase.functions.invoke('app-releases', { body, timeout: body instanceof FormData ? 120000 : 20000 });
  if (error) {
    const detail = await error.context?.json?.().catch(() => null);
    throw new Error(typeof detail?.error === 'string' ? detail.error : 'The update service is unavailable.');
  }
  return data as T;
}

export const displayMB = (bytes: number) => (bytes / 1_000_000).toFixed(2) + ' MB';
export function displayTransferRate(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '0 KB/s';
  return bytesPerSecond >= 1_000_000
    ? (bytesPerSecond / 1_000_000).toFixed(2) + ' MB/s'
    : Math.max(1, Math.round(bytesPerSecond / 1_000)) + ' KB/s';
}
export function displayEta(received: number, total: number, bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0 || total <= received) return '';
  const seconds = Math.ceil((total - received) / bytesPerSecond);
  if (seconds < 60) return `${seconds}s left`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}m ${secs}s left`;
}
export function shouldOfferUpdate(installed: InstalledVersion, release: Release, dismissedAt: number, now: number, manual: boolean) {
  return Number.isInteger(release.version_code) && release.version_code > installed.versionCode && release.min_sdk <= installed.sdk &&
    (manual || !dismissedAt || now - dismissedAt >= 24 * 60 * 60 * 1000);
}

export function isAppleMobileDevice(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> | undefined = typeof navigator !== 'undefined' ? navigator : undefined): boolean {
  if (!nav) return false;
  const ua = nav.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  return /Macintosh/i.test(ua) && (nav.maxTouchPoints ?? 0) > 1;
}
