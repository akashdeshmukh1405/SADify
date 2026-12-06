import { CheckCircle2, WifiOff } from 'lucide-react';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';

export function NetworkStatusBanner() {
  const { isOffline, justReconnected } = useNetworkStatus();
  if (!isOffline && !justReconnected) return null;
  return (
    <div role="status" data-testid="network-status-banner" data-status={isOffline ? 'offline' : 'reconnected'}
      className="mx-auto mt-3 flex w-fit max-w-[calc(100%-2rem)] items-center gap-2 rounded-full border border-white/10 bg-bg-elevated px-3 py-1.5 text-xs text-text-muted">
      {isOffline ? <WifiOff size={14} aria-hidden /> : <CheckCircle2 size={14} aria-hidden className="text-accent-primary" />}
      <span>{isOffline ? 'Offline - Downloads only' : 'Back online'}</span>
    </div>
  );
}
