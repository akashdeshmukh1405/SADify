import {
  Activity,
  AudioWaveform,
  Check,
  Disc3,
  Plus,
  Power,
  Radio,
  RotateCcw,
  Sliders,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { usePlayer } from '../../context/PlayerContext';
import { useSoundStudio } from '../../context/SoundStudioContext';
import { nativeAudioBridge } from '../../lib/nativeAudioBridge';
import {
  BUILT_IN_EQ_PRESETS,
  BUILT_IN_LOFI_MODES,
  BUILT_IN_VIBE_MODES,
  computeLoFiLowPassCutoffHz,
  EQ_BAND_LABELS,
  type ReverbPreset,
} from '../../lib/soundStudio';

type StudioSection = 'vibes' | 'lofi' | 'presets' | 'equalizer' | 'effects' | 'visualizer';

const REVERB_OPTIONS: Array<{ id: ReverbPreset; label: string }> = [
  { id: 'off', label: 'Off' },
  { id: 'room', label: 'Room' },
  { id: 'hall', label: 'Hall' },
  { id: 'concert', label: 'Concert' },
  { id: 'club', label: 'Club' },
];

function buildSmoothCurvePath(valuesDb: number[], width: number, height: number): string {
  const padX = 14;
  const usableW = width - padX * 2;
  const pts = valuesDb.map((db, i) => {
    const x = padX + (i / Math.max(1, valuesDb.length - 1)) * usableW;
    const clamped = Math.max(-14, Math.min(14, db));
    const y = height / 2 - (clamped / 14) * (height * 0.4);
    return { x, y };
  });

  if (pts.length === 0) return '';
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const midX = (pts[i].x + pts[i + 1].x) / 2;
    const midY = (pts[i].y + pts[i + 1].y) / 2;
    d += ` Q ${pts[i].x.toFixed(1)} ${pts[i].y.toFixed(1)} ${midX.toFixed(1)} ${midY.toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

export function SoundStudioModal() {
  const { currentSong, isPlaying } = usePlayer();
  const {
    settings,
    effectiveSettings,
    capabilities,
    isStudioOpen,
    closeStudio,
    updateSettings,
    selectVibeMode,
    selectLoFiMode,
    selectPreset,
    updateBand,
    saveCustomPreset,
    deleteCustomPreset,
    resetStudio,
  } = useSoundStudio();

  const [section, setSection] = useState<StudioSection>('vibes');
  const [newPresetName, setNewPresetName] = useState('');
  const [savePromptOpen, setSavePromptOpen] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Combined visual response curve (EQ + Bass/Treble/Loudness contour preview after Vibe Intensity scaling)
  const combinedCurveBands = useMemo(() => {
    if (!effectiveSettings.masterEnabled) {
      return new Array(10).fill(0) as number[];
    }
    return effectiveSettings.bands.map((bandDb, idx) => {
      let total = effectiveSettings.eqEnabled ? bandDb : 0;
      if (idx <= 1) total += (effectiveSettings.bassBoostPct / 100) * (idx === 0 ? 5.5 : 4.2);
      if (idx >= 8) total += (effectiveSettings.trebleBoostPct / 100) * (idx === 9 ? 5.5 : 4.0);
      if (effectiveSettings.loudnessEnabled && (idx <= 1 || idx >= 8)) total += 2.2;
      return Math.max(-14, Math.min(14, total));
    });
  }, [effectiveSettings]);

  const curvePath = useMemo(() => buildSmoothCurvePath(combinedCurveBands, 340, 108), [combinedCurveBands]);
  const curveFillPath = useMemo(() => {
    if (!curvePath) return '';
    return `${curvePath} L 326 108 L 14 108 Z`;
  }, [curvePath]);

  // Battery-aware Live Visualizer animation loop: runs ONLY when panel + visualizer tab are open and visible
  useEffect(() => {
    if (!isStudioOpen || section !== 'visualizer' || !settings.visualizerEnabled) {
      return;
    }

    let rafId = 0;
    let lastFrameMs = 0;
    let active = true;
    const isNative = capabilities.platform === 'android';
    const minIntervalMs = isNative ? 75 : 33; // ~13 fps native bridge, ~30 fps Web Audio canvas

    const drawIdleBaseline = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.28)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();
    };

    const tick = async (ts: number) => {
      if (!active) return;
      if (document.visibilityState !== 'visible') {
        rafId = window.requestAnimationFrame((nextTs) => void tick(nextTs));
        return;
      }

      if (ts - lastFrameMs >= minIntervalMs) {
        lastFrameMs = ts;
        const canvas = canvasRef.current;
        if (canvas) {
          const ctx = canvas.getContext('2d');
          const frame = isPlaying ? await nativeAudioBridge.getVisualizerFrame() : null;
          if (ctx) {
            const w = canvas.width;
            const h = canvas.height;
            ctx.clearRect(0, 0, w, h);

            if (!frame) {
              drawIdleBaseline();
            } else if (settings.visualizerMode === 'waveform') {
              const pts = frame.waveform;
              const grad = ctx.createLinearGradient(0, 0, w, 0);
              grad.addColorStop(0, '#6366F1');
              grad.addColorStop(0.5, '#10B981');
              grad.addColorStop(1, '#34D399');
              ctx.strokeStyle = grad;
              ctx.lineWidth = 2.5;
              ctx.beginPath();
              for (let i = 0; i < pts.length; i += 1) {
                const x = (i / Math.max(1, pts.length - 1)) * w;
                const y = h / 2 + pts[i] * (h * 0.42);
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.stroke();
            } else {
              const bars = frame.bars;
              const gap = 4;
              const barW = Math.max(4, (w - gap * (bars.length + 1)) / bars.length);
              for (let i = 0; i < bars.length; i += 1) {
                const v = Math.max(0.06, Math.min(1, bars[i]));
                const barH = Math.max(6, v * (h - 16));
                const x = gap + i * (barW + gap);
                const y = h - barH - 6;
                const grad = ctx.createLinearGradient(0, y, 0, h);
                grad.addColorStop(0, '#34D399');
                grad.addColorStop(0.55, '#10B981');
                grad.addColorStop(1, '#6366F1');
                ctx.fillStyle = grad;
                ctx.beginPath();
                ctx.roundRect(x, y, barW, barH, 3);
                ctx.fill();
              }
            }
          }
        }
      }

      if (active) {
        rafId = window.requestAnimationFrame((nextTs) => void tick(nextTs));
      }
    };

    drawIdleBaseline();
    rafId = window.requestAnimationFrame((ts) => void tick(ts));

    return () => {
      active = false;
      window.cancelAnimationFrame(rafId);
    };
  }, [
    isStudioOpen,
    section,
    settings.visualizerEnabled,
    settings.visualizerMode,
    isPlaying,
    capabilities.platform,
  ]);

  if (!isStudioOpen) {
    return null;
  }

  const activePresetLabel = settings.presetId.startsWith('custom:')
    ? settings.customPresets.find((c) => c.id === settings.presetId)?.name ?? 'Custom'
    : BUILT_IN_EQ_PRESETS.find((p) => p.id === settings.presetId)?.name ?? 'Normal / Original';

  const activeVibeDef =
    BUILT_IN_VIBE_MODES.find((v) => v.id === settings.vibeMode) ?? BUILT_IN_VIBE_MODES[0];
  const headerSubtitleMode =
    settings.vibeMode !== 'original' && settings.vibeMode !== 'custom'
      ? `${activeVibeDef.name}${settings.vibeIntensityPct < 100 ? ` (${settings.vibeIntensityPct}%)` : ''}`
      : activePresetLabel;

  const handleSaveCustom = () => {
    if (!newPresetName.trim()) return;
    saveCustomPreset(newPresetName);
    setNewPresetName('');
    setSavePromptOpen(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="SADify Sound Studio"
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/80 backdrop-blur-md md:items-center md:p-6"
    >
      <div className="flex h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-white/10 bg-bg-primary shadow-2xl pb-safe md:h-[min(860px,calc(100dvh-3rem))] md:rounded-3xl">
        {/* Studio Header */}
        <header className="flex items-center justify-between gap-3 border-b border-white/10 bg-bg-elevated px-4 py-3.5 md:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-accent-primary/15 text-accent-primary">
              <Sliders className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-base font-bold text-text-primary">
                  SADify Sound Studio
                </h2>
                <span className="hidden rounded-full bg-accent-primary/15 px-2 py-0.5 text-[10px] font-semibold text-accent-primary sm:inline-block">
                  {capabilities.platform.toUpperCase()} DSP
                </span>
              </div>
              <p className="truncate text-[11px] text-text-muted">
                {currentSong
                  ? `${currentSong.title} • ${headerSubtitleMode}`
                  : headerSubtitleMode}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => updateSettings({ masterEnabled: !settings.masterEnabled })}
              aria-pressed={settings.masterEnabled}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors ${
                settings.masterEnabled
                  ? 'bg-accent-primary text-bg-primary'
                  : 'border border-white/10 bg-bg-elevated text-text-muted'
              }`}
            >
              <Power className="h-3.5 w-3.5" />
              {settings.masterEnabled ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              onClick={closeStudio}
              aria-label="Close Sound Studio"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-bg-elevated text-text-muted hover:text-text-primary"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* 6 Section Tabs */}
        <nav
          aria-label="Sound Studio sections"
          className="grid grid-cols-3 gap-1 border-b border-white/5 bg-[#0E1117]/80 px-2 py-2 sm:grid-cols-6 md:px-6"
        >
          {(
            [
              { id: 'vibes', label: 'Vibe Modes', icon: Disc3 },
              { id: 'lofi', label: 'Lo-Fi', icon: Radio },
              { id: 'presets', label: 'Presets', icon: Sparkles },
              { id: 'equalizer', label: 'Equalizer', icon: Sliders },
              { id: 'effects', label: 'Effects', icon: Volume2 },
              { id: 'visualizer', label: 'Visualizer', icon: AudioWaveform },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = section === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSection(id)}
                className={`flex min-h-[38px] items-center justify-center gap-1 rounded-xl px-1.5 text-[10px] font-semibold transition-colors sm:text-[11px] ${
                  active
                    ? 'bg-accent-primary/15 text-accent-primary'
                    : 'text-text-muted hover:bg-bg-elevated hover:text-text-primary'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </nav>

        {/* Scrollable Section Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 md:px-6">
          {!settings.masterEnabled && (
            <div className="mb-3 rounded-2xl border border-amber-400/25 bg-amber-400/10 px-3.5 py-2.5 text-xs text-amber-200">
              Sound Studio master bypass is OFF — audio plays unmodified until turned ON.
            </div>
          )}

          {capabilities.corsBlockedOrigin && (
            <div className="mb-3 rounded-2xl border border-amber-400/30 bg-amber-400/10 px-3.5 py-2.5 text-xs text-amber-200">
              Stream CORS header missing for{' '}
              <code className="rounded bg-black/30 px-1 py-0.5">
                {capabilities.corsBlockedOrigin}
              </code>{' '}
              — playback switched to direct mode so songs stay audible. Add this origin to your
              Cloudflare R2 CORS <code>AllowedOrigins</code> list to enable browser EQ, Vibe Modes
              &amp; Visualizer on online streams.
            </div>
          )}

          {/* 0. VIBE MODES SECTION */}
          {section === 'vibes' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-bg-elevated p-3.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-text-muted">
                      Active Vibe
                    </span>
                    <span className="rounded-full bg-accent-primary/15 px-2.5 py-0.5 text-[11px] font-bold text-accent-primary">
                      {activeVibeDef.name}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-text-muted">{activeVibeDef.tagline}</p>
                </div>

                {settings.vibeMode !== 'original' && (
                  <button
                    type="button"
                    onClick={() => selectVibeMode('original')}
                    className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border border-white/10 bg-bg-primary px-3 text-xs font-semibold text-text-primary hover:border-accent-primary/40 hover:text-accent-primary"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Original
                  </button>
                )}
              </div>

              {/* Overall Vibe Intensity Control */}
              <div className="space-y-3 rounded-2xl border border-white/5 bg-bg-elevated p-3.5">
                <div>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="font-semibold text-text-primary">
                      Vibe Intensity
                    </span>
                    <span className="font-mono text-accent-primary">
                      {settings.vibeMode === 'original'
                        ? 'Original (0%)'
                        : `${settings.vibeIntensityPct}%`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    step={5}
                    disabled={
                      settings.vibeMode === 'original' ||
                      settings.vibeMode === 'custom' ||
                      !capabilities.supportsEffects
                    }
                    value={settings.vibeIntensityPct}
                    onChange={(e) =>
                      updateSettings({ vibeIntensityPct: Number(e.target.value) })
                    }
                    aria-label="Vibe Intensity"
                    className="h-2 w-full cursor-pointer accent-accent-primary disabled:opacity-40"
                  />
                  <p className="mt-1 text-[10px] text-text-muted">
                    {settings.vibeMode === 'custom'
                      ? 'Custom mode uses exact slider values below; pick a Vibe card to use global Vibe Intensity.'
                      : 'Scale the entire active vibe smoothly in real time without stopping playback.'}
                  </p>
                </div>

                {!capabilities.supportsIndependentPitch &&
                  effectiveSettings.linkPitchWithSpeed &&
                  Math.abs(effectiveSettings.playbackSpeed - 1) > 0.01 && (
                    <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200">
                      Coupled tape pitch active: {effectiveSettings.playbackSpeed.toFixed(2)}x speed naturally shifts pitch in your browser (Android APK additionally supports independent speed &amp; semitone control).
                    </div>
                  )}
              </div>

              {/* 13 One-Click Vibe Mode Cards */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {BUILT_IN_VIBE_MODES.map((vibe) => {
                  const active = settings.masterEnabled && settings.vibeMode === vibe.id;
                  return (
                    <button
                      key={vibe.id}
                      type="button"
                      onClick={() => selectVibeMode(vibe.id)}
                      aria-pressed={active}
                      className={`group flex flex-col justify-between rounded-2xl border p-3 text-left transition-all ${
                        active
                          ? 'border-accent-primary bg-accent-primary/15 shadow-glow'
                          : 'border-white/5 bg-bg-elevated hover:border-white/15 hover:bg-bg-surface'
                      }`}
                    >
                      <div className="flex w-full items-start justify-between gap-1.5">
                        <span
                          className={`text-xs font-bold leading-snug ${
                            active ? 'text-accent-primary' : 'text-text-primary'
                          }`}
                        >
                          {vibe.name}
                        </span>
                        {active && <Check className="h-3.5 w-3.5 shrink-0 text-accent-primary" />}
                      </div>

                      <p className="mt-1 line-clamp-2 text-[10px] leading-relaxed text-text-muted">
                        {vibe.tagline}
                      </p>

                      <span
                        className={`mt-2 inline-block w-fit rounded-full px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${
                          active
                            ? 'bg-accent-primary/20 text-accent-primary'
                            : 'bg-bg-primary text-text-muted'
                        }`}
                      >
                        {vibe.badge}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Customize Individual Vibe Effects */}
              <div className="space-y-3 rounded-2xl border border-white/5 bg-bg-elevated p-3.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted">
                    Customize Effect Intensities
                  </h3>
                  <button
                    type="button"
                    onClick={() => setSection('equalizer')}
                    className="text-[11px] font-semibold text-accent-primary hover:underline"
                  >
                    10-Band EQ →
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <div className="mb-1 flex justify-between text-xs">
                      <span className="font-semibold text-text-primary">Bass Boost</span>
                      <span className="font-mono text-accent-primary">
                        {effectiveSettings.bassBoostPct}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      disabled={!capabilities.supportsEffects}
                      value={effectiveSettings.bassBoostPct}
                      onChange={(e) => updateSettings({ bassBoostPct: Number(e.target.value) })}
                      aria-label="Vibe Bass Boost"
                      className="h-2 w-full cursor-pointer accent-accent-primary disabled:opacity-40"
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex justify-between text-xs">
                      <span className="font-semibold text-text-primary">Treble Boost</span>
                      <span className="font-mono text-accent-primary">
                        {effectiveSettings.trebleBoostPct}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      disabled={!capabilities.supportsEffects}
                      value={effectiveSettings.trebleBoostPct}
                      onChange={(e) => updateSettings({ trebleBoostPct: Number(e.target.value) })}
                      aria-label="Vibe Treble Boost"
                      className="h-2 w-full cursor-pointer accent-accent-primary disabled:opacity-40"
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex justify-between text-xs">
                      <span className="font-semibold text-text-primary">8D Auto-Pan Movement</span>
                      <span className="font-mono text-accent-primary">
                        {capabilities.supports8dAudio === false
                          ? 'Unavailable'
                          : `${effectiveSettings.spatial8dPct}%`}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      disabled={capabilities.supports8dAudio === false}
                      value={effectiveSettings.spatial8dPct}
                      onChange={(e) => updateSettings({ spatial8dPct: Number(e.target.value) })}
                      aria-label="8D Auto-Pan Movement"
                      className="h-2 w-full cursor-pointer accent-accent-primary disabled:opacity-40"
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex justify-between text-xs">
                      <span className="font-semibold text-text-primary">Lo-Fi Vinyl Warmth</span>
                      <span className="font-mono text-accent-primary">
                        {capabilities.supportsVinylTexture === false
                          ? 'Unavailable'
                          : `${effectiveSettings.vinylWarmthPct}%`}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      disabled={capabilities.supportsVinylTexture === false}
                      value={effectiveSettings.vinylWarmthPct}
                      onChange={(e) => updateSettings({ vinylWarmthPct: Number(e.target.value) })}
                      aria-label="Lo-Fi Vinyl Warmth"
                      className="h-2 w-full cursor-pointer accent-accent-primary disabled:opacity-40"
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex justify-between text-xs">
                      <span className="font-semibold text-text-primary">Virtual Surround</span>
                      <span className="font-mono text-accent-primary">
                        {effectiveSettings.virtualSurroundPct}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      disabled={!capabilities.supportsEffects}
                      value={effectiveSettings.virtualSurroundPct}
                      onChange={(e) =>
                        updateSettings({ virtualSurroundPct: Number(e.target.value) })
                      }
                      aria-label="Vibe Virtual Surround"
                      className="h-2 w-full cursor-pointer accent-accent-primary disabled:opacity-40"
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex justify-between text-xs">
                      <span className="font-semibold text-text-primary">Playback Speed</span>
                      <span className="font-mono text-accent-primary">
                        {effectiveSettings.playbackSpeed.toFixed(2)}x
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={2.0}
                      step={0.05}
                      value={effectiveSettings.playbackSpeed}
                      onChange={(e) => updateSettings({ playbackSpeed: Number(e.target.value) })}
                      aria-label="Vibe Playback Speed"
                      className="h-2 w-full cursor-pointer accent-accent-primary"
                    />
                  </div>
                </div>

                <div>
                  <p className="mb-1.5 text-xs font-semibold text-text-primary">
                    Reverb Environment
                  </p>
                  <div className="grid grid-cols-5 gap-1.5">
                    {REVERB_OPTIONS.map((opt) => {
                      const active = effectiveSettings.reverbPreset === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={!capabilities.supportsReverb}
                          onClick={() => updateSettings({ reverbPreset: opt.id })}
                          className={`min-h-[34px] rounded-xl text-[11px] font-semibold transition-colors disabled:opacity-40 ${
                            active
                              ? 'bg-accent-primary text-bg-primary'
                              : 'border border-white/10 bg-bg-primary text-text-muted hover:text-text-primary'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 1. DEDICATED ADVANCED LO-FI STUDIO SECTION */}
          {section === 'lofi' && (
            <div className="space-y-4">
              {/* Lo-Fi Header + Quick Reset to Original */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-bg-elevated p-3.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-text-muted">
                      Advanced Lo-Fi Engine
                    </span>
                    <span className="rounded-full bg-accent-primary/15 px-2.5 py-0.5 text-[11px] font-bold text-accent-primary">
                      {settings.vibeMode === 'lofi' && settings.lofiPresetId
                        ? BUILT_IN_LOFI_MODES.find((m) => m.id === settings.lofiPresetId)?.name ??
                          'Lo-Fi Active'
                        : effectiveSettings.lofiWarmthFilterPct > 0 || effectiveSettings.vinylWarmthPct > 0
                          ? 'Custom Lo-Fi'
                          : 'Off'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-text-muted">
                    Real-time analog low-pass warmth, reduced highs, slowed tape speed &amp; vinyl crackle.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => selectVibeMode('original')}
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border border-white/10 bg-bg-primary px-3 text-xs font-semibold text-text-primary hover:border-accent-primary/40 hover:text-accent-primary"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset to Original
                </button>
              </div>

              {/* 4 Lo-Fi Presets */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {BUILT_IN_LOFI_MODES.map((lofi) => {
                  const active =
                    settings.masterEnabled &&
                    settings.vibeMode === 'lofi' &&
                    settings.lofiPresetId === lofi.id;
                  return (
                    <button
                      key={lofi.id}
                      type="button"
                      onClick={() => selectLoFiMode(lofi.id)}
                      aria-pressed={active}
                      className={`flex flex-col justify-between rounded-2xl border p-3.5 text-left transition-all ${
                        active
                          ? 'border-accent-primary bg-accent-primary/15 shadow-glow'
                          : 'border-white/5 bg-bg-elevated hover:border-white/15 hover:bg-bg-surface'
                      }`}
                    >
                      <div className="flex w-full items-start justify-between gap-2">
                        <span
                          className={`text-sm font-bold ${
                            active ? 'text-accent-primary' : 'text-text-primary'
                          }`}
                        >
                          {lofi.name}
                        </span>
                        {active && <Check className="h-4 w-4 shrink-0 text-accent-primary" />}
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-text-muted">
                        {lofi.tagline}
                      </p>
                      <span
                        className={`mt-2.5 inline-block w-fit rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                          active
                            ? 'bg-accent-primary/20 text-accent-primary'
                            : 'bg-bg-primary text-text-muted'
                        }`}
                      >
                        {lofi.badge}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Adjustable Lo-Fi Intensity + Vinyl Crackle + Warmth + Speed */}
              <div className="space-y-3.5 rounded-2xl border border-white/5 bg-bg-elevated p-3.5">
                <div>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="font-semibold text-text-primary">
                      Lo-Fi Intensity
                    </span>
                    <span className="font-mono text-accent-primary">
                      {settings.vibeMode === 'lofi'
                        ? `${settings.vibeIntensityPct}%`
                        : 'Select a Lo-Fi preset or adjust sliders'}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    step={5}
                    disabled={settings.vibeMode !== 'lofi' || !capabilities.supportsEffects}
                    value={settings.vibeIntensityPct}
                    onChange={(e) => updateSettings({ vibeIntensityPct: Number(e.target.value) })}
                    aria-label="Lo-Fi Intensity"
                    className="h-2 w-full cursor-pointer accent-accent-primary disabled:opacity-40"
                  />
                </div>

                {/* Vinyl Crackle Toggle + Slider */}
                <div className="rounded-2xl border border-white/5 bg-bg-primary/60 p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-text-primary">
                        Vinyl Crackle Effect
                      </p>
                      <p className="text-[10px] text-text-muted">
                        Subtle procedural dust &amp; vinyl warmth (active only during playback)
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={capabilities.supportsVinylTexture === false}
                      onClick={() =>
                        updateSettings({
                          vinylWarmthPct: effectiveSettings.vinylWarmthPct > 0 ? 0 : 40,
                        })
                      }
                      aria-pressed={effectiveSettings.vinylWarmthPct > 0}
                      className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-bold transition-colors disabled:opacity-40 ${
                        effectiveSettings.vinylWarmthPct > 0
                          ? 'bg-accent-primary text-bg-primary'
                          : 'bg-bg-elevated text-text-muted'
                      }`}
                    >
                      {capabilities.supportsVinylTexture === false
                        ? 'Unavailable'
                        : effectiveSettings.vinylWarmthPct > 0
                          ? `ON (${effectiveSettings.vinylWarmthPct}%)`
                          : 'OFF'}
                    </button>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    disabled={capabilities.supportsVinylTexture === false}
                    value={effectiveSettings.vinylWarmthPct}
                    onChange={(e) => updateSettings({ vinylWarmthPct: Number(e.target.value) })}
                    aria-label="Vinyl Crackle Intensity"
                    className="h-2 w-full cursor-pointer accent-accent-primary disabled:opacity-40"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <div className="mb-1 flex justify-between text-xs">
                      <span className="font-semibold text-text-primary">Warm Bass</span>
                      <span className="font-mono text-accent-primary">
                        {effectiveSettings.bassBoostPct}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      disabled={!capabilities.supportsEffects}
                      value={effectiveSettings.bassBoostPct}
                      onChange={(e) => updateSettings({ bassBoostPct: Number(e.target.value) })}
                      aria-label="Lo-Fi Warm Bass"
                      className="h-2 w-full cursor-pointer accent-accent-primary disabled:opacity-40"
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex justify-between text-xs">
                      <span className="font-semibold text-text-primary">
                        High-Frequency Softening
                      </span>
                      <span className="font-mono text-accent-primary">
                        {effectiveSettings.lofiWarmthFilterPct === 0
                          ? 'Bypass'
                          : `${(computeLoFiLowPassCutoffHz(effectiveSettings.lofiWarmthFilterPct) / 1000).toFixed(1)} kHz`}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      disabled={!capabilities.supportsEffects}
                      value={effectiveSettings.lofiWarmthFilterPct}
                      onChange={(e) =>
                        updateSettings({ lofiWarmthFilterPct: Number(e.target.value) })
                      }
                      aria-label="High-Frequency Softening Filter"
                      className="h-2 w-full cursor-pointer accent-accent-primary disabled:opacity-40"
                    />
                  </div>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="font-semibold text-text-primary">
                      Lo-Fi Playback Speed
                    </span>
                    <span className="font-mono text-accent-primary">
                      {effectiveSettings.playbackSpeed.toFixed(2)}x
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.65}
                    max={1.15}
                    step={0.01}
                    value={Math.min(1.15, Math.max(0.65, effectiveSettings.playbackSpeed))}
                    onChange={(e) => updateSettings({ playbackSpeed: Number(e.target.value) })}
                    aria-label="Lo-Fi Playback Speed"
                    className="h-2 w-full cursor-pointer accent-accent-primary"
                  />
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {[0.8, 0.85, 0.9, 0.95, 1.0].map((spd) => (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => updateSettings({ playbackSpeed: spd })}
                        className={`rounded-lg px-2.5 py-1 text-[10px] font-semibold ${
                          Math.abs(effectiveSettings.playbackSpeed - spd) < 0.015
                            ? 'bg-accent-primary/20 text-accent-primary'
                            : 'bg-bg-primary text-text-muted'
                        }`}
                      >
                        {spd.toFixed(2)}x
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="mb-1.5 text-xs font-semibold text-text-primary">
                    Lo-Fi Reverb Atmosphere
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['off', 'room', 'hall'] as const).map((revId) => {
                      const active = effectiveSettings.reverbPreset === revId;
                      return (
                        <button
                          key={revId}
                          type="button"
                          disabled={!capabilities.supportsReverb}
                          onClick={() => updateSettings({ reverbPreset: revId })}
                          className={`min-h-[34px] rounded-xl text-[11px] font-semibold capitalize transition-colors disabled:opacity-40 ${
                            active
                              ? 'bg-accent-primary text-bg-primary'
                              : 'border border-white/10 bg-bg-primary text-text-muted hover:text-text-primary'
                          }`}
                        >
                          {revId === 'off' ? 'Dry (Off)' : `${revId} Reverb`}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 2. PRESETS SECTION */}
          {section === 'presets' && (
            <div className="space-y-4">
              {settings.customPresets.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted">
                    Your Custom Presets
                  </h3>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {settings.customPresets.map((preset) => {
                      const active = settings.presetId === preset.id;
                      return (
                        <div
                          key={preset.id}
                          className={`flex items-center justify-between gap-2 rounded-2xl border p-3 transition-colors ${
                            active
                              ? 'border-accent-primary bg-accent-primary/15'
                              : 'border-white/5 bg-bg-elevated'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => selectPreset(preset.id)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <p className="truncate text-xs font-bold text-text-primary">
                              {preset.name}
                            </p>
                            <p className="text-[10px] text-text-muted">
                              Saved Custom Curve
                            </p>
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteCustomPreset(preset.id)}
                            aria-label={`Delete preset ${preset.name}`}
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-text-muted hover:bg-rose-500/15 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted">
                    Studio Presets (18 Profiles)
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setSection('equalizer');
                      setSavePromptOpen(true);
                    }}
                    className="inline-flex items-center gap-1 rounded-xl bg-bg-elevated px-2.5 py-1 text-[11px] font-semibold text-accent-primary hover:bg-bg-surface"
                  >
                    <Plus className="h-3 w-3" />
                    Save Custom
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {BUILT_IN_EQ_PRESETS.map((preset) => {
                    const active = settings.presetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => selectPreset(preset.id)}
                        className={`flex flex-col justify-between rounded-2xl border p-3 text-left transition-all ${
                          active
                            ? 'border-accent-primary bg-accent-primary/15 shadow-sm'
                            : 'border-white/5 bg-bg-elevated hover:border-white/15'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-1">
                          <span
                            className={`text-xs font-bold ${
                              active ? 'text-accent-primary' : 'text-text-primary'
                            }`}
                          >
                            {preset.name}
                          </span>
                          {active && <Check className="h-3.5 w-3.5 shrink-0 text-accent-primary" />}
                        </div>
                        <p className="mt-1 line-clamp-2 text-[10px] leading-snug text-text-muted">
                          {preset.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* 2. EQUALIZER SECTION */}
          {section === 'equalizer' && (
            <div className="space-y-4">
              {/* Top EQ Controls + Save Preset */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/5 bg-bg-elevated p-3">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => updateSettings({ eqEnabled: !settings.eqEnabled })}
                    className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                      settings.eqEnabled
                        ? 'bg-accent-primary text-bg-primary'
                        : 'bg-bg-primary text-text-muted'
                    }`}
                  >
                    EQ {settings.eqEnabled ? 'ON' : 'OFF'}
                  </button>
                  <span className="text-xs font-semibold text-text-primary">
                    {activePresetLabel}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setSavePromptOpen((v) => !v)}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-accent-primary/30 bg-accent-primary/10 px-3 text-xs font-semibold text-accent-primary hover:bg-accent-primary/20"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Save Preset
                </button>
              </div>

              {savePromptOpen && (
                <div className="flex gap-2 rounded-2xl border border-accent-primary/30 bg-bg-elevated p-3">
                  <input
                    type="text"
                    maxLength={40}
                    value={newPresetName}
                    onChange={(e) => setNewPresetName(e.target.value)}
                    placeholder="Name custom preset (e.g. Late Night Bass)"
                    className="min-h-[40px] flex-1 rounded-xl border border-white/10 bg-bg-primary px-3 text-xs text-text-primary focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleSaveCustom}
                    className="min-h-[40px] rounded-xl bg-accent-primary px-4 text-xs font-semibold text-bg-primary"
                  >
                    Save
                  </button>
                </div>
              )}

              {/* Real-Time SVG Frequency Response Graph */}
              <div className="rounded-2xl border border-white/5 bg-bg-elevated p-3">
                <div className="mb-1 flex items-center justify-between text-[10px] text-text-muted">
                  <span>+12 dB</span>
                  <span className="font-semibold text-accent-primary">
                    Real-Time Frequency Response Curve
                  </span>
                  <span>-12 dB</span>
                </div>
                <svg
                  viewBox="0 0 340 108"
                  className="h-24 w-full overflow-visible"
                  role="img"
                  aria-label="10-band equalizer frequency response curve"
                >
                  <defs>
                    <linearGradient id="eqCurveFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#10B981" stopOpacity="0.35" />
                      <stop offset="100%" stopColor="#10B981" stopOpacity="0.02" />
                    </linearGradient>
                  </defs>
                  <line x1="14" y1="22" x2="326" y2="22" stroke="rgba(255,255,255,0.06)" />
                  <line
                    x1="14"
                    y1="54"
                    x2="326"
                    y2="54"
                    stroke="rgba(255,255,255,0.14)"
                    strokeDasharray="3 3"
                  />
                  <line x1="14" y1="86" x2="326" y2="86" stroke="rgba(255,255,255,0.06)" />
                  {curveFillPath && <path d={curveFillPath} fill="url(#eqCurveFill)" />}
                  {curvePath && (
                    <path
                      d={curvePath}
                      fill="none"
                      stroke="#10B981"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                    />
                  )}
                </svg>
              </div>

              {/* 10-Band Interactive Sliders */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {EQ_BAND_LABELS.map((label, idx) => {
                  const val = effectiveSettings.bands[idx] ?? 0;
                  return (
                    <div
                      key={label}
                      className="rounded-2xl border border-white/5 bg-bg-elevated px-3.5 py-2.5"
                    >
                      <div className="mb-1 flex items-center justify-between text-xs">
                        <span className="font-semibold text-text-primary">{label}</span>
                        <span
                          className={`font-mono text-[11px] font-bold tabular-nums ${
                            val > 0
                              ? 'text-accent-primary'
                              : val < 0
                                ? 'text-amber-300'
                                : 'text-text-muted'
                          }`}
                        >
                          {val > 0 ? `+${val.toFixed(1)}` : val.toFixed(1)} dB
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-12}
                        max={12}
                        step={0.5}
                        disabled={!settings.masterEnabled || !settings.eqEnabled}
                        value={val}
                        onChange={(e) => updateBand(idx, Number(e.target.value))}
                        aria-label={`${label} gain`}
                        className="h-2 w-full cursor-pointer accent-accent-primary disabled:opacity-40"
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 3. SOUND EFFECTS SECTION */}
          {section === 'effects' && (
            <div className="space-y-4">
              {/* Sliders Card */}
              <div className="space-y-3 rounded-2xl border border-white/5 bg-bg-elevated p-3.5">
                <div>
                  <div className="mb-1 flex justify-between text-xs">
                    <span className="font-semibold text-text-primary">Bass Boost</span>
                    <span className="font-mono text-accent-primary">{effectiveSettings.bassBoostPct}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    disabled={!capabilities.supportsEffects}
                    value={effectiveSettings.bassBoostPct}
                    onChange={(e) => updateSettings({ bassBoostPct: Number(e.target.value) })}
                    aria-label="Bass Boost"
                    className="h-2 w-full cursor-pointer accent-accent-primary disabled:opacity-40"
                  />
                </div>

                <div>
                  <div className="mb-1 flex justify-between text-xs">
                    <span className="font-semibold text-text-primary">Treble Boost</span>
                    <span className="font-mono text-accent-primary">{effectiveSettings.trebleBoostPct}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    disabled={!capabilities.supportsEffects}
                    value={effectiveSettings.trebleBoostPct}
                    onChange={(e) => updateSettings({ trebleBoostPct: Number(e.target.value) })}
                    aria-label="Treble Boost"
                    className="h-2 w-full cursor-pointer accent-accent-primary disabled:opacity-40"
                  />
                </div>

                <div>
                  <div className="mb-1 flex justify-between text-xs">
                    <span className="font-semibold text-text-primary">Virtual Surround</span>
                    <span className="font-mono text-accent-primary">
                      {effectiveSettings.virtualSurroundPct}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    disabled={!capabilities.supportsEffects}
                    value={effectiveSettings.virtualSurroundPct}
                    onChange={(e) =>
                      updateSettings({ virtualSurroundPct: Number(e.target.value) })
                    }
                    aria-label="Virtual Surround"
                    className="h-2 w-full cursor-pointer accent-accent-primary disabled:opacity-40"
                  />
                </div>

                <div>
                  <div className="mb-1 flex justify-between text-xs">
                    <span className="font-semibold text-text-primary">8D Auto-Pan Movement</span>
                    <span className="font-mono text-accent-primary">
                      {capabilities.supports8dAudio === false
                        ? 'Unavailable'
                        : `${effectiveSettings.spatial8dPct}%`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    disabled={capabilities.supports8dAudio === false}
                    value={effectiveSettings.spatial8dPct}
                    onChange={(e) => updateSettings({ spatial8dPct: Number(e.target.value) })}
                    aria-label="Effects 8D Auto-Pan Movement"
                    className="h-2 w-full cursor-pointer accent-accent-primary disabled:opacity-40"
                  />
                </div>

                <div>
                  <div className="mb-1 flex justify-between text-xs">
                    <span className="font-semibold text-text-primary">Lo-Fi Vinyl Warmth</span>
                    <span className="font-mono text-accent-primary">
                      {capabilities.supportsVinylTexture === false
                        ? 'Unavailable'
                        : `${effectiveSettings.vinylWarmthPct}%`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    disabled={capabilities.supportsVinylTexture === false}
                    value={effectiveSettings.vinylWarmthPct}
                    onChange={(e) => updateSettings({ vinylWarmthPct: Number(e.target.value) })}
                    aria-label="Effects Lo-Fi Vinyl Warmth"
                    className="h-2 w-full cursor-pointer accent-accent-primary disabled:opacity-40"
                  />
                </div>

                <div>
                  <div className="mb-1 flex justify-between text-xs">
                    <span className="font-semibold text-text-primary">Stereo Balance (L ↔ R)</span>
                    <span className="font-mono text-text-muted">
                      {settings.stereoBalance === 0
                        ? 'Center'
                        : settings.stereoBalance < 0
                          ? `L ${Math.round(Math.abs(settings.stereoBalance) * 100)}%`
                          : `R ${Math.round(settings.stereoBalance * 100)}%`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-1}
                    max={1}
                    step={0.05}
                    disabled={!capabilities.supportsStereoBalance}
                    value={settings.stereoBalance}
                    onChange={(e) => updateSettings({ stereoBalance: Number(e.target.value) })}
                    aria-label="Stereo Balance"
                    className="h-2 w-full cursor-pointer accent-accent-primary disabled:opacity-40"
                  />
                </div>
              </div>

              {/* Reverb Environments */}
              <div className="space-y-2 rounded-2xl border border-white/5 bg-bg-elevated p-3.5">
                <p className="text-xs font-semibold text-text-primary">Acoustic Reverb Space</p>
                <div className="grid grid-cols-5 gap-1.5">
                  {REVERB_OPTIONS.map((opt) => {
                    const active = settings.reverbPreset === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateSettings({ reverbPreset: opt.id })}
                        className={`min-h-[38px] rounded-xl text-xs font-semibold transition-colors ${
                          active
                            ? 'bg-accent-primary text-bg-primary'
                            : 'border border-white/10 bg-bg-primary text-text-muted hover:text-text-primary'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Playback Speed, Independent Pitch & Crossfade */}
              <div className="space-y-3 rounded-2xl border border-white/5 bg-bg-elevated p-3.5">
                <div>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="font-semibold text-text-primary">Playback Speed</span>
                    <span className="font-mono text-accent-primary">
                      {settings.playbackSpeed.toFixed(2)}x
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={2.0}
                    step={0.05}
                    value={settings.playbackSpeed}
                    onChange={(e) => updateSettings({ playbackSpeed: Number(e.target.value) })}
                    aria-label="Playback Speed"
                    className="h-2 w-full cursor-pointer accent-accent-primary"
                  />
                  <div className="mt-1.5 flex gap-1.5">
                    {[0.75, 1.0, 1.25, 1.5].map((spd) => (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => updateSettings({ playbackSpeed: spd })}
                        className={`rounded-lg px-2.5 py-1 text-[10px] font-semibold ${
                          Math.abs(settings.playbackSpeed - spd) < 0.01
                            ? 'bg-accent-primary/20 text-accent-primary'
                            : 'bg-bg-primary text-text-muted'
                        }`}
                      >
                        {spd}x
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-text-primary">
                      Independent Pitch Shift
                    </span>
                    <span className="font-mono text-accent-primary">
                      {capabilities.supportsIndependentPitch
                        ? `${settings.pitchSemitones > 0 ? '+' : ''}${settings.pitchSemitones} st`
                        : 'Android APK only'}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-6}
                    max={6}
                    step={0.5}
                    disabled={!capabilities.supportsIndependentPitch}
                    value={settings.pitchSemitones}
                    onChange={(e) => updateSettings({ pitchSemitones: Number(e.target.value) })}
                    aria-label="Independent Pitch Shift"
                    className="h-2 w-full cursor-pointer accent-accent-primary disabled:opacity-40"
                  />
                  {!capabilities.supportsIndependentPitch && (
                    <p className="mt-1 text-[10px] text-text-muted">
                      {capabilities.pitchSupportReason ||
                        'Browser audio does not allow shifting pitch independently of speed.'}
                    </p>
                  )}
                </div>

                <div>
                  <div className="mb-1 flex justify-between text-xs">
                    <span className="font-semibold text-text-primary">Crossfade Between Songs</span>
                    <span className="font-mono text-accent-primary">
                      {settings.crossfadeSeconds === 0 ? 'OFF' : `${settings.crossfadeSeconds}s`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={12}
                    step={1}
                    value={settings.crossfadeSeconds}
                    onChange={(e) =>
                      updateSettings({ crossfadeSeconds: Number(e.target.value) })
                    }
                    aria-label="Crossfade seconds"
                    className="h-2 w-full cursor-pointer accent-accent-primary"
                  />
                </div>
              </div>

              {/* Dynamics & Protection Toggles */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(
                  [
                    {
                      key: 'loudnessEnabled',
                      label: 'Loudness Enhancement',
                      desc: 'Boosts low & high clarity at low volume',
                    },
                    {
                      key: 'normalizationEnabled',
                      label: 'Volume Normalization',
                      desc: 'Balances loudness across different songs',
                    },
                    {
                      key: 'agcEnabled',
                      label: 'Automatic Gain Control',
                      desc: 'Dynamic real-time level stabilization',
                    },
                    {
                      key: 'clippingProtectionEnabled',
                      label: 'Audio Clipping Protection',
                      desc: 'Brickwall limiter prevents bass distortion',
                    },
                  ] as const
                ).map(({ key, label, desc }) => {
                  const enabled = settings[key];
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => updateSettings({ [key]: !enabled })}
                      aria-pressed={enabled}
                      className={`flex items-center justify-between gap-3 rounded-2xl border p-3 text-left transition-colors ${
                        enabled
                          ? 'border-accent-primary/40 bg-accent-primary/10'
                          : 'border-white/5 bg-bg-elevated'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-text-primary">{label}</p>
                        <p className="text-[10px] text-text-muted">{desc}</p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                          enabled
                            ? 'bg-accent-primary text-bg-primary'
                            : 'bg-bg-primary text-text-muted'
                        }`}
                      >
                        {enabled ? 'ON' : 'OFF'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 4. VISUALIZER SECTION */}
          {section === 'visualizer' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/5 bg-bg-elevated p-3">
                <button
                  type="button"
                  onClick={() =>
                    updateSettings({ visualizerEnabled: !settings.visualizerEnabled })
                  }
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold ${
                    settings.visualizerEnabled
                      ? 'bg-accent-primary text-bg-primary'
                      : 'bg-bg-primary text-text-muted'
                  }`}
                >
                  <Activity className="h-3.5 w-3.5" />
                  Visualizer {settings.visualizerEnabled ? 'ON' : 'OFF'}
                </button>

                <div className="flex gap-1 rounded-xl border border-white/10 bg-bg-primary p-0.5">
                  {(['bars', 'waveform'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => updateSettings({ visualizerMode: mode })}
                      className={`rounded-lg px-3 py-1 text-xs font-semibold capitalize transition-colors ${
                        settings.visualizerMode === mode
                          ? 'bg-accent-primary text-bg-primary'
                          : 'text-text-muted hover:text-text-primary'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-3xl border border-white/10 bg-[#0E1117] p-4">
                {settings.visualizerEnabled ? (
                  <>
                    <canvas
                      ref={canvasRef}
                      width={520}
                      height={190}
                      className="h-44 w-full rounded-2xl bg-[#07090D]"
                    />
                    <p className="mt-2.5 text-center text-[11px] text-text-muted">
                      {isPlaying
                        ? 'Synchronized live with active audio output • Auto-pauses in background'
                        : 'Play a song to animate live frequency bars & waveform'}
                    </p>
                  </>
                ) : (
                  <div className="flex h-44 items-center justify-center rounded-2xl border border-dashed border-white/10 bg-[#07090D] text-xs text-text-muted">
                    Visualizer is turned OFF to save battery.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Bottom Action Bar */}
        <footer className="flex items-center justify-between gap-3 border-t border-white/10 bg-[#0E1117] px-4 py-3 md:px-6">
          <button
            type="button"
            onClick={resetStudio}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-2xl border border-white/10 bg-bg-elevated px-4 text-xs font-semibold text-text-primary hover:bg-bg-surface"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset to Default
          </button>

          <button
            type="button"
            onClick={closeStudio}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-2xl bg-accent-primary px-5 text-xs font-bold text-bg-primary transition-opacity hover:opacity-90 sm:flex-none sm:min-w-[160px]"
          >
            <Check className="h-4 w-4" />
            Apply & Done
          </button>
        </footer>
      </div>
    </div>
  );
}
