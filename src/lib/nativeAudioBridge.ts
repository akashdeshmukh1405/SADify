import { App } from '@capacitor/app';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { PlaybackState, PlaybackStatus, RepeatMode, Song } from '../types';
import {
  DEFAULT_SOUND_STUDIO_SETTINGS,
  type PlatformAudioCapabilities,
  type SoundStudioSettings,
  type VisualizerFrame,
} from './soundStudio';
import { getPeekCachedAudioUrl, getPeekCachedCoverUrl } from './urlCache';
import { isSupabaseConfigured, supabase } from './supabase';
import { WebAudioStudioEngine } from './webAudioStudio';

export type StateChangeListener = (state: PlaybackState) => void;
export type TrackChangeListener = (song: Song | null, index: number) => void;
export type PositionChangeListener = (positionSeconds: number, durationSeconds: number) => void;

export type StreamUrlResolver = (
  song: Song,
  options?: { forceRefresh?: boolean }
) => Promise<{ streamUrl: string | null; coverUrl?: string | null }>;

export interface NativeAudioBridge {
  loadQueue(songs: Song[], startIndex?: number, autoPlay?: boolean): Promise<void>;
  insertNext(song: Song): Promise<void>;
  addToQueue(song: Song): Promise<void>;
  removeFromQueue(index: number): Promise<void>;
  reorderQueue(fromIndex: number, toIndex: number): Promise<void>;
  updateQueuedTrackUrl(index: number, song: Song, streamUrl: string, coverUrl?: string | null): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  retryCurrentTrack(): Promise<void>;
  seekTo(positionSeconds: number): Promise<void>;
  next(): Promise<void>;
  previous(): Promise<void>;
  setShuffle(enabled: boolean): Promise<void>;
  setRepeat(mode: RepeatMode): Promise<void>;
  setStreamUrlResolver(resolver: StreamUrlResolver | null): void;
  setLocalTrackResolver(resolver: StreamUrlResolver | null): void;
  getCurrentState(): PlaybackState;
  onStateChange(listener: StateChangeListener): () => void;
  onTrackChange(listener: TrackChangeListener): () => void;
  onPositionChange(listener: PositionChangeListener): () => void;
  setSoundStudioSettings(settings: SoundStudioSettings): Promise<void>;
  getAudioCapabilities(): Promise<PlatformAudioCapabilities>;
  getVisualizerFrame(): Promise<VisualizerFrame | null>;
}

interface NativeTrackPayload {
  id: string;
  title: string;
  artist: string;
  album: string;
  streamUrl: string;
  catalogueAudioKey: string;
  coverUrl: string;
  durationSeconds: number;
}

interface NativeStatePayload {
  isPlaying: boolean;
  isBuffering: boolean;
  playbackState: PlaybackStatus;
  currentIndex: number;
  mediaId: string | null;
  currentTimeSeconds: number;
  durationSeconds: number;
  shuffle: boolean;
  repeat: RepeatMode;
}

interface SadifyAudioPlugin {
  configureCatalogueStreaming(options: { origin?: string; publicKey?: string; accessToken?: string }): Promise<void>;
  loadAndPlay(options: {
    tracks: NativeTrackPayload[];
    startIndex: number;
    autoPlay: boolean;
  }): Promise<NativeStatePayload>;
  updateTrackStreamUrl(options: {
    index: number;
    track: NativeTrackPayload;
  }): Promise<void>;
  insertNext(options: { track: NativeTrackPayload }): Promise<void>;
  addToQueue(options: { track: NativeTrackPayload }): Promise<void>;
  removeFromQueue(options: { index: number }): Promise<void>;
  reorderQueue(options: { fromIndex: number; toIndex: number }): Promise<void>;
  play(): Promise<NativeStatePayload>;
  pause(): Promise<NativeStatePayload>;
  seekTo(options: { positionSeconds: number }): Promise<void>;
  next(): Promise<void>;
  previous(): Promise<void>;
  setShuffle(options: { enabled: boolean }): Promise<void>;
  setRepeat(options: { mode: 'OFF' | 'ONE' | 'ALL' }): Promise<void>;
  getCurrentState(): Promise<NativeStatePayload>;
  isIgnoringBatteryOptimizations(): Promise<{ isUnrestricted: boolean }>;
  openBatteryOptimizationSettings(): Promise<{ isUnrestricted: boolean; opened: boolean }>;
  getNotificationPermissionStatus(): Promise<{ granted: boolean }>;
  requestNotificationPermission(): Promise<{ granted: boolean; requested?: boolean }>;
  setSoundStudioConfig(options: {
    masterEnabled: boolean;
    eqEnabled: boolean;
    bands: number[];
    bassBoostPct: number;
    trebleBoostPct: number;
    virtualSurroundPct: number;
    spatial8dPct: number;
    vinylWarmthPct: number;
    lofiWarmthFilterPct: number;
    loudnessEnabled: boolean;
    stereoBalance: number;
    reverbPreset: string;
    playbackSpeed: number;
    pitchSemitones: number;
    crossfadeSeconds: number;
    normalizationEnabled: boolean;
    agcEnabled: boolean;
    clippingProtectionEnabled: boolean;
  }): Promise<void>;
  getAudioCapabilities(): Promise<PlatformAudioCapabilities>;
  getVisualizerFrame(): Promise<VisualizerFrame>;
  addListener(
    eventName: 'playbackStateChanged',
    listenerFunc: (data: NativeStatePayload) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'trackChanged',
    listenerFunc: (data: { currentIndex: number; mediaId: string | null }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'positionChanged',
    listenerFunc: (data: { currentTimeSeconds: number; durationSeconds: number }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'playerError',
    listenerFunc: (data: { message: string; errorCode: string; isNetworkError?: boolean }) => void
  ): Promise<PluginListenerHandle>;
}

const SadifyAudio = registerPlugin<SadifyAudioPlugin>('SadifyAudio');

const INITIAL_STATE: PlaybackState = {
  status: 'idle',
  isPlaying: false,
  isBuffering: false,
  currentSong: null,
  currentIndex: -1,
  queue: [],
  originalQueue: [],
  positionSeconds: 0,
  durationSeconds: 0,
  shuffle: false,
  repeat: 'off',
  errorMessage: null,
};

const CHORD_FREQUENCIES = [
  [220, 277.18, 329.63],
  [196, 246.94, 293.66],
  [174.61, 220, 261.63],
  [164.81, 196, 246.94],
  [146.83, 174.61, 220],
];

function createFallbackToneBlobUrl(song: Song): string | null {
  if (typeof Blob === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
    return null;
  }

  const sampleRate = 8000;
  const duration = Math.max(10, Math.min(360, Math.floor(song.duration_seconds || 180)));
  const numSamples = sampleRate * duration;
  const buffer = new ArrayBuffer(44 + numSamples);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + numSamples, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  writeAscii(36, 'data');
  view.setUint32(40, numSamples, true);

  let seed = 0;
  for (let i = 0; i < song.id.length; i += 1) {
    seed += song.id.charCodeAt(i);
  }
  const chord = CHORD_FREQUENCIES[seed % CHORD_FREQUENCIES.length];
  const samples = new Uint8Array(buffer, 44);
  const twoPi = Math.PI * 2;

  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const pulse = 0.65 + 0.35 * Math.sin(twoPi * 0.25 * t);
    const wave =
      (Math.sin(twoPi * chord[0] * t) +
        0.7 * Math.sin(twoPi * chord[1] * t) +
        0.5 * Math.sin(twoPi * chord[2] * t)) /
      2.2;
    const sample = 128 + Math.round(wave * pulse * 14);
    samples[i] = Math.max(0, Math.min(255, sample));
  }

  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
}

function fisherYatesShuffleKeepingAnchor(songs: Song[], anchorSong: Song | null): Song[] {
  const rest = anchorSong ? songs.filter((s) => s.id !== anchorSong.id) : [...songs];
  for (let i = rest.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = rest[i];
    rest[i] = rest[j];
    rest[j] = tmp;
  }
  return anchorSong ? [anchorSong, ...rest] : rest;
}

function serializeTrackPayload(
  song: Song,
  streamUrlOverride?: string | null,
  coverUrlOverride?: string | null
): NativeTrackPayload {
  return {
    id: song.id,
    title: song.title,
    artist: song.artist,
    album: song.album,
    catalogueAudioKey: song.audio_r2_key || '',
    streamUrl:
      streamUrlOverride ||
      song.stream_url ||
      getPeekCachedAudioUrl(song.audio_r2_key) ||
      '',
    coverUrl:
      coverUrlOverride ||
      song.cover_url ||
      getPeekCachedCoverUrl(song.cover_r2_key) ||
      '',
    durationSeconds: song.duration_seconds,
  };
}

/**
 * Native Android Media3 Capacitor bridge backed by PlaybackService + SadifyAudioPlugin.
 * Keeps Kotlin MediaSessionService as the single source of truth for playback,
 * lock-screen controls, Bluetooth metadata, and background survival.
 */
class CapacitorNativeAudioBridge implements NativeAudioBridge {
  private state: PlaybackState;
  private stateListeners: Set<StateChangeListener>;
  private trackListeners: Set<TrackChangeListener>;
  private positionListeners: Set<PositionChangeListener>;
  private streamUrlResolver: StreamUrlResolver | null;
  private localTrackResolver: StreamUrlResolver | null;
  private retryAttemptedForTrack: boolean;
  private latestStudioSettings: SoundStudioSettings | null = null;

