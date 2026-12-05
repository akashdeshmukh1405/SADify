import { isSupabaseConfigured, supabase } from './supabase';

export const EQ_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;

export const EQ_BAND_LABELS = [
  '31 Hz',
  '62 Hz',
  '125 Hz',
  '250 Hz',
  '500 Hz',
  '1 kHz',
  '2 kHz',
  '4 kHz',
  '8 kHz',
  '16 kHz',
] as const;

export type BuiltInPresetId =
  | 'normal'
  | 'dj_mode'
  | 'club_mode'
  | 'dance_mode'
  | 'heavy_bass'
  | 'bass_boost'
  | 'treble_boost'
  | 'bollywood'
  | 'rock'
  | 'pop'
  | 'hip_hop'
  | 'classical'
  | 'jazz'
  | 'vocal_boost'
  | 'acoustic'
  | 'soft_music'
  | 'night_mode'
  | 'custom';

export type VibeModeId =
  | 'original'
  | 'lofi'
  | 'slowed_reverb'
  | 'dj_mode'
  | 'club_mode'
  | 'dance_mode'
  | 'nightcore'
  | 'audio_8d'
  | 'sad_vibe'
  | 'romantic'
  | 'concert'
  | 'heavy_bass'
  | 'custom';

export type LoFiPresetId = 'lofi_classic' | 'lofi_chill' | 'lofi_slowed' | 'lofi_reverb';

export interface LoFiModeDefinition {
  id: LoFiPresetId;
  name: string;
  tagline: string;
  badge: string;
  bands: readonly number[];
  bassBoostPct: number;
  lofiWarmthFilterPct: number; // 0..100 low-pass analog roll-off
  vinylWarmthPct: number; // 0..100 crackle & dust warmth
  virtualSurroundPct: number;
  reverbPreset: ReverbPreset;
  playbackSpeed: number;
  pitchSemitones: number;
  linkPitchWithSpeed: boolean;
}

export const BUILT_IN_LOFI_MODES: readonly LoFiModeDefinition[] = [
  {
    id: 'lofi_classic',
    name: 'Lo-Fi Classic',
    tagline: 'Balanced warm bass, soft tape highs & nostalgic vinyl crackle',
    badge: 'Classic • 0.95x',
    bands: [3.0, 2.5, 1.5, 1.5, 1.0, 0, -2.5, -5.5, -7.5, -9.0],
    bassBoostPct: 24,
    lofiWarmthFilterPct: 55,
    vinylWarmthPct: 38,
    virtualSurroundPct: 15,
    reverbPreset: 'room',
    playbackSpeed: 0.95,
    pitchSemitones: 0,
    linkPitchWithSpeed: false,
  },
  {
    id: 'lofi_chill',
    name: 'Lo-Fi Chill',
    tagline: 'Cozy midnight warmth, deeper high-cut & gentle stereo air',
    badge: 'Chill • 0.90x',
    bands: [3.5, 3.0, 2.0, 1.5, 0.5, -0.5, -3.5, -6.5, -8.5, -10.0],
    bassBoostPct: 28,
    lofiWarmthFilterPct: 70,
    vinylWarmthPct: 48,
    virtualSurroundPct: 20,
    reverbPreset: 'room',
    playbackSpeed: 0.9,
    pitchSemitones: -0.5,
    linkPitchWithSpeed: false,
  },
  {
    id: 'lofi_slowed',
    name: 'Lo-Fi Slowed',
    tagline: 'Relaxed 0.82x slowed tape vibe with warm low end',
    badge: 'Slowed • 0.82x',
    bands: [4.0, 3.5, 2.5, 1.5, 0.5, 0, -2.5, -5.0, -7.5, -9.5],
    bassBoostPct: 32,
    lofiWarmthFilterPct: 62,
    vinylWarmthPct: 32,
    virtualSurroundPct: 22,
    reverbPreset: 'room',
    playbackSpeed: 0.82,
    pitchSemitones: -1.5,
    linkPitchWithSpeed: true,
  },
  {
    id: 'lofi_reverb',
    name: 'Lo-Fi Reverb',
    tagline: 'Dreamy rainy-window hall reverb with muted highs & crackle',
    badge: 'Hall • 0.86x',
    bands: [3.5, 3.0, 2.0, 1.0, 0.5, 0, -3.0, -6.0, -8.0, -9.5],
    bassBoostPct: 30,
    lofiWarmthFilterPct: 68,
    vinylWarmthPct: 42,
    virtualSurroundPct: 35,
    reverbPreset: 'hall',
    playbackSpeed: 0.86,
    pitchSemitones: -1.0,
    linkPitchWithSpeed: false,
  },
] as const;

