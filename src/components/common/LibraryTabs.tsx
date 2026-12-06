import { Disc3, Download, Heart, ListMusic } from 'lucide-react';
import type { ComponentType } from 'react';
import { useNavigation } from '../../context/NavigationContext';
import type { ScreenName } from '../../types';

interface LibraryTabItem {
  screen: ScreenName;
  label: string;
  icon: ComponentType<{ className?: string }>;
}

const LIBRARY_TABS: LibraryTabItem[] = [
  { screen: 'AllSongsScreen', label: 'All Songs', icon: Disc3 },
  { screen: 'FavoritesScreen', label: 'Favorites', icon: Heart },
  { screen: 'PlaylistsScreen', label: 'Playlists', icon: ListMusic },
  { screen: 'DownloadsScreen', label: 'Downloads', icon: Download },
];

export function LibraryTabs() {
  const { currentScreen, navigate } = useNavigation();

  return (
    <div className="grid grid-cols-4 gap-1 rounded-2xl border border-white/5 bg-bg-elevated p-1 sm:max-w-lg">
      {LIBRARY_TABS.map(({ screen, label, icon: Icon }) => {
        const active = currentScreen === screen;
        return (
          <button
            key={screen}
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={() => navigate(screen, screen === 'AllSongsScreen' ? { language: null, genre: null } : undefined)}
            className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-1 text-[11px] sm:px-2 sm:text-xs font-semibold transition-colors ${
              active
                ? 'bg-accent-primary text-bg-primary shadow-sm'
                : 'text-text-muted hover:bg-bg-surface hover:text-text-primary'
            }`}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
