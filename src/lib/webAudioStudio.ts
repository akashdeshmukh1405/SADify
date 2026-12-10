import {
  computeLoFiLowPassCutoffHz,
  DEFAULT_SOUND_STUDIO_SETTINGS,
  EQ_FREQUENCIES,
  type PlatformAudioCapabilities,
  type ReverbPreset,
  type SoundStudioSettings,
  type VisualizerFrame,
} from './soundStudio';

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

export function isIosPwaOrSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return (
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function buildImpulseResponse(
  ctx: AudioContext,
  preset: Exclude<ReverbPreset, 'off'>
): AudioBuffer {
  const specs: Record<
    Exclude<ReverbPreset, 'off'>,
    { seconds: number; decay: number; hfDamping: number }
  > = {
    room: { seconds: 0.45, decay: 3.2, hfDamping: 0.35 },
    hall: { seconds: 1.55, decay: 2.3, hfDamping: 0.25 },
    concert: { seconds: 2.35, decay: 2.0, hfDamping: 0.2 },
    club: { seconds: 0.85, decay: 2.8, hfDamping: 0.15 },
  };
  const cfg = specs[preset];
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * cfg.seconds));
  const buffer = ctx.createBuffer(2, length, sampleRate);

  for (let ch = 0; ch < 2; ch += 1) {
    const channelData = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i += 1) {
      const t = i / length;
      const env = Math.pow(1 - t, cfg.decay);
      const white = Math.random() * 2 - 1;
      lp = lp * (1 - cfg.hfDamping) + white * cfg.hfDamping;
      channelData[i] = lp * env;
    }
  }
  return buffer;
}

function buildVinylNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const seconds = 4;
  const length = sampleRate * seconds;
  const buffer = ctx.createBuffer(2, length, sampleRate);

  for (let ch = 0; ch < 2; ch += 1) {
    const data = buffer.getChannelData(ch);
    let warm1 = 0;
    let warm2 = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      // Smooth two-pole band-limited analog tape warmth (zero single-sample impulse crackle spikes)
      warm1 = warm1 * 0.975 + white * 0.025;
      warm2 = warm2 * 0.96 + warm1 * 0.04;
      data[i] = Math.max(-0.25, Math.min(0.25, warm2 * 0.65));
    }
  }
  return buffer;
}

const BAND_INDEX_GROUPINGS: readonly [number, number][] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [4, 5],
  [5, 6],
  [6, 7],
  [7, 9],
  [9, 11],
  [11, 13],
  [13, 16],
  [16, 19],
  [19, 23],
  [23, 27],
  [27, 32],
  [32, 38],
  [38, 45],
  [45, 53],
  [53, 63],
  [63, 74],
  [74, 86],
  [86, 99],
  [99, 113],
  [113, 128],
];

export class WebAudioStudioEngine {
  private ctx: AudioContext | null = null;
  private sourceA: MediaElementAudioSourceNode | null = null;
  private sourceB: MediaElementAudioSourceNode | null = null;
  private deckGainA: GainNode | null = null;
  private deckGainB: GainNode | null = null;

  private preGain: GainNode | null = null;
  private bassShelf: BiquadFilterNode | null = null;
  private trebleShelf: BiquadFilterNode | null = null;
  private eqBands: BiquadFilterNode[] = [];
  private lofiLowPass: BiquadFilterNode | null = null;
  private loudnessLow: BiquadFilterNode | null = null;
  private loudnessHigh: BiquadFilterNode | null = null;
  private normAgcCompressor: DynamicsCompressorNode | null = null;

  // Virtual surround Haas M/S matrix
  private surroundDirectL: GainNode | null = null;
  private surroundDirectR: GainNode | null = null;
  private surroundCrossL: GainNode | null = null;
  private surroundCrossR: GainNode | null = null;

  // Algorithmic Reverb
  private reverbConvolver: ConvolverNode | null = null;
  private reverbDryGain: GainNode | null = null;
  private reverbWetGain: GainNode | null = null;
  private cachedIrBuffers = new Map<Exclude<ReverbPreset, 'off'>, AudioBuffer>();
  private activeReverbPreset: ReverbPreset = 'off';

