import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Bot,
  Check,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Lock,
  Network,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AppConfig,
  AppInsight,
  BackdropTheme,
  SanitizedHomelabConfig,
} from '../../../shared/types';
import {
  INTEGRATION_SECRET_GROUPS,
  getIntegrationSecretMeta,
  getSecretKeyForInsightType,
  orderIntegrationGroupsForConfig,
  type IntegrationGroupId,
} from '../utils/integrations';
import { ACCENT_STYLES, AppIcon } from './AppIcon';
import { normalizeBackdropTheme, OldHouseContext, type CanonicalBackdropTheme } from './CozyBackdrop';
import { playHouseSound, useHouseSound } from '../utils/oldHouseAudio';

export {
  INTEGRATION_SECRET_GROUPS,
  getIntegrationSecretMeta,
  getSecretKeyForInsightType,
};

export interface AppearanceSettings {
  theme: BackdropTheme;
  backdropDim: number;
  flowSpeedSec: number;
  refreshIntervalSec: number;
  compactCards: boolean;
  showMascots: boolean;
}

export type SettingsTab = 'appearance' | 'integrations';

export interface SaveSecretsResult {
  ok: boolean;
  demoMode?: boolean;
  configuredSecretKeys?: string[];
  envSecretKeys?: string[];
  error?: string;
}

export interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  highlightSecretKey?: string | null;
  settings: AppearanceSettings;
  config: SanitizedHomelabConfig;
  appInsights: Record<string, AppInsight>;
  staticDemo: boolean;
  onChangeAppearance: (next: AppearanceSettings) => void;
  onResetAppearance: () => void;
  onSaveSecrets: (updates: Record<string, string>) => Promise<SaveSecretsResult>;
  onOpenNotifications?: () => void;
  onClose: () => void;
}

export const THEME_OPTIONS: ReadonlyArray<{
  id: CanonicalBackdropTheme;
  label: string;
  description: string;
  swatch: string;
}> = [
  {
    id: 'graphite',
    label: 'Graphite',
    description: 'Cool slate dark liquid glass',
    swatch: 'from-zinc-600 via-zinc-800 to-zinc-950',
  },
  {
    id: 'obsidian',
    label: 'Obsidian',
    description: 'Deep OLED black glass',
    swatch: 'from-neutral-700 via-neutral-900 to-black',
  },
  {
    id: 'warm-charcoal',
    label: 'Warm Carbon',
    description: 'Warm tungsten charcoal glass',
    swatch: 'from-stone-600 via-stone-800 to-stone-950',
  },
  {
    id: 'white',
    label: 'Frost White',
    description: 'Daylight frosted light glass',
    swatch: 'from-white via-slate-100 to-sky-100',
  },
  {
    id: 'old-house',
    label: 'Old House',
    description: 'A fireside room with a working telephone to Tailmesh',
    swatch: 'from-[#24444c] via-[#683e27] to-[#ffbe58]',
  },
];

function sliderFillStyle(value: number, min: number, max: number): React.CSSProperties {
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return { '--slider-fill': `${pct.toFixed(1)}%` } as React.CSSProperties;
}

function AppearanceControl({ label, reading, value, min, max, step, onChange }: {
  label: string;
  reading: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (next: number) => void;
}) {
  if (!React.useContext(OldHouseContext)) {
    return (
      <label className="block space-y-2 sm:space-y-1.5">
        <div className="flex justify-between ink-2">
          <span>{label}</span>
          <span className="font-mono ink-1 tabular-nums">{reading}</span>
        </div>
        <input type="range" min={min} max={max} step={step} value={value}
          style={sliderFillStyle(value, min, max)} onChange={e => onChange(Number(e.target.value))}
          className="glass-slider w-full" />
      </label>
    );
  }

  const turn = (direction: number) => {
    const next = Math.round((value + direction * step) * 100) / 100;
    playHouseSound('switch');
    onChange(Math.max(min, Math.min(max, next)));
  };
  const angle = 270 * (value - min) / (max - min) - 135;
  return (
    <div className="house-winder" role="group" aria-label={label} onKeyDown={e => {
      switch (e.key) {
        case 'Home': onChange(min); break;
        case 'End': onChange(max); break;
        case 'ArrowLeft': case 'ArrowDown': turn(-1); break;
        case 'ArrowRight': case 'ArrowUp': turn(1); break;
        default: return;
      }
      e.preventDefault();
    }}>
      <div>{label}<output>{reading}</output></div>
      <button type="button" aria-label={`Decrease ${label}`} disabled={value <= min} onClick={() => turn(-1)}>-</button>
      <span aria-hidden="true"><i style={{ transform: `rotate(${angle}deg)` }} /></span>
      <button type="button" aria-label={`Increase ${label}`} disabled={value >= max} onClick={() => turn(1)}>+</button>
    </div>
  );
}

function HouseSoundSwitch() {
  const house = React.useContext(OldHouseContext);
  const [soundOn, setSoundOn] = useHouseSound();
  if (!house) return null;
  return (
    <DarkSwitch
      label="House Sounds & Tones"
      checked={soundOn}
      onChange={(next) => {
        setSoundOn(next);
        if (next) playHouseSound('bell');
      }}
    />
  );
}

