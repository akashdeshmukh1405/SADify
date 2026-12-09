import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { UserRound } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useNavigation } from '../../context/NavigationContext';
import { NetworkStatusBanner } from '../common/NetworkStatusBanner';
import { BottomNav } from './BottomNav';
import { MiniPlayer } from './MiniPlayer';
import { SadifyBrand, SidebarNav } from './SidebarNav';

export function AppShell({ children, hideChrome = false }: { children: ReactNode; hideChrome?: boolean }) {
  const { user } = useAuth();
  const { currentScreen, goBack, history, navigate } = useNavigation();
  const scrollArea = useRef<HTMLElement>(null);
  useEffect(() => { if (scrollArea.current) scrollArea.current.scrollTop = 0; }, [currentScreen]);
  const canGoBack = history.length > 1;
  useEffect(() => {
    if (hideChrome || currentScreen !== 'SearchScreen' || !canGoBack || Capacitor.getPlatform() !== 'android') return;
    const listener = App.addListener('backButton', goBack);
    return () => { void listener.then((handle) => handle.remove()).catch(() => undefined); };
  }, [canGoBack, currentScreen, goBack, hideChrome]);

  if (hideChrome) {
    return (
      <div className="sadify-shell flex h-[100dvh] w-full flex-col overflow-hidden pt-safe pb-safe text-text-primary">
        <NetworkStatusBanner />
        <main className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">{children}</main>
      </div>
    );
  }

  return (
    <div className="sadify-shell flex h-[100dvh] w-full flex-col overflow-hidden text-text-primary">
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <SidebarNav />
        <div className="flex min-w-0 flex-1 flex-col pt-safe">
          <header className="mobile-masthead flex shrink-0 items-center justify-between gap-3 px-4 py-2 lg:hidden">
            <button type="button" aria-label="SADify home" onClick={() => navigate('HomeDashboard')}><SadifyBrand /></button>
            <button type="button" aria-label="Profile" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-bg-surface text-sm font-bold text-accent-primary"
              onClick={() => navigate('ProfileScreen')}>
              {user?.display_name ? user.display_name.slice(0, 1).toUpperCase() : <UserRound size={18} aria-hidden />}
            </button>
          </header>
          <main ref={scrollArea} aria-label="SADify content" className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain">
            <NetworkStatusBanner />
            <div className="sadify-content mx-auto w-full">{children}</div>
          </main>
        </div>
      </div>
      <footer className="shrink-0 lg:pb-safe">
        <MiniPlayer />
        <BottomNav />
      </footer>
    </div>
  );
}
