import { Check, Eye, Palette, RotateCcw, Sparkles, X } from 'lucide-react';
import { useState } from 'react';
import { useTheme } from '../../context/ThemeContext';
import { getThemeDefinition, THEME_PRESETS, type ThemeId } from '../../lib/themes';

export function ThemeSettingsSection({ mode = 'user' }: { mode?: 'user' | 'admin' }) {
  const {
    globalTheme,
    userMode,
    activeTheme,
    previewingTheme,
    syncing,
    setPreviewTheme,
    selectUserTheme,
    followGlobalTheme,
    restoreOriginalTheme,
    setGlobalDefaultTheme,
  } = useTheme();

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const globalDef = getThemeDefinition(globalTheme);
  const activeDef = getThemeDefinition(activeTheme);
  const targetSelected = mode === 'admin' ? globalTheme : activeTheme;

  async function runAction(work: () => Promise<void>, successMessage: string) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await work();
      setNotice(successMessage);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save theme setting.');
    } finally {
      setBusy(false);
    }
  }

  const handleSelectOrApply = (themeId: ThemeId) => {
    const def = getThemeDefinition(themeId);
    if (mode === 'admin') {
      void runAction(() => setGlobalDefaultTheme(themeId), `Global default theme set to ${def.name}.`);
    } else {
      void runAction(() => selectUserTheme(themeId), `${def.name} applied and saved.`);
    }
  };

  return (
    <section
      aria-label={mode === 'admin' ? 'Global Default Theme' : 'Appearance and Themes'}
      className="space-y-3.5 rounded-3xl border border-white/10 bg-bg-elevated p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-accent-primary/15 text-accent-primary">
            <Palette className="h-5 w-5" aria-hidden />
          </div>
          <div>
            <h2 className="text-sm font-bold text-text-primary">
              {mode === 'admin' ? 'Global Default Theme' : 'Appearance & Themes'}
            </h2>
            <p className="text-xs text-text-muted">
              {mode === 'admin'
                ? 'Set the default colour theme for users following global settings. Custom user overrides stay untouched.'
                : userMode === 'global'
                  ? `Following Global Default (${globalDef.name})`
                  : `Custom Theme Override (${activeDef.name})`}
            </p>
          </div>
        </div>

        <span className="inline-flex items-center gap-1 rounded-full border border-accent-primary/30 bg-accent-primary/10 px-2.5 py-1 text-[11px] font-semibold text-accent-primary">
          <Sparkles className="h-3 w-3" aria-hidden />
          {syncing ? 'Syncing...' : getThemeDefinition(previewingTheme ?? targetSelected).name}
        </span>
      </div>

      {previewingTheme && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-accent-primary/35 bg-accent-primary/10 px-3.5 py-2.5 text-xs"
        >
          <span className="font-semibold text-text-primary">
            Live Preview: <strong className="text-accent-primary">{getThemeDefinition(previewingTheme).name}</strong>
          </span>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => handleSelectOrApply(previewingTheme)}
              className="min-h-9 rounded-xl bg-accent-primary px-3 text-xs font-bold text-[var(--accent-ink)] hover:opacity-90 disabled:opacity-50"
            >
              {mode === 'admin' ? 'Apply Globally' : 'Apply Theme'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setPreviewTheme(null)}
              className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-white/15 bg-bg-primary px-2.5 text-xs font-semibold text-text-primary hover:bg-bg-surface"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
              Exit Preview
            </button>
          </div>
        </div>
      )}

      {notice && (
        <p role="status" className="rounded-xl border border-accent-primary/30 bg-accent-primary/10 px-3 py-2 text-xs text-accent-primary">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </p>
      )}

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {THEME_PRESETS.map((preset) => {
          const isCurrent = targetSelected === preset.id;
          const isPreviewing = previewingTheme === preset.id;
          return (
            <div
              key={preset.id}
              className={`flex flex-col justify-between gap-2.5 rounded-2xl border p-3 transition-colors ${
                isPreviewing || isCurrent
                  ? 'border-accent-primary bg-bg-primary'
                  : 'border-white/10 bg-bg-primary/70 hover:border-white/25'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <strong className="truncate text-xs font-bold text-text-primary">{preset.name}</strong>
                    {isCurrent && (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-accent-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-accent-primary">
                        <Check className="h-2.5 w-2.5" aria-hidden /> Active
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11px] text-text-muted">{preset.tagline}</p>
                </div>

                {/* Live Mini Swatch Preview */}
                <div
                  aria-hidden
                  className="flex h-8 w-14 shrink-0 overflow-hidden rounded-lg border border-white/15"
                  style={{ backgroundColor: preset.bgPrimary }}
                >
                  <span className="h-full w-1/3" style={{ backgroundColor: preset.bgElevated }} />
                  <span className="h-full w-1/3" style={{ backgroundColor: preset.bgSurface }} />
                  <span className="h-full w-1/3" style={{ backgroundColor: preset.accentPrimary }} />
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setPreviewTheme(isPreviewing ? null : preset.id)}
                  className={`inline-flex min-h-9 flex-1 items-center justify-center gap-1 rounded-xl border px-2.5 text-[11px] font-semibold transition-colors ${
                    isPreviewing
                      ? 'border-accent-primary bg-accent-primary/15 text-accent-primary'
                      : 'border-white/10 bg-bg-elevated text-text-muted hover:text-text-primary'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" aria-hidden />
                  {isPreviewing ? 'Previewing' : 'Preview'}
                </button>
                <button
                  type="button"
                  disabled={busy || (isCurrent && (mode === 'admin' || userMode === 'custom'))}
                  onClick={() => handleSelectOrApply(preset.id)}
                  className="min-h-9 flex-1 rounded-xl bg-accent-primary px-2.5 text-[11px] font-bold text-[var(--accent-ink)] transition-opacity hover:opacity-90 disabled:cursor-default disabled:opacity-45"
                >
                  {mode === 'admin'
                    ? isCurrent
                      ? 'Current Global'
                      : 'Set Global'
                    : isCurrent && userMode === 'custom'
                      ? 'Selected'
                      : 'Apply'}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
        {mode === 'user' ? (
          <>
            <button
              type="button"
              disabled={busy || userMode === 'global'}
              onClick={() =>
                void runAction(followGlobalTheme, `Now following Global Default (${globalDef.name}).`)
              }
              className="min-h-10 rounded-xl border border-accent-primary/35 bg-accent-primary/10 px-3 text-xs font-semibold text-accent-primary hover:bg-accent-primary/20 disabled:opacity-45"
            >
              Follow Admin Default ({globalDef.name})
            </button>
            <button
              type="button"
              disabled={busy || (activeTheme === 'emerald' && userMode === 'custom')}
              onClick={() =>
                void runAction(restoreOriginalTheme, 'Restored Original SADify Emerald theme.')
              }
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-white/15 bg-bg-primary px-3 text-xs font-semibold text-text-primary hover:bg-bg-surface disabled:opacity-45"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden />
              Restore Original Theme
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={busy || globalTheme === 'emerald'}
            onClick={() => handleSelectOrApply('emerald')}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-white/15 bg-bg-primary px-3 text-xs font-semibold text-text-primary hover:bg-bg-surface disabled:opacity-45"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden />
            Reset Global Default to Emerald
          </button>
        )}
      </div>
    </section>
  );
}
