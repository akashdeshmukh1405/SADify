import { Capacitor } from '@capacitor/core';
import {
  Activity,
  CheckCircle2,
  Loader2,
  RefreshCw,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useLibrary } from '../../context/LibraryContext';
import { MAX_AUTHORIZED_USERS } from '../../data/mockData';
import { getStorageStats } from '../../lib/database';
import { formatBytesToGB } from '../../lib/format';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';

interface SystemDiagnosticsModalProps {
  open: boolean;
  onClose: () => void;
}

type DiagnosticStatus = 'checking' | 'pass' | 'warn' | 'fail';

interface DiagnosticCheckItem {
  id: string;
  label: string;
  status: DiagnosticStatus;
  detail: string;
  latencyMs?: number;
}

async function probeEdgeFunction(
  fnName: 'get-stream-url' | 'get-upload-url' | 'manage-users',
  token: string
): Promise<{ ok: boolean; status: number; latencyMs: number }> {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();
  if (!supabaseUrl || !anonKey) {
    return { ok: false, status: 0, latencyMs: 0 };
  }

  const started = performance.now();
  try {
    const res = await fetch(`${supabaseUrl}/functions/v1/${fnName}`, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'health_probe' }),
    });
    const latencyMs = Math.round(performance.now() - started);
    // 200 or 400 validation error proves the Edge Function is deployed, reachable & passed auth
    const ok = res.status === 200 || res.status === 400;
    return { ok, status: res.status, latencyMs };
  } catch {
    return { ok: false, status: 0, latencyMs: Math.round(performance.now() - started) };
  }
}

