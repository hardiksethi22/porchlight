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

const BACKDROP_STYLES: Record<
  CanonicalBackdropTheme,
  { base: string; primaryMist: string; secondaryMist: string; aurora: string[]; grid: string }
> = {
  graphite: {
    base: '#06080d',
    // Subtle warm champagne "porchlight" wash meeting cool midnight sapphire depth.
    primaryMist:
      'radial-gradient(58% 44% at 10% -6%, rgba(240, 198, 122, 0.085) 0%, rgba(112, 162, 245, 0.095) 42%, transparent 74%)',
    secondaryMist:
      'radial-gradient(58% 48% at 88% 102%, rgba(80, 188, 160, 0.10) 0%, transparent 74%)',
    aurora: [
      'radial-gradient(closest-side at 50% 50%, rgba(88, 146, 242, 0.27) 0%, rgba(88, 146, 242, 0.17) 26%, rgba(88, 146, 242, 0.065) 54%, rgba(88, 146, 242, 0.014) 78%, transparent 100%)',
      'radial-gradient(closest-side at 50% 50%, rgba(232, 186, 110, 0.11) 0%, rgba(132, 108, 232, 0.14) 30%, rgba(132, 108, 232, 0.05) 56%, rgba(132, 108, 232, 0.01) 78%, transparent 100%)',
      'radial-gradient(closest-side at 50% 50%, rgba(62, 186, 162, 0.19) 0%, rgba(62, 186, 162, 0.11) 26%, rgba(62, 186, 162, 0.045) 54%, rgba(62, 186, 162, 0.01) 78%, transparent 100%)',
    ],
    grid: 'rgba(186, 206, 240, 0.022)',
  },
  obsidian: {
    base: '#020305',
    primaryMist:
      'radial-gradient(70% 46% at 50% -10%, rgba(200, 214, 255, 0.09) 0%, transparent 72%)',
    secondaryMist:
      'radial-gradient(54% 44% at 84% 96%, rgba(164, 184, 224, 0.06) 0%, transparent 74%)',
    aurora: [
      'radial-gradient(closest-side at 50% 50%, rgba(154, 174, 255, 0.22) 0%, rgba(154, 174, 255, 0.13) 26%, rgba(154, 174, 255, 0.05) 54%, rgba(154, 174, 255, 0.012) 78%, transparent 100%)',
      'radial-gradient(closest-side at 50% 50%, rgba(224, 148, 198, 0.15) 0%, rgba(224, 148, 198, 0.09) 26%, rgba(224, 148, 198, 0.036) 54%, rgba(224, 148, 198, 0.008) 78%, transparent 100%)',
      'radial-gradient(closest-side at 50% 50%, rgba(114, 192, 240, 0.15) 0%, rgba(114, 192, 240, 0.09) 26%, rgba(114, 192, 240, 0.036) 54%, rgba(114, 192, 240, 0.008) 78%, transparent 100%)',
    ],
    grid: 'rgba(210, 220, 245, 0.024)',
  },
  'warm-charcoal': {
    base: '#0b0a09',
    primaryMist:
      'radial-gradient(68% 48% at 20% -6%, rgba(244, 206, 158, 0.13) 0%, transparent 72%)',
    secondaryMist:
      'radial-gradient(56% 46% at 86% 98%, rgba(218, 158, 128, 0.09) 0%, transparent 74%)',
    aurora: [
      'radial-gradient(closest-side at 50% 50%, rgba(242, 174, 108, 0.24) 0%, rgba(242, 174, 108, 0.14) 26%, rgba(242, 174, 108, 0.055) 54%, rgba(242, 174, 108, 0.012) 78%, transparent 100%)',
      'radial-gradient(closest-side at 50% 50%, rgba(224, 128, 148, 0.16) 0%, rgba(224, 128, 148, 0.09) 26%, rgba(224, 128, 148, 0.036) 54%, rgba(224, 128, 148, 0.008) 78%, transparent 100%)',
      'radial-gradient(closest-side at 50% 50%, rgba(202, 172, 98, 0.15) 0%, rgba(202, 172, 98, 0.09) 26%, rgba(202, 172, 98, 0.034) 54%, rgba(202, 172, 98, 0.008) 78%, transparent 100%)',
    ],
    grid: 'rgba(244, 220, 196, 0.025)',
  },
  white: {
    base: 'linear-gradient(155deg, #f8fbff 0%, #eaf0f8 52%, #f3f6fc 100%)',
    primaryMist:
      'radial-gradient(68% 52% at 14% -8%, rgba(96, 165, 250, 0.22) 0%, transparent 72%)',
    secondaryMist:
      'radial-gradient(58% 48% at 88% 100%, rgba(52, 211, 153, 0.18) 0%, transparent 74%)',
    aurora: [
      'radial-gradient(closest-side at 50% 50%, rgba(96, 165, 250, 0.26) 0%, rgba(96, 165, 250, 0.16) 26%, rgba(96, 165, 250, 0.06) 54%, rgba(96, 165, 250, 0.015) 78%, transparent 100%)',
      'radial-gradient(closest-side at 50% 50%, rgba(168, 130, 250, 0.20) 0%, rgba(168, 130, 250, 0.12) 26%, rgba(168, 130, 250, 0.048) 54%, rgba(168, 130, 250, 0.012) 78%, transparent 100%)',
      'radial-gradient(closest-side at 50% 50%, rgba(52, 211, 153, 0.18) 0%, rgba(52, 211, 153, 0.11) 26%, rgba(52, 211, 153, 0.042) 54%, rgba(52, 211, 153, 0.01) 78%, transparent 100%)',
    ],
    grid: 'rgba(15, 23, 42, 0.026)',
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
      <div className="absolute inset-0 transition-[background-color,opacity] duration-300" style={{ background: palette.base }} />
      <div className="absolute inset-0" style={{ background: palette.primaryMist }} />
      <div className="absolute inset-0" style={{ background: palette.secondaryMist }} />
      {/* Slow-drifting ambient aurora rendered with multi-stop radial gradients (zero GPU blur passes). */}
      <div className="absolute -inset-[22%] opacity-75 cozy-aurora">
        <div
          className="absolute -left-[4%] -top-[6%] h-[76%] w-[68%] rounded-full cozy-aurora-a"
          style={{ background: palette.aurora[0] }}
        />
        <div
          className="absolute -right-[6%] top-[0%] h-[74%] w-[66%] rounded-full cozy-aurora-b"
          style={{ background: palette.aurora[1] }}
        />
        <div
          className="absolute left-[14%] -bottom-[8%] h-[72%] w-[72%] rounded-full cozy-aurora-c"
          style={{ background: palette.aurora[2] }}
        />
      </div>
      {/* Whisper-thin blueprint grid fading toward the edges; hints at infrastructure without noise. */}
      <div
        className="absolute inset-0 cozy-grid"
        style={{
          backgroundImage: `linear-gradient(${palette.grid} 1px, transparent 1px), linear-gradient(90deg, ${palette.grid} 1px, transparent 1px)`,
          backgroundSize: '64px 64px',
        }}
      />
      <div
        className="absolute inset-0"
        style={{
          background: `radial-gradient(120% 90% at 50% 0%, transparent 30%, ${canonical === 'white' ? 'rgba(238,242,248,0.85)' : 'rgba(5,6,9,0.72)'} 100%)`,
        }}
      />
      <div
        className={`absolute inset-0 transition-opacity duration-200 ${
          canonical === 'white' ? 'bg-slate-900' : 'bg-black'
        }`}
        style={{ opacity: canonical === 'white' ? 'calc(var(--bg-dim) * 0.45)' : 'var(--bg-dim)' }}
      />
    </div>
  );
};
