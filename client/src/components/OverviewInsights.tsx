import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpCircle,
  CheckCircle2,
  Cpu,
  ExternalLink,
  HardDrive,
  MemoryStick,
  Network,
  ShieldAlert,
} from 'lucide-react';
import type {
  AppConfig,
  AppHealthStatus,
  ContainerInfo,
  HostTelemetry,
  SanitizedServerConfig,
  TailscaleLivePeer,
} from '../../../shared/types';
import { DetailSideCard } from './DetailSideCard';
import { ResourceMeter } from './ChartPrimitives';
import { OldHouseContext } from './CozyBackdrop';
import { playHouseSound } from '../utils/oldHouseAudio';
import { groupServiceChecks } from '../utils/health';
import { formatPercent, summarizeClusterResources, summarizeLocalDisks } from '../utils/hostMetrics';
import { usePrivacy } from '../utils/privacy';

export type ClusterAttentionKind =
  | 'offline-hosts'
  | 'down-apps'
  | 'audit-critical'
  | 'audit-warnings'
  | 'disk-warnings'
  | 'degraded-apps'
  | 'container-updates';

export type ClusterAttentionTone = 'critical' | 'warning';

export type ClusterAttentionTarget = 'servers' | 'audit' | 'apps' | 'updates' | 'services-drawer';

export interface ClusterAttentionItem {
  id: string;
  kind: ClusterAttentionKind;
  tone: ClusterAttentionTone;
  label: string;
  count: number;
  target: ClusterAttentionTarget;
  serverId?: string;
}

export interface ClusterAttentionInput {
  servers: SanitizedServerConfig[];
  hosts: Record<string, HostTelemetry>;
  containers: ContainerInfo[];
  apps: AppConfig[];
  appHealth: Record<string, AppHealthStatus>;
  auditCriticalCount?: number;
  auditWarningCount?: number;
  redactHostName?: (serverId: string, name: string) => string;
}

/**
 * Aggregates actionable cluster triage items in priority order (critical outages/findings first,
 * then storage/telemetry/update warnings). Returns an empty array when the cluster is healthy.
 */
export function buildClusterAttentionItems({
  servers,
  hosts,
  containers,
  apps,
  appHealth,
  auditCriticalCount = 0,
  auditWarningCount = 0,
  redactHostName,
}: ClusterAttentionInput, checks = groupServiceChecks(apps, appHealth, containers)): ClusterAttentionItem[] {
  const formatHost = (srv: SanitizedServerConfig) =>
    redactHostName ? redactHostName(srv.id, srv.name) : srv.name;

  const items: ClusterAttentionItem[] = [];

  const offlineHosts = servers.filter((s) => hosts[s.id] && !hosts[s.id].online);
  if (offlineHosts.length > 0) {
    items.push({
      id: 'offline-hosts',
      kind: 'offline-hosts',
      tone: 'critical',
      count: offlineHosts.length,
      label:
        offlineHosts.length === 1
          ? `${formatHost(offlineHosts[0])} offline`
          : `${offlineHosts.length} hosts offline`,
      target: 'servers',
      serverId: offlineHosts[0]?.id,
    });
  }

  const downApps = checks.down;
  if (downApps.length > 0) {
    items.push({
      id: 'down-apps',
      kind: 'down-apps',
      tone: 'critical',
      count: downApps.length,
      label:
        downApps.length === 1
          ? `${downApps[0].name} unreachable`
          : `${downApps.length} services down`,
      target: 'services-drawer',
    });
  }

  if (auditCriticalCount > 0) {
    items.push({
      id: 'audit-critical',
      kind: 'audit-critical',
      tone: 'critical',
      count: auditCriticalCount,
      label: `${auditCriticalCount} critical audit ${auditCriticalCount === 1 ? 'finding' : 'findings'}`,
      target: 'audit',
    });
  }

  const diskWarnings = servers.filter((s) =>
    (hosts[s.id]?.disks || []).some((d) => d.health !== 'healthy' || d.smartStatus === 'FAILED'),
  );
  if (diskWarnings.length > 0) {
    items.push({
      id: 'disk-warnings',
      kind: 'disk-warnings',
      tone: 'warning',
      count: diskWarnings.length,
      label:
        diskWarnings.length === 1
          ? `Storage warning (${formatHost(diskWarnings[0])})`
          : `${diskWarnings.length} storage warnings`,
      target: 'servers',
      serverId: diskWarnings[0]?.id,
    });
  }

  if (auditWarningCount > 0) {
    items.push({
      id: 'audit-warnings',
      kind: 'audit-warnings',
      tone: 'warning',
      count: auditWarningCount,
      label: `${auditWarningCount} audit ${auditWarningCount === 1 ? 'warning' : 'warnings'}`,
      target: 'audit',
    });
  }

  const degradedApps = checks.degraded;
  if (degradedApps.length > 0) {
    items.push({
      id: 'degraded-apps',
      kind: 'degraded-apps',
      tone: 'warning',
      count: degradedApps.length,
      label:
        degradedApps.length === 1
          ? `${degradedApps[0].name} degraded`
          : `${degradedApps.length} services degraded`,
      target: 'services-drawer',
    });
  }

  const updatesReady = containers.filter(
    (c) => c.imageUpdate?.status === 'update-available',
  ).length;
  if (updatesReady > 0) {
    items.push({
      id: 'container-updates',
      kind: 'container-updates',
      tone: 'warning',
      count: updatesReady,
      label: `${updatesReady} container ${updatesReady === 1 ? 'update' : 'updates'} ready`,
      target: 'updates',
    });
  }

  return items;
}

