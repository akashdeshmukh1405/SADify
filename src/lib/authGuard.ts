type RevalidateHandler = () => Promise<void>;

let revalidateHandler: RevalidateHandler | null = null;
let lastCheckedAt = 0;

export function registerSessionRevalidateHandler(handler: RevalidateHandler | null): void {
  revalidateHandler = handler;
}

export function requestSessionRevalidation(force = false): void {
  if (!revalidateHandler) return;
  const now = Date.now();
  if (!force && now - lastCheckedAt < 3000) return;
  lastCheckedAt = now;
  void revalidateHandler();
}

export function isAuthOrRlsFailure(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; code?: string; message?: string };
  if (e.status === 401 || e.status === 403) return true;
  if (e.code === '42501' || e.code === 'PGRST301') return true;
  const msg = (e.message ?? '').toLowerCase();
  return (
    msg.includes('unauthorized') ||
    msg.includes('forbidden') ||
    msg.includes('jwt') ||
    msg.includes('permission denied') ||
    msg.includes('row-level security')
  );
}
