import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Power,
  RefreshCw,
  ScrollText,
  Star,
} from 'lucide-react';
import type {
  AppConfig,
  AppHealthStatus,
  AppInsight,
  ContainerInfo,
  HostTelemetry,
} from '../../../shared/types';
import { BrandMark } from './AppIcon';
import { OldHouseContext } from './CozyBackdrop';
import { playHouseSound } from '../utils/oldHouseAudio';
import {
  getMediaStackStates,
  getServiceHealthPresentation,
  isKilledMediaStackContainer,
} from '../utils/health';
import { usePrivacy } from '../utils/privacy';

const DEFAULT_DOCK_LIMIT = 6;

interface OverviewLaunchBoardProps {
  apps: AppConfig[];
  hosts: Record<string, HostTelemetry>;
  containers: ContainerInfo[];
  appHealth: Record<string, AppHealthStatus>;
  appInsights: Record<string, AppInsight>;
  favoriteIds?: string[];
  onToggleFavorite?: (appId: string) => void;
  readOnly?: boolean;
  onNavigateApps: () => void;
  onOpenLogs: (serverId: string, containerName: string) => void;
  onControlStack?: (serverId: string, stack: string, action: 'stop' | 'start') => Promise<void>;
}

const containerKey = (serverId: string, name: string) =>
  `${serverId}:${name.trim().toLowerCase()}`;

export function selectDockApps(apps: ReadonlyArray<AppConfig>, favoriteIds: ReadonlyArray<string>, limit = DEFAULT_DOCK_LIMIT): AppConfig[] {
  if (favoriteIds.length > 0) {
    const favSet = new Set(favoriteIds);
    const pinned = apps.filter((a) => favSet.has(a.id));
    if (pinned.length) return pinned;
  }
  const featured = apps.filter((a) => a.featured);
  if (featured.length >= limit) return featured.slice(0, limit);
  const seen = new Set(featured.map((a) => a.id));
  return [...featured, ...apps.filter((a) => !seen.has(a.id))].slice(0, limit);
}

/**
 * Focused single-row macOS-style Dock for pinned favorites (or featured / top 6 primary apps).
 * Keeps Overview calm and uncluttered while the full directory lives under Apps.
 */
