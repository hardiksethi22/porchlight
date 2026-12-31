import { normalizeBackdropTheme, type CanonicalBackdropTheme } from '../components/CozyBackdrop';
import type { AppearanceSettings } from '../components/SettingsModal';

export const APPEARANCE_STORAGE_KEY = 'homelab_appearance_v1';
export const LEFT_COLLAPSED_KEY = 'homelab_left_collapsed';
export const TOUR_DISMISSED_KEY = 'homelab_tour_dismissed_v1';

export const IS_BUILD_STATIC_DEMO = import.meta.env.VITE_STATIC_DEMO === 'true';

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  theme: 'graphite',
  backdropDim: 0,
  flowSpeedSec: 2.0,
  refreshIntervalSec: 15,
  compactCards: false,
  showMascots: true,
};

export const THEME_META_COLORS: Record<CanonicalBackdropTheme, string> = {
  graphite: '#0b0d11',
  obsidian: '#050608',
  'warm-charcoal': '#0f0e0c',
  'old-house': '#17120f',
  white: '#f6f7f9',
};

export function loadSavedAppearance(): AppearanceSettings {
  try {
    const raw = localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppearanceSettings>;
      return {
        ...DEFAULT_APPEARANCE,
        ...parsed,
        theme: normalizeBackdropTheme(parsed.theme),
      };
    }
  } catch {
    // ignore
  }
  return DEFAULT_APPEARANCE;
}

export function isUrlDemoRequested(): boolean {
  if (IS_BUILD_STATIC_DEMO) return true;
  try {
    const val = new URLSearchParams(window.location.search).get('demo');
    return val === '1' || val === 'true';
  } catch {
    return false;
  }
}

export function isUrlTourRequested(): boolean {
  if (IS_BUILD_STATIC_DEMO) return true;
  try {
    const val = new URLSearchParams(window.location.search).get('tour');
    return val === '1' || val === 'true';
  } catch {
    return false;
  }
}
