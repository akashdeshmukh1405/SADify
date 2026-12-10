import { isSupabaseConfigured, supabase } from './supabase';

export type ThemeId = 'emerald' | 'ocean' | 'purple' | 'rose' | 'sunset' | 'amoled';
export type ThemeMode = 'global' | 'custom';

export interface ThemePresetDefinition {
  id: ThemeId;
  name: string;
  tagline: string;
  bgPrimary: string;
  bgElevated: string;
  bgSurface: string;
  bgSidebar: string;
  bgChrome: string;
  accentPrimary: string;
  accentBright: string;
  accentSecondary: string;
  accentInk: string;
  textPrimary: string;
  textMuted: string;
  borderChrome: string;
  borderSubtle: string;
  heroStart: string;
  heroMid: string;
  heroDeep: string;
  heroEnd: string;
  heroBorder: string;
  nowTop: string;
  nowMid: string;
  nowDeep: string;
  nowBottom: string;
  navActiveBg: string;
  navActiveText: string;
  hoverBg: string;
  cardBg: string;
  cardBorder: string;
  cardHoverBg: string;
  cardHoverBorder: string;
  dockBg: string;
  dockBorder: string;
}

export const THEME_PRESETS: readonly ThemePresetDefinition[] = [
  {
    id: 'emerald',
    name: 'Default Emerald',
    tagline: 'Signature SADify deep forest & glowing emerald',
    bgPrimary: '#080b0a',
    bgElevated: '#101813',
    bgSurface: '#1a251e',
    bgSidebar: '#0d1410',
    bgChrome: '#0b100e',
    accentPrimary: '#43e3a5',
    accentBright: '#8bf2c4',
    accentSecondary: '#397f6c',
    accentInk: '#07140e',
    textPrimary: '#f1f7f2',
    textMuted: '#a6b5aa',
    borderChrome: '#202a25',
    borderSubtle: '#24352c',
    heroStart: '#27533f',
    heroMid: '#15382b',
    heroDeep: '#10281e',
    heroEnd: '#0b1a14',
    heroBorder: '#294237',
    nowTop: '#224737',
    nowMid: '#152d22',
    nowDeep: '#101a15',
    nowBottom: '#0b110d',
    navActiveBg: '#1a3025',
    navActiveText: '#71efb7',
    hoverBg: '#1b2620',
    cardBg: '#101813',
    cardBorder: '#1c2a21',
    cardHoverBg: '#1c2a22',
    cardHoverBorder: '#3a5546',
    dockBg: '#101a15',
    dockBorder: '#293c31',
  },
  {
    id: 'ocean',
    name: 'Ocean Blue',
    tagline: 'Deep midnight navy & electric cyan highlights',
    bgPrimary: '#060a10',
    bgElevated: '#0c1420',
    bgSurface: '#142133',
    bgSidebar: '#09101a',
    bgChrome: '#080e17',
    accentPrimary: '#38bdf8',
    accentBright: '#7dd3fc',
    accentSecondary: '#2563eb',
    accentInk: '#04121d',
    textPrimary: '#eff6ff',
    textMuted: '#9cb0c9',
    borderChrome: '#1c2a3d',
    borderSubtle: '#1e324a',
    heroStart: '#16456b',
    heroMid: '#0f2d47',
    heroDeep: '#0b1f33',
    heroEnd: '#07121f',
    heroBorder: '#214569',
    nowTop: '#163c5c',
    nowMid: '#10263b',
    nowDeep: '#0a1624',
    nowBottom: '#060b12',
    navActiveBg: '#132a42',
    navActiveText: '#7dd3fc',
    hoverBg: '#122033',
    cardBg: '#0c1420',
    cardBorder: '#18283d',
    cardHoverBg: '#132236',
    cardHoverBorder: '#2d4c73',
    dockBg: '#0c1522',
    dockBorder: '#203754',
  },
  {
    id: 'purple',
    name: 'Royal Purple',
    tagline: 'Velvet obsidian violet & luminous amethyst',
    bgPrimary: '#090710',
    bgElevated: '#120e1e',
    bgSurface: '#1e1730',
    bgSidebar: '#0e0b18',
    bgChrome: '#0b0914',
    accentPrimary: '#b975ff',
    accentBright: '#d8b4fe',
    accentSecondary: '#7c3aed',
    accentInk: '#12071e',
    textPrimary: '#f5f2ff',
    textMuted: '#b2a6c9',
    borderChrome: '#28203d',
    borderSubtle: '#2f2447',
    heroStart: '#4b237a',
    heroMid: '#2e164d',
    heroDeep: '#1e1033',
    heroEnd: '#0f091a',
    heroBorder: '#442b6b',
    nowTop: '#3e2063',
    nowMid: '#24143b',
    nowDeep: '#140c21',
    nowBottom: '#0a0712',
    navActiveBg: '#271a42',
    navActiveText: '#d8b4fe',
    hoverBg: '#1b142b',
    cardBg: '#120e1e',
    cardBorder: '#241b38',
    cardHoverBg: '#1c1530',
    cardHoverBorder: '#4e3778',
    dockBg: '#130e20',
    dockBorder: '#342552',
  },
  {
    id: 'rose',
    name: 'Rose Pink',
    tagline: 'Dark velvet plum & warm rose pink accents',
    bgPrimary: '#0d070a',
    bgElevated: '#180f15',
    bgSurface: '#261721',
    bgSidebar: '#120b10',
    bgChrome: '#0f090d',
    accentPrimary: '#fb7185',
    accentBright: '#fda4af',
    accentSecondary: '#be185d',
    accentInk: '#1f060d',
    textPrimary: '#fff1f5',
    textMuted: '#c4a6b2',
    borderChrome: '#331e28',
    borderSubtle: '#3d222f',
    heroStart: '#69213a',
    heroMid: '#451526',
    heroDeep: '#2b0f1a',
    heroEnd: '#14080d',
    heroBorder: '#5e2438',
    nowTop: '#541b30',
    nowMid: '#33121e',
    nowDeep: '#1c0b12',
    nowBottom: '#0d0609',
    navActiveBg: '#361623',
    navActiveText: '#fda4af',
    hoverBg: '#24131c',
    cardBg: '#180f15',
    cardBorder: '#2e1b24',
    cardHoverBg: '#261620',
    cardHoverBorder: '#692f46',
    dockBg: '#190f15',
    dockBorder: '#452432',
  },
  {
    id: 'sunset',
    name: 'Sunset Orange',
    tagline: 'Espresso charcoal & warm amber sunset glow',
    bgPrimary: '#0d0907',
    bgElevated: '#18110d',
    bgSurface: '#261b14',
    bgSidebar: '#120d0a',
    bgChrome: '#0f0b08',
    accentPrimary: '#fb923c',
    accentBright: '#fdba74',
    accentSecondary: '#c2410c',
    accentInk: '#1f0c03',
    textPrimary: '#fff7ed',
    textMuted: '#c2aea0',
    borderChrome: '#33241b',
    borderSubtle: '#3d2b1f',
    heroStart: '#6e3413',
    heroMid: '#47210d',
    heroDeep: '#2b1509',
    heroEnd: '#140a05',
    heroBorder: '#61341b',
    nowTop: '#572a10',
    nowMid: '#33190b',
    nowDeep: '#1c0f08',
    nowBottom: '#0d0805',
    navActiveBg: '#382012',
    navActiveText: '#fdba74',
    hoverBg: '#241810',
    cardBg: '#18110d',
    cardBorder: '#2e2017',
    cardHoverBg: '#261a12',
    cardHoverBorder: '#6b3e22',
    dockBg: '#19110c',
    dockBorder: '#452b1c',
  },
  {
    id: 'amoled',
    name: 'AMOLED Black',
    tagline: 'Pure true-black canvas built for OLED contrast',
    bgPrimary: '#000000',
    bgElevated: '#08080a',
    bgSurface: '#121216',
    bgSidebar: '#040405',
    bgChrome: '#000000',
    accentPrimary: '#34d399',
    accentBright: '#6ee7b7',
    accentSecondary: '#059669',
    accentInk: '#02120b',
    textPrimary: '#ffffff',
    textMuted: '#9ca3af',
    borderChrome: '#1b1b20',
    borderSubtle: '#202026',
    heroStart: '#14261f',
    heroMid: '#0b1712',
    heroDeep: '#060c09',
    heroEnd: '#000000',
    heroBorder: '#1d362c',
    nowTop: '#12241c',
    nowMid: '#09120e',
    nowDeep: '#040705',
    nowBottom: '#000000',
    navActiveBg: '#11241c',
    navActiveText: '#6ee7b7',
    hoverBg: '#121216',
    cardBg: '#08080a',
    cardBorder: '#18181d',
    cardHoverBg: '#121218',
    cardHoverBorder: '#2a4a3c',
    dockBg: '#070709',
    dockBorder: '#1d2420',
  },
] as const;

