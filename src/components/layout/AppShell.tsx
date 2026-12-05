import type { ReactNode } from 'react';
import { NetworkStatusBanner } from '../common/NetworkStatusBanner';
import { BottomNav } from './BottomNav';
import { MiniPlayer } from './MiniPlayer';
import { SidebarNav } from './SidebarNav';

interface AppShellProps {
  children: ReactNode;
  hideChrome?: boolean;
}

export function AppShell({ children, hideChrome = false }: AppShellProps) {
  if (hideChrome) {
    return (
      <div className="flex h-[100dvh] w-full flex-col overflow-hidden overflow-x-hidden bg-bg-primary pt-safe pb-safe text-text-primary">
        <NetworkStatusBanner />
        <main className="flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
          {children}
        </main>
      </div>
    );
  }

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden overflow-x-hidden bg-bg-primary text-text-primary">
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <SidebarNav />
        <main className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain pt-safe md:pt-0">
          <NetworkStatusBanner />
          <div className="mx-auto w-full max-w-6xl">{children}</div>
        </main>
      </div>

      <div className="shrink-0">
        <MiniPlayer />
        <BottomNav />
      </div>
    </div>
  );
}
