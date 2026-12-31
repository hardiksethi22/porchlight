import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpCircle,
  Bell,
  CalendarClock,
  Cpu,
  Download,
  EyeOff,
  GripVertical,
  HardDrive,
  LayoutGrid,
  Move,
  Plus,
  RotateCcw,
  Save,
  Server,
  Share2,
  ShieldAlert,
  SlidersHorizontal,
  StickyNote,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AdGuardStatsSnapshot,
  AppConfig,
  AppHealthStatus,
  AppInsight,
  AuditRunResult,
  ContainerInfo,
  DashboardLayoutPreset,
  DashboardWidgetConfig,
  HostTelemetry,
  JobsSnapshot,
  NotificationsSnapshot,
  SanitizedServerConfig,
  SyncthingStatsSnapshot,
  TailmeshSnapshot,
  WidgetKind,
  WidgetSize,
} from '../../../shared/types';
import { describeCronSchedule } from '../../../shared/jobs';
import { BrandMark } from './AppIcon';
import { DonutRing, MultiAreaChart, ResourceMeter } from './ChartPrimitives';
import { DetailSideCard } from './DetailSideCard';
import { GlassSelect } from './GlassSelect';
import { formatMemoryMb } from '../utils/format';
import { formatRelativeTimestamp, getServiceHealthPresentation } from '../utils/health';
import { formatPercent, hasLiveHostMetrics, summarizeLocalDisks } from '../utils/hostMetrics';
import { usePrivacy } from '../utils/privacy';

export type { DashboardWidgetConfig, WidgetKind, WidgetSize };

const WIDGET_SIZE_LABELS: Array<{ id: WidgetSize; short: string; title: string }> = [
  { id: 'sm', short: 'S', title: 'Compact (1/3 width)' },
  { id: 'md', short: 'M', title: 'Medium (1/2 width)' },
  { id: 'lg', short: 'L', title: 'Wide (Full width)' },
];

function resolveWidgetSize(w: DashboardWidgetConfig): WidgetSize {
  if (w.size === 'sm' || w.size === 'md' || w.size === 'lg') return w.size;
  return w.kind === 'cpu-trend' || w.kind === 'dns-sync' || w.kind === 'host-matrix' ? 'lg' : 'md';
}

const WIDGET_SPAN_CLASS: Record<WidgetSize, string> = {
  sm: 'md:col-span-6 lg:col-span-4',
  md: 'md:col-span-6 lg:col-span-6',
  lg: 'md:col-span-12 lg:col-span-12',
};

const STORAGE_KEY = 'homelab_widgets_v3';
const SAVED_LAYOUTS_KEY = 'homelab_widget_layouts_v1';
const NOTES_STORAGE_KEY = 'homelab_widget_notes_v1';
const HOST_SERIES_PALETTE = ['#6ba8f5', '#7ac4a5', '#dda171', '#b49df0', '#e88da3', '#e0b95f'];

export const BUILTIN_LAYOUT_PRESETS: DashboardLayoutPreset[] = [
  {
    id: 'minimal',
    name: 'Minimal',
    compactOverview: false,
    widgets: [
      { id: 'w-cpu-trend', kind: 'cpu-trend', size: 'md' },
      { id: 'w-memory-leaders', kind: 'memory-leaders', size: 'md' },
    ],
  },
  {
    id: 'calm-triage',
    name: 'Calm Triage',
    compactOverview: true,
    widgets: [
      { id: 'w-alerts', kind: 'active-alerts', size: 'md' },
      { id: 'w-tailmesh', kind: 'tailmesh-drift', size: 'md' },
      { id: 'w-cpu-trend', kind: 'cpu-trend', size: 'md' },
      { id: 'w-memory-leaders', kind: 'memory-leaders', size: 'md' },
    ],
  },
  {
    id: 'ops-wallboard',
    name: 'Ops Wallboard',
    compactOverview: true,
    widgets: [
      { id: 'w-host-matrix', kind: 'host-matrix', size: 'lg' },
      { id: 'w-cpu-trend', kind: 'cpu-trend', size: 'md' },
      { id: 'w-updates', kind: 'updates-queue', size: 'md' },
      { id: 'w-audit', kind: 'audit-pulse', size: 'sm' },
      { id: 'w-jobs', kind: 'jobs-pulse', size: 'sm' },
      { id: 'w-storage', kind: 'storage-overview', size: 'sm' },
    ],
  },
  {
    id: 'media-dns',
    name: 'Media & DNS',
    compactOverview: false,
    widgets: [
      { id: 'w-dns-sync', kind: 'dns-sync', size: 'lg' },
      { id: 'w-media', kind: 'media-photos', size: 'md' },
      { id: 'w-storage', kind: 'storage-overview', size: 'md' },
    ],
  },
];

const DEFAULT_WIDGETS: DashboardWidgetConfig[] = BUILTIN_LAYOUT_PRESETS[0].widgets;

const BUILTIN_CATALOG: Array<{ kind: Exclude<WidgetKind, 'app-stats'>; title: string; desc: string }> = [
  { kind: 'cpu-trend', title: 'CPU Trend', desc: 'Live multi-host CPU history chart' },
  { kind: 'memory-leaders', title: 'Memory Leaders', desc: 'Top containers ranked by RAM usage' },
  { kind: 'host-matrix', title: 'Host Matrix', desc: 'Compact CPU, RAM, disk, temp & uptime grid' },
  { kind: 'active-alerts', title: 'Active Alerts', desc: 'Recent unacked notifications & deliveries' },
  { kind: 'tailmesh-drift', title: 'Tailmesh & Drift', desc: 'Peer state, PacketFilter drift & isolation checks' },
  { kind: 'audit-pulse', title: 'Security Audit', desc: 'Critical, warning & passing posture summary' },
  { kind: 'updates-queue', title: 'Updates Queue', desc: 'Containers with newer image tags ready' },
  { kind: 'storage-overview', title: 'Storage', desc: 'Local disk utilization across nodes' },
  { kind: 'jobs-pulse', title: 'Jobs Pulse', desc: 'Running, failed, and upcoming schedules' },
  { kind: 'dns-sync', title: 'AdGuard DNS & Sync', desc: '24h queries vs blocked graph & Syncthing' },
  { kind: 'media-photos', title: 'Media & Photos', desc: 'Dynamic counters from media/photo insight apps' },
  { kind: 'notes', title: 'Scratchpad', desc: 'Private local operator note card' },
];

const VALID_KINDS = new Set<string>([...BUILTIN_CATALOG.map((c) => c.kind), 'app-stats']);

function loadWidgets(): DashboardWidgetConfig[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_WIDGETS;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return DEFAULT_WIDGETS;
    const valid = parsed.filter(
      (item): item is DashboardWidgetConfig =>
        Boolean(item && typeof item === 'object' && typeof (item as DashboardWidgetConfig).id === 'string' && VALID_KINDS.has((item as DashboardWidgetConfig).kind)),
    );
    return valid.length > 0 ? valid : DEFAULT_WIDGETS;
  } catch {
    return DEFAULT_WIDGETS;
  }
}

function loadSavedLayouts(): DashboardLayoutPreset[] {
  try {
    const raw = localStorage.getItem(SAVED_LAYOUTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (l): l is DashboardLayoutPreset =>
        Boolean(l && typeof l === 'object' && typeof (l as DashboardLayoutPreset).id === 'string' && Array.isArray((l as DashboardLayoutPreset).widgets)),
    );
  } catch {
    return [];
  }
}

function widgetLabel(w: DashboardWidgetConfig, apps: AppConfig[]): string {
  if (w.title?.trim()) return w.title.trim();
  if (w.kind === 'app-stats') {
    const app = apps.find((a) => a.id === w.appId);
    return app ? `${app.name} Stats` : 'App Stats';
  }
  return BUILTIN_CATALOG.find((c) => c.kind === w.kind)?.title || w.kind;
}

interface OverviewWidgetsProps {
  servers: SanitizedServerConfig[];
  hosts: Record<string, HostTelemetry>;
  containers: ContainerInfo[];
  apps: AppConfig[];
  appHealth: Record<string, AppHealthStatus>;
  appInsights: Record<string, AppInsight>;
  cpuHistory: Record<string, number[]>;
  adguard?: AdGuardStatsSnapshot;
  syncthing?: SyncthingStatsSnapshot;
  demoMode: boolean;
  staticMode: boolean;
  readOnly?: boolean;
  /** External trigger to open Customize drawer (e.g. from Command Palette). */
  openRequestKey?: number;
  /** External preset ID trigger (e.g. from Command Palette). */
  applyPresetRequest?: { id: string; key: number } | null;
  liveNotificationVersion?: number;
  onCompactOverviewChange?: (compact: boolean) => void;
  onOpenLogs: (serverId: string, containerName: string) => void;
  onOpenNotifications?: () => void;
  onNavigateJobs: () => void;
  onNavigateServers: (tab?: 'nodes' | 'containers') => void;
  onNavigateTailmesh?: () => void;
  onNavigateAudit?: () => void;
}

