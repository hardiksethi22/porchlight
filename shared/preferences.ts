export type WidgetKind =
  | 'cpu-trend'
  | 'memory-leaders'
  | 'storage-overview'
  | 'jobs-pulse'
  | 'dns-sync'
  | 'media-photos'
  | 'tailmesh-drift'
  | 'audit-pulse'
  | 'updates-queue'
  | 'active-alerts'
  | 'host-matrix'
  | 'app-stats'
  | 'notes';

export type WidgetSize = 'sm' | 'md' | 'lg';

export interface DashboardWidgetConfig {
  id: string;
  kind: WidgetKind;
  /** Target app id when kind === 'app-stats'. */
  appId?: string;
  /** Optional custom heading override. */
  title?: string;
  /** Optional host filter for node-scoped widgets. */
  serverId?: string;
  /** Width preset on the 12-column desktop grid (1/3, 1/2, or full row). */
  size?: WidgetSize;
  /** Hide this widget on narrow mobile screens (< 768px). */
  hideOnMobile?: boolean;
}

export interface DashboardLayoutPreset {
  id: string;
  name: string;
  widgets: DashboardWidgetConfig[];
  compactOverview?: boolean;
}

/** Non-secret workspace UI preferences synced optionally via /api/preferences. */
export interface UiPreferencesPayload {
  widgets?: DashboardWidgetConfig[];
  savedLayouts?: DashboardLayoutPreset[];
  activePresetId?: string;
  favoriteAppIds?: string[];
  compactOverview?: boolean;
  theme?: string;
  backdropDim?: number;
  flowSpeedSec?: number;
  refreshIntervalSec?: number;
  compactCards?: boolean;
  showMascots?: boolean;
  updatedAt?: string;
}