export const VALID_THEME_IDS: ReadonlySet<ThemeId> = new Set(THEME_PRESETS.map((t) => t.id));

export function isValidThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && VALID_THEME_IDS.has(value as ThemeId);
}

export function getThemeDefinition(id: ThemeId | string | null | undefined): ThemePresetDefinition {
  return THEME_PRESETS.find((t) => t.id === id) ?? THEME_PRESETS[0];
}

function hexToRgbTriplet(hex: string): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return '67 227 165';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `${r} ${g} ${b}`;
}

export function applyThemeToDocument(themeId: ThemeId): void {
  if (typeof document === 'undefined') return;
  const theme = getThemeDefinition(themeId);
  const root = document.documentElement;
  root.setAttribute('data-sadify-theme', theme.id);

  const vars: Record<string, string> = {
    '--bg-primary': theme.bgPrimary,
    '--bg-elevated': theme.bgElevated,
    '--bg-surface': theme.bgSurface,
    '--bg-sidebar': theme.bgSidebar,
    '--bg-chrome': theme.bgChrome,
    '--accent-primary': theme.accentPrimary,
    '--accent-bright': theme.accentBright,
    '--accent-secondary': theme.accentSecondary,
    '--accent-ink': theme.accentInk,
    '--text-primary': theme.textPrimary,
    '--text-muted': theme.textMuted,
    '--border-chrome': theme.borderChrome,
    '--border-subtle': theme.borderSubtle,
    '--hero-start': theme.heroStart,
    '--hero-mid': theme.heroMid,
    '--hero-deep': theme.heroDeep,
    '--hero-end': theme.heroEnd,
    '--hero-border': theme.heroBorder,
    '--now-top': theme.nowTop,
    '--now-mid': theme.nowMid,
    '--now-deep': theme.nowDeep,
    '--now-bottom': theme.nowBottom,
    '--nav-active-bg': theme.navActiveBg,
    '--nav-active-text': theme.navActiveText,
    '--hover-bg': theme.hoverBg,
    '--card-bg': theme.cardBg,
    '--card-border': theme.cardBorder,
    '--card-hover-bg': theme.cardHoverBg,
    '--card-hover-border': theme.cardHoverBorder,
    '--dock-bg': theme.dockBg,
    '--dock-border': theme.dockBorder,
    '--rgb-bg-primary': hexToRgbTriplet(theme.bgPrimary),
    '--rgb-bg-elevated': hexToRgbTriplet(theme.bgElevated),
    '--rgb-bg-surface': hexToRgbTriplet(theme.bgSurface),
    '--rgb-accent-primary': hexToRgbTriplet(theme.accentPrimary),
    '--rgb-accent-secondary': hexToRgbTriplet(theme.accentSecondary),
    '--rgb-text-primary': hexToRgbTriplet(theme.textPrimary),
    '--rgb-text-muted': hexToRgbTriplet(theme.textMuted),
  };

  for (const [k, v] of Object.entries(vars)) {
    root.style.setProperty(k, v);
  }

  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', theme.bgPrimary);
  }
}

