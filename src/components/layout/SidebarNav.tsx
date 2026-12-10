import { Disc3, Download, Heart, Home, ListMusic, Search, Shield, Upload, User, AudioLines } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useNavigation } from '../../context/NavigationContext';
import type { ScreenName } from '../../types';

const library = [
  { screen: 'HomeDashboard', name: 'Home', icon: Home },
  { screen: 'SearchScreen', name: 'Search', icon: Search },
  { screen: 'AllSongsScreen', name: 'All Songs', icon: Disc3 },
  { screen: 'FavoritesScreen', name: 'Favorites', icon: Heart },
  { screen: 'PlaylistsScreen', name: 'Playlists', icon: ListMusic },
  { screen: 'DownloadsScreen', name: 'Downloads', icon: Download },
  { screen: 'ProfileScreen', name: 'Profile', icon: User },
] as const;

const administration = [
  { screen: 'AdminDashboard', name: 'Admin', icon: Shield },
  { screen: 'UploadSongsScreen', name: 'Upload Songs', icon: Upload },
] as const;

export function SadifyBrand() {
  return <span className="inline-flex items-center gap-2.5"><span className="brand-mark"><AudioLines size={21} aria-hidden /></span><span className="sadify-wordmark">SADify</span></span>;
}

export function SidebarNav() {
  const { user, isAdmin, isOfflineSession } = useAuth();
  const { currentScreen, navigate } = useNavigation();
  const open = (screen: ScreenName) => navigate(screen, screen === 'AllSongsScreen' || screen === 'SearchScreen' ? { genre: null, language: null } : undefined);
  const renderItems = (items: typeof library | typeof administration) => items.map(({ screen, name, icon: Icon }) => (
    <button key={screen} type="button" className="nav-link" aria-current={currentScreen === screen ? 'page' : undefined} onClick={() => open(screen)}>
      <Icon aria-hidden /> <span className="truncate">{name}</span>
    </button>
  ));

  return (
    <aside aria-label="Desktop navigation" className="hidden shrink-0 flex-col border-r border-white/10 bg-[var(--bg-sidebar)] pt-safe lg:flex lg:w-[218px] xl:w-[244px]">
      <button type="button" className="self-start px-5 pb-7 pt-6 text-left" aria-label="SADify home" onClick={() => open('HomeDashboard')}><SadifyBrand /></button>
      <nav className="flex-1 space-y-1 overflow-y-auto px-3" aria-label="Library">
        {renderItems(library)}
        {isAdmin && !isOfflineSession && <div className="mt-5 space-y-1 border-t border-white/10 pt-3">{renderItems(administration)}</div>}
      </nav>
      {user && <button type="button" className="m-3 flex items-center gap-3 rounded-xl border border-white/10 px-3 py-2 text-left hover:bg-bg-surface" onClick={() => open('ProfileScreen')} aria-label="Account settings">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent-primary/15 font-bold text-accent-primary">{(user.display_name || 'S').slice(0, 1).toUpperCase()}</span>
        <span className="truncate text-sm font-semibold">{user.display_name}</span>
      </button>}
    </aside>
  );
}