export const OverviewWidgets: React.FC<OverviewWidgetsProps> = ({
  servers,
  hosts,
  containers,
  apps,
  appHealth,
  appInsights,
  cpuHistory,
  adguard,
  syncthing,
  demoMode,
  staticMode,
  readOnly = false,
  openRequestKey = 0,
  applyPresetRequest = null,
  liveNotificationVersion = 0,
  onCompactOverviewChange,
  onOpenLogs,
  onOpenNotifications,
  onNavigateJobs,
  onNavigateServers,
  onNavigateTailmesh,
  onNavigateAudit,
}) => {
  const privacy = usePrivacy();
  const [widgets, setWidgets] = useState<DashboardWidgetConfig[]>(loadWidgets);
  const [savedLayouts, setSavedLayouts] = useState<DashboardLayoutPreset[]>(loadSavedLayouts);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editLayout, setEditLayout] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [undoItem, setUndoItem] = useState<{ widget: DashboardWidgetConfig; index: number } | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [newLayoutName, setNewLayoutName] = useState('');
  const [selectedAppId, setSelectedAppId] = useState<string>('');
  const [jobsSnap, setJobsSnap] = useState<JobsSnapshot | 'loading' | 'unavailable'>('loading');
  const [tailmeshSnap, setTailmeshSnap] = useState<TailmeshSnapshot | null>(null);
  const [auditSnap, setAuditSnap] = useState<AuditRunResult | null>(null);
  const [notifSnap, setNotifSnap] = useState<NotificationsSnapshot | null>(null);
  const [notes, setNotes] = useState<string>(() => {
    try {
      return localStorage.getItem(NOTES_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const prefsHydratedRef = useRef(false);

  useEffect(() => {
    if (openRequestKey > 0) setEditorOpen(true);
  }, [openRequestKey]);

  useEffect(() => {
    if (!applyPresetRequest) return;
    const found = [...BUILTIN_LAYOUT_PRESETS, ...savedLayouts].find((p) => p.id === applyPresetRequest.id);
    if (found) {
      setWidgets(found.widgets.map((w) => ({ ...w })));
      if (typeof found.compactOverview === 'boolean') onCompactOverviewChange?.(found.compactOverview);
    }
  }, [applyPresetRequest, savedLayouts, onCompactOverviewChange]);

  // Optional server-side preferences hydrate (live non-static mode only)
  useEffect(() => {
    if (staticMode || demoMode) {
      prefsHydratedRef.current = true;
      return;
    }
    let cancelled = false;
    void fetch('/api/preferences')
      .then((r) => (r.ok ? (r.json() as Promise<{ preferences?: { widgets?: DashboardWidgetConfig[]; savedLayouts?: DashboardLayoutPreset[]; compactOverview?: boolean } }>) : null))
      .then((data) => {
        if (cancelled) return;
        const p = data?.preferences;
        if (p?.widgets && Array.isArray(p.widgets) && p.widgets.length > 0) {
          setWidgets(p.widgets.filter((w) => VALID_KINDS.has(w.kind)));
        }
        if (p?.savedLayouts && Array.isArray(p.savedLayouts)) {
          setSavedLayouts(p.savedLayouts);
        }
        if (typeof p?.compactOverview === 'boolean') {
          onCompactOverviewChange?.(p.compactOverview);
        }
      })
      .catch(() => {})
      .finally(() => {
        prefsHydratedRef.current = true;
      });
    return () => {
      cancelled = true;
    };
  }, [demoMode, staticMode, onCompactOverviewChange]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(widgets));
    } catch {
      // ignore
    }
    if (!prefsHydratedRef.current || staticMode || demoMode || readOnly) return;
    const timer = window.setTimeout(() => {
      void fetch('/api/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ widgets }),
      }).catch(() => {});
    }, 600);
    return () => window.clearTimeout(timer);
  }, [widgets, staticMode, demoMode, readOnly]);

  useEffect(() => {
    try {
      localStorage.setItem(SAVED_LAYOUTS_KEY, JSON.stringify(savedLayouts));
    } catch {
      // ignore
    }
    if (!prefsHydratedRef.current || staticMode || demoMode || readOnly) return;
    const timer = window.setTimeout(() => {
      void fetch('/api/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ savedLayouts }),
      }).catch(() => {});
    }, 600);
    return () => window.clearTimeout(timer);
  }, [savedLayouts, staticMode, demoMode, readOnly]);

  useEffect(() => {
    try {
      localStorage.setItem(NOTES_STORAGE_KEY, notes);
    } catch {
      // ignore
    }
  }, [notes]);

  const hasJobsWidget = widgets.some((w) => w.kind === 'jobs-pulse');
  const hasTailmeshWidget = widgets.some((w) => w.kind === 'tailmesh-drift');
  const hasAuditWidget = widgets.some((w) => w.kind === 'audit-pulse');
  const hasAlertsWidget = widgets.some((w) => w.kind === 'active-alerts');

  useEffect(() => {
    if (!hasJobsWidget) return;
    let cancelled = false;
    const loadJobs = async (): Promise<JobsSnapshot> => {
      if (staticMode) {
        const { buildStaticDemoJobsSnapshot, STATIC_DEMO_CONFIG } = await import('../utils/staticDemo');
        return buildStaticDemoJobsSnapshot({ ...STATIC_DEMO_CONFIG, servers });
      }
      const response = await fetch(`/api/jobs${demoMode ? '?demo=1' : ''}`);
      if (!response.ok) throw new Error(`Jobs request failed (${response.status})`);
      return response.json();
    };
    setJobsSnap('loading');
    void loadJobs().then(
      (data) => { if (!cancelled) setJobsSnap(data); },
      () => { if (!cancelled) setJobsSnap('unavailable'); },
    );
    return () => {
      cancelled = true;
    };
  }, [demoMode, hasJobsWidget, servers, staticMode]);

  useEffect(() => {
    if (!hasTailmeshWidget) return;
    let cancelled = false;
    if (staticMode) {
      void import('../utils/staticDemo').then(({ buildStaticDemoTailmeshSnapshot, STATIC_DEMO_CONFIG }) => {
        if (!cancelled) setTailmeshSnap(buildStaticDemoTailmeshSnapshot({ ...STATIC_DEMO_CONFIG, servers }));
      });
      return () => {
        cancelled = true;
      };
    }
    const qs = demoMode ? '?demo=1' : '';
    void fetch(`/api/tailmesh${qs}`)
      .then((r) => (r.ok ? (r.json() as Promise<TailmeshSnapshot>) : null))
      .then((data) => {
        if (!cancelled && data) setTailmeshSnap(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [demoMode, hasTailmeshWidget, servers, staticMode]);

  useEffect(() => {
    if (!hasAuditWidget) return;
    let cancelled = false;
    if (staticMode) {
      void import('../utils/staticDemo').then(({ buildStaticDemoAuditLatest, STATIC_DEMO_CONFIG }) => {
        if (!cancelled) setAuditSnap(buildStaticDemoAuditLatest({ ...STATIC_DEMO_CONFIG, servers }));
      });
      return () => {
        cancelled = true;
      };
    }
    const qs = demoMode ? '?demo=1' : '';
    void fetch(`/api/audit${qs}`)
      .then((r) => (r.ok ? (r.json() as Promise<AuditRunResult>) : null))
      .then((data) => {
        if (!cancelled && data) setAuditSnap(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [demoMode, hasAuditWidget, servers, staticMode]);

  useEffect(() => {
    if (!hasAlertsWidget) return;
    let cancelled = false;
    if (staticMode) {
      void import('../utils/notifications').then(({ buildStaticDemoNotificationsSnapshot }) => {
        if (!cancelled) setNotifSnap(buildStaticDemoNotificationsSnapshot());
      });
      return () => {
        cancelled = true;
      };
    }
    const qs = demoMode ? '?demo=1' : '';
    void fetch(`/api/notifications${qs}`)
      .then((r) => (r.ok ? (r.json() as Promise<NotificationsSnapshot>) : null))
      .then((data) => {
        if (!cancelled && data) setNotifSnap(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [demoMode, hasAlertsWidget, staticMode, liveNotificationVersion]);

  const appsWithInsights = useMemo(
    () => apps.filter((a) => Boolean(appInsights[a.id]?.metrics.length) || Boolean(a.insightConfig)),
    [apps, appInsights],
  );
  const selectableApps = appsWithInsights.length > 0 ? appsWithInsights : apps;

  const cpuSeries = useMemo(
    () =>
      servers
        .filter((s) => (cpuHistory[s.id]?.length ?? 0) > 0)
        .slice(0, 5)
        .map((s, idx) => ({
          id: s.id,
          label: privacy.redactHostName(s.id, s.name),
          stroke: HOST_SERIES_PALETTE[idx % HOST_SERIES_PALETTE.length],
          values: cpuHistory[s.id] || [],
        })),
    [servers, cpuHistory, privacy],
  );

  const topContainers = useMemo(
    () =>
      containers
        .filter((c) => c.state === 'running' && (c.memoryUsedMb ?? 0) > 0)
        .sort((a, b) => (b.memoryUsedMb ?? 0) - (a.memoryUsedMb ?? 0))
        .slice(0, 5),
    [containers],
  );
  const maxMemMb = Math.max(1, ...topContainers.map((c) => c.memoryUsedMb ?? 0));

  const storageRows = useMemo(() => {
    return servers
      .map((s) => {
        const disk = summarizeLocalDisks(hosts[s.id]);
        if (!disk) return null;
        const { used, total } = disk;
        return {
          id: s.id,
          name: privacy.redactHostName(s.id, s.name),
          used: Math.round(used),
          total: Math.round(total),
          pct: Math.min(100, Math.round((used / total) * 100)),
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
  }, [servers, hosts, privacy]);

  // Dynamic media/photo apps instead of hardcoded immich/jellyfin literals
  const mediaApps = useMemo(() => {
    const preferred = apps.filter(
      (a) =>
        (a.category === 'media' || a.category === 'photos' || /immich|jellyfin|plex|photoprism|emby|navidrome/i.test(a.id)) &&
        Boolean(appInsights[a.id]?.metrics.length),
    );
    if (preferred.length >= 2) return preferred.slice(0, 4);
    const anyMedia = apps.filter((a) => a.category === 'media' || a.category === 'photos');
    if (anyMedia.length > 0) return anyMedia.slice(0, 4);
    return appsWithInsights.slice(0, 4);
  }, [apps, appInsights, appsWithInsights]);

  const updatesList = useMemo(
    () => containers.filter((c) => c.imageUpdate?.status === 'update-available'),
    [containers],
  );

  const moveWidget = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex || toIndex < 0 || toIndex >= widgets.length) return;
    setWidgets((cur) => {
      const next = [...cur];
      const [item] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, item);
      return next;
    });
  };

  const toggleBuiltin = (kind: Exclude<WidgetKind, 'app-stats'>) => {
    setWidgets((cur) => {
      const exists = cur.some((w) => w.kind === kind);
      if (exists) return cur.filter((w) => w.kind !== kind);
      return [...cur, { id: `w-${kind}-${Date.now()}`, kind }];
    });
  };

  const addAppWidget = () => {
    const id = selectedAppId || selectableApps[0]?.id;
    if (!id) return;
    setWidgets((cur) => {
      if (cur.some((w) => w.kind === 'app-stats' && w.appId === id)) return cur;
      return [...cur, { id: `w-app-${id}`, kind: 'app-stats', appId: id }];
    });
  };

  const removeWidget = (id: string) => {
    const idx = widgets.findIndex((w) => w.id === id);
    if (idx === -1) return;
    const removed = widgets[idx];
    setWidgets((cur) => cur.filter((w) => w.id !== id));
    setUndoItem({ widget: removed, index: idx });
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    undoTimerRef.current = window.setTimeout(() => setUndoItem(null), 5000);
  };

  const restoreUndo = () => {
    if (!undoItem) return;
    setWidgets((cur) => {
      if (cur.some((w) => w.id === undoItem.widget.id)) return cur;
      const next = [...cur];
      next.splice(Math.min(undoItem.index, next.length), 0, undoItem.widget);
      return next;
    });
    setUndoItem(null);
  };

  const updateWidget = (id: string, patch: Partial<DashboardWidgetConfig>) => {
    setWidgets((cur) => cur.map((w) => (w.id === id ? { ...w, ...patch } : w)));
  };

  const applyPreset = (preset: DashboardLayoutPreset) => {
    setWidgets(preset.widgets.map((w) => ({ ...w })));
    if (typeof preset.compactOverview === 'boolean') {
      onCompactOverviewChange?.(preset.compactOverview);
    }
  };

  const saveCurrentLayout = () => {
    const name = newLayoutName.trim();
    if (!name) return;
    const preset: DashboardLayoutPreset = {
      id: `custom-${Date.now()}`,
      name: name.slice(0, 40),
      widgets: widgets.map((w) => ({ ...w })),
    };
    setSavedLayouts((cur) => [...cur.slice(-10), preset]);
    setNewLayoutName('');
  };

  const exportLayoutsJson = () => {
    const blob = new Blob([JSON.stringify({ widgets, savedLayouts }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'porchlight-widgets.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const importLayoutsJson = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { widgets?: unknown; savedLayouts?: unknown };
      if (Array.isArray(parsed.widgets)) {
        const valid = parsed.widgets.filter(
          (w): w is DashboardWidgetConfig =>
            Boolean(w && typeof w === 'object' && typeof (w as DashboardWidgetConfig).id === 'string' && VALID_KINDS.has((w as DashboardWidgetConfig).kind)),
        );
        if (valid.length > 0) setWidgets(valid);
      }
      if (Array.isArray(parsed.savedLayouts)) {
        const validLayouts = parsed.savedLayouts.filter(
          (l): l is DashboardLayoutPreset =>
            Boolean(l && typeof l === 'object' && typeof (l as DashboardLayoutPreset).id === 'string' && Array.isArray((l as DashboardLayoutPreset).widgets)),
        );
        setSavedLayouts(validLayouts);
      }
    } catch {
      // ignore malformed file
    }
  };

  const renderSizePill = (w: DashboardWidgetConfig) => {
    const active = resolveWidgetSize(w);
    return (
      <div
        role="group"
        aria-label={`Resize ${widgetLabel(w, apps)}`}
        className="surface-chip inline-flex items-center gap-0.5 rounded-full p-0.5 shrink-0"
      >
        {WIDGET_SIZE_LABELS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            title={opt.title}
            aria-pressed={active === opt.id}
            onClick={(e) => {
              e.stopPropagation();
              updateWidget(w.id, { size: opt.id });
            }}
            className={`min-h-10 min-w-10 sm:min-h-5 sm:min-w-5 inline-flex items-center justify-center rounded-full px-2.5 sm:px-1.5 font-mono text-xs sm:text-[10px] font-semibold cursor-pointer transition-colors ${
              active === opt.id ? 'liquid-pill ink-1' : 'ink-3 hover:ink-1'
            }`}
          >
            {opt.short}
          </button>
        ))}
      </div>
    );
  };

  const wrapWidget = (w: DashboardWidgetConfig, index: number, inner: React.ReactNode) => {
    const spanClass = WIDGET_SPAN_CLASS[resolveWidgetSize(w)];
    const mobileClass = w.hideOnMobile ? 'hidden md:flex' : 'flex';
    const isDropTarget = editLayout && dragOverIndex === index && dragIndex !== index;
    return (
      <div
        key={w.id}
        draggable={editLayout}
        onDragStart={(e) => {
          if (!editLayout) return;
          setDragIndex(index);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragOver={(e) => {
          if (!editLayout) return;
          e.preventDefault();
          setDragOverIndex(index);
        }}
        onDrop={(e) => {
          if (!editLayout) return;
          e.preventDefault();
          if (dragIndex !== null) moveWidget(dragIndex, index);
          setDragIndex(null);
          setDragOverIndex(null);
        }}
        onDragEnd={() => {
          setDragIndex(null);
          setDragOverIndex(null);
        }}
        className={`relative ${spanClass} ${mobileClass} flex-col transition-[opacity,transform] duration-150 ${
          editLayout && dragIndex === index ? 'opacity-50' : ''
        } ${isDropTarget ? 'ring-1 ring-sky-400/70 rounded-2xl' : ''}`}
      >
        {editLayout && (
          <div className="mb-1.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 rounded-xl surface-chip px-2.5 py-1.5 sm:py-1 text-xs sm:text-[11px]">
            <span className="inline-flex items-center gap-1.5 ink-2 min-w-0">
              <GripVertical className="w-4 h-4 sm:w-3.5 sm:h-3.5 ink-3 cursor-grab shrink-0" aria-hidden="true" />
              <span className="truncate font-medium ink-1">{widgetLabel(w, apps)}</span>
            </span>
            <div className="flex items-center gap-1 shrink-0">
              {renderSizePill(w)}
              <button
                type="button"
                disabled={index === 0}
                aria-label={`Move ${widgetLabel(w, apps)} up`}
                onClick={() => moveWidget(index, index - 1)}
                className="inline-flex h-10 w-10 sm:h-auto sm:w-auto items-center justify-center rounded-xl sm:rounded sm:p-1 ink-3 hover:ink-1 disabled:opacity-30 cursor-pointer"
              >
                <ArrowUp className="w-4 h-4 sm:w-3 sm:h-3" />
              </button>
              <button
                type="button"
                disabled={index === widgets.length - 1}
                aria-label={`Move ${widgetLabel(w, apps)} down`}
                onClick={() => moveWidget(index, index + 1)}
                className="inline-flex h-10 w-10 sm:h-auto sm:w-auto items-center justify-center rounded-xl sm:rounded sm:p-1 ink-3 hover:ink-1 disabled:opacity-30 cursor-pointer"
              >
                <ArrowDown className="w-4 h-4 sm:w-3 sm:h-3" />
              </button>
              <button
                type="button"
                aria-label={`Remove ${widgetLabel(w, apps)}`}
                onClick={() => removeWidget(w.id)}
                className="inline-flex h-10 w-10 sm:h-auto sm:w-auto items-center justify-center rounded-xl sm:rounded sm:p-1 ink-3 hover:text-rose-400 cursor-pointer"
              >
                <Trash2 className="w-4 h-4 sm:w-3 sm:h-3" />
              </button>
            </div>
          </div>
        )}
        {inner}
      </div>
    );
  };

  const renderWidget = (w: DashboardWidgetConfig, idx: number) => {
    const size = resolveWidgetSize(w);
    const title = w.title?.trim();

    if (w.kind === 'cpu-trend') {
      const chartH = size === 'sm' ? 96 : size === 'lg' ? 132 : 116;
      return wrapWidget(
        w,
        idx,
        <div className="liquid-glass rounded-2xl p-4 sm:p-5 flex-1 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight ink-1">
              <Cpu className="w-4 h-4 text-[#6ba8f5]" />
              {title || 'CPU Trend'}
            </h3>
          </div>
          <MultiAreaChart series={cpuSeries} height={chartH} unit="%" />
        </div>,
      );
    }

    if (w.kind === 'memory-leaders') {
      return wrapWidget(
        w,
        idx,
        <div className="liquid-glass rounded-2xl p-4 sm:p-5 flex-1 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold tracking-tight ink-1">{title || 'Memory Leaders'}</h3>
            <span className="font-mono text-xs sm:text-[11px] ink-3">RAM</span>
          </div>
          <div className="space-y-2">
            {topContainers.map((c) => {
              const mem = c.memoryUsedMb ?? 0;
              const pct = Math.max(4, Math.round((mem / maxMemMb) * 100));
              const linkedApp = apps.find((a) => a.serverId === c.serverId && a.containerName === c.name);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onOpenLogs(c.serverId, c.name)}
                  className="w-full min-h-[44px] sm:min-h-0 py-1 sm:py-0 flex items-center gap-2.5 text-left group cursor-pointer"
                >
                  <BrandMark
                    name={linkedApp?.icon || 'container'}
                    appId={linkedApp?.id}
                    containerName={c.name}
                    insightType={linkedApp?.insightConfig?.type}
                    className="h-8 w-8 sm:h-7 sm:w-7 shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[13px] sm:text-xs">
                      <span className="truncate font-medium ink-1 group-hover:underline">{c.name}</span>
                      <span className="font-mono text-xs sm:text-[11px] ink-2 tabular-nums shrink-0">{formatMemoryMb(mem)}</span>
                    </div>
                    <ResourceMeter name="Relative memory" percent={pct} houseVariant="bar" track="h-1.5 w-full bg-white/[0.07]"
                      color="#73a99c" fill="bg-gradient-to-r from-[#5a8de0] to-[#7ac4a5]" />
                  </div>
                </button>
              );
            })}
            {topContainers.length === 0 && (
              <div className="space-y-2 py-2">
                {[0, 1, 2].map((i) => <div key={i} className="surface-chip h-7 rounded-xl animate-pulse opacity-40" />)}
              </div>
            )}
          </div>
        </div>,
      );
    }

    if (w.kind === 'host-matrix') {
      return wrapWidget(
        w,
        idx,
        <div className="liquid-glass rounded-2xl p-4 sm:p-5 flex-1 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight ink-1">
              <Server className="w-4 h-4 ink-3" />
              {title || 'Host Matrix'}
            </h3>
            <button type="button" onClick={() => onNavigateServers('nodes')} className="inline-flex min-h-[40px] sm:min-h-0 px-2 sm:px-0 items-center gap-1 text-xs ink-3 hover:ink-1 cursor-pointer">
              Nodes <ArrowRight className="w-4 h-4 sm:w-3 sm:h-3" />
            </button>
          </div>
          {/* Mobile Node Cards (< sm) */}
          <div className="sm:hidden space-y-2.5">
            {servers.map((s) => {
              const t = hosts[s.id];
              const online = Boolean(t?.online);
              return (
                <div key={s.id} className="surface-chip rounded-xl p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <span className={`h-2 w-2 rounded-full shrink-0 ${online ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                      <span className="truncate text-sm font-semibold ink-1">
                        {privacy.redactHostName(s.id, s.name)}
                      </span>
                    </span>
                    <span className={`font-mono text-xs tabular-nums shrink-0 ${online ? 'ink-3' : 'text-rose-300'}`}>
                      {online ? t?.uptime || '—' : 'offline'}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-xs">
                    <div className="min-w-0">
                      <span className="block text-xs ink-3">CPU</span>
                      <span className="block font-mono text-[13px] font-semibold ink-1 tabular-nums">
                        {hasLiveHostMetrics(t) ? formatPercent(t.cpuPercent) : '—'}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <span className="block text-xs ink-3">RAM</span>
                      <span className="block font-mono text-[13px] font-semibold ink-1 tabular-nums">
                        {hasLiveHostMetrics(t) ? formatPercent(t.memoryPercent) : '—'}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <span className="block text-xs ink-3">Disk</span>
                      <span className="block font-mono text-[13px] font-semibold ink-1 tabular-nums">
                        {online && t?.diskPercent !== undefined ? `${Math.round(t.diskPercent)}%` : '—'}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <span className="block text-xs ink-3">Temp</span>
                      <span className="block font-mono text-[13px] font-semibold ink-1 tabular-nums">
                        {t?.temperatureC !== undefined ? `${Math.round(t.temperatureC)}°C` : '—'}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          {/* Desktop / Tablet Matrix Table (sm+) */}
          <div className="hidden sm:block overflow-x-auto overscroll-x-contain">
            <table className="w-full text-left text-xs border-collapse min-w-[440px]">
              <thead>
                <tr className="border-b border-[var(--surface-border)] text-[10.5px] uppercase tracking-wider ink-3">
                  <th className="py-1.5 pr-3 font-medium">Node</th>
                  <th className="py-1.5 px-2 font-medium text-right">CPU</th>
                  <th className="py-1.5 px-2 font-medium text-right">RAM</th>
                  <th className="py-1.5 px-2 font-medium text-right">Disk</th>
                  <th className="py-1.5 px-2 font-medium text-right">Temp</th>
                  <th className="py-1.5 pl-2 font-medium text-right">Uptime</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--surface-border)] font-mono tabular-nums">
                {servers.map((s) => {
                  const t = hosts[s.id];
                  const online = Boolean(t?.online);
                  return (
                    <tr key={s.id}>
                      <td className="py-2 pr-3 font-sans font-medium ink-1 whitespace-nowrap">
                        <span className={`inline-block mr-2 h-1.5 w-1.5 rounded-full ${online ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                        {privacy.redactHostName(s.id, s.name)}
                      </td>
                      <td className="py-2 px-2 text-right ink-2">{hasLiveHostMetrics(t) ? formatPercent(t.cpuPercent) : '—'}</td>
                      <td className="py-2 px-2 text-right ink-2">{hasLiveHostMetrics(t) ? formatPercent(t.memoryPercent) : '—'}</td>
                      <td className="py-2 px-2 text-right ink-2">{online && t?.diskPercent !== undefined ? `${Math.round(t.diskPercent)}%` : '—'}</td>
                      <td className="py-2 px-2 text-right ink-2">{t?.temperatureC !== undefined ? `${Math.round(t.temperatureC)}°C` : '—'}</td>
                      <td className="py-2 pl-2 text-right ink-3">{online ? t?.uptime || '—' : 'offline'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>,
      );
    }

    if (w.kind === 'tailmesh-drift') {
      const online = tailmeshSnap ? tailmeshSnap.peers.filter((p) => p.online).length : 0;
      const derp = tailmeshSnap ? tailmeshSnap.peers.filter((p) => p.online && p.connectionType === 'derp').length : 0;
      const pfCount = tailmeshSnap?.policySummary.packetFilterNodes?.length ?? 0;
      const driftCount = tailmeshSnap ? tailmeshSnap.reachabilityMatrix.cells.flat().filter((c) => Boolean(c.drift)).length : 0;
      const isoFails = tailmeshSnap ? tailmeshSnap.isolationChecks.filter((c) => c.status === 'fail').length : 0;
      return wrapWidget(
        w,
        idx,
        <div className="liquid-glass rounded-2xl p-4 sm:p-5 flex-1 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight ink-1">
              <Share2 className="w-4 h-4 text-emerald-400" />
              {title || 'Tailmesh & Drift'}
            </h3>
            {onNavigateTailmesh && (
              <button type="button" onClick={onNavigateTailmesh} className="inline-flex min-h-[40px] sm:min-h-0 px-2 sm:px-0 items-center gap-1 text-xs ink-3 hover:ink-1 cursor-pointer">
                Inspect <ArrowRight className="w-4 h-4 sm:w-3 sm:h-3" />
              </button>
            )}
          </div>
          {!tailmeshSnap ? (
            <div className="surface-chip h-16 rounded-xl animate-pulse opacity-40" />
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="surface-chip rounded-xl p-3 sm:p-2.5">
                <span className="block text-xs sm:text-[10.5px] ink-3">Peers</span>
                <span className="font-mono text-base font-semibold ink-1 tabular-nums">{online}/{tailmeshSnap.peers.length}</span>
              </div>
              <div className="surface-chip rounded-xl p-3 sm:p-2.5">
                <span className="block text-xs sm:text-[10.5px] ink-3">DERP</span>
                <span className={`font-mono text-base font-semibold tabular-nums ${derp > 0 ? 'text-amber-400' : 'ink-1'}`}>{derp}</span>
              </div>
              <div className="surface-chip rounded-xl p-3 sm:p-2.5">
                <span className="block text-xs sm:text-[10.5px] ink-3">PF Verified</span>
                <span className="font-mono text-base font-semibold ink-1 tabular-nums">{pfCount}</span>
              </div>
              <div className="surface-chip rounded-xl p-3 sm:p-2.5">
                <span className="block text-xs sm:text-[10.5px] ink-3">Drift / Fail</span>
                <span className={`font-mono text-base font-semibold tabular-nums ${driftCount + isoFails > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                  {driftCount + isoFails}
                </span>
              </div>
            </div>
          )}
        </div>,
      );
    }

    if (w.kind === 'audit-pulse') {
      const counts = auditSnap?.counts;
      const topFindings = auditSnap?.findings.filter((f) => !f.acceptedRisk && (f.severity === 'crit' || f.severity === 'warn')).slice(0, 2) ?? [];
      return wrapWidget(
        w,
        idx,
        <div className="liquid-glass rounded-2xl p-4 sm:p-5 flex-1 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight ink-1">
              <ShieldAlert className="w-4 h-4 text-amber-400" />
              {title || 'Security Audit'}
            </h3>
            {onNavigateAudit && (
              <button type="button" onClick={onNavigateAudit} className="inline-flex min-h-[40px] sm:min-h-0 px-2 sm:px-0 items-center gap-1 text-xs ink-3 hover:ink-1 cursor-pointer">
                View <ArrowRight className="w-4 h-4 sm:w-3 sm:h-3" />
              </button>
            )}
          </div>
          {!counts ? (
            <div className="surface-chip h-14 rounded-xl animate-pulse opacity-40" />
          ) : (
            <>
              <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                <div className="surface-chip rounded-xl p-2.5 sm:p-2">
                  <span className="block text-xs sm:text-[11px] font-sans ink-3">Critical</span>
                  <span className={`text-base font-semibold ${counts.crit > 0 ? 'text-rose-400' : 'ink-1'}`}>{counts.crit}</span>
                </div>
                <div className="surface-chip rounded-xl p-2.5 sm:p-2">
                  <span className="block text-xs sm:text-[11px] font-sans ink-3">Warn</span>
                  <span className={`text-base font-semibold ${counts.warn > 0 ? 'text-amber-400' : 'ink-1'}`}>{counts.warn}</span>
                </div>
                <div className="surface-chip rounded-xl p-2.5 sm:p-2">
                  <span className="block text-xs sm:text-[11px] font-sans ink-3">Pass</span>
                  <span className="text-base font-semibold text-emerald-400">{counts.pass}</span>
                </div>
              </div>
              {topFindings.length > 0 && (
                <div className="space-y-1.5 sm:space-y-1 border-t border-[var(--surface-border)] pt-2">
                  {topFindings.map((f) => (
                    <div key={f.id} className="flex items-center justify-between gap-2 text-xs sm:text-[11px]">
                      <span className="truncate ink-2">{privacy.redactText(f.title)}</span>
                      <span className="font-mono text-xs sm:text-[11px] ink-3 shrink-0">{privacy.redactHostName(f.nodeId || f.nodeLabel, f.nodeLabel)}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>,
      );
    }

    if (w.kind === 'updates-queue') {
      return wrapWidget(
        w,
        idx,
        <div className="liquid-glass rounded-2xl p-4 sm:p-5 flex-1 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight ink-1">
              <ArrowUpCircle className="w-4 h-4 text-sky-400" />
              {title || 'Updates Queue'}
            </h3>
            <button type="button" onClick={() => onNavigateServers('containers')} className="inline-flex min-h-[40px] sm:min-h-0 px-2 sm:px-0 items-center gap-1 text-xs ink-3 hover:ink-1 cursor-pointer">
              {updatesList.length} ready <ArrowRight className="w-4 h-4 sm:w-3 sm:h-3" />
            </button>
          </div>
          {updatesList.length === 0 ? (
            <p className="py-4 text-[13px] sm:text-xs ink-3">All tracked containers are up to date.</p>
          ) : (
            <div className="divide-y divide-[var(--surface-border)]">
              {updatesList.slice(0, 4).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onNavigateServers('containers')}
                  className="w-full min-h-[48px] sm:min-h-0 py-2.5 sm:py-2 flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-2 gap-y-0.5 text-left text-[13px] sm:text-xs hover:bg-white/[0.03] rounded-lg px-1.5 sm:px-1 -mx-1.5 sm:-mx-1 cursor-pointer"
                >
                  <div className="min-w-0">
                    <span className="block font-medium ink-1 truncate">{c.name}</span>
                    <span className="block font-mono text-xs sm:text-[10.5px] ink-3 truncate">{privacy.redactHostName(c.serverId, c.serverId)}</span>
                  </div>
                  <span className="font-mono text-xs sm:text-[10.5px] text-amber-400 shrink-0">
                    {c.imageUpdate?.currentTag} → {c.imageUpdate?.latestTag || 'new'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>,
      );
    }

    if (w.kind === 'active-alerts') {
      const items = (notifSnap?.history ?? []).filter((h) => !h.acknowledged && h.severity !== 'recovery').slice(0, 4);
      return wrapWidget(
        w,
        idx,
        <div className="liquid-glass rounded-2xl p-4 sm:p-5 flex-1 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight ink-1">
              <Bell className="w-4 h-4 text-amber-400" />
              {title || 'Active Alerts'}
            </h3>
            {onOpenNotifications && (
              <button type="button" onClick={onOpenNotifications} className="inline-flex min-h-[40px] sm:min-h-0 px-2 sm:px-0 items-center gap-1 text-xs ink-3 hover:ink-1 cursor-pointer">
                Inbox <ArrowRight className="w-4 h-4 sm:w-3 sm:h-3" />
              </button>
            )}
          </div>
          {!notifSnap ? (
            <div className="surface-chip h-14 rounded-xl animate-pulse opacity-40" />
          ) : items.length === 0 ? (
            <p className="py-4 text-[13px] sm:text-xs ink-3">No unacknowledged alerts.</p>
          ) : (
            <div className="divide-y divide-[var(--surface-border)]">
              {items.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={onOpenNotifications}
                  className="w-full min-h-[44px] sm:min-h-0 py-2.5 sm:py-2 flex items-start justify-between gap-2 text-left text-[13px] sm:text-xs hover:bg-white/[0.03] rounded-lg px-1.5 sm:px-1 -mx-1.5 sm:-mx-1 cursor-pointer"
                >
                  <div className="min-w-0 flex items-start gap-2">
                    <span className={`mt-1.5 h-2 w-2 sm:h-1.5 sm:w-1.5 rounded-full shrink-0 ${a.severity === 'critical' ? 'bg-rose-400' : 'bg-amber-400'}`} />
                    <span className="truncate ink-1">{privacy.redactText(a.title)}</span>
                  </div>
                  <span className="font-mono text-xs sm:text-[10.5px] ink-3 shrink-0">{formatRelativeTimestamp(a.timestamp) || 'now'}</span>
                </button>
              ))}
            </div>
          )}
        </div>,
      );
    }

    if (w.kind === 'storage-overview') {
      return wrapWidget(
        w,
        idx,
        <div className="liquid-glass rounded-2xl p-4 sm:p-5 flex-1 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight ink-1">
              <HardDrive className="w-4 h-4 text-[#dda171]" />
              {title || 'Storage'}
            </h3>
            <button type="button" onClick={() => onNavigateServers('nodes')} className="inline-flex min-h-[40px] sm:min-h-0 px-2 sm:px-0 items-center gap-1 text-xs ink-3 hover:ink-1 cursor-pointer">
              Disks <ArrowRight className="w-4 h-4 sm:w-3 sm:h-3" />
            </button>
          </div>
          <div className="space-y-2.5">
            {storageRows.length === 0 && <p className="py-4 text-sm ink-3">No local disk readings.</p>}
            {storageRows.map((row) => (
              <div key={row.id} className="space-y-1">
                <div className="flex items-center justify-between text-[13px] sm:text-xs gap-2">
                  <span className="font-medium ink-1 truncate">{row.name}</span>
                  <span className="font-mono text-xs sm:text-[11px] ink-2 tabular-nums shrink-0">
                    {row.used}/{row.total} GB · {row.pct}%
                  </span>
                </div>
                <ResourceMeter name="Disk" percent={row.pct} houseVariant="bar" track="h-1.5 w-full bg-white/[0.07]"
                  color={row.pct >= 88 ? '#cf6252' : row.pct >= 75 ? '#d99848' : '#6ea8a1'}
                  fill={row.pct >= 88 ? 'bg-rose-400' : row.pct >= 75 ? 'bg-amber-400' : 'bg-[#cf9260]'} />
              </div>
            ))}
          </div>
        </div>,
      );
    }

    if (w.kind === 'jobs-pulse') {
      const visible = typeof jobsSnap === 'string' ? [] : jobsSnap.jobs.filter((j) => !j.isSystem);
      const missingHosts = typeof jobsSnap === 'string' ? 0 : Object.keys(jobsSnap.serverErrors).length;
      const running = visible.filter((j) => j.status === 'running').length;
      const failed = visible.filter((j) => j.status === 'failed').length;
      const pct = visible.length > 0 ? Math.round(((visible.length - failed) / visible.length) * 100) : null;
      const next = visible.slice(0, 3);
      return wrapWidget(
        w,
        idx,
        <div className="liquid-glass rounded-2xl p-4 sm:p-5 flex-1 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight ink-1">
              <CalendarClock className="w-4 h-4 text-[#7ac4a5]" />
              {title || 'Jobs'}
            </h3>
            <button type="button" onClick={onNavigateJobs} className="inline-flex min-h-[40px] sm:min-h-0 px-2 sm:px-0 items-center gap-1 text-xs ink-3 hover:ink-1 cursor-pointer">
              Manage <ArrowRight className="w-4 h-4 sm:w-3 sm:h-3" />
            </button>
          </div>
          {jobsSnap === 'loading' ? (
            <div className="surface-chip h-14 rounded-xl animate-pulse opacity-40" />
          ) : jobsSnap === 'unavailable' || (missingHosts > 0 && !visible.length) ? (
            <p role="alert" className="py-4 text-sm ink-2">Schedule unavailable. Open Jobs for details.</p>
          ) : visible.length === 0 ? (
            <p className="py-4 text-sm ink-3">No jobs to display.</p>
          ) : (
            <div className="flex items-center gap-4">
              {missingHosts ? (
                <p role="alert" className="text-sm text-amber-300">Partial schedule<br />{missingHosts} unavailable</p>
              ) : (
                <DonutRing percent={pct} stroke={failed > 0 ? '#f28b96' : '#68b897'} size={54} value={visible.length} />
              )}
              <div className="grid grid-cols-2 gap-3 flex-1 text-xs">
                <div>
                  <span className="block text-xs sm:text-[11px] ink-3">Running</span>
                  <span className={`font-mono text-base font-semibold tabular-nums ${running > 0 ? 'text-sky-400' : 'ink-1'}`}>{running}</span>
                </div>
                <div>
                  <span className="block text-xs sm:text-[11px] ink-3">Failed</span>
                  <span className={`font-mono text-base font-semibold tabular-nums ${failed > 0 ? 'text-rose-400' : 'ink-1'}`}>{failed}</span>
                </div>
              </div>
            </div>
          )}
          {next.length > 0 && (
            <div className="space-y-1.5 border-t border-[var(--surface-border)] pt-2.5">
              {next.map((j) => (
                <button
                  key={j.id}
                  type="button"
                  onClick={onNavigateJobs}
                  className="w-full min-h-[44px] sm:min-h-[28px] py-2 sm:py-1 px-1.5 -mx-1.5 rounded-lg flex items-center justify-between gap-2 text-[13px] sm:text-xs hover:bg-white/[0.04] hover:ink-1 ink-2 cursor-pointer transition"
                >
                  <span className="truncate font-medium ink-1">{j.name}</span>
                  <span className="font-mono text-xs sm:text-[11px] ink-3 shrink-0">{describeCronSchedule(j.schedule)}</span>
                </button>
              ))}
            </div>
          )}
        </div>,
      );
    }

    if (w.kind === 'dns-sync') {
      const totalQ = adguard?.totalQueries;
      const blockedCount = adguard?.blockedFiltering;
      const blockedPct =
        adguard?.blockedPercent ?? (totalQ && totalQ > 0 && blockedCount !== undefined ? (blockedCount / totalQ) * 100 : null);
      const qSeries = adguard?.dnsQueriesSeries ?? [];
      const bSeries = adguard?.blockedSeries ?? [];
      const hasSeries = qSeries.length >= 2 || bSeries.length >= 2;
      const topBlocked = adguard?.topBlockedDomains?.slice(0, 3) ?? [];
      const dnsLines = [
        ...(qSeries.length > 0 ? [{ id: 'dns-queries', label: 'Queries', stroke: '#68b897', values: qSeries }] : []),
        ...(bSeries.length > 0 ? [{ id: 'dns-blocked', label: 'Blocked', stroke: '#f28b96', values: bSeries }] : []),
      ];
      return wrapWidget(
        w,
        idx,
        <div className="liquid-glass rounded-2xl p-4 sm:p-5 flex-1 flex flex-col justify-between gap-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <BrandMark name="shield" appId={adguard?.appId || 'adguardhome'} className="h-8 w-8 sm:h-7 sm:w-7 shrink-0" />
              <h3 className="text-sm font-semibold tracking-tight ink-1 truncate">{title || 'AdGuard DNS'}</h3>
              {adguard?.protectionEnabled !== undefined && (
                <span className={`shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs sm:text-[10.5px] font-medium ${adguard.protectionEnabled ? 'pill-ok' : 'pill-warn'}`}>
                  {adguard.protectionEnabled ? 'Protected' : 'Paused'}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums">
              <span className="ink-1">{totalQ !== undefined ? totalQ.toLocaleString() : '—'} <span className="ink-3">queries</span></span>
              <span className="text-emerald-400 font-semibold">{blockedPct !== null ? `${blockedPct.toFixed(1)}%` : '—'} <span className="ink-3 font-normal">blocked</span></span>
              {syncthing && (
                <span className="surface-chip rounded-full px-2.5 py-0.5 text-xs sm:text-[11px] ink-2">
                  Sync {syncthing.connectedDevices}/{syncthing.totalDevices} · {syncthing.folders.length}f
                </span>
              )}
            </div>
          </div>

          {hasSeries ? (
            <div className={`grid gap-4 ${size === 'lg' && topBlocked.length > 0 ? 'lg:grid-cols-12 items-center' : ''}`}>
              <div className={size === 'lg' && topBlocked.length > 0 ? 'lg:col-span-8 min-w-0' : 'min-w-0'}>
                <MultiAreaChart series={dnsLines} height={size === 'sm' ? 92 : 114} unit="" autoScale />
              </div>
              {size === 'lg' && topBlocked.length > 0 && (
                <div className="lg:col-span-4 space-y-2 border-t lg:border-t-0 lg:border-l border-[var(--surface-border)] pt-3 lg:pt-0 lg:pl-4 min-w-0">
                  <div className="text-xs sm:text-[11px] font-medium uppercase tracking-wider ink-3">Top Blocked</div>
                  <div className="space-y-1.5">
                    {topBlocked.map((item) => (
                      <div key={item.name} className="flex items-center justify-between gap-2 text-xs min-w-0">
                        <span className="truncate font-mono text-xs sm:text-[11px] ink-2">{privacy.redactText(item.name)}</span>
                        <span className="font-mono text-xs sm:text-[11px] text-rose-300 tabular-nums shrink-0">{item.count.toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <div className="surface-chip rounded-xl p-3 space-y-1">
                <span className="block text-xs sm:text-[11px] ink-3">DNS Blocked</span>
                <span className="font-mono text-base font-semibold ink-1 tabular-nums">{blockedPct !== null ? `${blockedPct.toFixed(1)}%` : '—'}</span>
              </div>
              <div className="surface-chip rounded-xl p-3 space-y-1">
                <span className="block text-xs sm:text-[11px] ink-3">Syncthing</span>
                <span className="font-mono text-base font-semibold ink-1 tabular-nums">{syncthing ? `${syncthing.connectedDevices}/${syncthing.totalDevices}` : '—'}</span>
              </div>
            </div>
          )}
        </div>,
      );
    }

    if (w.kind === 'media-photos') {
      return wrapWidget(
        w,
        idx,
        <div className="liquid-glass rounded-2xl p-4 sm:p-5 flex-1 space-y-3">
          <h3 className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight ink-1">
            <Activity className="w-4 h-4 ink-3" />
            {title || 'Media & Photos'}
          </h3>
          {mediaApps.length === 0 ? (
            <p className="py-4 text-[13px] sm:text-xs ink-3">No media or photo insight apps configured.</p>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              {mediaApps.map((app) => {
                const insight = appInsights[app.id];
                return (
                  <div key={app.id} className="surface-chip rounded-xl p-3 space-y-1 min-w-0">
                    <span className="block text-xs sm:text-[11px] ink-3 truncate">{privacy.redactText(app.name)}</span>
                    <span className="font-mono text-base font-semibold ink-1 tabular-nums truncate block">
                      {insight?.metrics[0]?.value ? privacy.redactText(insight.metrics[0].value) : '—'}
                    </span>
                    <span className="block font-mono text-xs sm:text-[11px] ink-3 truncate">
                      {insight?.metrics[1]?.value ? privacy.redactText(insight.metrics[1].value) : app.category}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>,
      );
    }

    if (w.kind === 'app-stats') {
      const app = apps.find((a) => a.id === w.appId);
      if (!app) return null;
      const insight = appInsights[app.id];
      const health = appHealth[app.id];
      const st = getServiceHealthPresentation(app, health, insight, undefined, hosts[app.serverId]?.online);
      return wrapWidget(
        w,
        idx,
        <a
          {...privacy.linkProps(app.url)}
          className="glass-tile card-interactive rounded-2xl p-4 sm:p-5 flex-1 flex flex-col justify-between gap-3"
        >
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <BrandMark name={app.icon} appId={app.id} containerName={app.containerName} insightType={app.insightConfig?.type} className="h-9 w-9 shrink-0" />
              <div className="min-w-0">
                <h3 className="truncate text-sm font-semibold tracking-tight ink-1">{title || privacy.redactText(app.name)}</h3>
                <span className="font-mono text-xs sm:text-[11px] ink-3">{privacy.redactHostName(app.serverId, app.serverId)}</span>
              </div>
            </div>
            <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${st.dotClass}`} title={st.label} />
          </div>
          {insight && insight.metrics.length > 0 ? (
            <div className="grid grid-cols-2 gap-2">
              {insight.metrics.slice(0, 4).map((m) => (
                <div key={m.label} className="surface-chip rounded-xl px-2.5 py-2 min-w-0">
                  <span className="block text-xs sm:text-[11px] ink-3 truncate">{m.label}</span>
                  <span className="block font-mono text-[13px] sm:text-xs font-semibold ink-1 tabular-nums truncate">{privacy.redactText(m.value)}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[13px] sm:text-xs ink-2 truncate">{privacy.redactText(st.summary)}</div>
          )}
        </a>,
      );
    }

    // notes
    return wrapWidget(
      w,
      idx,
      <div className="liquid-glass rounded-2xl p-4 sm:p-5 flex-1 space-y-2.5">
        <h3 className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight ink-1">
          <StickyNote className="w-4 h-4 text-amber-300" />
          {title || 'Scratchpad'}
        </h3>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Quick local notes (stored in browser)…"
          rows={4}
          className="glass-input w-full resize-none rounded-xl p-3 sm:p-2.5 text-base sm:text-xs ink-1 leading-relaxed"
        />
      </div>,
    );
  };

  const allPresets = [...BUILTIN_LAYOUT_PRESETS, ...savedLayouts];

  return (
    <section className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <h2 className="workspace-heading inline-flex items-center gap-2">
          <LayoutGrid className="w-4 h-4 ink-3" />
          Widgets
        </h2>
        <div className="flex flex-wrap items-center gap-1.5">
          {undoItem && (
            <button
              type="button"
              onClick={restoreUndo}
              className="pill-ok inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 sm:gap-1 rounded-full border px-3.5 sm:px-2.5 py-2 sm:py-1 text-xs sm:text-[11px] font-medium cursor-pointer"
            >
              <RotateCcw className="w-4 h-4 sm:w-3 sm:h-3" /> Undo remove
            </button>
          )}
          <button
            type="button"
            aria-pressed={editLayout}
            onClick={() => setEditLayout((v) => !v)}
            className={`inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-full px-3.5 sm:px-3 py-2 sm:py-1 text-xs sm:text-[11px] font-medium cursor-pointer transition ${
              editLayout ? 'liquid-pill ink-1' : 'surface-chip ink-2 hover:ink-1'
            }`}
          >
            <Move className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            {editLayout ? 'Done' : 'Edit layout'}
          </button>
          <button
            type="button"
            onClick={() => setEditorOpen(true)}
            className="surface-chip inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-full px-3.5 sm:px-3 py-2 sm:py-1 text-xs sm:text-[11px] font-medium ink-2 hover:ink-1 cursor-pointer transition"
          >
            <SlidersHorizontal className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            Customize
          </button>
        </div>
      </div>

      {widgets.length === 0 ? (
        <div className="liquid-glass rounded-2xl p-8 text-center space-y-2.5">
          <p className="text-[13px] sm:text-xs ink-3">No widgets pinned.</p>
          <button type="button" onClick={() => setEditorOpen(true)} className="liquid-pill min-h-[40px] sm:min-h-0 rounded-full px-4 sm:px-3.5 py-2 sm:py-1.5 text-xs font-medium cursor-pointer">
            Add Widgets
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
          {widgets.map((w, idx) => renderWidget(w, idx))}
        </div>
      )}

      <DetailSideCard
        open={editorOpen}
        title="Widget Studio"
        subtitle={staticMode || demoMode || readOnly ? 'Saved in browser storage' : 'Synced across devices'}
        onClose={() => setEditorOpen(false)}
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={exportLayoutsJson} className="surface-chip inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 sm:gap-1 rounded-full px-3 sm:px-2.5 py-2 sm:py-1.5 text-xs sm:text-[11px] font-medium ink-2 hover:ink-1 cursor-pointer">
                <Download className="w-4 h-4 sm:w-3 sm:h-3" /> Export
              </button>
              <button type="button" onClick={() => fileInputRef.current?.click()} className="surface-chip inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 sm:gap-1 rounded-full px-3 sm:px-2.5 py-2 sm:py-1.5 text-xs sm:text-[11px] font-medium ink-2 hover:ink-1 cursor-pointer">
                <Upload className="w-4 h-4 sm:w-3 sm:h-3" /> Import
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void importLayoutsJson(f);
                  e.target.value = '';
                }}
              />
            </div>
            <button
              type="button"
              onClick={() => setWidgets(DEFAULT_WIDGETS)}
              className="surface-chip inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-full px-3.5 sm:px-3 py-2 sm:py-1.5 text-xs font-medium ink-2 hover:ink-1 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              Reset
            </button>
          </div>
        }
      >
        <div className="space-y-5 text-xs">
          {/* Layout Presets */}
          <div className="space-y-2">
            <h3 className="text-xs sm:text-[11px] font-semibold uppercase tracking-wider ink-3">Layouts</h3>
            <div className="grid grid-cols-2 gap-2 sm:gap-1.5">
              {allPresets.map((preset) => (
                <div key={preset.id} className="surface-chip flex min-h-[44px] sm:min-h-0 items-center justify-between gap-1 rounded-xl px-3 sm:px-2.5 py-1.5">
                  <button
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className="flex-1 min-h-[36px] sm:min-h-0 text-left text-[13px] sm:text-xs font-medium ink-1 truncate cursor-pointer hover:underline"
                  >
                    {preset.name}
                  </button>
                  {preset.id.startsWith('custom-') && (
                    <button
                      type="button"
                      aria-label={`Delete layout ${preset.name}`}
                      onClick={() => setSavedLayouts((cur) => cur.filter((l) => l.id !== preset.id))}
                      className="inline-flex h-9 w-9 sm:h-auto sm:w-auto items-center justify-center rounded-lg ink-3 hover:text-rose-400 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-4 h-4 sm:w-3 sm:h-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div className="flex items-center gap-2 sm:gap-1.5">
              <input
                type="text"
                value={newLayoutName}
                onChange={(e) => setNewLayoutName(e.target.value)}
                placeholder="Save current layout as…"
                aria-label="New layout preset name"
                className="surface-chip flex-1 min-h-[44px] sm:min-h-0 rounded-xl px-3 sm:px-2.5 py-2 sm:py-1.5 text-base sm:text-xs ink-1 focus:outline-none"
              />
              <button
                type="button"
                disabled={!newLayoutName.trim()}
                onClick={saveCurrentLayout}
                className="liquid-pill inline-flex min-h-[44px] sm:min-h-0 items-center gap-1.5 sm:gap-1 rounded-xl px-3.5 sm:px-3 py-2 sm:py-1.5 text-xs font-medium cursor-pointer disabled:opacity-40 shrink-0"
              >
                <Save className="w-4 h-4 sm:w-3 sm:h-3" /> Save
              </button>
            </div>
          </div>

          {/* Active & Options */}
          <div className="space-y-2">
            <h3 className="text-xs sm:text-[11px] font-semibold uppercase tracking-wider ink-3">Active ({widgets.length})</h3>
            <div className="space-y-2 sm:space-y-1.5">
              {widgets.map((w, idx) => (
                <div key={w.id} className="surface-chip rounded-xl px-3 py-2.5 sm:py-2 space-y-2 sm:space-y-1.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <input
                      type="text"
                      value={w.title ?? ''}
                      onChange={(e) => updateWidget(w.id, { title: e.target.value || undefined })}
                      placeholder={BUILTIN_CATALOG.find((c) => c.kind === w.kind)?.title || widgetLabel(w, apps)}
                      aria-label={`Custom title for ${widgetLabel(w, apps)}`}
                      className="bg-transparent font-medium ink-1 placeholder:ink-3 min-w-0 flex-1 min-h-[40px] sm:min-h-0 focus:outline-none text-sm sm:text-xs"
                    />
                    <div className="flex items-center justify-between sm:justify-end gap-1 shrink-0">
                      {renderSizePill(w)}
                      <div className="flex items-center gap-0.5 sm:gap-1">
                        <button
                          type="button"
                          title={w.hideOnMobile ? 'Hidden on mobile' : 'Visible on mobile'}
                          aria-pressed={Boolean(w.hideOnMobile)}
                          onClick={() => updateWidget(w.id, { hideOnMobile: !w.hideOnMobile })}
                          className={`inline-flex h-10 w-10 sm:h-auto sm:w-auto items-center justify-center rounded-xl sm:rounded-lg sm:p-1 cursor-pointer ${w.hideOnMobile ? 'ink-1 bg-white/10' : 'ink-3 hover:ink-1'}`}
                        >
                          <EyeOff className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        </button>
                        <button type="button" disabled={idx === 0} onClick={() => moveWidget(idx, idx - 1)} aria-label={`Move ${widgetLabel(w, apps)} up`} className="inline-flex h-10 w-10 sm:h-auto sm:w-auto items-center justify-center rounded-xl sm:rounded-lg sm:p-1 ink-3 hover:ink-1 disabled:opacity-30 cursor-pointer">
                          <ArrowUp className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        </button>
                        <button type="button" disabled={idx === widgets.length - 1} onClick={() => moveWidget(idx, idx + 1)} aria-label={`Move ${widgetLabel(w, apps)} down`} className="inline-flex h-10 w-10 sm:h-auto sm:w-auto items-center justify-center rounded-xl sm:rounded-lg sm:p-1 ink-3 hover:ink-1 disabled:opacity-30 cursor-pointer">
                          <ArrowDown className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        </button>
                        <button type="button" onClick={() => removeWidget(w.id)} aria-label={`Remove ${widgetLabel(w, apps)}`} className="inline-flex h-10 w-10 sm:h-auto sm:w-auto items-center justify-center rounded-xl sm:rounded-lg sm:p-1 ink-3 hover:text-rose-400 cursor-pointer">
                          <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Pin App Stats Widget */}
          {selectableApps.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs sm:text-[11px] font-semibold uppercase tracking-wider ink-3">Pin App Stats</h3>
              <div className="flex items-center gap-2">
                <GlassSelect
                  className="flex-1"
                  ariaLabel="Select app to pin stats widget"
                  value={selectedAppId || selectableApps[0]?.id || ''}
                  onChange={setSelectedAppId}
                  options={selectableApps.map((a) => ({
                    value: a.id,
                    label: privacy.redactText(a.name),
                    hint: privacy.redactHostName(a.serverId, a.serverId),
                  }))}
                />
                <button type="button" onClick={addAppWidget} className="liquid-pill inline-flex min-h-[44px] sm:min-h-0 items-center gap-1 rounded-xl px-3.5 sm:px-3 py-2 text-xs font-semibold cursor-pointer shrink-0">
                  <Plus className="w-4 h-4 sm:w-3.5 sm:h-3.5" /> Pin
                </button>
              </div>
            </div>
          )}

          {/* Built-in Catalog */}
          <div className="space-y-2">
            <h3 className="text-xs sm:text-[11px] font-semibold uppercase tracking-wider ink-3">Library</h3>
            <div className="space-y-2 sm:space-y-1.5">
              {BUILTIN_CATALOG.map((item) => {
                const enabled = widgets.some((w) => w.kind === item.kind);
                return (
                  <button
                    key={item.kind}
                    type="button"
                    aria-pressed={enabled}
                    onClick={() => toggleBuiltin(item.kind)}
                    className={`w-full min-h-[56px] sm:min-h-0 flex items-center justify-between gap-3 rounded-xl px-3.5 sm:px-3 py-3 sm:py-2.5 text-left transition cursor-pointer ${
                      enabled ? 'liquid-pill ink-1' : 'surface-chip ink-2 hover:ink-1'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm sm:text-xs font-semibold truncate">{item.title}</div>
                      <div className={`text-xs sm:text-[11px] truncate ${enabled ? 'ink-2' : 'ink-3'}`}>{item.desc}</div>
                    </div>
                    <span className="font-mono text-xs sm:text-[11px] shrink-0">{enabled ? 'On' : 'Add'}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </DetailSideCard>
    </section>
  );
};