  constructor() {
    this.state = { ...INITIAL_STATE };
    this.stateListeners = new Set();
    this.trackListeners = new Set();
    this.positionListeners = new Set();
    this.streamUrlResolver = null;
    this.localTrackResolver = null;
    this.retryAttemptedForTrack = false;

    this.attachNativeListeners();
    if (isSupabaseConfigured) {
      supabase.auth.onAuthStateChange((_event, session) => {
        void this.configureCatalogueStreaming(session?.access_token).catch(() => undefined);
      });
    }
  }

  setStreamUrlResolver(resolver: StreamUrlResolver | null): void {
    this.streamUrlResolver = resolver;
  }

  setLocalTrackResolver(resolver: StreamUrlResolver | null): void {
    this.localTrackResolver = resolver;
  }

  private configureCatalogueStreaming(accessToken?: string): Promise<void> {
    return SadifyAudio.configureCatalogueStreaming(accessToken ? {
      origin: import.meta.env.VITE_SUPABASE_URL?.trim(),
      publicKey: import.meta.env.VITE_SUPABASE_ANON_KEY?.trim(),
      accessToken,
    } : {});
  }

  private attachNativeListeners(): void {
    void SadifyAudio.addListener('playbackStateChanged', (nativeState) => {
      this.applyNativeState(nativeState);
    });

    void SadifyAudio.addListener('positionChanged', (pos) => {
      this.state = {
        ...this.state,
        positionSeconds: pos.currentTimeSeconds,
        durationSeconds: pos.durationSeconds || this.state.durationSeconds,
      };
      this.emitPosition();
      this.emitState();
    });

    void SadifyAudio.addListener('trackChanged', ({ currentIndex, mediaId }) => {
      this.retryAttemptedForTrack = false;
      const resolvedSong =
        this.state.queue.at(currentIndex) ??
        this.state.queue.find((s) => s.id === mediaId) ??
        null;

      this.updateState({
        currentIndex,
        currentSong: resolvedSong,
        positionSeconds: 0,
        durationSeconds: resolvedSong?.duration_seconds ?? 0,
        errorMessage: null,
      });
      this.emitTrack(resolvedSong, currentIndex);

    });

    void SadifyAudio.addListener('playerError', ({ message, isNetworkError }) => {
      void this.handleNativeError(message, Boolean(isNetworkError));
    });

    void App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        void this.syncFromNative();
        if (this.latestStudioSettings) {
          void this.setSoundStudioSettings(this.latestStudioSettings);
        }
      }
    });
  }

  private async syncFromNative(): Promise<void> {
    try {
      const nativeState = await SadifyAudio.getCurrentState();
      this.applyNativeState(nativeState);
    } catch {
      // Service not yet bound
    }
  }

  private applyNativeState(nativeState: NativeStatePayload): void {
    const byIndex =
      nativeState.currentIndex >= 0 && nativeState.currentIndex < this.state.queue.length
        ? this.state.queue[nativeState.currentIndex]
        : null;
    const byId =
      !byIndex && nativeState.mediaId
        ? this.state.queue.find((s) => s.id === nativeState.mediaId) ?? null
        : null;
    const matchedSong = byIndex ?? byId ?? this.state.currentSong;

    this.updateState({
      status: nativeState.playbackState,
      isPlaying: nativeState.isPlaying,
      isBuffering: nativeState.isBuffering,
      currentIndex: nativeState.currentIndex,
      currentSong: matchedSong,
      positionSeconds: nativeState.currentTimeSeconds,
      durationSeconds: nativeState.durationSeconds || matchedSong?.duration_seconds || 0,
      shuffle: nativeState.shuffle,
      repeat: nativeState.repeat,
      errorMessage: nativeState.playbackState === 'error' ? this.state.errorMessage : null,
    });
  }

  private async handleNativeError(message: string, isNetworkError = false): Promise<void> {
    const song = this.state.currentSong;
    const index = this.state.currentIndex;

    if (song && index >= 0 && !this.retryAttemptedForTrack) {
      this.retryAttemptedForTrack = true;
      const resumeAt = this.state.positionSeconds;
      try {
        const localRes = this.localTrackResolver ? await this.localTrackResolver(song) : null;
        const resolved = localRes?.streamUrl
          ? localRes
          : (typeof navigator === 'undefined' || navigator.onLine !== false) && this.streamUrlResolver
            ? await this.streamUrlResolver(song, { forceRefresh: true })
            : null;
        if (resolved?.streamUrl) {
          await SadifyAudio.updateTrackStreamUrl({
            index,
            track: serializeTrackPayload(song, resolved.streamUrl, resolved.coverUrl),
          });
          if (resumeAt > 0) {
            await SadifyAudio.seekTo({ positionSeconds: resumeAt });
          }
          await SadifyAudio.play();
          return;
        }
      } catch {
        // Fall through to error state
      }
    }

    const offline =
      isNetworkError || (typeof navigator !== 'undefined' && navigator.onLine === false);
    this.updateState({
      status: 'error',
      isPlaying: false,
      isBuffering: false,
      errorMessage: offline
        ? 'Offline or unstable connection — tap to retry'
        : message || 'Native playback failed.',
    });
  }

  async retryCurrentTrack(): Promise<void> {
    const song = this.state.currentSong;
    const index = this.state.currentIndex;
    if (!song || index < 0) return;

    this.retryAttemptedForTrack = false;
    const resumeAt = this.state.positionSeconds;
    this.updateState({
      status: 'loading',
      isBuffering: true,
      errorMessage: null,
    });

    try {
      const localRes = this.localTrackResolver ? await this.localTrackResolver(song) : null;
      const resolved = localRes?.streamUrl
        ? localRes
        : (typeof navigator === 'undefined' || navigator.onLine !== false) && this.streamUrlResolver
          ? await this.streamUrlResolver(song, { forceRefresh: true })
          : null;
      if (resolved?.streamUrl) {
        await SadifyAudio.updateTrackStreamUrl({
          index,
          track: serializeTrackPayload(song, resolved.streamUrl, resolved.coverUrl),
        });
      }
      if (resumeAt > 0) {
        await SadifyAudio.seekTo({ positionSeconds: resumeAt });
      }
      await SadifyAudio.play();
    } catch {
      this.updateState({
        status: 'error',
        isPlaying: false,
        isBuffering: false,
        errorMessage: 'Offline or unstable connection — tap to retry',
      });
    }
  }

  async loadQueue(songs: Song[], startIndex = 0, autoPlay = true): Promise<void> {
    const original = [...songs];
    const clampedStart =
      original.length === 0 ? -1 : Math.max(0, Math.min(startIndex, original.length - 1));
    const anchorSong = clampedStart >= 0 ? original[clampedStart] : null;

    const activeQueue = this.state.shuffle
      ? fisherYatesShuffleKeepingAnchor(original, anchorSong)
      : original;
    const activeIndex = this.state.shuffle ? (anchorSong ? 0 : -1) : clampedStart;

    this.updateState({
      originalQueue: original,
      queue: activeQueue,
      currentIndex: activeIndex,
      currentSong: activeIndex >= 0 ? activeQueue[activeIndex] : null,
      isBuffering: autoPlay && activeIndex >= 0,
      errorMessage: null,
    });

    if (activeQueue.length === 0 || activeIndex < 0) {
      await SadifyAudio.loadAndPlay({ tracks: [], startIndex: 0, autoPlay: false });
      return;
    }

    const startSong = activeQueue[activeIndex];
    let resolvedStartUrl: string | null = null;
    let resolvedStartCover: string | null =
      startSong.cover_url || getPeekCachedCoverUrl(startSong.cover_r2_key);

    if (this.localTrackResolver) {
      try {
        const localRes = await this.localTrackResolver(startSong);
        if (localRes.streamUrl) {
          resolvedStartUrl = localRes.streamUrl;
          resolvedStartCover = localRes.coverUrl ?? resolvedStartCover;
        }
      } catch {
        // Fallback to cached/remote stream
      }
    }

    if (!resolvedStartUrl) {
      resolvedStartUrl = startSong.stream_url || getPeekCachedAudioUrl(startSong.audio_r2_key);
    }

    if (!resolvedStartUrl && this.streamUrlResolver) {
      try {
        const res = await this.streamUrlResolver(startSong);
        resolvedStartUrl = res.streamUrl;
        resolvedStartCover = res.coverUrl ?? resolvedStartCover;
      } catch (err) {
        this.updateState({
          status: 'error',
          isPlaying: false,
          isBuffering: false,
          errorMessage:
            err instanceof Error ? err.message : 'Unable to resolve stream URL.',
        });
        return;
      }
    }

    const payloadTracks = await Promise.all(
      activeQueue.map(async (item, idx) => {
        if (idx === activeIndex) {
          return serializeTrackPayload(item, resolvedStartUrl, resolvedStartCover);
        }
        if (this.localTrackResolver) {
          try {
            const localItem = await this.localTrackResolver(item);
            if (localItem.streamUrl) {
              return serializeTrackPayload(item, localItem.streamUrl, localItem.coverUrl);
            }
          } catch {
            // Non-fatal
          }
        }
        return serializeTrackPayload(item);
      })
    );

    try {
      if (isSupabaseConfigured && payloadTracks.some((track) => !track.streamUrl && track.catalogueAudioKey)) {
        const { data } = await supabase.auth.getSession();
        await this.configureCatalogueStreaming(data.session?.access_token);
      }
      const nativeState = await SadifyAudio.loadAndPlay({ tracks: payloadTracks, startIndex: activeIndex, autoPlay });
      this.applyNativeState(nativeState);
    } catch {
      this.updateState({ status: 'error', isPlaying: false, isBuffering: false, errorMessage: 'Unable to start native playback. Tap to retry.' });
      return;
    }
    this.emitTrack(activeQueue[activeIndex], activeIndex);
    if (this.latestStudioSettings) {
      void this.setSoundStudioSettings(this.latestStudioSettings);
    }
  }

  async updateQueuedTrackUrl(
    index: number,
    song: Song,
    streamUrl: string,
    coverUrl?: string | null
  ): Promise<void> {
    if (index < 0 || index >= this.state.queue.length) return;
    await SadifyAudio.updateTrackStreamUrl({
      index,
      track: serializeTrackPayload(song, streamUrl, coverUrl),
    });
  }

  async insertNext(song: Song): Promise<void> {
    if (this.state.queue.length === 0 || this.state.currentIndex < 0) {
      await this.loadQueue([song], 0, true);
      return;
    }

    let resolvedUrl: string | null = null;
    let resolvedCover = song.cover_url || getPeekCachedCoverUrl(song.cover_r2_key);
    if (this.localTrackResolver) {
      try {
        const localRes = await this.localTrackResolver(song);
        if (localRes.streamUrl) {
          resolvedUrl = localRes.streamUrl;
          resolvedCover = localRes.coverUrl ?? resolvedCover;
        }
      } catch {
        // Fallback
      }
    }
    if (!resolvedUrl) {
      resolvedUrl = song.stream_url || getPeekCachedAudioUrl(song.audio_r2_key);
    }
    if (!resolvedUrl && this.streamUrlResolver) {
      try {
        const res = await this.streamUrlResolver(song);
        resolvedUrl = res.streamUrl;
        resolvedCover = res.coverUrl ?? resolvedCover;
      } catch {
        // Non-fatal
      }
    }

    const insertAt = this.state.currentIndex + 1;
    const nextQueue = [...this.state.queue];
    nextQueue.splice(insertAt, 0, song);

    this.updateState({
      queue: nextQueue,
      originalQueue: [...(this.state.originalQueue ?? this.state.queue), song],
    });

    await SadifyAudio.insertNext({
      track: serializeTrackPayload(song, resolvedUrl, resolvedCover),
    });
  }

  async addToQueue(song: Song): Promise<void> {
    if (this.state.queue.length === 0 || this.state.currentIndex < 0) {
      await this.loadQueue([song], 0, true);
      return;
    }

    let localPayload: { streamUrl: string | null; coverUrl?: string | null } | null = null;
    if (this.localTrackResolver) {
      try {
        localPayload = await this.localTrackResolver(song);
      } catch {
        localPayload = null;
      }
    }

    this.updateState({
      queue: [...this.state.queue, song],
      originalQueue: [...(this.state.originalQueue ?? this.state.queue), song],
    });

    await SadifyAudio.addToQueue({
      track: serializeTrackPayload(song, localPayload?.streamUrl, localPayload?.coverUrl),
    });
  }

  async removeFromQueue(index: number): Promise<void> {
    if (index < 0 || index >= this.state.queue.length || index === this.state.currentIndex) {
      return;
    }

    const nextQueue = this.state.queue.filter((_, idx) => idx !== index);
    const nextCurrentIndex =
      index < this.state.currentIndex ? this.state.currentIndex - 1 : this.state.currentIndex;

    this.updateState({
      queue: nextQueue,
      currentIndex: nextCurrentIndex,
    });

    await SadifyAudio.removeFromQueue({ index });
  }

  async reorderQueue(fromIndex: number, toIndex: number): Promise<void> {
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= this.state.queue.length ||
      toIndex >= this.state.queue.length ||
      fromIndex === toIndex ||
      fromIndex === this.state.currentIndex ||
      toIndex === this.state.currentIndex
    ) {
      return;
    }

    const nextQueue = [...this.state.queue];
    const [moved] = nextQueue.splice(fromIndex, 1);
    nextQueue.splice(toIndex, 0, moved);

    const nextCurrentIndex = this.state.currentSong
      ? nextQueue.findIndex((s) => s.id === this.state.currentSong!.id)
      : this.state.currentIndex;

    this.updateState({
      queue: nextQueue,
      currentIndex: nextCurrentIndex,
    });

    await SadifyAudio.reorderQueue({ fromIndex, toIndex });
  }

  async play(): Promise<void> {
    const nativeState = await SadifyAudio.play();
    this.applyNativeState(nativeState);
  }

  async pause(): Promise<void> {
    const nativeState = await SadifyAudio.pause();
    this.applyNativeState(nativeState);
  }

  async seekTo(positionSeconds: number): Promise<void> {
    await SadifyAudio.seekTo({ positionSeconds });
    this.updateState({ positionSeconds: Math.floor(positionSeconds) });
    this.emitPosition();
  }

  async next(): Promise<void> {
    await SadifyAudio.next();
  }

  async previous(): Promise<void> {
    await SadifyAudio.previous();
  }

  async setShuffle(enabled: boolean): Promise<void> {
    await SadifyAudio.setShuffle({ enabled });
    this.updateState({ shuffle: enabled });
  }

  async setRepeat(mode: RepeatMode): Promise<void> {
    const mapped = mode === 'one' ? 'ONE' : mode === 'all' ? 'ALL' : 'OFF';
    await SadifyAudio.setRepeat({ mode: mapped });
    this.updateState({ repeat: mode });
  }

  getCurrentState(): PlaybackState {
    return {
      ...this.state,
      queue: [...this.state.queue],
      originalQueue: [...(this.state.originalQueue ?? this.state.queue)],
    };
  }

  onStateChange(listener: StateChangeListener): () => void {
    this.stateListeners.add(listener);
    listener(this.getCurrentState());
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  onTrackChange(listener: TrackChangeListener): () => void {
    this.trackListeners.add(listener);
    return () => {
      this.trackListeners.delete(listener);
    };
  }

  onPositionChange(listener: PositionChangeListener): () => void {
    this.positionListeners.add(listener);
    return () => {
      this.positionListeners.delete(listener);
    };
  }

  async setSoundStudioSettings(settings: SoundStudioSettings): Promise<void> {
    this.latestStudioSettings = settings;
    try {
      await SadifyAudio.setSoundStudioConfig({
        masterEnabled: settings.masterEnabled,
        eqEnabled: settings.eqEnabled,
        bands: settings.bands,
        bassBoostPct: settings.bassBoostPct,
        trebleBoostPct: settings.trebleBoostPct,
        virtualSurroundPct: settings.virtualSurroundPct,
        spatial8dPct: settings.spatial8dPct,
        vinylWarmthPct: settings.vinylWarmthPct,
        lofiWarmthFilterPct: settings.lofiWarmthFilterPct,
        loudnessEnabled: settings.loudnessEnabled,
        stereoBalance: settings.stereoBalance,
        reverbPreset: settings.reverbPreset,
        playbackSpeed: settings.playbackSpeed,
        pitchSemitones: settings.pitchSemitones,
        crossfadeSeconds: settings.crossfadeSeconds,
        normalizationEnabled: settings.normalizationEnabled,
        agcEnabled: settings.agcEnabled,
        clippingProtectionEnabled: settings.clippingProtectionEnabled,
      });
    } catch {
      // Service might still be binding; next state sync re-applies cleanly
    }
  }

  async getAudioCapabilities(): Promise<PlatformAudioCapabilities> {
    try {
      return await SadifyAudio.getAudioCapabilities();
    } catch {
      return {
        platform: 'android',
        supportsEq: true,
        supportsEffects: true,
        supportsIndependentPitch: true,
        supportsLinkedSpeedPitch: true,
        supports8dAudio: true,
        supportsVinylTexture: true,
        supportsStereoBalance: true,
        supportsReverb: true,
        supportsCrossfade: true,
        supportsVisualizer: true,
        supportsVolumeNormalization: true,
        deviceEqBands: 10,
      };
    }
  }

  async getVisualizerFrame(): Promise<VisualizerFrame | null> {
    try {
      return await SadifyAudio.getVisualizerFrame();
    } catch {
      return null;
    }
  }

  private updateState(partial: Partial<PlaybackState>): void {
    this.state = { ...this.state, ...partial };
    this.emitState();
  }

  private emitState(): void {
    const snapshot = this.getCurrentState();
    this.stateListeners.forEach((listener) => listener(snapshot));
  }

  private emitTrack(song: Song | null, index: number): void {
    this.trackListeners.forEach((listener) => listener(song, index));
  }

  private emitPosition(): void {
    const { positionSeconds, durationSeconds } = this.state;
    this.positionListeners.forEach((listener) => listener(positionSeconds, durationSeconds));
  }
}

