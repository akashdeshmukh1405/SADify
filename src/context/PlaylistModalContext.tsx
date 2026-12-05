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
import type { Song } from '../types';

export interface PlaylistToast {
  id: number;
  text: string;
  isOffline?: boolean;
}

interface PlaylistModalContextValue {
  targetSong: Song | null;
  toast: PlaylistToast | null;
  openAddToPlaylist: (song: Song) => void;
  closeAddToPlaylist: () => void;
  showPlaylistToast: (text: string, isOffline?: boolean) => void;
  dismissPlaylistToast: () => void;
}

const PlaylistModalContext = createContext<PlaylistModalContextValue | null>(null);

export function PlaylistModalProvider({ children }: { children: ReactNode }) {
  const [targetSong, setTargetSong] = useState<Song | null>(null);
  const [toast, setToast] = useState<PlaylistToast | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const openAddToPlaylist = useCallback((song: Song) => {
    setTargetSong(song);
  }, []);

  const closeAddToPlaylist = useCallback(() => {
    setTargetSong(null);
  }, []);

  const dismissPlaylistToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const showPlaylistToast = useCallback((text: string, isOffline = false) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ id: Date.now(), text, isOffline });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3800);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const value = useMemo<PlaylistModalContextValue>(
    () => ({
      targetSong,
      toast,
      openAddToPlaylist,
      closeAddToPlaylist,
      showPlaylistToast,
      dismissPlaylistToast,
    }),
    [targetSong, toast, openAddToPlaylist, closeAddToPlaylist, showPlaylistToast, dismissPlaylistToast]
  );

  return (
    <PlaylistModalContext.Provider value={value}>{children}</PlaylistModalContext.Provider>
  );
}

export function usePlaylistModal(): PlaylistModalContextValue {
  const ctx = useContext(PlaylistModalContext);
  if (!ctx) {
    throw new Error('usePlaylistModal must be used within a PlaylistModalProvider');
  }
  return ctx;
}