export const OverviewLaunchBoard: React.FC<OverviewLaunchBoardProps> = ({
  apps,
  hosts,
  containers,
  appHealth,
  appInsights,
  favoriteIds = [],
  onToggleFavorite,
  readOnly = false,
  onNavigateApps,
  onOpenLogs,
  onControlStack,
}) => {
  const privacy = usePrivacy();
  const house = React.useContext(OldHouseContext);
  const [togglingStack, setTogglingStack] = useState<string | null>(null);
  const [stackError, setStackError] = useState<string | null>(null);

  const containerByKey = useMemo(() => {
    const map = new Map<string, ContainerInfo>();
    containers.forEach((c) => map.set(containerKey(c.serverId, c.name), c));
    return map;
  }, [containers]);

  const mediaStackStates = useMemo(() => getMediaStackStates(containers), [containers]);
  const killedMediaServers = useMemo(
    () => new Set(mediaStackStates.filter((s) => s.killed).map((s) => s.serverId)),
    [mediaStackStates],
  );

  const dockApps = useMemo(() => selectDockApps(apps, favoriteIds), [apps, favoriteIds]);
  const hasPinned = dockApps.some((app) => favoriteIds.includes(app.id));

  const handleToggleMedia = async (serverId: string, action: 'stop' | 'start') => {
    if (!onControlStack) return;
    setTogglingStack(serverId);
    setStackError(null);
    try {
      await onControlStack(serverId, 'media-stack', action);
    } catch (error) {
      setStackError(error instanceof Error ? error.message : String(error));
    } finally {
      setTogglingStack(null);
    }
  };

  if (apps.length === 0) return null;

  return (
    <section className="@container space-y-3" aria-label={house ? 'App bookshelf' : 'Pinned apps dock'}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="workspace-heading">
            {house ? (hasPinned ? 'Pinned volumes' : 'The bookshelf') : (hasPinned ? 'Pinned apps' : 'Quick access')}
          </h2>
          {hasPinned && (
            <span className="surface-chip rounded-full px-2 py-0.5 font-mono text-xs sm:text-[11px] ink-3 tabular-nums">
              {dockApps.length}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onControlStack && !readOnly &&
            mediaStackStates.map((st) => {
              const busy = togglingStack === st.serverId;
              return (
                <button
                  key={`ov-ks-${st.serverId}`}
                  type="button"
                  disabled={togglingStack !== null}
                  onClick={() => void handleToggleMedia(st.serverId, st.killed ? 'start' : 'stop')}
                  title={st.killed ? 'Start media stack & WARP' : 'Stop media stack & WARP'}
                  className={`inline-flex min-h-[38px] sm:min-h-0 items-center gap-1.5 rounded-full border px-3 sm:px-2.5 py-1.5 sm:py-1 text-xs sm:text-[11px] font-medium cursor-pointer transition-[background-color,border-color,opacity] duration-150 ease-[var(--ease-out)] disabled:opacity-50 ${
                    st.killed
                      ? 'pill-ok [@media(hover:hover)_and_(pointer:fine)]:hover:brightness-110'
                      : 'pill-err [@media(hover:hover)_and_(pointer:fine)]:hover:brightness-110'
                  }`}
                >
                  {busy ? <RefreshCw className="w-4 h-4 sm:w-3 sm:h-3 animate-spin" /> : <Power className="w-4 h-4 sm:w-3 sm:h-3" />}
                  <span>
                    {busy
                      ? st.killed
                        ? 'Starting…'
                        : 'Stopping…'
                      : st.killed
                        ? 'Start Media'
                        : 'Stop Media'}
                  </span>
                </button>
              );
            })}
          <button
            type="button"
            onClick={() => {
              if (house) playHouseSound('page');
              onNavigateApps();
            }}
            className="workspace-link"
          >
            {house ? 'Open app diary' : 'All apps'} ({apps.length}) <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {stackError && <p role="alert" className="pill-err rounded-xl border p-3 text-sm">{privacy.redactText(stackError)}</p>}
      <div className="glass-dock rounded-2xl p-1.5 grid gap-1 @max-[30rem]:grid-flow-col @max-[30rem]:auto-cols-[6.5rem] @max-[30rem]:overflow-x-auto @max-[30rem]:snap-x @max-[30rem]:snap-mandatory @max-[30rem]:scroll-px-2 @[30rem]:grid-cols-3 @[55rem]:grid-cols-6">
        {dockApps.map((app) => {
          const linked = app.containerName
            ? containerByKey.get(containerKey(app.serverId, app.containerName))
            : undefined;
          const isStandby = isKilledMediaStackContainer(linked, killedMediaServers);
          const health = appHealth[app.id];
          const insight = appInsights[app.id];
          const status = isStandby
            ? { label: 'Standby', dotClass: 'bg-zinc-500' }
            : getServiceHealthPresentation(app, health, insight, linked, hosts[app.serverId]?.online);
          const topMetric = insight?.status === 'ok' ? insight.metrics[0] : undefined;
          const hasUpdate = linked?.imageUpdate?.status === 'update-available';
          const datum = isStandby
            ? 'Standby'
            : topMetric
              ? privacy.redactText(topMetric.value)
              : health?.latencyMs !== undefined &&
                  health.reachable &&
                  health.probeSource !== 'docker-fallback' &&
                  health.probeSource !== 'docker'
                ? `${health.latencyMs}ms`
                : '';

          return (
            <div
              key={app.id}
              className={house ? 'house-volume snap-start' : 'group relative snap-start rounded-xl min-w-0 p-2 flex flex-wrap items-center justify-center gap-1 transition-colors duration-150 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-[var(--surface-chip-hover)] focus-within:bg-[var(--surface-chip-hover)]'}
            >
              {onToggleFavorite && hasPinned && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleFavorite(app.id);
                  }}
                  title={`Unpin ${privacy.redactText(app.name)}`}
                  aria-label={`Unpin ${privacy.redactText(app.name)}`}
                  className={house ? 'volume-tag' : 'tile-actions dock-action text-amber-400'}
                >
                  <Star className="w-4 h-4 sm:w-3 sm:h-3 fill-current" />
                  {house && 'Unpin'}
                </button>
              )}
              {app.containerName && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (house) playHouseSound('page');
                    onOpenLogs(app.serverId, app.containerName!);
                  }}
                  title={`Logs for ${privacy.redactText(app.name)}`}
                  aria-label={`Logs for ${privacy.redactText(app.name)}`}
                  className={house ? 'volume-tag' : 'tile-actions dock-action ink-2 hover:ink-1'}
                >
                  <ScrollText className="w-4 h-4 sm:w-3 sm:h-3" />
                  {house && 'Logs'}
                </button>
              )}

              <a
                {...privacy.linkProps(app.url)}
                title={`${privacy.redactText(app.name)} · ${status.label}`}
                className="order-first flex flex-col @[30rem]:flex-row items-center text-center @[30rem]:text-left gap-2.5 w-full min-w-0 min-h-[44px] rounded-lg"
              >
                <div className="relative shrink-0">
                  <BrandMark
                    name={app.icon}
                    appId={app.id}
                    containerName={app.containerName}
                    insightType={app.insightConfig?.type}
                    featured={hasUpdate}
                    className="h-10 w-10"
                  />
                  <span
                    className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 sm:h-2.5 sm:w-2.5 rounded-full border-2 border-[var(--bg-canvas)] ${status.dotClass}`}
                    title={status.label}
                  />
                </div>

                <div className="max-w-full min-w-0">
                  <div className="truncate text-sm sm:text-[12.5px] font-semibold tracking-tight ink-1">
                    {privacy.redactText(app.name)}
                  </div>
                  <div className="text-xs ink-3 truncate tabular-nums">
                    {datum || status.label}
                  </div>
                </div>
              </a>
            </div>
          );
        })}
      </div>
    </section>
  );
};