/**
 * HTML5 Audio fallback implementation of NativeAudioBridge for web browser previewing.
 */
class WebAudioBridgeFallback implements NativeAudioBridge {
  private audioA: HTMLAudioElement | null;
  private audioB: HTMLAudioElement | null;
  private audioPlain: HTMLAudioElement | null;
  private activeDeck: 'a' | 'b';
  private usePlainFallback: boolean;
  private corsBlockedOrigin: string | null;
  private activeObjectUrl: string | null;
  private secondaryObjectUrl: string | null;
  private streamUrlResolver: StreamUrlResolver | null;
  private localTrackResolver: StreamUrlResolver | null;
  private state: PlaybackState;
  private stateListeners: Set<StateChangeListener>;
  private trackListeners: Set<TrackChangeListener>;
  private positionListeners: Set<PositionChangeListener>;
  private retryAttemptedForTrack: boolean;
  private pendingSeekOnMetadata: number | null;
  private loadRequestSeq: number;
  private studioEngine: WebAudioStudioEngine;
  private studioSettings: SoundStudioSettings;
  private crossfadeInProgress: boolean;
  private crossfadeTimer: number | null;

  constructor() {
    this.state = { ...INITIAL_STATE };
    this.stateListeners = new Set();
    this.trackListeners = new Set();
    this.positionListeners = new Set();
    this.activeDeck = 'a';
    this.usePlainFallback = false;
    this.corsBlockedOrigin = null;
    this.activeObjectUrl = null;
    this.secondaryObjectUrl = null;
    this.streamUrlResolver = null;
    this.localTrackResolver = null;
    this.retryAttemptedForTrack = false;
    this.pendingSeekOnMetadata = null;
    this.loadRequestSeq = 0;
    this.studioEngine = new WebAudioStudioEngine();
    this.studioSettings = { ...DEFAULT_SOUND_STUDIO_SETTINGS };
    this.crossfadeInProgress = false;
    this.crossfadeTimer = null;

    if (typeof Audio !== 'undefined') {
      this.audioA = new Audio();
      this.audioA.crossOrigin = 'anonymous';
      this.audioB = new Audio();
      this.audioB.crossOrigin = 'anonymous';
      this.audioPlain = new Audio();
    } else {
      this.audioA = null;
      this.audioB = null;
      this.audioPlain = null;
    }

    if (this.audioA) this.bindDeckEvents(this.audioA, 'a');
    if (this.audioB) this.bindDeckEvents(this.audioB, 'b');
    if (this.audioPlain) this.bindDeckEvents(this.audioPlain, 'plain');
    this.registerMediaSessionHandlers();
  }