function DarkSwitch({
  checked,
  onChange,
  label,
  icon,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  icon?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full min-h-[48px] sm:min-h-0 items-center justify-between gap-3 rounded-xl px-2 sm:px-1.5 py-2.5 sm:py-1.5 text-left text-sm sm:text-xs cursor-pointer group hover:bg-white/[0.03] transition"
    >
      <span className="inline-flex items-center gap-2.5 sm:gap-2 ink-1 transition">
        {icon}
        {label}
      </span>
      <span
        aria-hidden="true"
        className={`relative inline-flex h-6 w-11 sm:h-5 sm:w-9 shrink-0 items-center rounded-full border motion-safe:transition-colors duration-200 ease-[var(--ease-out)] ${
          checked ? 'bg-emerald-500/25 border-emerald-500/45' : 'surface-chip'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 sm:h-3.5 sm:w-3.5 rounded-full shadow-sm motion-safe:transition-transform duration-200 ease-[var(--ease-out)] ${
            checked ? 'translate-x-5 sm:translate-x-4 bg-emerald-400' : 'translate-x-1 sm:translate-x-0.5 bg-zinc-400'
          }`}
        />
      </span>
    </button>
  );
}

interface IntegrationTelemetryHint {
  tone: 'ok' | 'warn' | 'err' | 'neutral';
  label: string;
  title: string;
}

function resolveIntegrationTelemetryHint(
  groupId: IntegrationGroupId,
  apps: ReadonlyArray<AppConfig>,
  appInsights: Record<string, AppInsight>,
  config: SanitizedHomelabConfig,
  configuredKeys: Set<string>,
): IntegrationTelemetryHint | null {
  if (groupId === 'tailscale') {
    if (!config.tailscale) return null;
    if (configuredKeys.has('TAILSCALE_API_KEY')) {
      return {
        tone: 'ok',
        label: 'Key active',
        title: 'TAILSCALE_API_KEY is configured for tailnet REST API sync.',
      };
    }
    if (config.tailscale.policySource === 'tailscale-api') {
      return {
        tone: 'warn',
        label: 'Key needed',
        title: 'TAILSCALE_API_KEY is required when policySource is tailscale-api.',
      };
    }
    return null;
  }

  const matchingApps = apps.filter((a) => a.insightConfig?.type === groupId);
  if (matchingApps.length === 0) return null;

  const insights = matchingApps
    .map((a) => appInsights[a.id])
    .filter((ins): ins is AppInsight => Boolean(ins));

  if (insights.length === 0) return null;

  const okInsight = insights.find((i) => i.status === 'ok');
  if (okInsight) {
    return {
      tone: 'ok',
      label: 'Telemetry OK',
      title: okInsight.summary,
    };
  }

  const authErrorInsight = insights.find(
    (i) =>
      i.status === 'degraded' &&
      /auth error|auth failed|invalid credentials|http 401|http 403/i.test(i.summary),
  );
  if (authErrorInsight) {
    return {
      tone: 'err',
      label: 'Auth error',
      title: authErrorInsight.summary,
    };
  }

  const authNeededInsight = insights.find((i) => i.status === 'auth-needed');
  if (authNeededInsight) {
    return {
      tone: 'warn',
      label: 'Key needed',
      title: authNeededInsight.summary,
    };
  }

  const degradedInsight = insights.find((i) => i.status === 'degraded');
  if (degradedInsight) {
    return {
      tone: 'warn',
      label: 'Degraded',
      title: degradedInsight.summary,
    };
  }

  const offlineInsight = insights.find((i) => i.status === 'offline');
  if (offlineInsight) {
    return {
      tone: 'neutral',
      label: 'Offline',
      title: offlineInsight.summary,
    };
  }

  return null;
}

const TELEMETRY_PILL_CLASSES: Record<IntegrationTelemetryHint['tone'], string> = {
  ok: 'pill-ok',
  warn: 'pill-warn',
  err: 'pill-err',
  neutral: 'surface-chip ink-3',
};

/**
 * Unified modal housing dashboard Appearance preferences and the Integrations & API Keys vault.
 */