export const VALID_LOFI_PRESET_IDS: ReadonlySet<LoFiPresetId> = new Set(
  BUILT_IN_LOFI_MODES.map((m) => m.id)
);

export function computeLoFiLowPassCutoffHz(filterPct: number): number {
  const pct = clamp(filterPct, 0, 100);
  if (pct <= 0) return 18000;
  // Exponential sweep from 16,000 Hz (minimal roll-off) down to 2,600 Hz (deep analog tape warmth)
  const ratio = pct / 100;
  return Math.round(16000 * Math.pow(2600 / 16000, ratio));
}

export type ReverbPreset = 'off' | 'room' | 'hall' | 'concert' | 'club';
export type VisualizerMode = 'bars' | 'waveform';

export interface VibeModeDefinition {
  id: VibeModeId;
  name: string;
  tagline: string;
  badge: string;
  bands: readonly number[];
  bassBoostPct: number;
  trebleBoostPct: number;
  virtualSurroundPct: number;
  spatial8dPct: number;
  vinylWarmthPct: number;
  loudnessEnabled: boolean;
  normalizationEnabled: boolean;
  agcEnabled: boolean;
  clippingProtectionEnabled: boolean;
  reverbPreset: ReverbPreset;
  playbackSpeed: number;
  pitchSemitones: number;
  linkPitchWithSpeed: boolean;
}