  private get audio(): HTMLAudioElement | null {
    if (this.usePlainFallback && this.audioPlain) {
      return this.audioPlain;
    }
    return this.activeDeck === 'a' ? this.audioA : this.audioB;
  }

  private isDeckActive(deck: 'a' | 'b' | 'plain'): boolean {
    return this.usePlainFallback ? deck === 'plain' : deck === this.activeDeck;
  }

  private get inactiveAudio(): HTMLAudioElement | null {
    return this.activeDeck === 'a' ? this.audioB : this.audioA;
  }

  private applyPlaybackRate(el: HTMLAudioElement | null): void {
    if (!el) return;
    const speed = this.studioSettings.masterEnabled ? this.studioSettings.playbackSpeed : 1.0;
    const preservePitch =
      !this.studioSettings.masterEnabled || !this.studioSettings.linkPitchWithSpeed;
    el.playbackRate = speed;
    try {
      const mediaEl = el as unknown as {
        preservesPitch?: boolean;
        mozPreservesPitch?: boolean;
        webkitPreservesPitch?: boolean;
      };
      mediaEl.preservesPitch = preservePitch;
      mediaEl.mozPreservesPitch = preservePitch;
      mediaEl.webkitPreservesPitch = preservePitch;
    } catch {
      // Ignore read-only on legacy WebKit
    }
  }

