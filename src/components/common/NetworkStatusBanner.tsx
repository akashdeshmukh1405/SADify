import { CheckCircle2, WifiOff } from 'lucide-react';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';

export function NetworkStatusBanner() {
  const { isOffline, justReconnected } = useNetworkStatus();

  if (isOffline) {
    return (
      <div
        role="status"
        data-testid="network-status-banner"
        data-status="offline"
        className="mx-auto mt-3 flex w-full max-w-6xl items-center justify-between gap-3 px-4 md:px-6 lg:px-8"
      >
        <div className="flex w-full items-center gap-2.5 rounded-2xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
          <WifiOff className="h-4 w-4 shrink-0 text-amber-300" />
          <div className="min-w-0 flex-1">
            <span className="font-semibold text-amber-100">Offline Mode</span>
            <span className="text-amber-200/85">
              {' '}
              — Playing downloaded tracks & offline playlists. Streaming new songs, requests, and admin updates require internet.
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (justReconnected) {
    return (
      <div
        role="status"
        data-testid="network-status-banner"
        data-status="reconnected"
        className="mx-auto mt-3 flex w-full max-w-6xl items-center px-4 md:px-6 lg:px-8"
      >
        <div className="flex w-full items-center gap-2.5 rounded-2xl border border-accent-primary/35 bg-accent-primary/10 px-3.5 py-2 text-xs text-accent-primary">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>Back online — library, account verification, and listening analytics synced.</span>
        </div>
      </div>
    );
  }

  return null;
}
