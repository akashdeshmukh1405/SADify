import {
  Disc3,
  Download,
  Heart,
  Home,
  ListMusic,
  Search,
  Shield,
  Upload,
  User,
} from 'lucide-react';
import type { ComponentType } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useNavigation } from '../../context/NavigationContext';
import type { ScreenName } from '../../types';

interface SidebarItem {
  id: string;
  target: ScreenName;
  activeScreens: ScreenName[];
  label: string;
  icon: ComponentType<{ className?: string }>;
}

const MAIN_ITEMS: SidebarItem[] = [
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
    id: 'all-songs',
    target: 'AllSongsScreen',
    activeScreens: ['AllSongsScreen'],
    label: 'All Songs',
    icon: Disc3,
  },
  {
    id: 'favorites',
    target: 'FavoritesScreen',
    activeScreens: ['FavoritesScreen'],
    label: 'Favorites',
    icon: Heart,
  },
  {
    id: 'playlists',
    target: 'PlaylistsScreen',
    activeScreens: ['PlaylistsScreen'],
    label: 'Playlists',
    icon: ListMusic,
  },
  {
    id: 'downloads',
    target: 'DownloadsScreen',
    activeScreens: ['DownloadsScreen'],
    label: 'Downloads',
    icon: Download,
  },
  {
    id: 'profile',
    target: 'ProfileScreen',
    activeScreens: ['ProfileScreen'],
    label: 'Profile',
    icon: User,
  },
];

const ADMIN_ITEMS: SidebarItem[] = [
  {
    id: 'admin',
    target: 'AdminDashboard',
    activeScreens: ['AdminDashboard'],
    label: 'Admin',
    icon: Shield,
  },
  {
    id: 'upload',
    target: 'UploadSongsScreen',
    activeScreens: ['UploadSongsScreen'],
    label: 'Upload Songs',
    icon: Upload,
  },
];

export function SidebarNav() {
  const { user, isAdmin } = useAuth();
  const { currentScreen, navigate } = useNavigation();

  return (
    <aside
      aria-label="Desktop and tablet navigation"
      className="hidden md:flex md:w-60 md:shrink-0 md:flex-col border-r border-white/5 bg-[#0E1117] pt-safe"
    >
      {/* SADify Brand Logo */}
      <div className="flex items-center gap-3 border-b border-white/5 px-5 py-5">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-accent-primary/30 bg-[#141821]">
          <svg viewBox="0 0 64 64" className="h-6 w-6" fill="none" aria-hidden="true">
            <rect x="10" y="26" width="5" height="12" rx="2.5" fill="#6366F1" />
            <rect x="19" y="18" width="5" height="28" rx="2.5" fill="#10B981" />
            <rect x="28" y="11" width="5" height="42" rx="2.5" fill="#10B981" />
            <rect x="37" y="16" width="5" height="32" rx="2.5" fill="#34D399" />
            <rect x="46" y="24" width="5" height="16" rx="2.5" fill="#6366F1" />
          </svg>
        </div>
        <div className="min-w-0">
          <p className="truncate text-base font-bold tracking-tight text-text-primary">SADify</p>
          <p className="truncate text-[10px] font-medium text-text-muted">Private Music Vault</p>
        </div>
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-text-muted/70">
          Discover & Library
        </p>
        {MAIN_ITEMS.map(({ id, target, activeScreens, label, icon: Icon }) => {
          const active = activeScreens.includes(currentScreen);
          return (
            <button
              key={id}
              type="button"
              onClick={() => navigate(target)}
              className={`flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors ${
                active
                  ? 'bg-accent-primary/15 text-accent-primary'
                  : 'text-text-muted hover:bg-bg-surface/70 hover:text-text-primary'
              }`}
            >
              <Icon className={`h-4 w-4 shrink-0 ${active ? 'stroke-[2.25]' : 'stroke-[1.75]'}`} />
              <span className="truncate">{label}</span>
            </button>
          );
        })}

        {isAdmin && (
          <div className="pt-4">
            <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-text-muted/70">
              Admin Controls
            </p>
            <div className="space-y-1">
              {ADMIN_ITEMS.map(({ id, target, activeScreens, label, icon: Icon }) => {
                const active = activeScreens.includes(currentScreen);
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => navigate(target)}
                    className={`flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors ${
                      active
                        ? 'bg-accent-secondary/20 text-accent-secondary'
                        : 'text-text-muted hover:bg-bg-surface/70 hover:text-text-primary'
                    }`}
                  >
                    <Icon
                      className={`h-4 w-4 shrink-0 ${active ? 'stroke-[2.25]' : 'stroke-[1.75]'}`}
                    />
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </nav>

      {/* Signed-in User Summary */}
      {user && (
        <div className="border-t border-white/5 p-3">
          <button
            type="button"
            onClick={() => navigate('ProfileScreen')}
            className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl bg-bg-elevated/80 px-3 py-2 text-left transition-colors hover:bg-bg-surface"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-primary/15 text-xs font-bold text-accent-primary">
              {(user.display_name || user.email || 'U').slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-text-primary">
                {user.display_name}
              </p>
              <p className="truncate text-[10px] text-text-muted">
                {isAdmin ? 'Admin Account' : 'Member'}
              </p>
            </div>
          </button>
        </div>
      )}
    </aside>
  );
}