  setLocalTrackResolver(resolver: StreamUrlResolver | null): void {
    this.localTrackResolver = resolver;
  }

  private registerMediaSessionHandlers(): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return;
    }

    const ms = navigator.mediaSession;
    const safeBind = (action: MediaSessionAction, handler: MediaSessionActionHandler) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Unsupported action on this browser
      }
    };

    safeBind('play', () => {
      void this.play();
    });
    safeBind('pause', () => {
      void this.pause();
    });
    safeBind('previoustrack', () => {
      void this.previous();
    });
    safeBind('nexttrack', () => {
      void this.next();
    });
    safeBind('seekto', (details) => {
      if (typeof details.seekTime === 'number' && Number.isFinite(details.seekTime)) {
        void this.seekTo(details.seekTime);
      }
    });
    safeBind('seekbackward', (details) => {
      const step = details.seekOffset ?? 10;
      void this.seekTo(Math.max(0, this.state.positionSeconds - step));
    });
    safeBind('seekforward', (details) => {
      const step = details.seekOffset ?? 10;
      const cap = this.state.durationSeconds || 0;
      void this.seekTo(Math.min(cap, this.state.positionSeconds + step));
    });
  }

  private syncMediaSessionMetadata(song: Song | null, coverUrlOverride?: string | null): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') {
      return;
    }

    if (!song) {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = 'none';
      return;
    }

    const resolvedCover =
      coverUrlOverride ||
      song.cover_url ||
      getPeekCachedCoverUrl(song.cover_r2_key) ||
      null;

    const artwork: MediaImage[] = resolvedCover
      ? [{ src: resolvedCover, sizes: '512x512' }]
      : [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
        ];

    navigator.mediaSession.metadata = new MediaMetadata({
      title: song.title,
      artist: song.artist,
      album: song.album || 'SADify',
      artwork,
    });
  }

  private syncMediaSessionState(): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return;
    }

    const ms = navigator.mediaSession;
    ms.playbackState = !this.state.currentSong
      ? 'none'
      : this.state.isPlaying
        ? 'playing'
        : 'paused';

    const duration = this.audio && Number.isFinite(this.audio.duration)
      ? this.audio.duration
      : this.state.durationSeconds;
    const position = this.audio && Number.isFinite(this.audio.currentTime)
      ? this.audio.currentTime
      : this.state.positionSeconds;

    if (typeof ms.setPositionState === 'function' && duration > 0 && Number.isFinite(duration)) {
      try {
        const rate = this.studioSettings.masterEnabled ? this.studioSettings.playbackSpeed : 1;
        ms.setPositionState({
          duration,
          playbackRate: rate,
          position: Math.max(0, Math.min(position, duration)),
        });
      } catch {
        // Ignore browsers with strict MediaSession position validation
      }
    }
  }

  setStreamUrlResolver(resolver: StreamUrlResolver | null): void {
    this.streamUrlResolver = resolver;
  }

  private bindDeckEvents(el: HTMLAudioElement, deck: 'a' | 'b' | 'plain'): void {
    el.preload = 'metadata';

    el.addEventListener('play', () => {
      if (!this.isDeckActive(deck)) return;
      this.updateState({
        status: 'playing',
        isPlaying: true,
        isBuffering: false,
        errorMessage: null,
      });
    });

    el.addEventListener('playing', () => {
      if (!this.isDeckActive(deck)) return;
      this.retryAttemptedForTrack = false;
      this.applyPlaybackRate(el);
      this.studioEngine.setPlaybackActive(true);
      this.updateState({
        status: 'playing',
        isPlaying: true,
        isBuffering: false,
        errorMessage: null,
      });
    });

    el.addEventListener('pause', () => {
      if (!this.isDeckActive(deck)) return;
      this.studioEngine.setPlaybackActive(false);
      if (this.state.currentSong) {
        this.updateState({
          status: 'paused',
          isPlaying: false,
          isBuffering: false,
        });
      }
    });

    el.addEventListener('waiting', () => {
      if (!this.isDeckActive(deck)) return;
      if (this.state.currentSong) {
        this.updateState({ status: 'loading', isBuffering: true });
      }
    });

    el.addEventListener('seeking', () => {
      if (!this.isDeckActive(deck)) return;
      if (this.state.currentSong) {
        this.updateState({ isBuffering: true });
      }
    });

    el.addEventListener('seeked', () => {
      if (!this.isDeckActive(deck)) return;
      if (this.state.currentSong) {
        this.updateState({ isBuffering: false });
      }
    });

    el.addEventListener('canplay', () => {
      if (!this.isDeckActive(deck)) return;
      if (this.state.currentSong) {
        this.updateState({ isBuffering: false });
      }
    });

    el.addEventListener('loadedmetadata', () => {
      if (!this.isDeckActive(deck)) return;
      const audioDuration = Number.isFinite(el.duration)
        ? Math.floor(el.duration)
        : this.state.currentSong?.duration_seconds ?? 0;

      if (this.pendingSeekOnMetadata !== null) {
        const clamped = Math.max(0, Math.min(this.pendingSeekOnMetadata, audioDuration));
        el.currentTime = clamped;
        this.pendingSeekOnMetadata = null;
      }

      this.updateState({ durationSeconds: audioDuration, isBuffering: false });
      this.emitPosition();
    });

    el.addEventListener('timeupdate', () => {
      if (!this.isDeckActive(deck)) return;
      const positionSeconds = Math.floor(el.currentTime || 0);
      if (positionSeconds !== this.state.positionSeconds) {
        this.state = { ...this.state, positionSeconds };
        this.emitPosition();
        this.emitState();
      }
      const totalDur = Number.isFinite(el.duration)
        ? el.duration
        : this.state.durationSeconds || 0;
      if (totalDur > 0) {
        void this.maybeTriggerCrossfade(el.currentTime || 0, totalDur);
      }
    });

    el.addEventListener('ended', () => {
      if (!this.isDeckActive(deck)) return;
      void this.handleTrackEnded();
    });

    el.addEventListener('error', () => {
      if (!this.isDeckActive(deck)) return;
      void this.handleAudioError(el);
    });
  }

  private async handleAudioError(failedEl?: HTMLAudioElement): Promise<void> {
    const song = this.state.currentSong;
    if (!song) return;

    // If a remote HTTPS R2 stream lacks Access-Control-Allow-Origin for the current dev/preview host,
    // an <audio crossOrigin="anonymous"> element fails before media loads. Probe CORS and fail safe to
    // an un-credentialed plain HTMLAudioElement so playback never goes silent.
    if (
      !this.usePlainFallback &&
      this.audioPlain &&
      failedEl &&
      failedEl !== this.audioPlain &&
      /^https?:\/\//i.test(failedEl.src)
    ) {
      const blockedSrc = failedEl.src;
      let isCorsOriginBlocked = false;
      try {
        await fetch(blockedSrc, { method: 'HEAD', mode: 'cors' });
      } catch {
        isCorsOriginBlocked = typeof navigator === 'undefined' || navigator.onLine !== false;
      }

      if (isCorsOriginBlocked && this.state.currentSong?.id === song.id) {
        this.usePlainFallback = true;
        this.corsBlockedOrigin =
          typeof window !== 'undefined' ? window.location.origin : 'current-origin';
        failedEl.pause();
        failedEl.removeAttribute('src');
        failedEl.load();
        this.audioPlain.src = blockedSrc;
        this.audioPlain.load();
        try {
          this.applyPlaybackRate(this.audioPlain);
          await this.audioPlain.play();
          this.updateState({
            status: 'playing',
            isPlaying: true,
            isBuffering: false,
            errorMessage: null,
          });
          return;
        } catch {
          // Fall through to stream refresh retry
        }
      }
    }

    if (!this.retryAttemptedForTrack && this.streamUrlResolver) {
      this.retryAttemptedForTrack = true;
      const resumeAt = this.state.positionSeconds;
      this.updateState({
        status: 'loading',
        isBuffering: true,
        errorMessage: null,
      });

      try {
        const resolved = await this.streamUrlResolver(song, { forceRefresh: true });
        if (resolved.streamUrl && this.audio && this.state.currentSong?.id === song.id) {
          this.pendingSeekOnMetadata = resumeAt;
          this.audio.src = resolved.streamUrl;
          this.audio.load();
          await this.play();
          return;
        }
      } catch {
        // Fall through
      }
    }

    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    this.updateState({
      status: 'error',
      isPlaying: false,
      isBuffering: false,
      errorMessage: offline
        ? 'Offline or unstable connection — tap to retry'
        : `Offline or unstable connection — tap to retry`,
    });
  }

  async retryCurrentTrack(): Promise<void> {
    const song = this.state.currentSong;
    if (!song) return;

    this.retryAttemptedForTrack = false;
    const resumeAt = this.state.positionSeconds;
    this.updateState({
      status: 'loading',
      isBuffering: true,
      errorMessage: null,
    });

    if (this.audio && this.streamUrlResolver) {
      try {
        const resolved = await this.streamUrlResolver(song, { forceRefresh: true });
        if (resolved.streamUrl) {
          this.pendingSeekOnMetadata = resumeAt;
          this.audio.src = resolved.streamUrl;
          this.audio.load();
          await this.play();
          return;
        }
      } catch {
        this.updateState({
          status: 'error',
          isPlaying: false,
          isBuffering: false,
          errorMessage: 'Offline or unstable connection — tap to retry',
        });
        return;
      }
    }

    await this.play();
  }

  private async handleTrackEnded(): Promise<void> {
    if (this.state.repeat === 'one') {
      await this.seekTo(0);
      await this.play();
      return;
    }
    await this.next();
  }

  private revokeObjectUrl(): void {
    if (this.activeObjectUrl && typeof URL !== 'undefined' && URL.revokeObjectURL) {
      URL.revokeObjectURL(this.activeObjectUrl);
      this.activeObjectUrl = null;
    }
    if (this.secondaryObjectUrl && typeof URL !== 'undefined' && URL.revokeObjectURL) {
      URL.revokeObjectURL(this.secondaryObjectUrl);
      this.secondaryObjectUrl = null;
    }
  }

  private cancelCrossfade(): void {
    this.crossfadeInProgress = false;
    if (this.crossfadeTimer !== null) {
      window.clearTimeout(this.crossfadeTimer);
      this.crossfadeTimer = null;
    }
    if (this.studioEngine.isInitialized()) {
      this.studioEngine.setDeckCrossfadeGains(
        this.activeDeck === 'a' ? 1 : 0,
        this.activeDeck === 'b' ? 1 : 0
      );
    }
  }

  private async maybeTriggerCrossfade(currentTimeSec: number, durationSec: number): Promise<void> {
    const cfSeconds = this.studioSettings.masterEnabled ? this.studioSettings.crossfadeSeconds : 0;
    if (
      this.usePlainFallback ||
      cfSeconds <= 0 ||
      this.crossfadeInProgress ||
      !this.state.isPlaying ||
      this.state.repeat === 'one' ||
      durationSec <= cfSeconds + 2
    ) {
      return;
    }

    const remaining = durationSec - currentTimeSec;
    if (remaining > cfSeconds || remaining <= 0.25) return;

    const { queue, currentIndex, repeat } = this.state;
    const nextIndex =
      currentIndex + 1 < queue.length ? currentIndex + 1 : repeat === 'all' ? 0 : -1;
    if (nextIndex < 0) return;

    const nextSong = queue[nextIndex];
    const outgoingEl = this.audio;
    const incomingEl = this.inactiveAudio;
    const outgoingDeck = this.activeDeck;
    const incomingDeck: 'a' | 'b' = outgoingDeck === 'a' ? 'b' : 'a';
    if (!nextSong || !outgoingEl || !incomingEl) return;

    this.crossfadeInProgress = true;
    const fadeSecs = Math.max(0.5, Math.min(cfSeconds, remaining));

    let nextUrl: string | null = null;
    let nextCover: string | null =
      nextSong.cover_url || getPeekCachedCoverUrl(nextSong.cover_r2_key);

    if (this.localTrackResolver) {
      try {
        const localRes = await this.localTrackResolver(nextSong);
        if (localRes.streamUrl) {
          nextUrl = localRes.streamUrl;
          nextCover = localRes.coverUrl ?? nextCover;
        }
      } catch {
        // Fallback
      }
    }
    if (!nextUrl) {
      nextUrl = nextSong.stream_url || getPeekCachedAudioUrl(nextSong.audio_r2_key) || null;
    }
    if (!nextUrl && this.streamUrlResolver) {
      try {
        const res = await this.streamUrlResolver(nextSong);
        nextUrl = res.streamUrl;
        nextCover = res.coverUrl ?? nextCover;
      } catch {
        // Non-fatal
      }
    }

    if (!nextUrl) {
      nextUrl = createFallbackToneBlobUrl(nextSong);
      if (nextUrl) {
        this.secondaryObjectUrl = nextUrl;
      }
    }

    if (!nextUrl || !this.crossfadeInProgress) {
      this.crossfadeInProgress = false;
      return;
    }

    incomingEl.crossOrigin = 'anonymous';
    incomingEl.src = nextUrl;
    incomingEl.currentTime = 0;
    this.applyPlaybackRate(incomingEl);

    if (this.audioA && this.audioB) {
      this.studioEngine.ensureInitialized(this.audioA, this.audioB);
      this.studioEngine.applySettings(this.studioSettings);
    }

    try {
      await incomingEl.play();
    } catch {
      this.crossfadeInProgress = false;
      return;
    }

    if (this.studioEngine.isInitialized()) {
      this.studioEngine.rampDeckCrossfade(outgoingDeck, fadeSecs);
    }

    this.activeDeck = incomingDeck;
    this.retryAttemptedForTrack = false;
    this.updateState({
      currentIndex: nextIndex,
      currentSong: nextCover ? { ...nextSong, cover_url: nextCover } : nextSong,
      positionSeconds: 0,
      durationSeconds: nextSong.duration_seconds,
      status: 'playing',
      isPlaying: true,
      isBuffering: false,
      errorMessage: null,
    });
    this.emitTrack(nextSong, nextIndex);
    this.syncMediaSessionMetadata(nextSong, nextCover);

    this.crossfadeTimer = window.setTimeout(() => {
      outgoingEl.pause();
      outgoingEl.removeAttribute('src');
      outgoingEl.load();
      if (this.studioEngine.isInitialized()) {
        this.studioEngine.setDeckCrossfadeGains(
          this.activeDeck === 'a' ? 1 : 0,
          this.activeDeck === 'b' ? 1 : 0
        );
      }
      this.crossfadeInProgress = false;
      this.crossfadeTimer = null;
    }, Math.round(fadeSecs * 1000) + 120);
  }

  private async loadTrackAtIndex(index: number, autoPlay: boolean): Promise<void> {
    const { queue } = this.state;
    const requestSeq = ++this.loadRequestSeq;
    this.retryAttemptedForTrack = false;
    this.pendingSeekOnMetadata = null;

    if (index < 0 || index >= queue.length) {
      this.stopAudio();
      this.updateState({
        status: 'idle',
        isPlaying: false,
        isBuffering: false,
        currentSong: null,
        currentIndex: -1,
        positionSeconds: 0,
        durationSeconds: 0,
        errorMessage: null,
      });
      this.emitTrack(null, -1);
      this.emitPosition();
      this.syncMediaSessionMetadata(null);
      return;
    }

    const song = queue[index];
    this.stopAudio();

    this.updateState({
      status: autoPlay ? 'loading' : 'paused',
      isPlaying: false,
      isBuffering: autoPlay,
      currentSong: song,
      currentIndex: index,
      positionSeconds: 0,
      durationSeconds: song.duration_seconds,
      errorMessage: null,
    });

    this.emitTrack(song, index);
    this.emitPosition();
    this.syncMediaSessionMetadata(song);

    if (this.audio) {
      let resolvedUrl: string | null = null;
      if (this.localTrackResolver) {
        try {
          const localRes = await this.localTrackResolver(song);
          if (requestSeq !== this.loadRequestSeq) return;
          if (localRes.streamUrl) {
            resolvedUrl = localRes.streamUrl;
            if (localRes.coverUrl && this.state.currentSong?.id === song.id) {
              const updatedSong = { ...song, cover_url: localRes.coverUrl };
              this.updateState({ currentSong: updatedSong });
              this.syncMediaSessionMetadata(updatedSong, localRes.coverUrl);
            }
          }
        } catch {
          // Fallback to stream URL
        }
      }

      if (!resolvedUrl) {
        resolvedUrl = song.stream_url || null;
      }

      if (!resolvedUrl && this.streamUrlResolver) {
        try {
          const resolved = await this.streamUrlResolver(song);
          if (requestSeq !== this.loadRequestSeq) return;
          resolvedUrl = resolved.streamUrl;
          if (resolved.coverUrl && !song.cover_url && this.state.currentSong?.id === song.id) {
            const updatedSong = { ...song, cover_url: resolved.coverUrl };
            this.updateState({
              currentSong: updatedSong,
            });
            this.syncMediaSessionMetadata(updatedSong, resolved.coverUrl);
          }
        } catch (err) {
          if (requestSeq !== this.loadRequestSeq) return;
          this.updateState({
            status: 'error',
            isPlaying: false,
            isBuffering: false,
            errorMessage:
              err instanceof Error ? err.message : 'Unable to resolve presigned audio stream.',
          });
          return;
        }
      }

      if (requestSeq !== this.loadRequestSeq) return;

      const resolvedSrc = resolvedUrl || createFallbackToneBlobUrl(song);
      if (!resolvedUrl && resolvedSrc) {
        this.activeObjectUrl = resolvedSrc;
      }

      if (resolvedSrc) {
        this.audio.src = resolvedSrc;
        this.audio.load();
        if (autoPlay) {
          await this.play();
        } else {
          this.updateState({ isBuffering: false });
        }
        return;
      }
    }

    if (autoPlay) {
      this.updateState({ status: 'playing', isPlaying: true, isBuffering: false });
    }
  }

  private stopAudio(): void {
    this.cancelCrossfade();
    this.studioEngine.setPlaybackActive(false);
    this.usePlainFallback = false;
    this.corsBlockedOrigin = null;
    for (const el of [this.audioA, this.audioB, this.audioPlain]) {
      if (el) {
        el.pause();
        el.removeAttribute('src');
        el.load();
      }
    }
    this.revokeObjectUrl();
  }

  async loadQueue(songs: Song[], startIndex = 0, autoPlay = true): Promise<void> {
    const original = [...songs];
    const clampedStart =
      original.length === 0 ? -1 : Math.max(0, Math.min(startIndex, original.length - 1));
    const anchorSong = clampedStart >= 0 ? original[clampedStart] : null;

    const activeQueue = this.state.shuffle
      ? fisherYatesShuffleKeepingAnchor(original, anchorSong)
      : original;
    const activeIndex = this.state.shuffle ? (anchorSong ? 0 : -1) : clampedStart;

    this.state = {
      ...this.state,
      originalQueue: original,
      queue: activeQueue,
    };

    await this.loadTrackAtIndex(activeIndex, autoPlay);
  }

  async updateQueuedTrackUrl(
    _index: number,
    _song: Song,
    _streamUrl: string,
    _coverUrl?: string | null
  ): Promise<void> {
    // Web fallback resolves via urlCache lazily on track transition
  }

  async insertNext(song: Song): Promise<void> {
    const { queue, originalQueue = [], currentIndex } = this.state;
    if (queue.length === 0 || currentIndex < 0) {
      await this.loadQueue([song], 0, true);
      return;
    }

    const insertAt = currentIndex + 1;
    const nextQueue = [...queue];
    nextQueue.splice(insertAt, 0, song);

    const nextOriginal = [...originalQueue];
    const origAnchorIdx = this.state.currentSong
      ? nextOriginal.findIndex((s) => s.id === this.state.currentSong!.id)
      : -1;
    nextOriginal.splice(origAnchorIdx >= 0 ? origAnchorIdx + 1 : nextOriginal.length, 0, song);

    this.updateState({ queue: nextQueue, originalQueue: nextOriginal });
  }

  async addToQueue(song: Song): Promise<void> {
    const { queue, originalQueue = [], currentIndex } = this.state;
    if (queue.length === 0 || currentIndex < 0) {
      await this.loadQueue([song], 0, true);
      return;
    }

    this.updateState({
      queue: [...queue, song],
      originalQueue: [...originalQueue, song],
    });
  }

  async removeFromQueue(index: number): Promise<void> {
    const { queue, originalQueue = [], currentIndex } = this.state;
    if (index < 0 || index >= queue.length || index === currentIndex) {
      return;
    }

    const target = queue[index];
    const nextQueue = queue.filter((_, idx) => idx !== index);
    const nextCurrentIndex = index < currentIndex ? currentIndex - 1 : currentIndex;

    let removedFromOrig = false;
    const nextOriginal = originalQueue.filter((item) => {
      if (!removedFromOrig && item.id === target.id) {
        removedFromOrig = true;
        return false;
      }
      return true;
    });

    this.updateState({
      queue: nextQueue,
      originalQueue: nextOriginal,
      currentIndex: nextCurrentIndex,
    });
  }

  async reorderQueue(fromIndex: number, toIndex: number): Promise<void> {
    const { queue, currentIndex } = this.state;
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= queue.length ||
      toIndex >= queue.length ||
      fromIndex === toIndex ||
      fromIndex === currentIndex ||
      toIndex === currentIndex
    ) {
      return;
    }

    const nextQueue = [...queue];
    const [moved] = nextQueue.splice(fromIndex, 1);
    nextQueue.splice(toIndex, 0, moved);

    const nextCurrentIndex = this.state.currentSong
      ? nextQueue.findIndex((s) => s.id === this.state.currentSong!.id)
      : currentIndex;

    this.updateState({
      queue: nextQueue,
      currentIndex: nextCurrentIndex,
      originalQueue: this.state.shuffle ? this.state.originalQueue : [...nextQueue],
    });
  }

  async play(): Promise<void> {
    if (!this.state.currentSong) return;

    if (!this.usePlainFallback && this.audioA && this.audioB) {
      this.studioEngine.ensureInitialized(this.audioA, this.audioB);
      this.studioEngine.applySettings(this.studioSettings);
      await this.studioEngine.resumeIfNeeded();
      this.studioEngine.setDeckCrossfadeGains(
        this.activeDeck === 'a' ? 1 : 0,
        this.activeDeck === 'b' ? 1 : 0
      );
    }

    if (this.audio && this.audio.src) {
      try {
        this.applyPlaybackRate(this.audio);
        await this.audio.play();
        this.studioEngine.setPlaybackActive(true);
        this.updateState({
          status: 'playing',
          isPlaying: true,
          isBuffering: false,
          errorMessage: null,
        });
      } catch (err) {
        this.studioEngine.setPlaybackActive(false);
        this.updateState({
          status: 'error',
          isPlaying: false,
          isBuffering: false,
          errorMessage: err instanceof Error ? err.message : 'Playback failed.',
        });
      }
      return;
    }

    this.studioEngine.setPlaybackActive(true);
    this.updateState({
      status: 'playing',
      isPlaying: true,
      isBuffering: false,
      errorMessage: null,
    });
  }

  async pause(): Promise<void> {
    this.studioEngine.setPlaybackActive(false);
    if (this.audio && this.audio.src) {
      this.audio.pause();
    }
    if (this.state.currentSong) {
      this.updateState({ status: 'paused', isPlaying: false, isBuffering: false });
    }
  }

  async seekTo(positionSeconds: number): Promise<void> {
    const clamped = Math.max(0, Math.min(positionSeconds, this.state.durationSeconds || 0));
    if (this.audio && this.audio.src && Number.isFinite(this.audio.duration)) {
      this.audio.currentTime = clamped;
    }
    this.updateState({ positionSeconds: Math.floor(clamped) });
    this.emitPosition();
  }

  async next(): Promise<void> {
    const { queue, currentIndex, repeat } = this.state;
    if (queue.length === 0) return;

    const nextIndex = currentIndex + 1;
    if (nextIndex < queue.length) {
      await this.loadTrackAtIndex(nextIndex, true);
    } else if (repeat === 'all') {
      await this.loadTrackAtIndex(0, true);
    } else {
      await this.pause();
      await this.seekTo(0);
    }
  }

  async previous(): Promise<void> {
    const { queue, currentIndex, positionSeconds, repeat } = this.state;
    if (queue.length === 0) return;

    if (positionSeconds > 3) {
      await this.seekTo(0);
      return;
    }

    const prevIndex = currentIndex - 1;
    if (prevIndex >= 0) {
      await this.loadTrackAtIndex(prevIndex, true);
    } else if (repeat === 'all') {
      await this.loadTrackAtIndex(queue.length - 1, true);
    } else {
      await this.seekTo(0);
    }
  }

  async setShuffle(enabled: boolean): Promise<void> {
    const original = this.state.originalQueue ?? [...this.state.queue];
    const anchor = this.state.currentSong;

    if (enabled) {
      const shuffled = fisherYatesShuffleKeepingAnchor(original, anchor);
      this.updateState({
        shuffle: true,
        originalQueue: original,
        queue: shuffled,
        currentIndex: anchor ? 0 : -1,
      });
    } else {
      const restoredIndex = anchor
        ? Math.max(
            0,
            original.findIndex((s) => s.id === anchor.id)
          )
        : -1;
      this.updateState({
        shuffle: false,
        queue: [...original],
        currentIndex: restoredIndex,
      });
    }
  }

  async setRepeat(mode: RepeatMode): Promise<void> {
    this.updateState({ repeat: mode });
  }

  getCurrentState(): PlaybackState {
    return {
      ...this.state,
      queue: [...this.state.queue],
      originalQueue: [...(this.state.originalQueue ?? this.state.queue)],
    };
  }

  onStateChange(listener: StateChangeListener): () => void {
    this.stateListeners.add(listener);
    listener(this.getCurrentState());
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  onTrackChange(listener: TrackChangeListener): () => void {
    this.trackListeners.add(listener);
    return () => {
      this.trackListeners.delete(listener);
    };
  }

  onPositionChange(listener: PositionChangeListener): () => void {
    this.positionListeners.add(listener);
    return () => {
      this.positionListeners.delete(listener);
    };
  }

  async setSoundStudioSettings(settings: SoundStudioSettings): Promise<void> {
    this.studioSettings = settings;
    if (this.audioA && this.audioB) {
      this.studioEngine.applySettings(settings);
    }
    this.applyPlaybackRate(this.audioA);
    this.applyPlaybackRate(this.audioB);
    this.applyPlaybackRate(this.audioPlain);
    this.syncMediaSessionState();
  }

  async getAudioCapabilities(): Promise<PlatformAudioCapabilities> {
    const base = this.studioEngine.getCapabilities();
    return {
      ...base,
      corsBlockedOrigin: this.corsBlockedOrigin,
      ...(this.usePlainFallback
        ? {
            supportsEq: false,
            supportsEffects: false,
            supports8dAudio: false,
            supportsVinylTexture: false,
            supportsStereoBalance: false,
            supportsReverb: false,
            supportsCrossfade: false,
            supportsVisualizer: false,
          }
        : {}),
    };
  }

  async getVisualizerFrame(): Promise<VisualizerFrame | null> {
    return this.studioEngine.getVisualizerFrame();
  }

  private updateState(partial: Partial<PlaybackState>): void {
    this.state = { ...this.state, ...partial };
    this.syncMediaSessionState();
    this.emitState();
  }

  private emitState(): void {
    const snapshot = this.getCurrentState();
    this.stateListeners.forEach((listener) => listener(snapshot));
  }

  private emitTrack(song: Song | null, index: number): void {
    this.trackListeners.forEach((listener) => listener(song, index));
  }

  private emitPosition(): void {
    const { positionSeconds, durationSeconds } = this.state;
    this.syncMediaSessionState();
    this.positionListeners.forEach((listener) => listener(positionSeconds, durationSeconds));
  }
}