  private balancePanner: StereoPannerNode | null = null;
  private autoPanner8d: StereoPannerNode | null = null;
  private pan8dLfo: OscillatorNode | null = null;
  private pan8dDepthGain: GainNode | null = null;

  private vinylSource: AudioBufferSourceNode | null = null;
  private vinylFilterBand: BiquadFilterNode | null = null;
  private vinylGain: GainNode | null = null;
  private playbackActive = false;

  private limiter: DynamicsCompressorNode | null = null;
  private analyser: AnalyserNode | null = null;

  private freqData: Uint8Array<ArrayBuffer> | null = null;
  private timeData: Uint8Array<ArrayBuffer> | null = null;

  private attachedElA: HTMLAudioElement | null = null;
  private attachedElB: HTMLAudioElement | null = null;
  private settings: SoundStudioSettings = { ...DEFAULT_SOUND_STUDIO_SETTINGS };

  public isInitialized(): boolean {
    return Boolean(this.ctx);
  }

  public getCapabilities(): PlatformAudioCapabilities {
    const AudioCtx = getAudioContextConstructor();
    const hasWebAudio = Boolean(AudioCtx);
    const ios = isIosPwaOrSafari();

    let hasStereoPanner = true;
    if (this.ctx) {
      hasStereoPanner = typeof this.ctx.createStereoPanner === 'function';
    } else if (typeof window !== 'undefined') {
      hasStereoPanner = typeof window.StereoPannerNode !== 'undefined';
    }

    return {
      platform: ios ? 'ios' : 'web',
      supportsEq: hasWebAudio,
      supportsEffects: hasWebAudio,
      supportsIndependentPitch: false,
      supportsLinkedSpeedPitch: true,
      supports8dAudio: hasWebAudio && hasStereoPanner,
      supportsVinylTexture: hasWebAudio,
      supportsStereoBalance: hasWebAudio && hasStereoPanner,
      supportsReverb: hasWebAudio,
      supportsCrossfade: true,
      supportsVisualizer: hasWebAudio,
      supportsVolumeNormalization: hasWebAudio,
      deviceEqBands: 10,
      pitchSupportReason: ios
        ? 'Safari / iOS audio engine locks arbitrary independent pitch shifting; Nightcore & Slowed+Reverb couple tape pitch to speed.'
        : 'Browser HTML5 audio uses coupled tape pitch-with-speed for Nightcore & Slowed+Reverb; independent speed/pitch shifting is available in Android APK.',
    };
  }

  public setPlaybackActive(active: boolean): void {
    this.playbackActive = active;
    if (this.ctx) {
      this.applySettings(this.settings);
    }
  }

  public ensureInitialized(
    primaryAudio: HTMLAudioElement,
    secondaryAudio?: HTMLAudioElement | null
  ): boolean {
    const AudioCtx = getAudioContextConstructor();
    if (!AudioCtx) return false;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.buildGraph(primaryAudio, secondaryAudio ?? null);
      this.applySettings(this.settings);
    } else if (secondaryAudio && secondaryAudio !== this.attachedElB && !this.sourceB) {
      try {
        this.sourceB = this.ctx.createMediaElementSource(secondaryAudio);
        this.deckGainB = this.ctx.createGain();
        this.deckGainB.gain.value = 0;
        this.sourceB.connect(this.deckGainB);
        if (this.preGain) {
          this.deckGainB.connect(this.preGain);
        }
        this.attachedElB = secondaryAudio;
      } catch {
        // Non-fatal; single deck fallback remains clean
      }
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }

