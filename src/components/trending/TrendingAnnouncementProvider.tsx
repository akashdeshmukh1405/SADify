import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Flame, Heart, ListMusic, Play, Sparkles, X } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useAuth } from '../../context/AuthContext';
import { useLibrary } from '../../context/LibraryContext';
import { useNavigation } from '../../context/NavigationContext';
import { usePlayer } from '../../context/PlayerContext';
import {
  buildTrendingFingerprint,
  CANONICAL_TRENDING_PLAYLIST_ID,
  fetchActiveTrending,
  formatRemainingTrendingWindow,
  markTrendingPopupDismissed,
  recordTrendingImpressions,
  shouldShowTrendingPopup,
  type ActiveTrendingItem,
} from '../../lib/trending';
import type { Song } from '../../types';
import { ArtworkTile } from '../common/ArtworkTile';
import { DownloadButton } from '../songs/DownloadButton';
import { useAppUpdateDialogOpen } from '../updates/AppUpdateProvider';

export interface TrendingContextValue {
  activeItems: ActiveTrendingItem[];
  trendingSongs: Song[];
  trendingPlaylistId: string;
  loading: boolean;
  refreshTrending: () => Promise<void>;
  openTrendingPreview: (previewItems: ActiveTrendingItem[]) => void;
}

const TrendingContext = createContext<TrendingContextValue | null>(null);