export interface PersistedThemeState {
  globalTheme: ThemeId;
  userMode: ThemeMode;
  userTheme: ThemeId;
  updatedAt?: string;
}

const USER_THEME_CACHE_PREFIX = 'sadify_theme_pref_v1_';
const GLOBAL_THEME_CACHE_KEY = 'sadify_last_active_theme_v1';

export function resolveEffectiveTheme(state: Pick<PersistedThemeState, 'globalTheme' | 'userMode' | 'userTheme'>): ThemeId {
  return state.userMode === 'custom' ? state.userTheme : state.globalTheme;
}

export function loadCachedThemeState(userId?: string | null): PersistedThemeState {
  const fallback: PersistedThemeState = {
    globalTheme: 'emerald',
    userMode: 'global',
    userTheme: 'emerald',
  };
  if (typeof window === 'undefined') return fallback;
  try {
    if (userId) {
      const rawUser = window.localStorage.getItem(`${USER_THEME_CACHE_PREFIX}${userId}`);
      if (rawUser) {
        const parsed = JSON.parse(rawUser) as Partial<PersistedThemeState>;
        return {
          globalTheme: isValidThemeId(parsed.globalTheme) ? parsed.globalTheme : 'emerald',
          userMode: parsed.userMode === 'custom' ? 'custom' : 'global',
          userTheme: isValidThemeId(parsed.userTheme) ? parsed.userTheme : 'emerald',
          updatedAt: parsed.updatedAt,
        };
      }
    }
    const rawGlobal = window.localStorage.getItem(GLOBAL_THEME_CACHE_KEY);
    if (rawGlobal && isValidThemeId(rawGlobal)) {
      return { globalTheme: rawGlobal, userMode: 'global', userTheme: rawGlobal };
    }
  } catch {
    // Ignore storage read restrictions
  }
  return fallback;
}

