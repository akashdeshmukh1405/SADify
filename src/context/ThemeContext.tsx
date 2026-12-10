import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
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
import { useAuth } from './AuthContext';
import {
  applyThemeToDocument,
  fetchRemoteThemeState,
  loadCachedThemeState,
  resolveEffectiveTheme,
  saveCachedThemeState,
  saveRemoteGlobalTheme,
  saveRemoteUserTheme,
  type PersistedThemeState,
  type ThemeId,
  type ThemeMode,
} from '../lib/themes';

export interface ThemeContextValue {
  globalTheme: ThemeId;
  userMode: ThemeMode;
  userTheme: ThemeId;
  activeTheme: ThemeId;
  previewingTheme: ThemeId | null;
  displayedTheme: ThemeId;
  syncing: boolean;
  setPreviewTheme: (theme: ThemeId | null) => void;
  selectUserTheme: (theme: ThemeId) => Promise<void>;
  followGlobalTheme: () => Promise<void>;
  restoreOriginalTheme: () => Promise<void>;
  setGlobalDefaultTheme: (theme: ThemeId) => Promise<void>;
  refreshThemeState: () => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { user, isAdmin, isOfflineSession } = useAuth();
  const userId = user?.id ?? null;
  const eligibleOnline = Boolean(
    user &&
      user.status === 'approved' &&
      user.is_active &&
      !user.must_change_password &&
      !isOfflineSession
  );

  const [state, setState] = useState<PersistedThemeState>(() => loadCachedThemeState(userId));
  const [previewingTheme, setPreviewingTheme] = useState<ThemeId | null>(null);
  const [syncing, setSyncing] = useState(false);
  const ownerRef = useRef<string | null>(userId);
  ownerRef.current = userId;

  const activeTheme = resolveEffectiveTheme(state);
  const displayedTheme = previewingTheme ?? activeTheme;

  // Apply CSS custom properties whenever displayedTheme changes
  useEffect(() => {
    applyThemeToDocument(displayedTheme);
  }, [displayedTheme]);

  // Restore local user-isolated cache on login / logout / account switch
  useEffect(() => {
    setPreviewingTheme(null);
    const cached = loadCachedThemeState(userId);
    setState(cached);
    applyThemeToDocument(resolveEffectiveTheme(cached));
  }, [userId]);

  const refreshThemeState = useCallback(async () => {
    if (!eligibleOnline || !userId || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      return;
    }
    const targetOwner = userId;
    setSyncing(true);
    try {
      const remote = await fetchRemoteThemeState();
      if (!remote || ownerRef.current !== targetOwner) return;
      setState(remote);
      saveCachedThemeState(remote, targetOwner);
    } finally {
      if (ownerRef.current === targetOwner) setSyncing(false);
    }
  }, [eligibleOnline, userId]);

  useEffect(() => {
    if (!eligibleOnline) return;
    void refreshThemeState();

    const onOnline = () => void refreshThemeState();
    window.addEventListener('online', onOnline);
    const appListener = Capacitor.isNativePlatform()
      ? App.addListener('appStateChange', ({ isActive }) => {
          if (isActive) void refreshThemeState();
        })
      : null;

    return () => {
      window.removeEventListener('online', onOnline);
      void appListener?.then((h) => h.remove()).catch(() => undefined);
    };
  }, [eligibleOnline, refreshThemeState]);

  const updateUserPref = useCallback(
    async (mode: ThemeMode, theme: ThemeId) => {
      setPreviewingTheme(null);
      const next: PersistedThemeState = {
        ...state,
        userMode: mode,
        userTheme: theme,
        updatedAt: new Date().toISOString(),
      };
      setState(next);
      saveCachedThemeState(next, userId);

      if (eligibleOnline && userId) {
        try {
          await saveRemoteUserTheme(mode, theme);
        } catch {
          // Saved locally for offline persistence; online sync retries on reconnect/next change
        }
      }
    },
    [eligibleOnline, state, userId]
  );

  const selectUserTheme = useCallback(
    async (theme: ThemeId) => {
      await updateUserPref('custom', theme);
    },
    [updateUserPref]
  );

  const followGlobalTheme = useCallback(async () => {
    await updateUserPref('global', state.globalTheme);
  }, [state.globalTheme, updateUserPref]);

  const restoreOriginalTheme = useCallback(async () => {
    await updateUserPref('custom', 'emerald');
  }, [updateUserPref]);

  const setGlobalDefaultTheme = useCallback(
    async (theme: ThemeId) => {
      if (!isAdmin || !eligibleOnline) {
        throw new Error('Active administrator connection required to update the global theme.');
      }
      await saveRemoteGlobalTheme(theme);
      setPreviewingTheme(null);
      const next: PersistedThemeState = {
        ...state,
        globalTheme: theme,
        updatedAt: new Date().toISOString(),
      };
      setState(next);
      saveCachedThemeState(next, userId);
    },
    [eligibleOnline, isAdmin, state, userId]
  );

  const value = useMemo<ThemeContextValue>(
    () => ({
      globalTheme: state.globalTheme,
      userMode: state.userMode,
      userTheme: state.userTheme,
      activeTheme,
      previewingTheme,
      displayedTheme,
      syncing,
      setPreviewTheme: setPreviewingTheme,
      selectUserTheme,
      followGlobalTheme,
      restoreOriginalTheme,
      setGlobalDefaultTheme,
      refreshThemeState,
    }),
    [
      activeTheme,
      displayedTheme,
      followGlobalTheme,
      previewingTheme,
      refreshThemeState,
      restoreOriginalTheme,
      selectUserTheme,
      setGlobalDefaultTheme,
      state.globalTheme,
      state.userMode,
      state.userTheme,
      syncing,
    ]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

const FALLBACK_THEME_CTX: ThemeContextValue = {
  globalTheme: 'emerald',
  userMode: 'global',
  userTheme: 'emerald',
  activeTheme: 'emerald',
  previewingTheme: null,
  displayedTheme: 'emerald',
  syncing: false,
  setPreviewTheme: () => {},
  selectUserTheme: async () => {},
  followGlobalTheme: async () => {},
  restoreOriginalTheme: async () => {},
  setGlobalDefaultTheme: async () => {},
  refreshThemeState: async () => {},
};

export function useTheme() {
  return useContext(ThemeContext) ?? FALLBACK_THEME_CTX;
}