export function SystemDiagnosticsModal({ open, onClose }: SystemDiagnosticsModalProps) {
  const { user, isAdmin } = useAuth();
  const { users, storageStats } = useLibrary();

  const [running, setRunning] = useState(false);
  const [checks, setChecks] = useState<DiagnosticCheckItem[]>([]);

  const runHealthCheck = useCallback(async () => {
    if (!isAdmin) return;
    setRunning(true);

    const results: DiagnosticCheckItem[] = [];

    // 1. Supabase Auth & RLS connection
    const authStart = performance.now();
    if (!isSupabaseConfigured) {
      results.push({
        id: 'auth',
        label: 'Supabase Auth & RLS',
        status: 'warn',
        detail: 'Offline Dev Mode (.env not configured)',
      });
    } else {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        const { data: profileRow, error: rlsErr } = await supabase
          .from('users')
          .select('id, role, is_active')
          .eq('id', user?.id ?? '')
          .maybeSingle();

        const latencyMs = Math.round(performance.now() - authStart);
        const passed = Boolean(session && profileRow && !rlsErr && profileRow.is_active);
        results.push({
          id: 'auth',
          label: 'Supabase Auth & RLS',
          status: passed ? 'pass' : 'fail',
          detail: passed
            ? `Session valid (${profileRow?.role})`
            : rlsErr?.message || 'Unable to verify active RLS session',
          latencyMs,
        });
      } catch (err) {
        results.push({
          id: 'auth',
          label: 'Supabase Auth & RLS',
          status: 'fail',
          detail: err instanceof Error ? err.message : 'Connection failed',
        });
      }
    }

    // 2. Approved user count (X / 15) & pending requests
    const approvedUsers = users.filter((u) => u.status === 'approved');
    const activeCount = approvedUsers.filter((u) => u.is_active).length;
    const pendingCount = users.filter((u) => u.status === 'pending').length;
    results.push({
      id: 'users',
      label: 'Approved Member Slots',
      status: approvedUsers.length <= MAX_AUTHORIZED_USERS ? 'pass' : 'fail',
      detail: `${activeCount} active / ${approvedUsers.length} of ${MAX_AUTHORIZED_USERS} approved (${pendingCount} pending)`,
    });

    // 3. Storage meter status
    let liveStats = storageStats;
    if (isSupabaseConfigured) {
      try {
        liveStats = await getStorageStats();
      } catch {
        // Use cached stats on transient error
      }
    }
    const pct =
      liveStats.quota_bytes > 0
        ? Math.round((liveStats.total_bytes / liveStats.quota_bytes) * 1000) / 10
        : 0;
    results.push({
      id: 'storage',
      label: 'Storage Meter & Quota',
      status: pct >= 100 ? 'fail' : pct >= 80 ? 'warn' : 'pass',
      detail: `${formatBytesToGB(liveStats.total_bytes)} / ${formatBytesToGB(liveStats.quota_bytes, 2)} (${pct}%) • ${liveStats.total_songs.toLocaleString()} songs`,
    });

    // 4. Edge Functions reachability
    if (!isSupabaseConfigured) {
      results.push({
        id: 'edge',
        label: 'Edge Functions Reachability',
        status: 'warn',
        detail: 'Skipped in local preview (Supabase .env not set)',
      });
    } else {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const token = session?.access_token ?? '';
      const [streamProbe, uploadProbe, usersProbe] = await Promise.all([
        probeEdgeFunction('get-stream-url', token),
        probeEdgeFunction('get-upload-url', token),
        probeEdgeFunction('manage-users', token),
      ]);

      const allOk = streamProbe.ok && uploadProbe.ok && usersProbe.ok;
      const maxLatency = Math.max(
        streamProbe.latencyMs,
        uploadProbe.latencyMs,
        usersProbe.latencyMs
      );
      results.push({
        id: 'edge',
        label: 'Edge Functions Reachability',
        status: allOk ? 'pass' : 'fail',
        detail: `get-stream-url:${streamProbe.status || 'ERR'} • get-upload-url:${uploadProbe.status || 'ERR'} • manage-users:${usersProbe.status || 'ERR'}`,
        latencyMs: maxLatency,
      });
    }

    // 5. Native Android SadifyAudio plugin registration
    const isNative = Capacitor.isNativePlatform();
    const hasNativeAudio = isNative && Capacitor.isPluginAvailable('SadifyAudio');
    results.push({
      id: 'audio-bridge',
      label: 'Audio Bridge Runtime',
      status: hasNativeAudio ? 'pass' : isNative ? 'fail' : 'warn',
      detail: hasNativeAudio
        ? 'Native Media3 Active (SadifyAudioPlugin)'
        : isNative
          ? 'SadifyAudio plugin not registered in MainActivity'
          : 'Web Fallback (HTML5 Audio preview)',
    });

    setChecks(results);
    setRunning(false);
  }, [isAdmin, user?.id, users, storageStats]);

  useEffect(() => {
    if (open) {
      void runHealthCheck();
    }
  }, [open, runHealthCheck]);

  if (!open || !isAdmin) {
    return null;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="System health diagnostics"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-4 backdrop-blur-sm sm:items-center"
    >
      <div className="w-full max-w-sm rounded-3xl border border-white/10 bg-bg-elevated p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-accent-primary/15 text-accent-primary">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-text-primary">System Health Check</h2>
              <p className="text-xs text-text-muted">Auth, RLS, Storage, Edge & Media3</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close diagnostics"
            className="flex h-11 w-11 items-center justify-center rounded-xl text-text-muted hover:bg-bg-surface hover:text-text-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-2.5">
          {running && checks.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-text-muted">
              <Loader2 className="h-4 w-4 animate-spin text-accent-primary" />
              Running diagnostics...
            </div>
          ) : (
            checks.map((item) => (
              <div
                key={item.id}
                className="flex items-start gap-3 rounded-2xl border border-white/5 bg-bg-primary p-3"
              >
                {item.status === 'pass' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-accent-primary" />
                ) : item.status === 'warn' ? (
                  <Activity className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                )}

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-text-primary">{item.label}</p>
                    {item.latencyMs !== undefined && item.latencyMs > 0 && (
                      <span className="text-[10px] tabular-nums text-text-muted">
                        {item.latencyMs}ms
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 break-words text-[11px] text-text-muted">{item.detail}</p>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={running}
            onClick={() => void runHealthCheck()}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-2xl border border-white/10 bg-bg-primary text-xs font-semibold text-text-primary hover:bg-bg-surface disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${running ? 'animate-spin' : ''}`} />
            Re-run
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-2xl bg-accent-primary text-xs font-semibold text-bg-primary"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