    return true;
  }

  public async resumeIfNeeded(): Promise<void> {
    if (this.ctx && this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        // Ignore gesture-blocked resume until user interaction
      }
    }
  }

  private buildGraph(
    primaryAudio: HTMLAudioElement,
    secondaryAudio: HTMLAudioElement | null
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;

    this.deckGainA = ctx.createGain();
    this.deckGainA.gain.value = 1;
    this.deckGainB = ctx.createGain();
    this.deckGainB.gain.value = 0;

    if (primaryAudio !== this.attachedElA) {
      this.sourceA = ctx.createMediaElementSource(primaryAudio);
      this.sourceA.connect(this.deckGainA);
      this.attachedElA = primaryAudio;
    }

    if (secondaryAudio && secondaryAudio !== this.attachedElB) {
      this.sourceB = ctx.createMediaElementSource(secondaryAudio);
      this.sourceB.connect(this.deckGainB);
      this.attachedElB = secondaryAudio;
    }

    this.preGain = ctx.createGain();
    this.preGain.gain.value = 1;

    this.bassShelf = ctx.createBiquadFilter();
    this.bassShelf.type = 'lowshelf';
    this.bassShelf.frequency.value = 85;
    this.bassShelf.gain.value = 0;

    this.trebleShelf = ctx.createBiquadFilter();
    this.trebleShelf.type = 'highshelf';
    this.trebleShelf.frequency.value = 6500;
    this.trebleShelf.gain.value = 0;

    this.eqBands = EQ_FREQUENCIES.map((freq, idx) => {
      const filter = ctx.createBiquadFilter();
      if (idx === 0) {
        filter.type = 'lowshelf';
      } else if (idx === EQ_FREQUENCIES.length - 1) {
        filter.type = 'highshelf';
      } else {
        filter.type = 'peaking';
        filter.Q.value = 1.41;
      }
      filter.frequency.value = freq;
      filter.gain.value = 0;
      return filter;
    });

    this.loudnessLow = ctx.createBiquadFilter();
    this.loudnessLow.type = 'lowshelf';
    this.loudnessLow.frequency.value = 70;
    this.loudnessLow.gain.value = 0;

    this.lofiLowPass = ctx.createBiquadFilter();
    this.lofiLowPass.type = 'lowpass';
    this.lofiLowPass.frequency.value = 18000;
    this.lofiLowPass.Q.value = 0.707;

    this.loudnessHigh = ctx.createBiquadFilter();
    this.loudnessHigh.type = 'highshelf';
    this.loudnessHigh.frequency.value = 9500;
    this.loudnessHigh.gain.value = 0;

    this.normAgcCompressor = ctx.createDynamicsCompressor();
    this.normAgcCompressor.threshold.value = 0;
    this.normAgcCompressor.knee.value = 12;
    this.normAgcCompressor.ratio.value = 1;
    this.normAgcCompressor.attack.value = 0.015;
    this.normAgcCompressor.release.value = 0.25;

    // Virtual surround (Haas stereo matrix)
    const splitter = ctx.createChannelSplitter(2);
    const merger = ctx.createChannelMerger(2);
    const delayL = ctx.createDelay(0.05);
    const delayR = ctx.createDelay(0.05);
    delayL.delayTime.value = 0.011;
    delayR.delayTime.value = 0.013;

    this.surroundDirectL = ctx.createGain();
    this.surroundDirectR = ctx.createGain();
    this.surroundCrossL = ctx.createGain();
    this.surroundCrossR = ctx.createGain();
    this.surroundDirectL.gain.value = 1;
    this.surroundDirectR.gain.value = 1;
    this.surroundCrossL.gain.value = 0;
    this.surroundCrossR.gain.value = 0;

    // Reverb dry/wet
    this.reverbConvolver = ctx.createConvolver();
    this.reverbDryGain = ctx.createGain();
    this.reverbWetGain = ctx.createGain();
    this.reverbDryGain.gain.value = 1;
    this.reverbWetGain.gain.value = 0;

    if (typeof ctx.createStereoPanner === 'function') {
      this.balancePanner = ctx.createStereoPanner();
      this.balancePanner.pan.value = 0;

      this.autoPanner8d = ctx.createStereoPanner();
      this.autoPanner8d.pan.value = 0;

      this.pan8dLfo = ctx.createOscillator();
      this.pan8dLfo.type = 'sine';
      this.pan8dLfo.frequency.value = 0.16;

      this.pan8dDepthGain = ctx.createGain();
      this.pan8dDepthGain.gain.value = 0;

      this.pan8dLfo.connect(this.pan8dDepthGain);
      this.pan8dDepthGain.connect(this.autoPanner8d.pan);
      this.pan8dLfo.start();
    }

    // Subtle Lo-Fi vinyl warmth/crackle generator (muted whenever vinylWarmthPct=0 or paused)
    try {
      const vinylBuffer = buildVinylNoiseBuffer(ctx);
      this.vinylSource = ctx.createBufferSource();
      this.vinylSource.buffer = vinylBuffer;
      this.vinylSource.loop = true;

      this.vinylFilterBand = ctx.createBiquadFilter();
      this.vinylFilterBand.type = 'bandpass';
      this.vinylFilterBand.frequency.value = 1850;
      this.vinylFilterBand.Q.value = 0.65;

      this.vinylGain = ctx.createGain();
      this.vinylGain.gain.value = 0;

      this.vinylSource.connect(this.vinylFilterBand);
      this.vinylFilterBand.connect(this.vinylGain);
      this.vinylSource.start();
    } catch {
      this.vinylSource = null;
      this.vinylGain = null;
    }

    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -1.2;
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.001;
    this.limiter.release.value = 0.06;

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.78;
    this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
    this.timeData = new Uint8Array(this.analyser.fftSize);

    // Wire serial chain
    this.deckGainA.connect(this.preGain);
    this.deckGainB.connect(this.preGain);

    this.preGain.connect(this.bassShelf);
    this.bassShelf.connect(this.trebleShelf);

    let cursor: AudioNode = this.trebleShelf;
    for (const band of this.eqBands) {
      cursor.connect(band);
      cursor = band;
    }

    cursor.connect(this.lofiLowPass);
    this.lofiLowPass.connect(this.loudnessLow);
    this.loudnessLow.connect(this.loudnessHigh);
    this.loudnessHigh.connect(this.normAgcCompressor);

    // Wire virtual surround stage
    this.normAgcCompressor.connect(splitter);
    splitter.connect(this.surroundDirectL, 0);
    splitter.connect(this.surroundDirectR, 1);
    splitter.connect(delayL, 0);
    splitter.connect(delayR, 1);
    delayL.connect(this.surroundCrossR);
    delayR.connect(this.surroundCrossL);

    this.surroundDirectL.connect(merger, 0, 0);
    this.surroundCrossL.connect(merger, 0, 0);
    this.surroundDirectR.connect(merger, 0, 1);
    this.surroundCrossR.connect(merger, 0, 1);

    // Wire reverb stage (bypassed cleanly when wetGain = 0)
    merger.connect(this.reverbDryGain);
    merger.connect(this.reverbConvolver);
    this.reverbConvolver.connect(this.reverbWetGain);

    const postReverbTarget: AudioNode = this.balancePanner ?? this.autoPanner8d ?? this.limiter;
    this.reverbDryGain.connect(postReverbTarget);
    this.reverbWetGain.connect(postReverbTarget);

    if (this.balancePanner) {
      this.balancePanner.connect(this.autoPanner8d ?? this.limiter);
    }
    if (this.autoPanner8d) {
      this.autoPanner8d.connect(this.limiter);
    }
    if (this.vinylGain) {
      this.vinylGain.connect(this.limiter);
    }

    this.limiter.connect(this.analyser);
    this.analyser.connect(ctx.destination);
  }

  public setDeckCrossfadeGains(primaryGain: number, secondaryGain: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.deckGainA || !this.deckGainB) return;
    const now = ctx.currentTime;
    this.deckGainA.gain.setTargetAtTime(Math.max(0, Math.min(1, primaryGain)), now, 0.03);
    this.deckGainB.gain.setTargetAtTime(Math.max(0, Math.min(1, secondaryGain)), now, 0.03);
  }

  public rampDeckCrossfade(
    outgoingDeck: 'a' | 'b',
    durationSeconds: number
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.deckGainA || !this.deckGainB) return;
    const dur = Math.max(0.1, durationSeconds);
    const now = ctx.currentTime;
    const outGain = outgoingDeck === 'a' ? this.deckGainA.gain : this.deckGainB.gain;
    const inGain = outgoingDeck === 'a' ? this.deckGainB.gain : this.deckGainA.gain;

    outGain.cancelScheduledValues(now);
    inGain.cancelScheduledValues(now);
    outGain.setValueAtTime(Math.max(0.001, outGain.value), now);
    inGain.setValueAtTime(0.0001, now);
    outGain.linearRampToValueAtTime(0, now + dur);
    inGain.linearRampToValueAtTime(1, now + dur);
  }

  public applySettings(next: SoundStudioSettings): void {
    this.settings = next;
    const ctx = this.ctx;
    if (!ctx) return;

    const now = ctx.currentTime;
    const ramp = 0.025;
    const master = next.masterEnabled;

    // 10-band EQ
    for (let i = 0; i < this.eqBands.length; i += 1) {
      const targetDb = master && next.eqEnabled ? next.bands[i] ?? 0 : 0;
      this.eqBands[i].gain.setTargetAtTime(targetDb, now, ramp);
    }

    // Bass & Treble Boost (0..100% -> 0..+9.5 dB shelf) + Lo-Fi Low-Pass Softening Filter
    const bassDb = master ? (next.bassBoostPct / 100) * 9.5 : 0;
    const trebleDb = master ? (next.trebleBoostPct / 100) * 9.5 : 0;
    this.bassShelf?.gain.setTargetAtTime(bassDb, now, ramp);
    this.trebleShelf?.gain.setTargetAtTime(trebleDb, now, ramp);

    const cutoffHz = master ? computeLoFiLowPassCutoffHz(next.lofiWarmthFilterPct) : 18000;
    this.lofiLowPass?.frequency.setTargetAtTime(
      Math.min(ctx.sampleRate * 0.45, cutoffHz),
      now,
      ramp
    );

    // Loudness Fletcher-Munson contour
    this.loudnessLow?.gain.setTargetAtTime(master && next.loudnessEnabled ? 3.5 : 0, now, ramp);
    this.loudnessHigh?.gain.setTargetAtTime(master && next.loudnessEnabled ? 2.5 : 0, now, ramp);

    // Normalization & AGC + smart headroom trim against heavy boost clipping
    const hasCustomEq = master && next.eqEnabled && next.bands.some((b) => Math.abs(b) >= 0.05);
    const hasEffects = Boolean(
      master &&
        (hasCustomEq ||
          next.bassBoostPct > 0 ||
          next.trebleBoostPct > 0 ||
          next.virtualSurroundPct > 0 ||
          next.spatial8dPct > 0 ||
          next.vinylWarmthPct > 0 ||
          next.lofiWarmthFilterPct > 0 ||
          next.loudnessEnabled ||
          Math.abs(next.stereoBalance) >= 0.01 ||
          next.reverbPreset !== 'off' ||
          next.normalizationEnabled ||
          next.agcEnabled)
    );

    const maxPositiveBoost = Math.max(
      0,
      ...(master && next.eqEnabled ? next.bands : [0])
    );
    const totalPositiveDb =
      maxPositiveBoost + bassDb * 0.65 + trebleDb * 0.3 + (master && next.loudnessEnabled ? 3.5 : 0);
    const boostHeadroomLinear =
      hasEffects && totalPositiveDb > 2.5
        ? Math.pow(10, -Math.min(10.5, (totalPositiveDb - 2.0) * 0.48) / 20)
        : 1.0;

    if (master && (next.normalizationEnabled || next.agcEnabled)) {
      const makeupGain = next.agcEnabled ? 1.18 : 1.12;
      this.preGain?.gain.setTargetAtTime(boostHeadroomLinear * makeupGain, now, ramp);
      this.normAgcCompressor?.threshold.setTargetAtTime(next.agcEnabled ? -22 : -18, now, ramp);
      this.normAgcCompressor?.knee.setTargetAtTime(18, now, ramp);
      this.normAgcCompressor?.ratio.setTargetAtTime(next.agcEnabled ? 4.0 : 2.8, now, ramp);
    } else {
      this.preGain?.gain.setTargetAtTime(boostHeadroomLinear, now, ramp);
      this.normAgcCompressor?.threshold.setTargetAtTime(0, now, ramp);
      this.normAgcCompressor?.ratio.setTargetAtTime(1, now, ramp);
    }

    // Virtual Surround Haas M/S width
    const surroundAmt = master ? next.virtualSurroundPct / 100 : 0;
    this.surroundDirectL?.gain.setTargetAtTime(1 + surroundAmt * 0.2, now, ramp);
    this.surroundDirectR?.gain.setTargetAtTime(1 + surroundAmt * 0.2, now, ramp);
    this.surroundCrossL?.gain.setTargetAtTime(-surroundAmt * 0.4, now, ramp);
    this.surroundCrossR?.gain.setTargetAtTime(-surroundAmt * 0.4, now, ramp);

    // Reverb
    const reverbMode: ReverbPreset = master ? next.reverbPreset : 'off';
    if (reverbMode === 'off') {
      this.reverbDryGain?.gain.setTargetAtTime(1, now, ramp);
      this.reverbWetGain?.gain.setTargetAtTime(0, now, ramp);
      this.activeReverbPreset = 'off';
    } else {
      if (reverbMode !== this.activeReverbPreset && this.reverbConvolver) {
        let buf = this.cachedIrBuffers.get(reverbMode);
        if (!buf) {
          buf = buildImpulseResponse(ctx, reverbMode);
          this.cachedIrBuffers.set(reverbMode, buf);
        }
        this.reverbConvolver.buffer = buf;
        this.activeReverbPreset = reverbMode;
      }
      const wetLevels: Record<Exclude<ReverbPreset, 'off'>, number> = {
        room: 0.22,
        hall: 0.34,
        concert: 0.42,
        club: 0.28,
      };
      const wet = wetLevels[reverbMode];
      this.reverbDryGain?.gain.setTargetAtTime(1 - wet * 0.35, now, ramp);
      this.reverbWetGain?.gain.setTargetAtTime(wet, now, ramp);
    }

    // Stereo Balance
    this.balancePanner?.pan.setTargetAtTime(master ? next.stereoBalance : 0, now, ramp);

    // 8D Audio Smooth LFO Auto-Panning
    if (this.pan8dLfo && this.pan8dDepthGain && this.autoPanner8d) {
      const pct8d = master ? Math.max(0, Math.min(100, next.spatial8dPct)) : 0;
      if (pct8d > 0) {
        const lfoHz = 0.1 + (pct8d / 100) * 0.14;
        const depth = Math.min(0.9, (pct8d / 100) * 0.85);
        this.pan8dLfo.frequency.setTargetAtTime(lfoHz, now, ramp);
        this.pan8dDepthGain.gain.setTargetAtTime(depth, now, ramp);
      } else {
        this.pan8dDepthGain.gain.setTargetAtTime(0, now, ramp);
      }
    }

    // Lo-Fi Vinyl Texture (strictly gated by active playback & master toggle)
    if (this.vinylGain) {
      const vinylPct =
        master && this.playbackActive ? Math.max(0, Math.min(100, next.vinylWarmthPct)) : 0;
      const vinylLinear = vinylPct > 0 ? (vinylPct / 100) * 0.055 : 0;
      this.vinylGain.gain.setTargetAtTime(vinylLinear, now, ramp);
    }

    // Clipping Protection safety limiter (bypassed when Original/neutral so commercial peaks stay clean)
    if (hasEffects && next.clippingProtectionEnabled) {
      this.limiter?.threshold.setTargetAtTime(-0.8, now, ramp);
      this.limiter?.knee.setTargetAtTime(6, now, ramp);
      this.limiter?.ratio.setTargetAtTime(12, now, ramp);
    } else {
      this.limiter?.threshold.setTargetAtTime(0, now, ramp);
      this.limiter?.knee.setTargetAtTime(0, now, ramp);
      this.limiter?.ratio.setTargetAtTime(1, now, ramp);
    }
  }

  public getVisualizerFrame(): VisualizerFrame | null {
    if (!this.analyser || !this.freqData || !this.timeData) {
      return null;
    }

    this.analyser.getByteFrequencyData(this.freqData);
    this.analyser.getByteTimeDomainData(this.timeData);

    const bars = BAND_INDEX_GROUPINGS.map(([start, end]) => {
      let sum = 0;
      let count = 0;
      for (let i = start; i < end && i < this.freqData!.length; i += 1) {
        sum += this.freqData![i];
        count += 1;
      }
      return count > 0 ? Math.min(1, sum / count / 255) : 0;
    });

    const waveform: number[] = [];
    const step = Math.max(1, Math.floor(this.timeData.length / 48));
    for (let i = 0; i < 48; i += 1) {
      const idx = Math.min(this.timeData.length - 1, i * step);
      waveform.push((this.timeData[idx] - 128) / 128);
    }

    return { bars, waveform };
  }
}
