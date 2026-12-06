import { AlertTriangle, HardDrive } from 'lucide-react';
import { formatBytesToGB, formatBytesToMB } from '../../lib/format';
import type { StorageStats } from '../../types';

interface StorageMeterProps {
  stats: StorageStats;
  projectedAddedBytes?: number;
  projectedAddedSongs?: number;
}

export function StorageMeter({
  stats,
  projectedAddedBytes = 0,
  projectedAddedSongs = 0,
}: StorageMeterProps) {
  const totalBytes = Math.max(0, Number(stats?.total_bytes ?? 0));
  const totalSongs = Math.max(0, Number(stats?.total_songs ?? 0));
  const maxSongs = Math.max(1, Number(stats?.max_songs ?? 5000));
  const quota = Math.max(1, Number(stats?.quota_bytes ?? 9_800_000_000));
  const currentPct =
    stats?.usage_percentage ??
    Math.min(100, Math.round((totalBytes / quota) * 1000) / 10);

  const projectedBytes = totalBytes + Math.max(0, projectedAddedBytes);
  const projectedPct = Math.min(100, Math.round((projectedBytes / quota) * 1000) / 10);
  const addedPct = Math.max(0, projectedPct - currentPct);

  const effectivePct = projectedAddedBytes > 0 ? projectedPct : currentPct;
  const isLocked = effectivePct >= 100 || totalBytes >= quota;
  const isWarning = (Boolean(stats?.is_warning) || effectivePct >= 80) && !isLocked;

  const barColor = isLocked
    ? 'bg-rose-500'
    : isWarning
      ? 'bg-amber-400'
      : 'bg-accent-primary';

  return (
    <div className="space-y-3 rounded-3xl border border-white/5 bg-bg-elevated p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-bg-surface text-accent-primary">
            <HardDrive className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-text-primary">R2 Storage Quota</p>
            <p className="text-xs text-text-muted">
              {formatBytesToGB(totalBytes)} / {formatBytesToGB(quota, 2)} used
            </p>
            {projectedAddedBytes > 0 && (
              <p className="text-[11px] font-medium text-accent-primary">
                Projected: {formatBytesToGB(projectedBytes)} (+{formatBytesToMB(projectedAddedBytes)})
              </p>
            )}
          </div>
        </div>

        <div className="text-right">
          <span
            className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${
              isLocked
                ? 'bg-rose-500/20 text-rose-400'
                : isWarning
                  ? 'bg-amber-400/20 text-amber-300'
                  : 'bg-accent-primary/20 text-accent-primary'
            }`}
          >
            {effectivePct}%
          </span>
          <p className="mt-1 text-[11px] font-medium tabular-nums text-text-muted">
            {(totalSongs + projectedAddedSongs).toLocaleString()} /{' '}
            {maxSongs.toLocaleString()} songs
          </p>
        </div>
      </div>

      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-bg-primary">
        <div
          className={`h-full transition-all duration-300 ${barColor}`}
          style={{ width: `${Math.min(100, currentPct)}%` }}
        />
        {addedPct > 0 && (
          <div
            className="h-full bg-accent-secondary/80 transition-all duration-300"
            style={{ width: `${Math.min(100 - currentPct, addedPct)}%` }}
          />
        )}
      </div>

      {(isWarning || isLocked) && (
        <div
          role="alert"
          className={`flex items-start gap-2.5 rounded-2xl border p-3 text-xs ${
            isLocked
              ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
              : 'border-amber-400/30 bg-amber-400/10 text-amber-200'
          }`}
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-semibold">
              {isLocked
                ? 'Storage Lock: Quota limit reached (100%)'
                : 'Warning: Storage above 80% capacity'}
            </p>
            <p className="mt-0.5 opacity-85">
              {isLocked
                ? 'Remove staged files or delete older tracks to stay within the 9.80 GB Cloudflare R2 cap.'
                : 'Storage is above 7.84 GB (80%). Review batch sizes before bulk uploading.'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
