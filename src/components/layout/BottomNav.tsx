import { Home, Library, Search, Shield, User } from 'lucide-react';
import type { ComponentType } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useNavigation } from '../../context/NavigationContext';
import type { ScreenName } from '../../types';

interface NavTab {
  id: 'home' | 'search' | 'library' | 'profile' | 'admin';
  target: ScreenName;
  activeScreens: ScreenName[];
  label: string;
  icon: ComponentType<{ className?: string }>;
}

const BASE_TABS: NavTab[] = [
  {
    id: 'home',
    target: 'HomeDashboard',
    activeScreens: ['HomeDashboard'],
    label: 'Home',
    icon: Home,
  },
  {
    id: 'search',
    target: 'SearchScreen',
    activeScreens: ['SearchScreen'],
    label: 'Search',
    icon: Search,
  },
  {
    id: 'library',
    target: 'AllSongsScreen',
    activeScreens: ['AllSongsScreen', 'FavoritesScreen', 'PlaylistsScreen', 'DownloadsScreen'],
    label: 'Library',
    icon: Library,
  },
  {
    id: 'profile',
    target: 'ProfileScreen',
    activeScreens: ['ProfileScreen'],
    label: 'Profile',
    icon: User,
  },
];

const ADMIN_TAB: NavTab = {
  id: 'admin',
  target: 'AdminDashboard',
  activeScreens: ['AdminDashboard', 'UploadSongsScreen'],
  label: 'Admin',
  icon: Shield,
};

export function BottomNav() {
  const { isAdmin } = useAuth();
  const { currentScreen, navigate } = useNavigation();

  const tabs = isAdmin ? [...BASE_TABS, ADMIN_TAB] : BASE_TABS;

  return (
    <nav
      aria-label="Primary navigation"
      className="shrink-0 border-t border-white/10 bg-[#141821]/95 px-2 pb-safe pt-1 backdrop-blur-md md:hidden"
    >
      <div
        className={`grid gap-1 pb-1 ${isAdmin ? 'grid-cols-5' : 'grid-cols-4'}`}
      >
        {tabs.map(({ id, target, activeScreens, label, icon: Icon }) => {
          const isActive = activeScreens.includes(currentScreen);
          return (
            <button
              key={id}
              type="button"
              onClick={() => navigate(target)}
              className={`flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[11px] font-medium transition-colors ${
                isActive
                  ? 'text-accent-primary'
                  : 'text-text-muted hover:bg-bg-surface/60 hover:text-text-primary'
              }`}
            >
              <Icon className={`h-5 w-5 ${isActive ? 'stroke-[2.25]' : 'stroke-[1.75]'}`} />
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