interface OverviewClusterStripProps {
  servers: SanitizedServerConfig[];
  hosts: Record<string, HostTelemetry>;
  containers: ContainerInfo[];
  apps: AppConfig[];
  appHealth: Record<string, AppHealthStatus>;
  tailscalePeers?: TailscaleLivePeer[];
  auditCriticalCount?: number;
  auditWarningCount?: number;
  onNavigateServers: (serverId?: string) => void;
  onInspectUpdates?: () => void;
  onNavigateApps: () => void;
  onNavigateAudit?: () => void;
  onOpenTailmesh?: () => void;
}

function renderAttentionIcon(kind: ClusterAttentionKind) {
  switch (kind) {
    case 'audit-critical':
    case 'audit-warnings':
      return <ShieldAlert className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />;
    case 'disk-warnings':
      return <HardDrive className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />;
    case 'container-updates':
      return <ArrowUpCircle className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />;
    case 'offline-hosts':
    case 'down-apps':
    case 'degraded-apps':
    default:
      return <AlertTriangle className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />;
  }
}

export const OverviewClusterStrip: React.FC<OverviewClusterStripProps> = ({
  servers,
  hosts,
  containers,
  apps,
  appHealth,
  tailscalePeers = [],
  auditCriticalCount = 0,
  auditWarningCount = 0,
  onNavigateServers,
  onInspectUpdates,
  onNavigateApps,
  onNavigateAudit,
  onOpenTailmesh,
}) => {
  const privacy = usePrivacy();
  const house = React.useContext(OldHouseContext);
  const [servicesDrawerOpen, setServicesDrawerOpen] = useState(false);
  const [noteStraight, setNoteStraight] = useState(false);
  const checks = useMemo(() => groupServiceChecks(apps, appHealth, containers), [apps, appHealth, containers]);

  const stats = useMemo(() => {
    const totalCores = servers.reduce((acc, s) => acc + s.specs.cores, 0);
    // CPU and memory only aggregate hosts with live figures; an unreachable host's
    // zeroed placeholders would otherwise drag the averages towards 0%.
    const resources = summarizeClusterResources(servers, hosts);

    let diskUsed = 0;
    let diskTotal = 0;
    for (const srv of servers) {
      const disk = summarizeLocalDisks(hosts[srv.id]);
      if (!disk) continue;
      diskUsed += disk.used;
      diskTotal += disk.total;
    }

    const diskPct = diskTotal > 0 ? Math.round((diskUsed / diskTotal) * 100) : null;

    const latencies = checks.reachable
      .map((a) => appHealth[a.id]?.latencyMs)
      .filter((n): n is number => typeof n === 'number');
    const avgLatency =
      latencies.length > 0
        ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
        : null;

    const runningContainers = containers.filter((c) => c.state === 'running').length;
    const meshOnline = tailscalePeers.filter((p) => p.online).length;
    const meshTotal = tailscalePeers.length;

    return {
      onlineNodes: resources.onlineNodes,
      reportingNodes: resources.reportingNodes,
      totalCores,
      avgCpu: resources.avgCpu,
      memUsed: resources.memPct !== null ? resources.memUsedGb.toFixed(1) : '—',
      memTotal: resources.memTotalGb.toFixed(0),
      memPct: resources.memPct,
      diskUsed: Math.round(diskUsed),
      diskTotal: Math.round(diskTotal),
      diskPct,
      knownNodes: servers.filter((s) => hosts[s.id]).length,
      avgLatency,
      runningContainers,
      totalContainers: containers.length,
      meshOnline,
      meshTotal,
    };
  }, [servers, hosts, containers, checks, appHealth, tailscalePeers]);

  const attentionItems = useMemo(
    () =>
      buildClusterAttentionItems({
        servers,
        hosts,
        containers,
        apps,
        appHealth,
        auditCriticalCount,
        auditWarningCount,
        redactHostName: (id, name) => privacy.redactHostName(id, name),
      }, checks),
    [servers, hosts, containers, apps, appHealth, checks, auditCriticalCount, auditWarningCount, privacy],
  );

  const handleAttentionClick = (item: ClusterAttentionItem) => {
    switch (item.target) {
      case 'servers':
        onNavigateServers(item.serverId);
        break;
      case 'audit':
        if (onNavigateAudit) onNavigateAudit();
        else onNavigateServers();
        break;
      case 'updates':
        if (onInspectUpdates) onInspectUpdates();
        else onNavigateServers();
        break;
      case 'services-drawer':
        setServicesDrawerOpen(true);
        break;
      case 'apps':
        onNavigateApps();
        break;
    }
  };

  return (
    <>
      <section
        aria-label="Cluster summary metrics"
        className="cluster-summary grid grid-cols-2 md:grid-cols-4 border-y border-[var(--surface-border)]"
      >
        {/* 1. Compute */}
        <div className="cluster-metric border-r border-b md:border-b-0">
          <div className="flex items-center justify-between gap-1 text-xs ink-3">
            <span className="inline-flex items-center gap-1.5 font-medium truncate">
              <Cpu className="w-4 h-4 text-[#8ab4e8] shrink-0" />
              Compute
            </span>
            <span className="font-mono shrink-0">{stats.totalCores}c</span>
          </div>
          <div className="flex flex-wrap sm:flex-nowrap items-baseline justify-between gap-x-1.5 gap-y-0.5 min-w-0">
            <span
              className="text-2xl font-semibold tracking-tight ink-1 tabular-nums whitespace-nowrap"
              title={
                stats.avgCpu === null
                  ? 'No host is reporting CPU usage'
                  : `Average across ${stats.reportingNodes} reporting host${stats.reportingNodes === 1 ? '' : 's'}`
              }
            >
              {formatPercent(stats.avgCpu)}
            </span>
            <span className="text-xs ink-3 tabular-nums truncate">
              {stats.knownNodes && stats.knownNodes === servers.length
                ? `${stats.onlineNodes}/${servers.length} up`
                : stats.knownNodes ? `${stats.knownNodes} reporting` : '—'}
            </span>
          </div>
          <ResourceMeter name="Compute" percent={stats.avgCpu} houseVariant="furnace" track="h-[2px] w-full bg-white/[0.06]" color="#78a9e2" />
        </div>

        {/* 2. Memory */}
        <div className="cluster-metric border-b md:border-b-0 md:border-r">
          <div className="flex items-center justify-between gap-1 text-xs ink-3">
            <span className="inline-flex items-center gap-1.5 font-medium truncate">
              <MemoryStick className="w-4 h-4 text-[#7ac4a5] shrink-0" />
              Memory
            </span>
          </div>
          <div className="flex flex-wrap sm:flex-nowrap items-baseline justify-between gap-x-1.5 gap-y-0.5 min-w-0">
            <span className="text-2xl font-semibold tracking-tight ink-1 tabular-nums whitespace-nowrap">
              {formatPercent(stats.memPct)}
            </span>
            {stats.memPct !== null && (
              <span className="text-xs ink-3 tabular-nums">{stats.memUsed}/{stats.memTotal}G</span>
            )}
          </div>
          <ResourceMeter name="Memory" percent={stats.memPct} houseVariant="icebox" track="h-[2px] w-full bg-white/[0.06]" color="#68b897" />
        </div>

        {/* 3. Storage */}
        <button
          type="button"
          onClick={() => onNavigateServers()}
          className="cluster-metric border-r"
        >
          <div className="flex items-center justify-between w-full gap-1 text-xs ink-3">
            <span className="inline-flex items-center gap-1.5 font-medium truncate">
              <HardDrive className="w-4 h-4 text-[#dda171] shrink-0" />
              Storage
            </span>
            <ArrowRight className="h-4 w-4 shrink-0" />
          </div>
          <div className="flex flex-wrap sm:flex-nowrap items-baseline justify-between gap-x-1.5 gap-y-0.5 w-full min-w-0">
            <span className="text-2xl font-semibold tracking-tight ink-1 tabular-nums whitespace-nowrap">
              {formatPercent(stats.diskPct)}
            </span>
            {stats.diskPct !== null && (
              <span className="text-xs ink-3 tabular-nums">{stats.diskUsed}/{stats.diskTotal}G</span>
            )}
          </div>
          <ResourceMeter name="Storage" percent={stats.diskPct} houseVariant="tank" track="h-[2px] w-full bg-white/[0.06]" color="#cf9260" />
        </button>

        {/* 4. Services */}
        <button
          type="button"
          onClick={() => setServicesDrawerOpen(true)}
          title={stats.avgLatency === null ? 'Inspect service checks' : `Average response ${stats.avgLatency}ms`}
          className="cluster-metric"
        >
          <div className="flex items-center justify-between w-full gap-1 text-xs ink-3">
            <span className="inline-flex items-center gap-1.5 font-medium truncate">
              <Activity className="w-4 h-4 text-[#a1a6e3] shrink-0" />
              Services
            </span>
            <ArrowRight className="h-4 w-4 shrink-0" />
          </div>
          <div className="flex flex-wrap sm:flex-nowrap items-baseline justify-between gap-x-1.5 gap-y-0.5 w-full min-w-0">
            <span className="text-2xl font-semibold tracking-tight ink-1 tabular-nums whitespace-nowrap">
              {checks.checked ? checks.reachable.length : '—'}
              {apps.length > 0 && <span className="text-sm font-normal ink-3">/{apps.length}</span>}
            </span>
            <span
              className={`text-xs inline-flex items-center gap-0.5 truncate ${
                checks.down.length > 0
                  ? 'text-rose-300'
                  : checks.degraded.length > 0
                    ? 'text-amber-300'
                    : 'ink-3'
              }`}
            >
              <span className="truncate">
                {checks.down.length ? `${checks.down.length} down`
                  : checks.degraded.length ? `${checks.degraded.length} degraded`
                  : checks.pending.length ? `${checks.pending.length} pending`
                  : checks.standby.length ? `${checks.standby.length} standby`
                  : apps.length ? 'Reachable' : 'No apps'}
              </span>
            </span>
          </div>
          <ResourceMeter name="Reachability" percent={checks.checked ? checks.reachable.length * 100 / apps.length : null}
            houseVariant="lanterns" track="h-[2px] w-full bg-white/[0.06]" color="#9298dc" />
        </button>

        {/* Unified Cluster Attention Triage + Tailmesh Link Strip */}
        <div
          aria-label="Cluster attention"
          className="col-span-full border-t border-[var(--surface-border)] py-3 flex flex-wrap items-center justify-between gap-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
            {attentionItems.length > 0 ? (
              <>
                {attentionItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleAttentionClick(item)}
                    className={`inline-flex max-w-full min-h-10 sm:min-h-8 items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-transform motion-safe:active:scale-[0.98] cursor-pointer ${
                      item.tone === 'critical' ? 'pill-err' : 'pill-warn'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      {renderAttentionIcon(item.kind)}
                      <span className="truncate">{privacy.redactText(item.label)}</span>
                    </span>
                    <ArrowRight className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                  </button>
                ))}
              </>
            ) : stats.reportingNodes < servers.length || checks.pending.length > 0 ? (
              house ? (
                <button
                  type="button"
                  onClick={() => {
                    playHouseSound('note');
                    setNoteStraight((v) => !v);
                  }}
                  className={`house-sticky house-sticky-btn${noteStraight ? ' house-sticky-flat' : ''}`}
                >
                  Some checks are still pending or unavailable
                </button>
              ) : <span className="ink-2">Some checks are still pending or unavailable</span>
            ) : (
              house ? (
                <button
                  type="button"
                  onClick={() => {
                    playHouseSound('note');
                    setNoteStraight((v) => !v);
                  }}
                  className={`house-sticky house-sticky-btn${noteStraight ? ' house-sticky-flat' : ''}`}
                >
                  All quiet — no active alerts
                </button>
              ) : (
              <span className="inline-flex items-center gap-1.5 ink-3">
                <CheckCircle2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-emerald-400 shrink-0" />
                No active alerts
              </span>
              )
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 ink-2 tabular-nums">
            {stats.totalContainers > 0 && (
              <span>{stats.runningContainers}/{stats.totalContainers} containers running</span>
            )}
            {stats.meshTotal > 0 && onOpenTailmesh && (
              <button
                type="button"
                onClick={onOpenTailmesh}
                title={`Tailnet peers online (${stats.meshOnline} of ${stats.meshTotal}, including self)`}
                className="inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 self-start lg:self-auto rounded-full sm:rounded-none border border-[var(--surface-border)] sm:border-0 bg-white/[0.04] sm:bg-transparent px-3 sm:px-0 py-1.5 sm:py-0.5 font-mono text-xs ink-2 hover:ink-1 cursor-pointer transition shrink-0"
              >
                <Network className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-emerald-400 shrink-0" />
                <span>Tailnet {stats.meshOnline}/{stats.meshTotal} online</span>
                <ArrowRight className="w-4 h-4 sm:w-3 sm:h-3 ink-3 shrink-0" />
              </button>
            )}
          </div>
        </div>
      </section>

      <DetailSideCard
        open={servicesDrawerOpen}
        onClose={() => setServicesDrawerOpen(false)}
        title="Service Reachability"
        subtitle={apps.length ? `${checks.reachable.length}/${apps.length} reachable · ${checks.checked} checked` : 'No services configured'}
        footer={
          <button
            type="button"
            onClick={() => {
              setServicesDrawerOpen(false);
              onNavigateApps();
            }}
            className="liquid-pill inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-full px-4 sm:px-3.5 py-2 sm:py-1.5 text-xs font-medium cursor-pointer"
          >
            Open All Apps <ArrowRight className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
          </button>
        }
      >
        {[
          { label: 'Unreachable / Offline', items: checks.down, dot: 'bg-rose-400' },
          { label: 'Degraded · Telemetry Error', items: checks.degraded, dot: 'bg-amber-400' },
          { label: 'Healthy · Basic Probe (No API)', items: checks.basic, dot: 'bg-emerald-400' },
          { label: 'Healthy · Full Telemetry', items: checks.healthy, dot: 'bg-emerald-400' },
          { label: 'Pending First Check', items: checks.pending, dot: 'bg-zinc-500' },
          { label: 'Standby', items: checks.standby, dot: 'bg-zinc-500' },
        ]
          .filter((g) => g.items.length > 0)
          .map((group) => (
            <section key={group.label} className="space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold ink-2">
                <span>{group.label}</span>
                <span className="font-mono ink-3">{group.items.length}</span>
              </div>
              <div className="liquid-glass-subtle rounded-2xl divide-y divide-white/[0.06] overflow-hidden">
                {group.items.map((app) => {
                  const h = appHealth[app.id];
                  return (
                    <a
                      key={app.id}
                      {...privacy.linkProps(app.url)}
                      title={privacy.enabled ? privacy.redactUrl(app.url) : app.url}
                      className="flex min-h-[56px] items-center justify-between gap-3 px-4 py-3 sm:px-3.5 sm:py-2.5 hover:bg-white/[0.035] transition"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${group.dot}`} />
                        <div className="min-w-0">
                          <div className="truncate text-sm sm:text-xs font-semibold ink-1">{privacy.redactText(app.name)}</div>
                          <div className="truncate text-xs ink-3">
                            {privacy.redactHostName(app.serverId, app.serverId)} ·{' '}
                            {privacy.redactText(h?.reason || 'Pending check')}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 text-xs font-mono ink-2">
                        {(h?.probeSource === 'docker-fallback' || h?.probeSource === 'docker') && (
                          <span
                            title={privacy.redactText(h.reason || 'via Docker · HTTP blocked by ACL')}
                            className="surface-chip rounded-full px-2 sm:px-1.5 py-0.5 text-xs sm:text-[11px] ink-2"
                          >
                            via Docker
                          </span>
                        )}
                        {h?.latencyMs !== undefined && h.reachable && h.probeSource !== 'docker-fallback' && h.probeSource !== 'docker' && (
                          <span>{h.latencyMs}ms</span>
                        )}
                        <ExternalLink className="w-4 h-4 sm:w-3.5 sm:h-3.5 ink-3" />
                      </div>
                    </a>
                  );
                })}
              </div>
            </section>
          ))}
      </DetailSideCard>
    </>
  );
};
