import { ArrowLeft, WifiOff } from 'lucide-react';
import { useEffect } from 'react';
import { BulkUploader } from '../components/admin/BulkUploader';
import { useAuth } from '../context/AuthContext';
import { useNavigation } from '../context/NavigationContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';

export function UploadSongsScreen() {
  const { isAdmin } = useAuth();
  const { goBack, replace } = useNavigation();
  const { isOffline } = useNetworkStatus();

  useEffect(() => {
    if (!isAdmin) {
      replace('HomeDashboard');
    }
  }, [isAdmin, replace]);

  if (!isAdmin) {
    return null;
  }

  return (
    <div className="space-y-4 px-4 pb-8 pt-4 md:px-6 lg:px-8">
      <header className="flex items-center gap-3">
        <button
          type="button"
          onClick={goBack}
          aria-label="Back to Admin Dashboard"
          className="flex h-11 w-11 items-center justify-center rounded-2xl border border-white/10 bg-bg-elevated text-text-primary hover:bg-bg-surface"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <div>
          <h1 className="text-xl font-bold tracking-tight text-text-primary">Upload Songs</h1>
          <p className="text-xs text-text-muted">
            Client-side ID3 extraction, SHA-256 deduplication & bulk staging
          </p>
        </div>
      </header>

      {isOffline && (
        <div className="flex items-center gap-2.5 rounded-2xl border border-amber-400/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          <WifiOff className="h-4 w-4 shrink-0 text-amber-300" />
          <span>
            Internet connection required to upload songs to Cloudflare R2 and save metadata to Supabase.
          </span>
        </div>
      )}

      <BulkUploader />
    </div>
  );
}