export function saveCachedThemeState(state: PersistedThemeState, userId?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    const effective = resolveEffectiveTheme(state);
    window.localStorage.setItem(GLOBAL_THEME_CACHE_KEY, effective);
    if (userId) {
      window.localStorage.setItem(`${USER_THEME_CACHE_PREFIX}${userId}`, JSON.stringify(state));
    }
  } catch {
    // Ignore quota limits
  }
}

export function applyInitialCachedTheme(): void {
  const cached = loadCachedThemeState(null);
  applyThemeToDocument(resolveEffectiveTheme(cached));
}

export async function fetchRemoteThemeState(): Promise<PersistedThemeState | null> {
  if (!isSupabaseConfigured) return null;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  try {
    const { data, error } = await supabase.rpc('sadify_get_theme_state');
    if (error) return null;
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row !== 'object') return null;
    const rec = row as {
      global_theme?: unknown;
      theme_updated_at?: unknown;
      user_mode?: unknown;
      user_theme?: unknown;
    };
    return {
      globalTheme: isValidThemeId(rec.global_theme) ? rec.global_theme : 'emerald',
      userMode: rec.user_mode === 'custom' ? 'custom' : 'global',
      userTheme: isValidThemeId(rec.user_theme) ? rec.user_theme : 'emerald',
      updatedAt: typeof rec.theme_updated_at === 'string' ? rec.theme_updated_at : undefined,
    };
  } catch {
    return null;
  }
}

export async function saveRemoteUserTheme(mode: ThemeMode, theme: ThemeId): Promise<void> {
  if (!isSupabaseConfigured) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Connect to the internet to sync theme preferences across devices.');
  }
  const { error } = await supabase.rpc('sadify_set_user_theme', { p_mode: mode, p_theme: theme });
  if (error) throw new Error(error.message);
}

export async function saveRemoteGlobalTheme(theme: ThemeId): Promise<void> {
  if (!isSupabaseConfigured) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Connect to the internet to update the global theme.');
  }
  const { error } = await supabase.rpc('sadify_set_global_theme', { p_theme: theme });
  if (error) throw new Error(error.message);
}
