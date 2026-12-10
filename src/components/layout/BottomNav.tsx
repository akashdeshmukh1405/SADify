import { Download, Home, Library, Search } from 'lucide-react';
import { useNavigation } from '../../context/NavigationContext';
import type { ScreenName } from '../../types';

const tabs: { screen: ScreenName; routes: ScreenName[]; label: string; icon: typeof Home }[] = [
  { screen: 'HomeDashboard', routes: ['HomeDashboard'], label: 'Home', icon: Home },
  { screen: 'SearchScreen', routes: ['SearchScreen'], label: 'Search', icon: Search },
  { screen: 'AllSongsScreen', routes: ['AllSongsScreen', 'FavoritesScreen', 'PlaylistsScreen'], label: 'Library', icon: Library },
  { screen: 'DownloadsScreen', routes: ['DownloadsScreen'], label: 'Downloads', icon: Download },
];

export function BottomNav() {
  const { currentScreen, navigate } = useNavigation();
  return (
    <nav aria-label="Primary navigation" className="grid shrink-0 grid-cols-4 border-t border-white/10 bg-[var(--bg-chrome)] px-1 pb-safe lg:hidden">
      {tabs.map(({ screen, routes, label, icon: Icon }) => (
        <button key={screen} type="button" className="mobile-tab" aria-current={routes.includes(currentScreen) ? 'page' : undefined}
          onClick={() => navigate(screen, { genre: null, language: null })}>
          <Icon size={20} aria-hidden /><span>{label}</span>
        </button>
      ))}
    </nav>
  );
}
