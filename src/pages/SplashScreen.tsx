import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useNavigation } from '../context/NavigationContext';

export function SplashScreen() {
  const { user, initializing } = useAuth();
  const { replace } = useNavigation();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const enterTimer = window.setTimeout(() => setVisible(true), 40);
    return () => window.clearTimeout(enterTimer);
  }, []);

  useEffect(() => {
    if (initializing) return;

    const navTimer = window.setTimeout(() => {
      replace(user ? 'HomeDashboard' : 'LoginScreen');
    }, 1100);

    return () => window.clearTimeout(navTimer);
  }, [user, initializing, replace]);

  return (
    <div className="flex h-full flex-col items-center justify-between bg-[#0B0D12] px-6 py-12 pb-safe">
      <div />

      <div
        className={`flex flex-col items-center text-center transition-all duration-700 ${
          visible ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0'
        }`}
      >
        <div className="mb-6 flex h-24 w-24 items-center justify-center rounded-3xl border border-accent-primary/25 bg-gradient-to-br from-[#141821] to-[#1E2433] shadow-glow">
          <svg
            viewBox="0 0 64 64"
            className="h-12 w-12"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            <rect x="10" y="26" width="5" height="12" rx="2.5" fill="#6366F1" />
            <rect x="19" y="18" width="5" height="28" rx="2.5" fill="#10B981" />
            <rect x="28" y="11" width="5" height="42" rx="2.5" fill="#10B981" />
            <rect x="37" y="16" width="5" height="32" rx="2.5" fill="#34D399" />
            <rect x="46" y="24" width="5" height="16" rx="2.5" fill="#6366F1" />
          </svg>
        </div>

        <h1 className="text-4xl font-bold tracking-tight text-text-primary">SADify</h1>
        <p className="mt-2 text-sm text-text-muted">Your Music. Your People. Your Vibe.</p>
      </div>

      <button
        type="button"
        disabled={initializing}
        onClick={() => replace(user ? 'HomeDashboard' : 'LoginScreen')}
        className="min-h-[44px] rounded-xl px-4 text-xs font-medium text-text-muted transition-colors hover:text-text-primary disabled:opacity-50"
      >
        {initializing ? 'Checking session...' : 'Tap to continue'}
      </button>
    </div>
  );
}