export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab,
  highlightSecretKey,
  settings,
  config,
  appInsights,
  staticDemo,
  onChangeAppearance,
  onResetAppearance,
  onSaveSecrets,
  onOpenNotifications,
  onClose,
}) => {
  const resolvedInitialTab: SettingsTab =
    initialTab ?? (highlightSecretKey ? 'integrations' : 'appearance');
  const [activeTab, setActiveTab] = useState<SettingsTab>(resolvedInitialTab);
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [clearedKeys, setClearedKeys] = useState<Set<string>>(() => new Set());
  const [revealedKeys, setRevealedKeys] = useState<Set<string>>(() => new Set());
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{
    demoMode: boolean;
    message: string;
  } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const wasOpenRef = useRef(false);
  const needsInitialFocusRef = useRef(false);
  const modalBodyRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    samples: Array<{ y: number; t: number }>;
  } | null>(null);
  const dismissingRef = useRef(false);
  const transitionTimerRef = useRef<number | null>(null);
  const [entered, setEntered] = useState(false);
  const appearanceTabRef = useRef<HTMLButtonElement | null>(null);
  const integrationsTabRef = useRef<HTMLButtonElement | null>(null);
  const groupRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const clearTransitionTimer = () => {
    if (transitionTimerRef.current !== null) {
      window.clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }
  };

  useEffect(() => () => clearTransitionTimer(), []);

  const envSecretSet = useMemo(
    () => new Set(config.envSecretKeys || []),
    [config.envSecretKeys],
  );
  const configuredSecretSet = useMemo(
    () => new Set(config.configuredSecretKeys || []),
    [config.configuredSecretKeys],
  );

  const highlightedMeta = useMemo(
    () => getIntegrationSecretMeta(highlightSecretKey),
    [highlightSecretKey],
  );

  const orderedGroups = useMemo(
    () =>
      orderIntegrationGroupsForConfig({
        apps: config.apps,
        integrations: config.integrations,
        tailscale: config.tailscale,
      }),
    [config.apps, config.integrations, config.tailscale],
  );

  const activeGroups = useMemo(
    () => orderedGroups.filter((entry) => entry.activeInStack),
    [orderedGroups],
  );
  const otherGroups = useMemo(
    () => orderedGroups.filter((entry) => !entry.activeInStack),
    [orderedGroups],
  );

  const authAttentionCount = useMemo(() => {
    let count = 0;
    for (const app of config.apps) {
      const type = app.insightConfig?.type;
      if (!type || !getSecretKeyForInsightType(type)) continue;
      const ins = appInsights[app.id];
      if (
        ins?.status === 'auth-needed' ||
        (ins?.status === 'degraded' &&
          /auth error|auth failed|invalid credentials|http 401|http 403/i.test(ins.summary))
      ) {
        count++;
      }
    }
    return count;
  }, [config.apps, appInsights]);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      needsInitialFocusRef.current = true;
      setActiveTab(resolvedInitialTab);
      setDraftValues({});
      setClearedKeys(new Set());
      setRevealedKeys(new Set());
      setSaveFeedback(null);
      setSaveError(null);
    } else if (open) {
      setActiveTab(resolvedInitialTab);
    } else {
      needsInitialFocusRef.current = false;
      dragRef.current = null;
      dismissingRef.current = false;
      clearTransitionTimer();
      setEntered(false);
    }
    wasOpenRef.current = open;
  }, [open, resolvedInitialTab]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const shouldFocusInitialTab = needsInitialFocusRef.current;
    needsInitialFocusRef.current = false;

    const frame = window.requestAnimationFrame(() => {
      if (activeTab === 'integrations' && highlightedMeta) {
        const card = groupRefs.current[highlightedMeta.group.id];
        const scroller = modalBodyRef.current;
        if (card && scroller) {
          const cardRect = card.getBoundingClientRect();
          const scrollerRect = scroller.getBoundingClientRect();
          const targetTop =
            scroller.scrollTop +
            (cardRect.top - scrollerRect.top) -
            (scrollerRect.height - cardRect.height) / 2;
          const reduceMotion =
            typeof window !== 'undefined' &&
            typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          scroller.scrollTo({ top: Math.max(0, targetTop), behavior: reduceMotion ? 'auto' : 'smooth' });
        }
        const input = inputRefs.current[highlightedMeta.field.key];
        if (
          input &&
          !input.disabled &&
          typeof window !== 'undefined' &&
          window.matchMedia('(pointer: fine)').matches
        ) {
          input.focus();
          return;
        }
      }
      if (shouldFocusInitialTab) {
        const tabBtn =
          activeTab === 'integrations' ? integrationsTabRef.current : appearanceTabRef.current;
        tabBtn?.focus();
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, activeTab, highlightedMeta]);

  const pendingUpdates = useMemo(() => {
    const updates: Record<string, string> = {};
    for (const [key, raw] of Object.entries(draftValues)) {
      if (envSecretSet.has(key)) continue;
      const trimmed = raw.trim();
      if (trimmed) {
        updates[key] = trimmed;
      }
    }
    for (const key of clearedKeys) {
      if (envSecretSet.has(key)) continue;
      if (!(key in updates)) {
        updates[key] = '';
      }
    }
    return updates;
  }, [draftValues, clearedKeys, envSecretSet]);

  const dirtyCount = Object.keys(pendingUpdates).length;

  const rubberBand = (dy: number) =>
    dy < 0 ? ((dy * 120) / (120 + Math.abs(dy) * 0.55)) * 0.35 : dy;

  const recordSample = (y: number, t: number) => {
    const drag = dragRef.current;
    if (!drag) return;
    drag.samples.push({ y, t });
    if (drag.samples.length > 4) drag.samples.shift();
  };

  const computeVelocity = (samples: Array<{ y: number; t: number }>) => {
    const recent = samples.slice(-3);
    if (recent.length < 2) return 0;
    const first = recent[0];
    const last = recent[recent.length - 1];
    if (performance.now() - last.t > 100) return 0;
    const dt = last.t - first.t;
    return dt > 0 ? (last.y - first.y) / dt : 0;
  };

  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dismissingRef.current) return;
    if (typeof window !== 'undefined' && window.innerWidth >= 640) return;
    if ((e.target as HTMLElement).closest('button, a, input, select, label')) return;
    clearTransitionTimer();
    const el = sheetRef.current;
    if (el) {
      el.classList.remove('animate-sheet-in', 'sm:animate-modal-in');
      el.style.transition = 'none';
    }
    setEntered(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      samples: [{ y: e.clientY, t: performance.now() }],
    };
  };

  const handleDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    recordSample(e.clientY, performance.now());
    const el = sheetRef.current;
    if (!el) return;
    el.style.transform = `translate3d(0, ${rubberBand(e.clientY - drag.startY)}px, 0)`;
  };

  const handleDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    recordSample(e.clientY, performance.now());
    const dy = e.clientY - drag.startY;
    const velocity = computeVelocity(drag.samples);
    dragRef.current = null;
    const el = sheetRef.current;
    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (dy > 100 || velocity > 0.42) {
      if (!el || reduceMotion) {
        onCloseRef.current();
        return;
      }
      dismissingRef.current = true;
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        clearTransitionTimer();
        el.removeEventListener('transitionend', onEnd);
        onCloseRef.current();
      };
      const onEnd = (ev: TransitionEvent) => {
        if (ev.target === el && ev.propertyName === 'transform') done();
      };
      el.addEventListener('transitionend', onEnd);
      el.style.transition = 'transform 220ms var(--ease-drawer)';
      el.style.transform = 'translate3d(0, 100%, 0)';
      transitionTimerRef.current = window.setTimeout(done, 280);
      return;
    }

    if (!el) return;
    if (reduceMotion) {
      el.style.transition = '';
      el.style.transform = '';
      return;
    }
    const onEnd = (ev: TransitionEvent) => {
      if (ev.target !== el || ev.propertyName !== 'transform') return;
      clearTransitionTimer();
      el.removeEventListener('transitionend', onEnd);
      if (!dragRef.current && !dismissingRef.current) {
        el.style.transition = '';
        el.style.transform = '';
      }
    };
    el.addEventListener('transitionend', onEnd);
    el.style.transition = 'transform 260ms var(--ease-drawer)';
    el.style.transform = 'translate3d(0, 0, 0)';
    transitionTimerRef.current = window.setTimeout(() => {
      el.removeEventListener('transitionend', onEnd);
      if (!dragRef.current && !dismissingRef.current) {
        el.style.transition = '';
        el.style.transform = '';
      }
    }, 320);
  };

  if (!open || typeof document === 'undefined') return null;

  const activeTheme = normalizeBackdropTheme(settings.theme);
  const updateAppearance = <K extends keyof AppearanceSettings>(
    key: K,
    val: AppearanceSettings[K],
  ) => {
    onChangeAppearance({ ...settings, [key]: val });
  };

  const handleDraftChange = (key: string, value: string) => {
    setSaveFeedback(null);
    setSaveError(null);
    setDraftValues((prev) => ({ ...prev, [key]: value }));
    if (value.trim()) {
      setClearedKeys((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const handleMarkClear = (key: string) => {
    setSaveFeedback(null);
    setSaveError(null);
    setDraftValues((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setClearedKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  const handleUndoClear = (key: string) => {
    setSaveFeedback(null);
    setSaveError(null);
    setClearedKeys((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  };

  const toggleReveal = (key: string) => {
    setRevealedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleDiscard = () => {
    setDraftValues({});
    setClearedKeys(new Set());
    setSaveFeedback(null);
    setSaveError(null);
  };

  const handleSave = async () => {
    if (config.readOnly || saving || dirtyCount === 0) return;
    setSaving(true);
    setSaveFeedback(null);
    setSaveError(null);
    try {
      const res = await onSaveSecrets(pendingUpdates);
      if (!res.ok) {
        setSaveError(res.error || 'Failed to save integration secrets.');
        return;
      }
      setDraftValues({});
      setClearedKeys(new Set());
      setSaveFeedback({
        demoMode: Boolean(res.demoMode || staticDemo),
        message:
          res.demoMode || staticDemo
            ? staticDemo
              ? 'Updated in static demo sandbox memory (no disk write).'
              : 'Demo mode simulated save — secrets.json on disk was not modified.'
            : 'Saved secrets and synced live telemetry.',
      });
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const renderGroupCard = (
    group: (typeof INTEGRATION_SECRET_GROUPS)[number],
    activeInStack: boolean,
  ) => {
    const accent = ACCENT_STYLES[group.accent] || ACCENT_STYLES.sky;
    const isHighlightedGroup = highlightedMeta?.group.id === group.id;
    const telemetryHint = resolveIntegrationTelemetryHint(
      group.id,
      config.apps,
      appInsights,
      config,
      configuredSecretSet,
    );

    return (
      <div
        key={group.id}
        ref={(el) => {
          groupRefs.current[group.id] = el;
        }}
        className={`liquid-glass-subtle rounded-2xl p-4 space-y-3 transition ${
          isHighlightedGroup ? 'ring-1 ring-sky-400/55 border-sky-400/40' : ''
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-start gap-3 sm:gap-2.5 min-w-0">
            <div
              className={`flex h-10 w-10 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-xl border ${accent.badge}`}
            >
              {group.id === 'tailscale' ? (
                <Network className="w-5 h-5 sm:w-4 sm:h-4" />
              ) : (
                <AppIcon name={group.icon} className="w-5 h-5 sm:w-4 sm:h-4" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h3 className="text-sm sm:text-xs font-semibold ink-1">{group.name}</h3>
                {activeInStack && (
                  <span className="surface-chip rounded-full px-2.5 sm:px-2 py-0.5 text-xs sm:text-[11px] font-medium ink-2">
                    In stack
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[13px] sm:text-[11px] ink-3 leading-snug">{group.description}</p>
            </div>
          </div>

          {telemetryHint && (
            <span
              title={telemetryHint.title}
              className={`shrink-0 rounded-full border px-2.5 sm:px-2 py-1 sm:py-0.5 text-xs md:text-[10.5px] font-medium ${TELEMETRY_PILL_CLASSES[telemetryHint.tone]}`}
            >
              {telemetryHint.label}
            </span>
          )}
        </div>

        <div className="space-y-3 sm:space-y-2.5">
          {group.fields.map((field) => {
            const isEnvManaged = envSecretSet.has(field.key);
            const isSaved = !isEnvManaged && configuredSecretSet.has(field.key);
            const isPendingClear = !isEnvManaged && clearedKeys.has(field.key);
            const draftVal = draftValues[field.key] ?? '';
            const hasDraft = draftVal.trim().length > 0;
            const isRevealed = revealedKeys.has(field.key);
            const isHighlightedField = highlightedMeta?.field.key === field.key;
            const inputId = `secret-${field.key}`;

            return (
              <div
                key={field.key}
                className={`rounded-xl border px-3.5 sm:px-3 py-3 sm:py-2.5 space-y-2 sm:space-y-1.5 transition ${
                  isHighlightedField
                    ? 'border-sky-400/50 bg-sky-400/[0.06]'
                    : 'border-white/[0.06] bg-white/[0.025]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <label htmlFor={inputId} className="text-[13px] sm:text-[11.5px] font-medium ink-1">
                      {field.label}
                    </label>
                    <code className="font-mono text-xs md:text-[10.5px] ink-3 break-all">{field.key}</code>
                  </div>

                  {isEnvManaged ? (
                    <span className="badge-sky inline-flex items-center gap-1 rounded-full border px-2.5 sm:px-2 py-1 sm:py-0.5 text-xs md:text-[10.5px] font-medium shrink-0">
                      <Lock className="w-4 h-4 sm:w-2.5 sm:h-2.5" />
                      Managed via .env
                    </span>
                  ) : isPendingClear ? (
                    <span className="pill-warn rounded-full border px-2.5 sm:px-2 py-1 sm:py-0.5 text-xs md:text-[10.5px] font-medium shrink-0">
                      Will clear
                    </span>
                  ) : hasDraft ? (
                    <span className="badge-lavender rounded-full border px-2.5 sm:px-2 py-1 sm:py-0.5 text-xs md:text-[10.5px] font-medium shrink-0">
                      Pending save
                    </span>
                  ) : isSaved ? (
                    <span className="pill-ok inline-flex items-center gap-1 rounded-full border px-2.5 sm:px-2 py-1 sm:py-0.5 text-xs md:text-[10.5px] font-medium shrink-0">
                      <Check className="w-4 h-4 sm:w-2.5 sm:h-2.5" />
                      Saved
                    </span>
                  ) : (
                    <span className="surface-chip rounded-full px-2.5 sm:px-2 py-1 sm:py-0.5 text-xs md:text-[10.5px] font-medium ink-3 shrink-0">
                      Not set
                    </span>
                  )}
                </div>

                {isEnvManaged ? (
                  <input
                    id={inputId}
                    type="text"
                    disabled
                    readOnly
                    value="Configured via environment variable (.env)"
                    aria-label={`${field.label} (${field.key}) managed via .env`}
                    className="surface-chip min-h-[44px] sm:min-h-0 w-full rounded-xl px-3 py-2.5 sm:py-1.5 text-base sm:text-xs font-mono ink-3 opacity-75 cursor-not-allowed"
                  />
                ) : (
                  <div className="flex items-center gap-2 sm:gap-1.5">
                    <div className="relative flex-1 min-w-0">
                      <input
                        ref={(el) => {
                          inputRefs.current[field.key] = el;
                        }}
                        id={inputId}
                        type={field.secret && !isRevealed ? 'password' : 'text'}
                        value={draftVal}
                        disabled={config.readOnly || saving}
                        autoComplete="off"
                        spellCheck={false}
                        onChange={(e) => handleDraftChange(field.key, e.target.value)}
                        placeholder={
                          isPendingClear
                            ? 'Marked for removal on save'
                            : isSaved
                              ? '•••••••••••• (Saved — enter new value to replace)'
                              : field.placeholder
                        }
                        className={`surface-chip min-h-[44px] sm:min-h-0 w-full rounded-xl py-2.5 sm:py-1.5 pl-3 text-base sm:text-xs font-mono ink-1 placeholder:text-zinc-500 focus:outline-none disabled:opacity-55 disabled:cursor-not-allowed ${
                          field.secret ? 'pr-12 sm:pr-9' : 'pr-3'
                        }`}
                      />
                      {field.secret && (
                        <button
                          type="button"
                          onClick={() => toggleReveal(field.key)}
                          disabled={config.readOnly || saving}
                          aria-label={isRevealed ? `Hide ${field.label}` : `Reveal ${field.label}`}
                          className="absolute right-1 sm:right-2 top-1/2 -translate-y-1/2 flex h-10 w-10 sm:h-auto sm:w-auto items-center justify-center rounded-lg p-2 sm:p-1 ink-3 hover:ink-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          {isRevealed ? (
                            <EyeOff className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                          ) : (
                            <Eye className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                          )}
                        </button>
                      )}
                    </div>

                    {isSaved && !config.readOnly && (
                      isPendingClear ? (
                        <button
                          type="button"
                          onClick={() => handleUndoClear(field.key)}
                          disabled={saving}
                          className="surface-chip min-h-[44px] sm:min-h-0 shrink-0 rounded-xl px-3.5 sm:px-2.5 py-2 sm:py-1.5 text-xs sm:text-[11px] font-medium ink-1 cursor-pointer disabled:opacity-50"
                        >
                          Undo
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleMarkClear(field.key)}
                          disabled={saving}
                          aria-label={`Clear ${field.key}`}
                          title={`Clear ${field.key} from secrets.json on save`}
                          className="surface-chip inline-flex min-h-[44px] sm:min-h-0 min-w-[44px] sm:min-w-0 shrink-0 items-center justify-center gap-1 rounded-xl px-3 sm:px-2.5 py-2 sm:py-1.5 text-xs sm:text-[11px] font-medium ink-2 hover:ink-1 cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-4 h-4 sm:w-3 sm:h-3" />
                          <span className="hidden sm:inline">Clear</span>
                        </button>
                      )
                    )}
                  </div>
                )}

                {isEnvManaged ? (
                  <p className="text-xs md:text-[10.5px] leading-relaxed ink-3">
                    Locked because <code className="font-mono">{field.key}</code> is set in the
                    process environment and overrides <code className="font-mono">secrets.json</code>.
                  </p>
                ) : (
                  field.hint && <p className="text-xs md:text-[10.5px] leading-relaxed ink-3">{field.hint}</p>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div
        ref={sheetRef}
        onAnimationEnd={(e) => {
          if (e.target === sheetRef.current) setEntered(true);
        }}
        className={`liquid-glass ${entered ? '' : 'animate-sheet-in sm:animate-modal-in'} flex w-full max-w-2xl max-h-[90dvh] sm:max-h-[88dvh] flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl shadow-2xl shadow-black/50`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header (swipe down to close on mobile) */}
        <div
          onPointerDown={handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
          className="touch-none sm:touch-auto shrink-0 border-b border-white/[0.08] px-5 pt-3 sm:pt-4 pb-3.5 sm:pb-4 space-y-3 sm:space-y-0 sm:flex sm:flex-wrap sm:items-center sm:justify-between sm:gap-3"
        >
          <div
            className="sm:hidden mx-auto mb-1 h-1.5 w-12 rounded-full"
            style={{ backgroundColor: 'var(--surface-border-strong)' }}
            aria-hidden="true"
          />
          <div className="flex items-center justify-between gap-3 min-w-0 sm:flex-1">
            <div className="flex items-center gap-3 sm:gap-2.5 min-w-0">
              <div className="surface-chip flex h-10 w-10 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl">
                <SlidersHorizontal className="w-5 h-5 sm:w-4 sm:h-4 ink-1" />
              </div>
              <div className="min-w-0">
                <h2 id="settings-modal-title" className="text-base sm:text-sm font-semibold tracking-tight ink-1">
                  Settings
                </h2>
                <p className="truncate text-[13px] sm:text-[11px] ink-3">
                  Surface themes, telemetry cadence & integration vault
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close settings"
              className="sm:hidden surface-chip flex h-11 w-11 items-center justify-center rounded-xl ink-2 hover:ink-1 cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div
              role="tablist"
              aria-label="Settings sections"
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                  e.preventDefault();
                  const nextTab: SettingsTab =
                    activeTab === 'appearance' ? 'integrations' : 'appearance';
                  setActiveTab(nextTab);
                  const nextRef =
                    nextTab === 'integrations' ? integrationsTabRef.current : appearanceTabRef.current;
                  nextRef?.focus();
                }
              }}
              className="surface-chip flex w-full sm:w-auto items-center gap-1 rounded-full p-1"
            >
              <button
                ref={appearanceTabRef}
                id="settings-tab-appearance"
                type="button"
                role="tab"
                aria-selected={activeTab === 'appearance'}
                aria-controls="settings-panel-appearance"
                tabIndex={activeTab === 'appearance' ? 0 : -1}
                onClick={() => setActiveTab('appearance')}
                className={`inline-flex min-h-[42px] sm:min-h-0 flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-full px-3.5 sm:px-3 py-2 sm:py-1 text-xs font-medium transition cursor-pointer ${
                  activeTab === 'appearance' ? 'liquid-pill ink-1' : 'ink-2 hover:ink-1'
                }`}
              >
                <SlidersHorizontal className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                Appearance
              </button>
              <button
                ref={integrationsTabRef}
                id="settings-tab-integrations"
                type="button"
                role="tab"
                aria-selected={activeTab === 'integrations'}
                aria-controls="settings-panel-integrations"
                tabIndex={activeTab === 'integrations' ? 0 : -1}
                onClick={() => setActiveTab('integrations')}
                className={`inline-flex min-h-[42px] sm:min-h-0 flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-full px-3.5 sm:px-3 py-2 sm:py-1 text-xs font-medium transition cursor-pointer ${
                  activeTab === 'integrations' ? 'liquid-pill ink-1' : 'ink-2 hover:ink-1'
                }`}
              >
                <KeyRound className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                Integrations
                {authAttentionCount > 0 && (
                  <span
                    className="h-2 w-2 sm:h-1.5 sm:w-1.5 rounded-full bg-amber-400"
                    aria-label={`${authAttentionCount} integrations need attention`}
                  />
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close settings"
              className="hidden sm:flex surface-chip h-9 w-9 items-center justify-center rounded-xl ink-2 hover:ink-1 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Tab Body */}
        <div
          ref={modalBodyRef}
          className="scroll-pane flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4"
        >
          {activeTab === 'appearance' && (
            <div
              id="settings-panel-appearance"
              role="tabpanel"
              aria-labelledby="settings-tab-appearance"
              className="space-y-4"
            >
              <section className="space-y-2.5 sm:space-y-2">
                <p className="text-xs sm:text-[11px] font-semibold uppercase tracking-wider ink-3">
                  Surface Theme
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {THEME_OPTIONS.map((t) => {
                    const active = activeTheme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => updateAppearance('theme', t.id)}
                        className={`rounded-2xl p-3.5 sm:p-2.5 text-left border transition cursor-pointer ${
                          t.id === 'old-house' ? 'col-span-full grid grid-cols-[4rem_1fr] gap-x-3 items-center' : ''
                        } ${
                          active
                            ? 'liquid-pill ring-1 ring-current/25 ink-1'
                            : 'surface-chip opacity-85 hover:opacity-100 ink-2'
                        }`}
                      >
                        <div
                          className={`w-full bg-gradient-to-r ${t.swatch} border border-black/10 ${
                            t.id === 'old-house' ? 'house-swatch row-span-2 h-10 rounded-lg' : 'h-5 sm:h-4 rounded-full mb-2.5 sm:mb-2'
                          }`}
                        />
                        <span className="block truncate text-sm sm:text-xs font-semibold ink-1">
                          {t.label}
                        </span>
                        <span className="mt-0.5 block line-clamp-2 sm:truncate text-xs md:text-[10.5px] leading-snug ink-3">
                          {t.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="liquid-glass-subtle rounded-2xl p-4 space-y-5 sm:space-y-4 text-[13px] sm:text-xs">
                <AppearanceControl label="Background Dim" value={settings.backdropDim} min={0} max={0.45} step={0.02}
                  reading={`${Math.round(settings.backdropDim * 100)}%`} onChange={v => updateAppearance('backdropDim', v)} />
                <AppearanceControl label="Flow Line Speed" value={settings.flowSpeedSec} min={0.8} max={4.5} step={0.1}
                  reading={`${settings.flowSpeedSec.toFixed(1)}s`} onChange={v => updateAppearance('flowSpeedSec', v)} />
                <AppearanceControl label="Live Metrics Refresh" value={settings.refreshIntervalSec} min={4} max={30} step={1}
                  reading={`${settings.refreshIntervalSec}s`} onChange={v => updateAppearance('refreshIntervalSec', v)} />
              </section>

              <section className="liquid-glass-subtle rounded-2xl p-3 space-y-1 text-[13px] sm:text-xs">
                <DarkSwitch
                  label="Node Mascots"
                  icon={<Bot className="w-4 h-4 sm:w-3.5 sm:h-3.5 ink-2" />}
                  checked={settings.showMascots}
                  onChange={(next) => updateAppearance('showMascots', next)}
                />
                <DarkSwitch
                  label="Compact Card Density"
                  checked={settings.compactCards}
                  onChange={(next) => updateAppearance('compactCards', next)}
                />
                <HouseSoundSwitch />
              </section>

              <div className="grid grid-cols-2 gap-2.5 sm:gap-2">
                <button
                  type="button"
                  onClick={() => {
                    try {
                      const payload = {
                        appearance: settings,
                        widgets: JSON.parse(localStorage.getItem('homelab_widgets_v3') || '[]'),
                        savedLayouts: JSON.parse(localStorage.getItem('homelab_widget_layouts_v1') || '[]'),
                        favorites: JSON.parse(localStorage.getItem('homelab_favorites_v1') || '[]'),
                      };
                      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = 'porchlight-workspace.json';
                      a.click();
                      URL.revokeObjectURL(url);
                    } catch {
                      // ignore
                    }
                  }}
                  className="min-h-[44px] sm:min-h-0 rounded-2xl surface-chip py-3 sm:py-2.5 text-[13px] sm:text-xs font-medium ink-1 transition cursor-pointer"
                >
                  Export Backup
                </button>
                <label className="flex min-h-[44px] sm:min-h-0 items-center justify-center rounded-2xl surface-chip py-3 sm:py-2.5 text-center text-[13px] sm:text-xs font-medium ink-1 transition cursor-pointer">
                  Import Backup
                  <input
                    type="file"
                    accept="application/json"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      void file.text().then((raw) => {
                        try {
                          const data = JSON.parse(raw) as {
                            appearance?: Partial<AppearanceSettings>;
                            widgets?: unknown;
                            savedLayouts?: unknown;
                            favorites?: unknown;
                          };
                          if (data.appearance) {
                            onChangeAppearance({ ...settings, ...data.appearance });
                          }
                          if (Array.isArray(data.widgets)) {
                            localStorage.setItem('homelab_widgets_v3', JSON.stringify(data.widgets));
                          }
                          if (Array.isArray(data.savedLayouts)) {
                            localStorage.setItem('homelab_widget_layouts_v1', JSON.stringify(data.savedLayouts));
                          }
                          if (Array.isArray(data.favorites)) {
                            localStorage.setItem('homelab_favorites_v1', JSON.stringify(data.favorites));
                          }
                        } catch {
                          // ignore invalid JSON
                        }
                      });
                    }}
                  />
                </label>
              </div>

              <button
                type="button"
                onClick={onResetAppearance}
                className="w-full min-h-[44px] sm:min-h-0 rounded-2xl surface-chip py-3 sm:py-2.5 text-[13px] sm:text-xs font-medium ink-1 transition cursor-pointer"
              >
                Reset to Defaults
              </button>
            </div>
          )}

          {activeTab === 'integrations' && (
            <div
              id="settings-panel-integrations"
              role="tabpanel"
              aria-labelledby="settings-tab-integrations"
              className="space-y-4"
            >
              {onOpenNotifications && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenNotifications();
                  }}
                  className="liquid-glass-subtle flex w-full min-h-[56px] sm:min-h-0 items-center justify-between gap-3 rounded-2xl px-4 py-3.5 sm:py-3 text-left hover:bg-white/[0.045] transition cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="surface-chip flex h-10 w-10 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-xl ink-1">
                      <Bell className="w-5 h-5 sm:w-4 sm:h-4" />
                    </span>
                    <div className="min-w-0">
                      <span className="block text-sm sm:text-xs font-semibold ink-1">
                        Notification Control Center
                      </span>
                      <span className="block text-xs sm:text-[11px] ink-3 truncate">
                        ntfy, Telegram, Discord, Gotify, webhooks, rules & quiet hours
                      </span>
                    </div>
                  </div>
                  <ArrowRight className="w-5 h-5 sm:w-4 sm:h-4 ink-3 shrink-0" />
                </button>
              )}

              {/* Mode Guidance Banner */}
              {config.readOnly ? (
                <div className="pill-warn flex items-start gap-2.5 rounded-2xl border px-3.5 py-3 sm:py-2.5 text-[13px] sm:text-xs">
                  <Shield className="w-5 h-5 sm:w-4 sm:h-4 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-semibold">Read-Only Mode Active (READ_ONLY=true)</p>
                    <p className="opacity-90 leading-relaxed">
                      In-app writes to <code className="font-mono">/api/secrets</code> are blocked
                      (HTTP 403). Add credentials via <code className="font-mono">.env</code> or{' '}
                      <code className="font-mono">HOMELAB_SECRETS</code> (
                      <code className="font-mono">config/secrets.json</code>) outside the UI.
                    </p>
                  </div>
                </div>
              ) : staticDemo ? (
                <div className="badge-sky flex items-start gap-2.5 rounded-2xl border px-3.5 py-3 sm:py-2.5 text-[13px] sm:text-xs">
                  <Info className="w-5 h-5 sm:w-4 sm:h-4 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-semibold">Static Demo Sandbox</p>
                    <p className="opacity-90 leading-relaxed">
                      Changes simulate saved vault badges in browser memory only. No requests or
                      disk writes occur.
                    </p>
                  </div>
                </div>
              ) : config.demoMode ? (
                <div className="badge-sky flex items-start gap-2.5 rounded-2xl border px-3.5 py-3 sm:py-2.5 text-[13px] sm:text-xs">
                  <Info className="w-5 h-5 sm:w-4 sm:h-4 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-semibold">Demo Mode Preview</p>
                    <p className="opacity-90 leading-relaxed">
                      Backend demo guard is active — saving validates cleanly without creating or
                      modifying <code className="font-mono">config/secrets.json</code> on disk.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="liquid-glass-subtle flex items-start gap-2.5 rounded-2xl px-3.5 py-3 sm:py-2.5 text-[13px] sm:text-xs ink-2">
                  <KeyRound className="w-5 h-5 sm:w-4 sm:h-4 shrink-0 mt-0.5 ink-3" />
                  <p className="leading-relaxed">
                    Keys are write-only and saved to <code className="font-mono">secrets.json</code>{' '}
                    (<code className="font-mono">0600</code>). Keys provided via{' '}
                    <code className="font-mono">.env</code> always take precedence and appear locked.
                  </p>
                </div>
              )}

              {activeGroups.length > 0 && (
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between px-0.5">
                    <h3 className="text-xs sm:text-[11px] font-semibold uppercase tracking-wider ink-3">
                      Configured in Your Stack ({activeGroups.length})
                    </h3>
                  </div>
                  <div className="space-y-2.5">
                    {activeGroups.map(({ group }) => renderGroupCard(group, true))}
                  </div>
                </section>
              )}

              {otherGroups.length > 0 && (
                <section className="space-y-2.5">
                  <div className="flex items-center gap-3 px-0.5">
                    <h3 className="text-xs sm:text-[11px] font-semibold uppercase tracking-wider ink-3 shrink-0">
                      Other Supported Integrations ({otherGroups.length})
                    </h3>
                    <div className="h-px flex-1 bg-white/[0.08]" />
                  </div>
                  <div className="space-y-2.5">
                    {otherGroups.map(({ group }) => renderGroupCard(group, false))}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>

        {/* Sticky Integrations Action Footer */}
        {activeTab === 'integrations' && (
          <div className="shrink-0 border-t border-white/[0.08] px-5 pt-3.5 pb-[max(1rem,env(safe-area-inset-bottom,0px))] flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2.5">
            <div className="min-w-0 flex-1 text-xs">
              {saveError ? (
                <span className="pill-err inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs sm:text-[11px] font-medium">
                  <AlertTriangle className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                  <span className="truncate">{saveError}</span>
                </span>
              ) : saveFeedback ? (
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs sm:text-[11px] font-medium ${
                    saveFeedback.demoMode ? 'badge-sky' : 'pill-ok'
                  }`}
                >
                  <Check className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                  <span className="truncate">{saveFeedback.message}</span>
                </span>
              ) : (
                <span className="ink-3">
                  {config.readOnly
                    ? 'Secrets are read-only in this environment.'
                    : dirtyCount > 0
                      ? `${dirtyCount} pending ${dirtyCount === 1 ? 'change' : 'changes'} ready to sync`
                      : 'Only edited or cleared keys are transmitted on save.'}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
              {dirtyCount > 0 && !saving && (
                <button
                  type="button"
                  onClick={handleDiscard}
                  className="surface-chip min-h-[44px] sm:min-h-0 flex-1 sm:flex-none rounded-full px-4 sm:px-3 py-2.5 sm:py-1.5 text-sm sm:text-xs font-medium ink-2 hover:ink-1 cursor-pointer"
                >
                  Discard
                </button>
              )}
              <button
                type="button"
                disabled={config.readOnly || saving || dirtyCount === 0}
                onClick={() => void handleSave()}
                className="liquid-pill inline-flex min-h-[44px] sm:min-h-0 flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-full px-4 sm:px-3.5 py-2.5 sm:py-1.5 text-sm sm:text-xs font-semibold ink-1 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <RefreshCw className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${saving ? 'animate-spin' : ''}`} />
                {saving ? 'Saving & Syncing...' : 'Save & Sync Telemetry'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
};