export const BUILT_IN_VIBE_MODES: readonly VibeModeDefinition[] = [
  {
    id: 'original',
    name: 'Original',
    tagline: 'Unmodified studio audio',
    badge: 'Flat',
    bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    bassBoostPct: 0,
    trebleBoostPct: 0,
    virtualSurroundPct: 0,
    spatial8dPct: 0,
    vinylWarmthPct: 0,
    loudnessEnabled: false,
    normalizationEnabled: false,
    agcEnabled: false,
    clippingProtectionEnabled: true,
    reverbPreset: 'off',
    playbackSpeed: 1.0,
    pitchSemitones: 0,
    linkPitchWithSpeed: false,
  },
  {
    id: 'lofi',
    name: 'Lo-Fi',
    tagline: 'Soft tone, muted highs, gentle slow & vinyl warmth',
    badge: 'Chill • Vinyl',
    bands: [2.5, 2.0, 1.5, 1.5, 1.0, 0, -2.5, -5.5, -7.5, -9.0],
    bassBoostPct: 20,
    trebleBoostPct: 0,
    virtualSurroundPct: 15,
    spatial8dPct: 0,
    vinylWarmthPct: 38,
    loudnessEnabled: false,
    normalizationEnabled: false,
    agcEnabled: false,
    clippingProtectionEnabled: true,
    reverbPreset: 'room',
    playbackSpeed: 0.9,
    pitchSemitones: -0.5,
    linkPitchWithSpeed: false,
  },
  {
    id: 'slowed_reverb',
    name: 'Slowed + Reverb',
    tagline: 'Dreamy slower tempo immersed in hall reverb',
    badge: '0.82x • Hall',
    bands: [3.5, 3.0, 2.0, 1.0, 0.5, 0, -1.0, -2.0, -2.5, -3.0],
    bassBoostPct: 25,
    trebleBoostPct: 0,
    virtualSurroundPct: 30,
    spatial8dPct: 0,
    vinylWarmthPct: 0,
    loudnessEnabled: false,
    normalizationEnabled: false,
    agcEnabled: false,
    clippingProtectionEnabled: true,
    reverbPreset: 'hall',
    playbackSpeed: 0.82,
    pitchSemitones: -1.5,
    linkPitchWithSpeed: true,
  },
  {
    id: 'dj_mode',
    name: 'DJ Mode',
    tagline: 'Punchy kick bass, crisp highs & dynamic beat drive',
    badge: 'Punch • AGC',
    bands: [5.5, 4.5, 2.5, 0.5, -1.0, 0.5, 2.5, 3.5, 4.5, 4.0],
    bassBoostPct: 40,
    trebleBoostPct: 25,
    virtualSurroundPct: 15,
    spatial8dPct: 0,
    vinylWarmthPct: 0,
    loudnessEnabled: true,
    normalizationEnabled: true,
    agcEnabled: true,
    clippingProtectionEnabled: true,
    reverbPreset: 'off',
    playbackSpeed: 1.0,
    pitchSemitones: 0,
    linkPitchWithSpeed: false,
  },
  {
    id: 'club_mode',
    name: 'Club Mode',
    tagline: 'Deep sub-bass, wide stereo stage & club reverb',
    badge: 'Wide • Club',
    bands: [6.5, 5.5, 3.0, 0, -1.5, 0, 2.0, 4.0, 5.0, 4.5],
    bassBoostPct: 45,
    trebleBoostPct: 20,
    virtualSurroundPct: 45,
    spatial8dPct: 0,
    vinylWarmthPct: 0,
    loudnessEnabled: true,
    normalizationEnabled: false,
    agcEnabled: false,
    clippingProtectionEnabled: true,
    reverbPreset: 'club',
    playbackSpeed: 1.0,
    pitchSemitones: 0,
    linkPitchWithSpeed: false,
  },
  {
    id: 'dance_mode',
    name: 'Dance Mode',
    tagline: 'Energetic tempo lift & tight electronic clarity',
    badge: 'Energy',
    bands: [4.5, 5.0, 2.5, 0, 1.5, 2.5, 3.5, 4.0, 3.5, 3.0],
    bassBoostPct: 30,
    trebleBoostPct: 25,
    virtualSurroundPct: 25,
    spatial8dPct: 0,
    vinylWarmthPct: 0,
    loudnessEnabled: true,
    normalizationEnabled: false,
    agcEnabled: true,
    clippingProtectionEnabled: true,
    reverbPreset: 'off',
    playbackSpeed: 1.0,
    pitchSemitones: 0,
    linkPitchWithSpeed: false,
  },
  {
    id: 'nightcore',
    name: 'Nightcore',
    tagline: 'Faster playback speed & higher pitch energy',
    badge: '1.25x • +Pitch',
    bands: [3.0, 2.5, 1.0, 0, 1.0, 2.5, 3.5, 4.5, 4.0, 3.5],
    bassBoostPct: 20,
    trebleBoostPct: 30,
    virtualSurroundPct: 15,
    spatial8dPct: 0,
    vinylWarmthPct: 0,
    loudnessEnabled: false,
    normalizationEnabled: false,
    agcEnabled: false,
    clippingProtectionEnabled: true,
    reverbPreset: 'off',
    playbackSpeed: 1.25,
    pitchSemitones: 3.5,
    linkPitchWithSpeed: true,
  },
  {
    id: 'audio_8d',
    name: '8D Audio',
    tagline: 'Smooth automatic 360° left-right stereo sweep',
    badge: '360° Pan',
    bands: [2.5, 2.0, 1.0, 0, 0.5, 1.5, 2.0, 2.5, 3.0, 2.5],
    bassBoostPct: 15,
    trebleBoostPct: 15,
    virtualSurroundPct: 55,
    spatial8dPct: 80,
    vinylWarmthPct: 0,
    loudnessEnabled: false,
    normalizationEnabled: false,
    agcEnabled: false,
    clippingProtectionEnabled: true,
    reverbPreset: 'room',
    playbackSpeed: 1.0,
    pitchSemitones: 0,
    linkPitchWithSpeed: false,
  },
  {
    id: 'sad_vibe',
    name: 'Sad Vibe',
    tagline: 'Warm mids, gentle slowdown & soft room tail',
    badge: '0.90x • Warm',
    bands: [3.5, 3.0, 2.0, 1.5, 1.0, 0, -1.5, -3.0, -4.0, -4.5],
    bassBoostPct: 20,
    trebleBoostPct: 0,
    virtualSurroundPct: 20,
    spatial8dPct: 0,
    vinylWarmthPct: 0,
    loudnessEnabled: false,
    normalizationEnabled: false,
    agcEnabled: false,
    clippingProtectionEnabled: true,
    reverbPreset: 'room',
    playbackSpeed: 0.9,
    pitchSemitones: 0,
    linkPitchWithSpeed: false,
  },
  {
    id: 'romantic',
    name: 'Romantic',
    tagline: 'Smooth velvet vocals & warm intimate lows',
    badge: 'Velvet Vocal',
    bands: [2.5, 2.0, 1.0, 1.5, 3.0, 3.5, 2.5, 1.0, -0.5, -1.5],
    bassBoostPct: 15,
    trebleBoostPct: 5,
    virtualSurroundPct: 25,
    spatial8dPct: 0,
    vinylWarmthPct: 0,
    loudnessEnabled: true,
    normalizationEnabled: false,
    agcEnabled: false,
    clippingProtectionEnabled: true,
    reverbPreset: 'room',
    playbackSpeed: 1.0,
    pitchSemitones: 0,
    linkPitchWithSpeed: false,
  },
  {
    id: 'concert',
    name: 'Concert',
    tagline: 'Spacious live arena acoustics & wide hall stage',
    badge: 'Live Stage',
    bands: [4.0, 3.0, 1.5, 0, -0.5, 1.5, 2.5, 3.5, 4.0, 3.5],
    bassBoostPct: 25,
    trebleBoostPct: 20,
    virtualSurroundPct: 50,
    spatial8dPct: 0,
    vinylWarmthPct: 0,
    loudnessEnabled: false,
    normalizationEnabled: false,
    agcEnabled: false,
    clippingProtectionEnabled: true,
    reverbPreset: 'concert',
    playbackSpeed: 1.0,
    pitchSemitones: 0,
    linkPitchWithSpeed: false,
  },
  {
    id: 'heavy_bass',
    name: 'Heavy Bass',
    tagline: 'Deep sub-bass impact protected by brickwall limiter',
    badge: 'Max Sub • Safe',
    bands: [9.5, 8.5, 6.0, 3.0, 0, -1.0, 0, 1.0, 1.5, 1.0],
    bassBoostPct: 65,
    trebleBoostPct: 0,
    virtualSurroundPct: 10,
    spatial8dPct: 0,
    vinylWarmthPct: 0,
    loudnessEnabled: false,
    normalizationEnabled: false,
    agcEnabled: false,
    clippingProtectionEnabled: true,
    reverbPreset: 'off',
    playbackSpeed: 1.0,
    pitchSemitones: 0,
    linkPitchWithSpeed: false,
  },
  {
    id: 'custom',
    name: 'Custom',
    tagline: 'Your own customized mix of audio effects',
    badge: 'Personalized',
    bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    bassBoostPct: 0,
    trebleBoostPct: 0,
    virtualSurroundPct: 0,
    spatial8dPct: 0,
    vinylWarmthPct: 0,
    loudnessEnabled: false,
    normalizationEnabled: false,
    agcEnabled: false,
    clippingProtectionEnabled: true,
    reverbPreset: 'off',
    playbackSpeed: 1.0,
    pitchSemitones: 0,
    linkPitchWithSpeed: false,
  },
] as const;