export const nativeAudioBridge: NativeAudioBridge = Capacitor.isNativePlatform()
  ? new CapacitorNativeAudioBridge()
  : new WebAudioBridgeFallback();

export async function checkBatteryOptimizationStatus(): Promise<{
  isNative: boolean;
  isUnrestricted: boolean;
}> {
  if (!Capacitor.isNativePlatform()) {
    return { isNative: false, isUnrestricted: false };
  }

  try {
    const res = await SadifyAudio.isIgnoringBatteryOptimizations();
    return { isNative: true, isUnrestricted: Boolean(res.isUnrestricted) };
  } catch {
    return { isNative: true, isUnrestricted: false };
  }
}

export async function openBatteryOptimizationSettings(): Promise<{
  opened: boolean;
  isUnrestricted: boolean;
}> {
  if (!Capacitor.isNativePlatform()) {
    return { opened: false, isUnrestricted: false };
  }

  try {
    const res = await SadifyAudio.openBatteryOptimizationSettings();
    return {
      opened: Boolean(res.opened),
      isUnrestricted: Boolean(res.isUnrestricted),
    };
  } catch {
    return { opened: false, isUnrestricted: false };
  }
}

export async function checkNotificationPermissionStatus(): Promise<{
  isNative: boolean;
  granted: boolean;
}> {
  if (!Capacitor.isNativePlatform()) {
    return { isNative: false, granted: true };
  }

  try {
    const res = await SadifyAudio.getNotificationPermissionStatus();
    return { isNative: true, granted: Boolean(res.granted) };
  } catch {
    return { isNative: true, granted: false };
  }
}

export async function requestLockScreenNotificationPermission(): Promise<{
  granted: boolean;
}> {
  if (!Capacitor.isNativePlatform()) {
    return { granted: true };
  }

  try {
    const res = await SadifyAudio.requestNotificationPermission();
    return { granted: Boolean(res.granted) };
  } catch {
    return { granted: false };
  }
}
