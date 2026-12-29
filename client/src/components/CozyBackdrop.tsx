import React from 'react';
import type { BackdropTheme } from '../../../shared/types';

export type CanonicalBackdropTheme = 'graphite' | 'obsidian' | 'warm-charcoal' | 'white';

const LEGACY_THEME_MAP: Record<BackdropTheme, CanonicalBackdropTheme> = {
  graphite: 'graphite',
  obsidian: 'obsidian',
  'warm-charcoal': 'warm-charcoal',
  white: 'white',
  'midnight-glass': 'graphite',
  'obsidian-slate': 'obsidian',
  'sakura-night': 'warm-charcoal',
};

export function normalizeBackdropTheme(theme?: BackdropTheme): CanonicalBackdropTheme {
  return (theme && LEGACY_THEME_MAP[theme]) || 'graphite';
}

const BACKDROP_STYLES: Record<CanonicalBackdropTheme, { mist: string }> = {
  graphite: {
    mist: 'radial-gradient(68% 42% at 14% -8%, rgba(148, 178, 224, 0.05) 0%, transparent 72%)',
  },
  obsidian: {
    mist: 'radial-gradient(64% 40% at 50% -10%, rgba(255, 255, 255, 0.028) 0%, transparent 70%)',
  },
  'warm-charcoal': {
    mist: 'radial-gradient(68% 42% at 18% -8%, rgba(232, 198, 156, 0.05) 0%, transparent 72%)',
  },
  white: {
    mist: 'radial-gradient(72% 44% at 16% -8%, rgba(148, 163, 184, 0.12) 0%, transparent 70%)',
  },
};

interface BackdropProps {
  theme: BackdropTheme;
}

export const CozyBackdrop: React.FC<BackdropProps> = ({ theme }) => {
  const canonical = normalizeBackdropTheme(theme);
  const palette = BACKDROP_STYLES[canonical];

  return (
    <div className="pointer-events-none fixed inset-0 -z-10 select-none overflow-hidden" aria-hidden="true">
      <div
        className="absolute inset-0 transition-[background-color,opacity] duration-200"
        style={{ background: 'var(--bg-canvas)' }}
      />
      <div className="absolute inset-0" style={{ background: palette.mist }} />
      <div
        className={`absolute inset-0 transition-opacity duration-200 ${
          canonical === 'white' ? 'bg-slate-900' : 'bg-black'
        }`}
        style={{ opacity: canonical === 'white' ? 'calc(var(--bg-dim) * 0.35)' : 'var(--bg-dim)' }}
      />
    </div>
  );
};
