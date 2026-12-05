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
import { nativeAudioBridge } from '../lib/nativeAudioBridge';
import {
  BUILT_IN_EQ_PRESETS,
  BUILT_IN_LOFI_MODES,
  BUILT_IN_VIBE_MODES,
  DEFAULT_SOUND_STUDIO_SETTINGS,
  fetchRemoteSoundSettings,
  loadLocalSoundSettings,
  pushRemoteSoundSettings,
  resolveEffectiveSoundSettings,
  sanitizeSoundStudioSettings,
  saveLocalSoundSettings,
  type CustomEqPreset,
  type LoFiPresetId,
  type PlatformAudioCapabilities,
  type SoundStudioSettings,
  type VibeModeId,
} from '../lib/soundStudio';
import { useAuth } from './AuthContext';

export interface SoundStudioContextValue {
  settings: SoundStudioSettings;
  effectiveSettings: SoundStudioSettings;
  capabilities: PlatformAudioCapabilities;
  isStudioOpen: boolean;
  openStudio: () => void;
  closeStudio: () => void;
  updateSettings: (
    updater:
      | Partial<SoundStudioSettings>
      | ((prev: SoundStudioSettings) => SoundStudioSettings)
  ) => void;
  selectVibeMode: (vibeId: VibeModeId) => void;
  selectLoFiMode: (lofiId: LoFiPresetId) => void;
  selectPreset: (presetId: string) => void;
  updateBand: (index: number, gainDb: number) => void;
  saveCustomPreset: (name: string) => CustomEqPreset | null;
  deleteCustomPreset: (presetId: string) => void;
  resetStudio: () => void;
}

const DEFAULT_CAPABILITIES: PlatformAudioCapabilities = {
  platform: 'web',
  supportsEq: true,
  supportsEffects: true,
  supportsIndependentPitch: false,
  supportsStereoBalance: true,
  supportsReverb: true,
  supportsCrossfade: true,
  supportsVisualizer: true,
  supportsVolumeNormalization: true,
  deviceEqBands: 10,
};

const SoundStudioContext = createContext<SoundStudioContextValue | null>(null);

