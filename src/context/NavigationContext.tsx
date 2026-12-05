import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { ScreenName, UploadRequestPrefill } from '../types';

export interface NavigationContextValue {
  currentScreen: ScreenName;
  history: ScreenName[];
  selectedGenreFilter: string | null;
  selectedLanguageFilter: string | null;
  uploadPrefill: UploadRequestPrefill | null;
  navigate: (
    screen: ScreenName,
    options?: {
      genre?: string | null;
      language?: string | null;
      uploadPrefill?: UploadRequestPrefill | null;
    }
  ) => void;
  replace: (screen: ScreenName) => void;
  goBack: () => void;
  setSelectedGenreFilter: (genre: string | null) => void;
  setSelectedLanguageFilter: (language: string | null) => void;
  setUploadPrefill: (prefill: UploadRequestPrefill | null) => void;
}

const NavigationContext = createContext<NavigationContextValue | null>(null);

const DEFAULT_HOME_SCREEN: ScreenName = 'HomeDashboard';

export function NavigationProvider({
  children,
  initialScreen = 'SplashScreen',
}: {
  children: ReactNode;
  initialScreen?: ScreenName;
}) {
  const [history, setHistory] = useState<ScreenName[]>([initialScreen]);
  const [selectedGenreFilter, setSelectedGenreFilter] = useState<string | null>(null);
  const [selectedLanguageFilter, setSelectedLanguageFilter] = useState<string | null>(null);
  const [uploadPrefill, setUploadPrefill] = useState<UploadRequestPrefill | null>(null);

  const currentScreen = history[history.length - 1] ?? DEFAULT_HOME_SCREEN;

  const navigate = useCallback(
    (
      screen: ScreenName,
      options?: {
        genre?: string | null;
        language?: string | null;
        uploadPrefill?: UploadRequestPrefill | null;
      }
    ) => {
      if (options && 'genre' in options) {
        setSelectedGenreFilter(options.genre ?? null);
      }
      if (options && 'language' in options) {
        setSelectedLanguageFilter(options.language ?? null);
      }
      if (options && 'uploadPrefill' in options) {
        setUploadPrefill(options.uploadPrefill ?? null);
      }

      setHistory((prev) => {
        if (prev[prev.length - 1] === screen) return prev;
        return [...prev, screen];
      });
    },
    []
  );

  const replace = useCallback((screen: ScreenName) => {
    setSelectedGenreFilter(null);
    setSelectedLanguageFilter(null);
    setUploadPrefill(null);
    setHistory([screen]);
  }, []);

  const goBack = useCallback(() => {
    setHistory((prev) => {
      if (prev.length <= 1) return prev;
      return prev.slice(0, -1);
    });
  }, []);

  const value = useMemo<NavigationContextValue>(
    () => ({
      currentScreen,
      history,
      selectedGenreFilter,
      selectedLanguageFilter,
      uploadPrefill,
      navigate,
      replace,
      goBack,
      setSelectedGenreFilter,
      setSelectedLanguageFilter,
      setUploadPrefill,
    }),
    [
      currentScreen,
      history,
      selectedGenreFilter,
      selectedLanguageFilter,
      uploadPrefill,
      navigate,
      replace,
      goBack,
    ]
  );

  return <NavigationContext.Provider value={value}>{children}</NavigationContext.Provider>;
}

export function useNavigation(): NavigationContextValue {
  const ctx = useContext(NavigationContext);
  if (!ctx) {
    throw new Error('useNavigation must be used within a NavigationProvider');
  }
  return ctx;
}