export function TrendingProvider({ children }: { children: ReactNode }) {
  const { user, isOfflineSession } = useAuth();
  const { songs } = useLibrary();
  const { currentScreen, navigate } = useNavigation();
  const { playSong, isFavorite, toggleFavorite, isFullPlayerOpen } = usePlayer();
  const isUpdateDialogOpen = useAppUpdateDialogOpen();

  const userId = user?.id ?? null;
  const eligibleOnline = Boolean(
    user &&
      user.status === 'approved' &&
      user.is_active &&
      !user.must_change_password &&
      !isOfflineSession
  );

  const [activeItems, setActiveItems] = useState<ActiveTrendingItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [popupItems, setPopupItems] = useState<ActiveTrendingItem[] | null>(null);
  const [isPreview, setIsPreview] = useState(false);

  const ownerRef = useRef<string | null>(userId);
  ownerRef.current = userId;
  const lastFetchRef = useRef(0);
  const fetchingRef = useRef(false);
  const impressionSentForRef = useRef<string>('');
  const dialogRef = useRef<HTMLDialogElement>(null);

  const songMap = useMemo(() => new Map(songs.map((s) => [s.id, s])), [songs]);

  const trendingSongs = useMemo(
    () =>
      activeItems.flatMap((item) => {
        const song = songMap.get(item.song_id);
        return song ? [song] : [];
      }),
    [activeItems, songMap]
  );

  const trendingPlaylistId =
    activeItems[0]?.trending_playlist_id || CANONICAL_TRENDING_PLAYLIST_ID;

  const loadTrending = useCallback(
    async (force = false) => {
      if (!eligibleOnline || !userId || fetchingRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (!force && Date.now() - lastFetchRef.current < 90_000) return;

      lastFetchRef.current = Date.now();
      fetchingRef.current = true;
      const targetUser = userId;
      setLoading(true);
      try {
        const items = await fetchActiveTrending();
        if (ownerRef.current !== targetUser) return;
        setActiveItems(items);

        const check = shouldShowTrendingPopup(items, targetUser);
        if (check.shouldShow) {
          setIsPreview(false);
          setPopupItems(items);
        }
      } catch {
        // Silent failure: trending popup must never disrupt core listening
      } finally {
        fetchingRef.current = false;
        if (ownerRef.current === targetUser) setLoading(false);
      }
    },
    [eligibleOnline, userId]
  );

  useEffect(() => {
    lastFetchRef.current = 0;
    impressionSentForRef.current = '';
    setActiveItems([]);
    setPopupItems(null);
    setIsPreview(false);
  }, [userId]);

  useEffect(() => {
    if (!eligibleOnline) return;
    void loadTrending(true);

    const onOnline = () => void loadTrending(true);
    window.addEventListener('online', onOnline);
    const appListener = Capacitor.isNativePlatform()
      ? App.addListener('appStateChange', ({ isActive }) => {
          if (isActive) void loadTrending(false);
        })
      : null;

    return () => {
      window.removeEventListener('online', onOnline);
      void appListener?.then((h) => h.remove()).catch(() => undefined);
    };
  }, [eligibleOnline, loadTrending]);

  const resolvedPopupEntries = useMemo(() => {
    if (!popupItems) return [];
    return popupItems.flatMap((item) => {
      const song = songMap.get(item.song_id);
      return song ? [{ item, song }] : [];
    });
  }, [popupItems, songMap]);

  const canPresentDialog = Boolean(
    popupItems &&
      resolvedPopupEntries.length > 0 &&
      (isPreview ||
        (eligibleOnline &&
          !isUpdateDialogOpen &&
          !isFullPlayerOpen &&
          currentScreen !== 'LoginScreen' &&
          currentScreen !== 'SplashScreen'))
  );

  // Sync <dialog> visibility cleanly without colliding with AppUpdateProvider
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (canPresentDialog) {
      if (!dlg.open) dlg.showModal();
      if (!isPreview && popupItems) {
        const fp = buildTrendingFingerprint(popupItems);
        if (fp && impressionSentForRef.current !== fp) {
          impressionSentForRef.current = fp;
          void recordTrendingImpressions(
            popupItems.map((entry) => entry.trending_id),
            fp
          );
        }
      }
    } else if (dlg.open) {
      dlg.close();
    }
  }, [canPresentDialog, isPreview, popupItems]);

  const dismissPopup = useCallback(() => {
    if (!isPreview && popupItems && userId) {
      markTrendingPopupDismissed(popupItems, userId);
    }
    setPopupItems(null);
    setIsPreview(false);
  }, [isPreview, popupItems, userId]);

  const handlePlayAll = () => {
    const queue = resolvedPopupEntries.map((entry) => entry.song);
    if (queue[0]) {
      void playSong(queue[0], queue);
    }
    dismissPopup();
  };

  const handleViewPlaylist = () => {
    dismissPopup();
    navigate('PlaylistsScreen', { playlistId: trendingPlaylistId });
  };

  const openTrendingPreview = useCallback((previewItems: ActiveTrendingItem[]) => {
    if (!previewItems.length) return;
    setIsPreview(true);
    setPopupItems(previewItems);
  }, []);

  const primaryAnnouncement =
    resolvedPopupEntries.find((entry) => entry.item.announcement_message.trim())?.item
      .announcement_message ?? '';

  const popupTitle =
    resolvedPopupEntries.length === 1
      ? '1 New Trending Song'
      : `${resolvedPopupEntries.length} Trending Songs`;

  const value = useMemo<TrendingContextValue>(
    () => ({
      activeItems,
      trendingSongs,
      trendingPlaylistId,
      loading,
      refreshTrending: () => loadTrending(true),
      openTrendingPreview,
    }),
    [activeItems, loadTrending, loading, openTrendingPreview, trendingPlaylistId, trendingSongs]
  );

  return (
    <TrendingContext.Provider value={value}>
      {children}
      {canPresentDialog && (
        <dialog
          ref={dialogRef}
          aria-labelledby="sadify-trending-popup-title"
          onCancel={(event) => {
            event.preventDefault();
            dismissPopup();
          }}
          className="m-auto flex max-h-[86dvh] w-[min(94vw,500px)] flex-col overflow-hidden rounded-3xl border border-accent-primary/35 bg-bg-elevated p-0 text-text-primary shadow-2xl backdrop:bg-black/80"
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-3 border-b border-white/10 bg-bg-primary/80 px-5 py-4">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-accent-primary/15 text-accent-primary">
                <Flame className="h-5 w-5" aria-hidden />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-accent-primary/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-accent-primary">
                    <Sparkles className="h-3 w-3" aria-hidden />
                    {isPreview ? 'Admin Preview' : 'SADify Trending'}
                  </span>
                </div>
                <h2
                  id="sadify-trending-popup-title"
                  className="mt-0.5 truncate text-lg font-extrabold text-text-primary"
                >
                  {popupTitle}
                </h2>
              </div>
            </div>
            <button
              type="button"
              onClick={dismissPopup}
              aria-label="Close trending popup"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-bg-elevated text-text-muted hover:text-text-primary"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>

          {primaryAnnouncement && (
            <p className="border-b border-white/10 bg-accent-primary/10 px-5 py-2.5 text-xs font-medium text-text-primary">
              {primaryAnnouncement}
            </p>
          )}

          {/* Scrollable Song List */}
          <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-3">
            {resolvedPopupEntries.map(({ item, song }) => {
              const liked = isFavorite(song.id);
              const queue = resolvedPopupEntries.map((entry) => entry.song);
              return (
                <li
                  key={item.trending_id}
                  className="flex items-center gap-2.5 rounded-2xl border border-white/10 bg-bg-primary p-2.5"
                >
                  <ArtworkTile song={song} size="md" className="shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-text-primary">{song.title}</p>
                    <p className="truncate text-xs text-text-muted">{song.artist}</p>
                    <p className="mt-0.5 text-[10px] font-semibold text-accent-primary">
                      {formatRemainingTrendingWindow(item.expires_at, item.server_now)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void playSong(song, queue)}
                      aria-label={`Play ${song.title}`}
                      className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-primary text-[var(--accent-ink)] hover:opacity-90"
                    >
                      <Play className="ml-0.5 h-4 w-4" fill="currentColor" aria-hidden />
                    </button>
                    <DownloadButton song={song} size="md" />
                    <button
                      type="button"
                      onClick={() => toggleFavorite(song.id)}
                      aria-label={liked ? `Remove ${song.title} from favorites` : `Add ${song.title} to favorites`}
                      aria-pressed={liked}
                      className={`flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 transition-colors ${
                        liked
                          ? 'bg-accent-primary/15 text-accent-primary'
                          : 'bg-bg-elevated text-text-muted hover:text-text-primary'
                      }`}
                    >
                      <Heart className="h-4 w-4" fill={liked ? 'currentColor' : 'none'} aria-hidden />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>

          {/* Footer Actions */}
          <div className="flex flex-wrap items-center gap-2 border-t border-white/10 bg-bg-primary/80 px-4 py-3.5">
            <button
              type="button"
              onClick={handlePlayAll}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-2xl bg-accent-primary px-4 text-xs font-bold text-[var(--accent-ink)] hover:opacity-90"
            >
              <Play className="h-4 w-4" fill="currentColor" aria-hidden />
              Play All Trending
            </button>
            <button
              type="button"
              onClick={handleViewPlaylist}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-2xl border border-accent-primary/35 bg-accent-primary/10 px-3.5 text-xs font-semibold text-accent-primary hover:bg-accent-primary/20"
            >
              <ListMusic className="h-4 w-4" aria-hidden />
              View Playlist
            </button>
            <button
              type="button"
              onClick={dismissPopup}
              className="min-h-11 rounded-2xl border border-white/15 bg-bg-elevated px-3.5 text-xs font-semibold text-text-muted hover:text-text-primary"
            >
              Maybe Later
            </button>
          </div>
        </dialog>
      )}
    </TrendingContext.Provider>
  );
}

const FALLBACK_TRENDING: TrendingContextValue = {
  activeItems: [],
  trendingSongs: [],
  trendingPlaylistId: CANONICAL_TRENDING_PLAYLIST_ID,
  loading: false,
  refreshTrending: async () => {},
  openTrendingPreview: () => {},
};

export function useTrending() {
  return useContext(TrendingContext) ?? FALLBACK_TRENDING;
}
