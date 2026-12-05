import { CheckCircle2, Clock, Music2, XCircle } from 'lucide-react';
import { useMemo } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useLibrary } from '../../context/LibraryContext';
import type { SongRequest } from '../../types';

function formatDaysRemaining(expectedBy: string): string {
  const diffMs = new Date(expectedBy).getTime() - Date.now();
  const daysLeft = Math.max(0, Math.ceil(diffMs / (24 * 60 * 60 * 1000)));
  if (daysLeft === 0) return 'Due today';
  if (daysLeft === 1) return '1 day left';
  return `${daysLeft} days left`;
}

function renderStatusPill(req: SongRequest) {
  if (req.status === 'added') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-accent-primary/15 px-2.5 py-0.5 text-[11px] font-semibold text-accent-primary">
        <CheckCircle2 className="h-3.5 w-3.5" />
        Added to Library ✓
      </span>
    );
  }
  if (req.status === 'declined') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-rose-300">
        <XCircle className="h-3.5 w-3.5" />
        Declined
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
      <Clock className="h-3.5 w-3.5" />
      Pending (Within 4 days • {formatDaysRemaining(req.expected_by)})
    </span>
  );
}

export function MyRequestsList() {
  const { user } = useAuth();
  const { songRequests } = useLibrary();

  const myRequests = useMemo(() => {
    if (!user) return [];
    return songRequests.filter((r) => r.user_id === user.id);
  }, [songRequests, user]);

  return (
    <section className="space-y-3 rounded-3xl border border-white/5 bg-bg-elevated p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Music2 className="h-4 w-4 text-accent-primary" />
          <h3 className="text-sm font-bold text-text-primary">My Song Requests</h3>
        </div>
        <span className="rounded-full bg-bg-surface px-2.5 py-0.5 text-[11px] font-semibold text-text-muted">
          {myRequests.length}
        </span>
      </div>

      {myRequests.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-white/10 bg-bg-primary/60 px-3.5 py-4 text-center text-xs text-text-muted">
          You haven&apos;t requested any songs yet. Search or browse All Songs to send a request to Akash.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {myRequests.map((req) => (
            <div
              key={req.id}
              className="flex flex-col justify-between gap-2 rounded-2xl border border-white/5 bg-bg-primary p-3"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="truncate text-sm font-semibold text-text-primary">
                    {req.song_title}
                  </p>
                  <span className="rounded-full bg-accent-primary/15 px-2 py-0.5 text-[10px] font-semibold text-accent-primary">
                    {req.language || 'Hindi'}
                  </span>
                </div>
                {req.artist_name && (
                  <p className="truncate text-xs text-text-muted">{req.artist_name}</p>
                )}
                {req.user_note && (
                  <p className="mt-1 truncate text-[11px] italic text-text-muted/80">
                    &ldquo;{req.user_note}&rdquo;
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {renderStatusPill(req)}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