export const VALID_VIBE_MODE_IDS: ReadonlySet<VibeModeId> = new Set(
  BUILT_IN_VIBE_MODES.map((m) => m.id)
);

export interface CustomEqPreset {
  id: string;
  name: string;
  bands: number[];
  createdAt: string;
}

export interface EqPresetDefinition {
  id: BuiltInPresetId;
  name: string;
  description: string;
  bands: readonly number[];
  recommendedBassPct?: number;
  recommendedTreblePct?: number;
  recommendedLoudness?: boolean;
  recommendedReverb?: ReverbPreset;
}

export const BUILT_IN_EQ_PRESETS: readonly EqPresetDefinition[] = [
  {
    id: 'normal',
    name: 'Normal / Original',
    description: 'Flat studio reference response',
    bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  {
    id: 'dj_mode',
    name: 'DJ Mode',
    description: 'Punchy sub-lows & crisp highs',
    bands: [5.5, 4.5, 2.5, 0.5, -1.0, 0.5, 2.5, 3.5, 4.5, 4.0],
    recommendedBassPct: 35,
    recommendedTreblePct: 25,
    recommendedLoudness: true,
    recommendedReverb: 'off',
  },
  {
    id: 'club_mode',
    name: 'Club Mode',
    description: 'Energetic dancefloor low-end & shine',
    bands: [6.5, 5.5, 3.0, 0, -1.5, 0, 2.0, 4.0, 5.0, 4.5],
    recommendedBassPct: 45,
    recommendedTreblePct: 20,
    recommendedLoudness: true,
    recommendedReverb: 'club',
  },
  {
    id: 'dance_mode',
    name: 'Dance Mode',
    description: 'Driving rhythm & tight electronic snap',
    bands: [4.5, 5.0, 2.5, 0, 1.5, 2.5, 3.5, 4.0, 3.5, 3.0],
    recommendedBassPct: 30,
    recommendedTreblePct: 20,
  },
  {
    id: 'heavy_bass',
    name: 'Heavy Bass',
    description: 'Maximum deep sub-bass slam',
    bands: [9.5, 8.5, 6.0, 3.0, 0, -1.0, 0, 1.0, 1.5, 1.0],
    recommendedBassPct: 65,
  },
  {
    id: 'bass_boost',
    name: 'Bass Boost',
    description: 'Clean warm low-frequency punch',
    bands: [7.0, 6.0, 4.0, 2.0, 0, 0, 0, 0.5, 1.0, 1.0],
    recommendedBassPct: 40,
  },
  {
    id: 'treble_boost',
    name: 'Treble Boost',
    description: 'Sparkling cymbals, strings & air',
    bands: [0, 0, 0, 0, 0.5, 1.5, 3.5, 5.5, 7.0, 7.5],
    recommendedTreblePct: 45,
  },
  {
    id: 'bollywood',
    name: 'Bollywood',
    description: 'Rich tabla warmth & expressive vocals',
    bands: [4.0, 3.5, 2.0, 0.5, 1.5, 3.0, 4.0, 3.5, 3.0, 2.0],
  },
  {
    id: 'rock',
    name: 'Rock',
    description: 'Scooped mids, crunchy guitars & drums',
    bands: [4.5, 3.0, -1.5, -2.5, -0.5, 2.0, 4.0, 5.0, 4.5, 3.5],
  },
  {
    id: 'pop',
    name: 'Pop',
    description: 'Balanced punch for modern chart hits',
    bands: [-1.5, 1.5, 3.5, 4.5, 3.0, 1.0, -1.0, 1.5, 3.5, 4.0],
  },
  {
    id: 'hip_hop',
    name: 'Hip Hop',
    description: 'Deep 808 rumble & clear vocal cadence',
    bands: [6.5, 5.5, 3.5, 1.0, -1.0, 0, 1.5, 2.5, 3.0, 2.5],
  },
  {
    id: 'classical',
    name: 'Classical',
    description: 'Natural orchestral depth & string shimmer',
    bands: [3.5, 2.5, 1.5, 0.5, -1.0, 0, 1.5, 3.0, 4.0, 4.5],
  },
  {
    id: 'jazz',
    name: 'Jazz',
    description: 'Warm upright bass & brass presence',
    bands: [3.0, 2.5, 1.5, 2.0, -1.5, -1.5, 1.0, 2.5, 3.5, 4.0],
  },
  {
    id: 'vocal_boost',
    name: 'Vocal Boost',
    description: 'Forward lyrics & crisp speech clarity',
    bands: [-2.5, -2.0, -0.5, 1.5, 4.5, 6.0, 5.0, 2.5, 1.0, 0],
  },
  {
    id: 'acoustic',
    name: 'Acoustic',
    description: 'Intimate guitar resonance & natural body',
    bands: [3.0, 2.5, 1.5, 1.0, 2.0, 2.0, 3.0, 3.5, 2.5, 1.5],
  },
  {
    id: 'soft_music',
    name: 'Soft Music',
    description: 'Relaxed warmth with softened highs',
    bands: [2.0, 1.5, 0.5, 0, 1.0, 1.5, 1.0, 0, -1.5, -2.5],
  },
  {
    id: 'night_mode',
    name: 'Night Mode',
    description: 'Late-night comfort, tamed peaks',
    bands: [2.0, 1.5, 1.0, 0, 0.5, 1.0, -0.5, -2.0, -3.5, -4.5],
  },
  {
    id: 'custom',
    name: 'Custom Mode',
    description: 'Your personal frequency curve',
    bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
] as const;

export interface SoundStudioSettings {
  masterEnabled: boolean;
  eqEnabled: boolean;
  vibeMode: VibeModeId;
  lofiPresetId: LoFiPresetId | null;
  lofiWarmthFilterPct: number; // 0..100 dedicated analog tape low-pass softening
  vibeIntensityPct: number; // 10..100 scaling active Vibe Mode intensity
  presetId: string;
  bands: number[];
  bassBoostPct: number;
  trebleBoostPct: number;
  virtualSurroundPct: number;
  spatial8dPct: number; // 0..100 automatic L-R 8D stereo movement depth
  vinylWarmthPct: number; // 0..100 Lo-Fi subtle vinyl warmth & texture
  loudnessEnabled: boolean;
  stereoBalance: number; // -1 (Left) to +1 (Right)
  reverbPreset: ReverbPreset;
  playbackSpeed: number; // 0.5 to 2.0
  pitchSemitones: number; // -6 to +6
  linkPitchWithSpeed: boolean; // When true on browser, disables preservesPitch so Nightcore/Slowed alter tape pitch naturally
  crossfadeSeconds: number; // 0 (OFF) or 1..12
  normalizationEnabled: boolean;
  agcEnabled: boolean;
  clippingProtectionEnabled: boolean;
  visualizerEnabled: boolean;
  visualizerMode: VisualizerMode;
  customPresets: CustomEqPreset[];
}

export interface PlatformAudioCapabilities {
  platform: 'android' | 'ios' | 'web';
  supportsEq: boolean;
  supportsEffects: boolean;
  supportsIndependentPitch: boolean;
  supportsLinkedSpeedPitch?: boolean;
  supports8dAudio?: boolean;
  supportsVinylTexture?: boolean;
  supportsStereoBalance: boolean;
  supportsReverb: boolean;
  supportsCrossfade: boolean;
  supportsVisualizer: boolean;
  supportsVolumeNormalization: boolean;
  deviceEqBands: number;
  pitchSupportReason?: string;
  corsBlockedOrigin?: string | null;
}

export interface VisualizerFrame {
  bars: number[]; // normalized 0..1
  waveform: number[]; // normalized -1..1
}

export const DEFAULT_SOUND_STUDIO_SETTINGS: SoundStudioSettings = {
  masterEnabled: true,
  eqEnabled: true,
  vibeMode: 'original',
  lofiPresetId: null,
  lofiWarmthFilterPct: 0,
  vibeIntensityPct: 100,
  presetId: 'normal',
  bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  bassBoostPct: 0,
  trebleBoostPct: 0,
  virtualSurroundPct: 0,
  spatial8dPct: 0,
  vinylWarmthPct: 0,
  loudnessEnabled: false,
  stereoBalance: 0,
  reverbPreset: 'off',
  playbackSpeed: 1.0,
  pitchSemitones: 0,
  linkPitchWithSpeed: false,
  crossfadeSeconds: 0,
  normalizationEnabled: false,
  agcEnabled: false,
  clippingProtectionEnabled: true,
  visualizerEnabled: true,
  visualizerMode: 'bars',
  customPresets: [],
};

const STORAGE_PREFIX = 'sadify_sound_studio_v1_';

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export function sanitizeSoundStudioSettings(
  raw: Partial<SoundStudioSettings> | null | undefined
): SoundStudioSettings {
  const base = DEFAULT_SOUND_STUDIO_SETTINGS;
  if (!raw || typeof raw !== 'object') {
    return { ...base, bands: [...base.bands], customPresets: [] };
  }

  const bands = Array.isArray(raw.bands) && raw.bands.length === 10
    ? raw.bands.map((g) => Math.round(clamp(Number(g), -12, 12) * 2) / 2)
    : [...base.bands];

  const reverbPreset: ReverbPreset =
    raw.reverbPreset === 'room' ||
    raw.reverbPreset === 'hall' ||
    raw.reverbPreset === 'concert' ||
    raw.reverbPreset === 'club'
      ? raw.reverbPreset
      : 'off';

  const customPresets: CustomEqPreset[] = Array.isArray(raw.customPresets)
    ? raw.customPresets
        .filter(
          (p): p is CustomEqPreset =>
            Boolean(p && typeof p.id === 'string' && typeof p.name === 'string' && Array.isArray(p.bands) && p.bands.length === 10)
        )
        .slice(0, 20)
        .map((p) => ({
          id: p.id,
          name: p.name.trim().slice(0, 40) || 'Custom Preset',
          bands: p.bands.map((g) => Math.round(clamp(Number(g), -12, 12) * 2) / 2),
          createdAt: p.createdAt || new Date().toISOString(),
        }))
    : [];

  const vibeMode: VibeModeId =
    typeof raw.vibeMode === 'string' && VALID_VIBE_MODE_IDS.has(raw.vibeMode as VibeModeId)
      ? (raw.vibeMode as VibeModeId)
      : 'original';

  const lofiPresetId: LoFiPresetId | null =
    typeof raw.lofiPresetId === 'string' &&
    VALID_LOFI_PRESET_IDS.has(raw.lofiPresetId as LoFiPresetId)
      ? (raw.lofiPresetId as LoFiPresetId)
      : null;

  return {
    masterEnabled: raw.masterEnabled !== undefined ? Boolean(raw.masterEnabled) : base.masterEnabled,
    eqEnabled: raw.eqEnabled !== undefined ? Boolean(raw.eqEnabled) : base.eqEnabled,
    vibeMode,
    lofiPresetId,
    lofiWarmthFilterPct: Math.round(clamp(Number(raw.lofiWarmthFilterPct ?? 0), 0, 100)),
    vibeIntensityPct: Math.round(clamp(Number(raw.vibeIntensityPct ?? 100), 10, 100)),
    presetId: typeof raw.presetId === 'string' && raw.presetId ? raw.presetId : 'normal',
    bands,
    bassBoostPct: Math.round(clamp(Number(raw.bassBoostPct ?? 0), 0, 100)),
    trebleBoostPct: Math.round(clamp(Number(raw.trebleBoostPct ?? 0), 0, 100)),
    virtualSurroundPct: Math.round(clamp(Number(raw.virtualSurroundPct ?? 0), 0, 100)),
    spatial8dPct: Math.round(clamp(Number(raw.spatial8dPct ?? 0), 0, 100)),
    vinylWarmthPct: Math.round(clamp(Number(raw.vinylWarmthPct ?? 0), 0, 100)),
    loudnessEnabled: Boolean(raw.loudnessEnabled),
    stereoBalance: Math.round(clamp(Number(raw.stereoBalance ?? 0), -1, 1) * 100) / 100,
    reverbPreset,
    playbackSpeed: Math.round(clamp(Number(raw.playbackSpeed ?? 1), 0.5, 2.0) * 100) / 100,
    pitchSemitones: Math.round(clamp(Number(raw.pitchSemitones ?? 0), -6, 6) * 2) / 2,
    linkPitchWithSpeed: Boolean(raw.linkPitchWithSpeed),
    crossfadeSeconds: Math.round(clamp(Number(raw.crossfadeSeconds ?? 0), 0, 12)),
    normalizationEnabled: Boolean(raw.normalizationEnabled),
    agcEnabled: Boolean(raw.agcEnabled),
    clippingProtectionEnabled:
      raw.clippingProtectionEnabled !== undefined ? Boolean(raw.clippingProtectionEnabled) : true,
    visualizerEnabled:
      raw.visualizerEnabled !== undefined ? Boolean(raw.visualizerEnabled) : true,
    visualizerMode: raw.visualizerMode === 'waveform' ? 'waveform' : 'bars',
    customPresets,
  };
}

/**
 * Computes effective DSP parameters after applying the user's Vibe Intensity slider (10..100%).
 * Keeps user settings non-destructive so dialing Vibe Intensity down and back up restores exact curves.
 */
export function resolveEffectiveSoundSettings(settings: SoundStudioSettings): SoundStudioSettings {
  if (!settings.masterEnabled || settings.vibeMode === 'original') {
    return settings;
  }
  if (settings.vibeMode === 'custom' || settings.vibeIntensityPct >= 100) {
    return settings;
  }

  const factor = clamp(settings.vibeIntensityPct / 100, 0.1, 1);
  return {
    ...settings,
    bands: settings.bands.map((db) => Math.round(db * factor * 2) / 2),
    bassBoostPct: Math.round(settings.bassBoostPct * factor),
    trebleBoostPct: Math.round(settings.trebleBoostPct * factor),
    virtualSurroundPct: Math.round(settings.virtualSurroundPct * factor),
    spatial8dPct: Math.round(settings.spatial8dPct * factor),
    vinylWarmthPct: Math.round(settings.vinylWarmthPct * factor),
    lofiWarmthFilterPct: Math.round(settings.lofiWarmthFilterPct * factor),
    playbackSpeed: Math.round((1 + (settings.playbackSpeed - 1) * factor) * 100) / 100,
    pitchSemitones: Math.round(settings.pitchSemitones * factor * 2) / 2,
    reverbPreset: factor < 0.2 ? 'off' : settings.reverbPreset,
  };
}

export function loadLocalSoundSettings(userId: string | null | undefined): SoundStudioSettings {
  if (typeof window === 'undefined' || !userId) {
    return sanitizeSoundStudioSettings(null);
  }
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${userId}`);
    if (!raw) return sanitizeSoundStudioSettings(null);
    return sanitizeSoundStudioSettings(JSON.parse(raw) as Partial<SoundStudioSettings>);
  } catch {
    return sanitizeSoundStudioSettings(null);
  }
}

export function saveLocalSoundSettings(
  userId: string | null | undefined,
  settings: SoundStudioSettings
): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${userId}`, JSON.stringify(settings));
  } catch {
    // Ignore storage quota warnings
  }
}

export async function fetchRemoteSoundSettings(userId: string): Promise<SoundStudioSettings | null> {
  if (!isSupabaseConfigured || !userId) return null;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  try {
    const { data, error } = await supabase
      .from('user_sound_preferences')
      .select('settings')
      .eq('user_id', userId)
      .maybeSingle();

    if (error || !data?.settings) {
      return null;
    }
    return sanitizeSoundStudioSettings(data.settings as Partial<SoundStudioSettings>);
  } catch {
    return null;
  }
}

export async function pushRemoteSoundSettings(
  userId: string,
  settings: SoundStudioSettings
): Promise<void> {
  if (!isSupabaseConfigured || !userId) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  try {
    await supabase.from('user_sound_preferences').upsert(
      {
        user_id: userId,
        settings,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' }
    );
  } catch {
    // Non-fatal; offline cache keeps local settings active
  }
}