export function SoundStudioProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;

  const [settings, setSettings] = useState<SoundStudioSettings>(() =>
    loadLocalSoundSettings(userId)
  );
  const [capabilities, setCapabilities] =
    useState<PlatformAudioCapabilities>(DEFAULT_CAPABILITIES);
  const [isStudioOpen, setIsStudioOpen] = useState(false);

  const remotePushTimerRef = useRef<number | null>(null);

  // Detect platform capabilities once on mount
  useEffect(() => {
    let cancelled = false;
    void nativeAudioBridge.getAudioCapabilities().then((caps) => {
      if (!cancelled) {
        setCapabilities(caps);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isStudioOpen]);

  // Load isolated per-user settings when user switches accounts or launches app
  useEffect(() => {
    const local = loadLocalSoundSettings(userId);
    setSettings(local);
    void nativeAudioBridge.setSoundStudioSettings(resolveEffectiveSoundSettings(local));

    if (!userId) {
      setIsStudioOpen(false);
      return;
    }

    let cancelled = false;
    void fetchRemoteSoundSettings(userId).then((remote) => {
      if (cancelled || !remote) return;
      // Preserve offline/local settings if user modified locally; only adopt remote if local was untouched default
      const currentLocalRaw = window.localStorage.getItem(`sadify_sound_studio_v1_${userId}`);
      if (!currentLocalRaw) {
        saveLocalSoundSettings(userId, remote);
        setSettings(remote);
        void nativeAudioBridge.setSoundStudioSettings(resolveEffectiveSoundSettings(remote));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [userId]);

  const persistAndApply = useCallback(
    (next: SoundStudioSettings) => {
      const clean = sanitizeSoundStudioSettings(next);
      setSettings(clean);
      void nativeAudioBridge.setSoundStudioSettings(resolveEffectiveSoundSettings(clean));

      if (userId) {
        saveLocalSoundSettings(userId, clean);
        if (remotePushTimerRef.current !== null) {
          window.clearTimeout(remotePushTimerRef.current);
        }
        remotePushTimerRef.current = window.setTimeout(() => {
          void pushRemoteSoundSettings(userId, clean);
        }, 1200);
      }
    },
    [userId]
  );

  useEffect(() => {
    return () => {
      if (remotePushTimerRef.current !== null) {
        window.clearTimeout(remotePushTimerRef.current);
      }
    };
  }, []);

  const NON_CUSTOMIZING_KEYS = new Set([
    'masterEnabled',
    'eqEnabled',
    'vibeIntensityPct',
    'visualizerEnabled',
    'visualizerMode',
    'crossfadeSeconds',
    'clippingProtectionEnabled',
  ]);

  const updateSettings = useCallback(
    (
      updater:
        | Partial<SoundStudioSettings>
        | ((prev: SoundStudioSettings) => SoundStudioSettings)
    ) => {
      setSettings((prev) => {
        let next: SoundStudioSettings;
        if (typeof updater === 'function') {
          next = updater(prev);
        } else {
          const touchesAudioEffect = Object.keys(updater).some((k) => !NON_CUSTOMIZING_KEYS.has(k));
          const base = touchesAudioEffect && prev.vibeMode !== 'custom' && prev.vibeIntensityPct < 100
            ? resolveEffectiveSoundSettings(prev)
            : prev;
          next = {
            ...base,
            ...updater,
            ...(touchesAudioEffect
              ? { vibeMode: updater.vibeMode ?? 'custom', vibeIntensityPct: 100 }
              : {}),
          };
        }
        const clean = sanitizeSoundStudioSettings(next);
        void nativeAudioBridge.setSoundStudioSettings(resolveEffectiveSoundSettings(clean));
        if (userId) {
          saveLocalSoundSettings(userId, clean);
          if (remotePushTimerRef.current !== null) {
            window.clearTimeout(remotePushTimerRef.current);
          }
          remotePushTimerRef.current = window.setTimeout(() => {
            void pushRemoteSoundSettings(userId, clean);
          }, 1200);
        }
        return clean;
      });
    },
    [userId]
  );

  const selectVibeMode = useCallback(
    (vibeId: VibeModeId) => {
      updateSettings((prev) => {
        if (vibeId === 'custom') {
          const resolved = resolveEffectiveSoundSettings(prev);
          return {
            ...resolved,
            masterEnabled: true,
            vibeMode: 'custom',
            vibeIntensityPct: 100,
            presetId: 'custom',
          };
        }

        const def = BUILT_IN_VIBE_MODES.find((v) => v.id === vibeId);
        if (!def) return prev;

        return {
          ...prev,
          masterEnabled: true,
          eqEnabled: true,
          vibeMode: def.id,
          lofiPresetId: def.id === 'lofi' ? 'lofi_classic' : null,
          lofiWarmthFilterPct: def.id === 'lofi' ? 55 : 0,
          vibeIntensityPct: 100,
          presetId: def.id === 'original' ? 'normal' : def.id,
          bands: [...def.bands],
          bassBoostPct: def.bassBoostPct,
          trebleBoostPct: def.trebleBoostPct,
          virtualSurroundPct: def.virtualSurroundPct,
          spatial8dPct: def.spatial8dPct,
          vinylWarmthPct: def.vinylWarmthPct,
          loudnessEnabled: def.loudnessEnabled,
          normalizationEnabled: def.normalizationEnabled,
          agcEnabled: def.agcEnabled,
          clippingProtectionEnabled: def.clippingProtectionEnabled,
          reverbPreset: def.reverbPreset,
          playbackSpeed: def.playbackSpeed,
          pitchSemitones: def.pitchSemitones,
          linkPitchWithSpeed: def.linkPitchWithSpeed,
          stereoBalance: def.id === 'original' ? 0 : prev.stereoBalance,
        };
      });
    },
    [updateSettings]
  );

  const selectLoFiMode = useCallback(
    (lofiId: LoFiPresetId) => {
      const def = BUILT_IN_LOFI_MODES.find((m) => m.id === lofiId);
      if (!def) return;
      updateSettings((prev) => ({
        ...prev,
        masterEnabled: true,
        eqEnabled: true,
        vibeMode: 'lofi',
        lofiPresetId: def.id,
        lofiWarmthFilterPct: def.lofiWarmthFilterPct,
        vibeIntensityPct: 100,
        presetId: def.id,
        bands: [...def.bands],
        bassBoostPct: def.bassBoostPct,
        trebleBoostPct: 0,
        virtualSurroundPct: def.virtualSurroundPct,
        spatial8dPct: 0,
        vinylWarmthPct: def.vinylWarmthPct,
        loudnessEnabled: false,
        normalizationEnabled: false,
        agcEnabled: false,
        clippingProtectionEnabled: true,
        reverbPreset: def.reverbPreset,
        playbackSpeed: def.playbackSpeed,
        pitchSemitones: def.pitchSemitones,
        linkPitchWithSpeed: def.linkPitchWithSpeed,
        stereoBalance: 0,
      }));
    },
    [updateSettings]
  );

  const selectPreset = useCallback(
    (presetId: string) => {
      updateSettings((prev) => {
        if (presetId.startsWith('custom:')) {
          const custom = prev.customPresets.find((c) => c.id === presetId);
          if (!custom) return prev;
          return {
            ...prev,
            masterEnabled: true,
            eqEnabled: true,
            vibeMode: 'custom',
            vibeIntensityPct: 100,
            presetId: custom.id,
            bands: [...custom.bands],
          };
        }

        const builtIn = BUILT_IN_EQ_PRESETS.find((p) => p.id === presetId);
        if (!builtIn) return prev;

        return {
          ...prev,
          masterEnabled: true,
          eqEnabled: true,
          vibeMode: builtIn.id === 'normal' ? 'original' : 'custom',
          vibeIntensityPct: 100,
          presetId: builtIn.id,
          bands: builtIn.id === 'custom' ? [...prev.bands] : [...builtIn.bands],
          bassBoostPct:
            builtIn.recommendedBassPct !== undefined
              ? builtIn.recommendedBassPct
              : builtIn.id === 'normal'
                ? 0
                : prev.bassBoostPct,
          trebleBoostPct:
            builtIn.recommendedTreblePct !== undefined
              ? builtIn.recommendedTreblePct
              : builtIn.id === 'normal'
                ? 0
                : prev.trebleBoostPct,
          loudnessEnabled:
            builtIn.recommendedLoudness !== undefined
              ? builtIn.recommendedLoudness
              : builtIn.id === 'normal'
                ? false
                : prev.loudnessEnabled,
          reverbPreset:
            builtIn.recommendedReverb !== undefined
              ? builtIn.recommendedReverb
              : builtIn.id === 'normal'
                ? 'off'
                : prev.reverbPreset,
          ...(builtIn.id === 'normal'
            ? {
                virtualSurroundPct: 0,
                spatial8dPct: 0,
                vinylWarmthPct: 0,
                stereoBalance: 0,
                playbackSpeed: 1.0,
                pitchSemitones: 0,
                linkPitchWithSpeed: false,
                normalizationEnabled: false,
                agcEnabled: false,
              }
            : {}),
        };
      });
    },
    [updateSettings]
  );

  const updateBand = useCallback(
    (index: number, gainDb: number) => {
      if (index < 0 || index >= 10) return;
      updateSettings((prev) => {
        const resolved = prev.vibeMode !== 'custom' && prev.vibeIntensityPct < 100
          ? resolveEffectiveSoundSettings(prev)
          : prev;
        const nextBands = [...resolved.bands];
        nextBands[index] = Math.round(Math.max(-12, Math.min(12, gainDb)) * 2) / 2;
        return {
          ...resolved,
          masterEnabled: true,
          eqEnabled: true,
          vibeMode: 'custom',
          vibeIntensityPct: 100,
          presetId: 'custom',
          bands: nextBands,
        };
      });
    },
    [updateSettings]
  );

  const saveCustomPreset = useCallback(
    (name: string): CustomEqPreset | null => {
      const cleanedName = name.trim();
      if (!cleanedName) return null;

      const created: CustomEqPreset = {
        id: `custom:${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: cleanedName.slice(0, 40),
        bands: [...settings.bands],
        createdAt: new Date().toISOString(),
      };

      persistAndApply({
        ...settings,
        presetId: created.id,
        customPresets: [created, ...settings.customPresets].slice(0, 20),
      });
      return created;
    },
    [settings, persistAndApply]
  );

  const deleteCustomPreset = useCallback(
    (presetId: string) => {
      updateSettings((prev) => ({
        ...prev,
        presetId: prev.presetId === presetId ? 'custom' : prev.presetId,
        customPresets: prev.customPresets.filter((p) => p.id !== presetId),
      }));
    },
    [updateSettings]
  );

  const resetStudio = useCallback(() => {
    persistAndApply({
      ...DEFAULT_SOUND_STUDIO_SETTINGS,
      bands: [...DEFAULT_SOUND_STUDIO_SETTINGS.bands],
      customPresets: settings.customPresets,
    });
  }, [persistAndApply, settings.customPresets]);

  const openStudio = useCallback(() => setIsStudioOpen(true), []);
  const closeStudio = useCallback(() => setIsStudioOpen(false), []);

  const effectiveSettings = useMemo(() => resolveEffectiveSoundSettings(settings), [settings]);

  const value = useMemo<SoundStudioContextValue>(
    () => ({
      settings,
      effectiveSettings,
      capabilities,
      isStudioOpen,
      openStudio,
      closeStudio,
      updateSettings,
      selectVibeMode,
      selectLoFiMode,
      selectPreset,
      updateBand,
      saveCustomPreset,
      deleteCustomPreset,
      resetStudio,
    }),
    [
      settings,
      effectiveSettings,
      capabilities,
      isStudioOpen,
      openStudio,
      closeStudio,
      updateSettings,
      selectVibeMode,
      selectLoFiMode,
      selectPreset,
      updateBand,
      saveCustomPreset,
      deleteCustomPreset,
      resetStudio,
    ]
  );

  return <SoundStudioContext.Provider value={value}>{children}</SoundStudioContext.Provider>;
}

export function useSoundStudio(): SoundStudioContextValue {
  const ctx = useContext(SoundStudioContext);
  if (!ctx) {
    throw new Error('useSoundStudio must be used within a SoundStudioProvider');
  }
  return ctx;
}
