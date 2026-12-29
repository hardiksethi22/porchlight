import React, { useState } from 'react';
import {
  ArrowUpRight,
  CalendarClock,
  Check,
  Copy,
  FolderOpen,
  Terminal,
} from 'lucide-react';
import type { HostTelemetry, SanitizedServerConfig } from '../../../shared/types';
import { AnimeMascot } from './AnimeMascots';
import { ACCENT_STYLES, AppIcon } from './AppIcon';
import { AreaSparkline } from './ChartPrimitives';
import { HostDetailDrawer } from './HostDetailDrawer';
import { copyToClipboard } from '../utils/clipboard';
import { formatConnectionPathLabel, formatRelativeTimestamp } from '../utils/health';
import { hasLiveHostMetrics as hasLiveHostMetricsFor, isHostProbeFailure } from '../utils/hostMetrics';
import { formatGbUsage } from '../utils/format';
import { usePrivacy } from '../utils/privacy';

interface ServerCardProps {
  server: SanitizedServerConfig;
  telemetry?: HostTelemetry;
  cpuHistory: number[];
  showMascots: boolean;
  compact?: boolean;
  readOnly?: boolean;
  hostFsPrefix?: string;
  onOpenTerminal: (server: SanitizedServerConfig) => void;
  onBrowseFiles: (server: SanitizedServerConfig) => void;
  onInspectDisks: (serverId: string) => void;
  onOpenJobs?: (serverId: string) => void;
  onDiagnoseHost?: (serverId: string) => void;
  onViewSecurityFindings?: (serverId: string) => void;
  onShowInTailmesh?: (serverId: string) => void;
}

export const ServerCard: React.FC<ServerCardProps> = ({
  server,
  telemetry,
  cpuHistory,
  showMascots,
  compact = false,
  readOnly = false,
  hostFsPrefix,
  onOpenTerminal,
  onBrowseFiles,
  onInspectDisks,
  onOpenJobs,
  onDiagnoseHost,
  onViewSecurityFindings,
  onShowInTailmesh,
}) => {
  const privacy = usePrivacy();
  const [copied, setCopied] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const accent = ACCENT_STYLES[server.accent] || ACCENT_STYLES.sky;
  const online = telemetry?.online ?? false;
  const tailnetUp = Boolean(telemetry?.tailnetOnline);
  const probeUnavailable = isHostProbeFailure(telemetry);
  const hasLiveHostMetrics = hasLiveHostMetricsFor(telemetry);
  const worstDisk = telemetry?.disks?.find((d) => d.health !== 'healthy') || telemetry?.disks?.[0];
  const routeBadge = formatConnectionPathLabel(telemetry?.connectionPath, server.sshJumpHost);
  const lastSeenRel = !online ? formatRelativeTimestamp(telemetry?.lastSeen) : null;
  const edgeStorage = telemetry?.android?.storage;
  const healthChecks = telemetry?.healthChecks || [];
  const unhealthyChecks = healthChecks.filter((c) => c.status === 'degraded' || c.status === 'offline');
  const displayName = privacy.redactHostName(server.id, server.name);
  const displayIp = privacy.redactIp(server.tailscaleIp);

  const copyIp = async () => {
    const ok = await copyToClipboard(displayIp, { toastLabel: `Copied ${displayIp}` });
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    }
  };

  const ramSublabel =
    hasLiveHostMetrics && telemetry
      ? formatGbUsage(telemetry.memoryUsedGb, telemetry.memoryTotalGb)
      : `${server.specs.memoryGb}G`;

  const diskSublabel =
    telemetry?.diskTotalGb !== undefined
      ? formatGbUsage(telemetry.diskUsedGb, telemetry.diskTotalGb)
      : `${server.specs.diskGb ?? '—'}G`;

  const metaItems: Array<{ text: string; toneClass?: string }> = [
    {
      text: server.dockerEnabled
        ? `${telemetry?.containersRunning ?? 0}/${telemetry?.containersTotal ?? 0} containers`
        : 'bare host',
    },
  ];
  if (telemetry?.temperatureC !== undefined) {
    metaItems.push({
      text: `${telemetry.temperatureC}°C`,
      toneClass:
        telemetry.temperatureC >= 42 && (server.platform === 'android' || server.platform === 'edge-android' || server.metricsMode === 'ssh-termux')
          ? 'text-rose-400 font-medium'
          : telemetry.temperatureC >= 38 && (server.platform === 'android' || server.platform === 'edge-android' || server.metricsMode === 'ssh-termux')
            ? 'text-amber-400 font-medium'
            : undefined,
    });
  }
  if (telemetry?.batteryPercent !== undefined) {
    const statusShort = telemetry.batteryStatus ? ` ${telemetry.batteryStatus}` : '';
    const healthShort =
      telemetry.batteryHealthPercent !== undefined
        ? ` · ${telemetry.batteryHealthPercent}% health`
        : telemetry.batteryHealthLabel || telemetry.android?.batteryHealth
          ? ` · ${telemetry.batteryHealthLabel || telemetry.android?.batteryHealth}`
          : '';
    const lowHealth = telemetry.batteryHealthPercent !== undefined && telemetry.batteryHealthPercent < 70;
    const critHealth = telemetry.batteryHealthPercent !== undefined && telemetry.batteryHealthPercent < 50;
    metaItems.push({
      text: `${telemetry.batteryPercent}%${statusShort}${healthShort}`,
      toneClass: critHealth ? 'text-rose-400 font-medium' : lowHealth ? 'text-amber-400 font-medium' : undefined,
    });
  }
  if (telemetry?.android?.syncthingRunning !== undefined) {
    metaItems.push({
      text: telemetry.android.syncthingRunning ? 'Sync ON' : 'Sync OFF',
      toneClass: telemetry.android.syncthingRunning ? 'text-emerald-400' : 'text-rose-400',
    });
  }
  if (healthChecks.length > 0) {
    metaItems.push({
      text:
        unhealthyChecks.length === 0
          ? `${healthChecks.length}/${healthChecks.length} checks`
          : `${unhealthyChecks.length} check warn`,
      toneClass: unhealthyChecks.length > 0 ? 'text-amber-400 font-medium' : 'text-emerald-400',
    });
  }
  if (worstDisk && worstDisk.health !== 'healthy') {
    metaItems.push({
      text: `${worstDisk.usedPercent}% disk`,
      toneClass: worstDisk.health === 'critical' ? 'text-rose-400 font-medium' : 'text-amber-400 font-medium',
    });
  }

  const metricRows = [
    {
      label: 'CPU',
      percent: hasLiveHostMetrics && telemetry ? telemetry.cpuPercent : null,
      sublabel: `${server.specs.cores}c`,
      color: accent.stroke,
    },
    {
      label: 'RAM',
      percent: hasLiveHostMetrics && telemetry ? telemetry.memoryPercent : null,
      sublabel: ramSublabel,
      color: accent.stroke,
    },
    {
      label: 'Disk',
      percent: telemetry?.diskPercent ?? null,
      sublabel: diskSublabel,
      color:
        worstDisk?.health === 'critical'
          ? '#f28b96'
          : worstDisk?.health === 'warning'
            ? '#f0c265'
            : accent.stroke,
    },
  ];

  const mobileFourthMetric =
    telemetry?.temperatureC !== undefined
      ? {
          label: 'Thermal',
          value: `${telemetry.temperatureC}°C`,
          sublabel: server.dockerEnabled
            ? `${telemetry.containersRunning ?? 0}/${telemetry.containersTotal ?? 0} ctr`
            : server.role,
          percent: Math.max(6, Math.min(100, telemetry.temperatureC)),
          color:
            telemetry.temperatureC >= 80
              ? '#f28b96'
              : telemetry.temperatureC >= 65
                ? '#f0c265'
                : accent.stroke,
        }
      : telemetry?.batteryPercent !== undefined
        ? {
            label: 'Battery',
            value: `${telemetry.batteryPercent}%`,
            sublabel: telemetry.batteryStatus || 'Status',
            percent: Math.max(0, Math.min(100, telemetry.batteryPercent)),
            color: telemetry.batteryPercent < 20 ? '#f28b96' : '#34d399',
          }
        : server.dockerEnabled
          ? {
              label: 'Containers',
              value: `${telemetry?.containersRunning ?? 0}/${telemetry?.containersTotal ?? 0}`,
              sublabel: 'running',
              percent:
                telemetry?.containersTotal && telemetry.containersTotal > 0
                  ? Math.round(((telemetry.containersRunning ?? 0) / telemetry.containersTotal) * 100)
                  : 0,
              color: accent.stroke,
            }
          : {
              label: 'Status',
              value: online && !probeUnavailable ? 'Online' : online || tailnetUp ? 'Warn' : 'Down',
              sublabel: telemetry?.uptime || server.arch,
              percent: online && !probeUnavailable ? 100 : online || tailnetUp ? 50 : 0,
              color: online && !probeUnavailable ? '#34d399' : online || tailnetUp ? '#f0c265' : '#f28b96',
            };

  return (
    <>
      <article
        onClick={() => setDetailsOpen(true)}
        className={`liquid-glass card-interactive rounded-2xl ${
          compact ? 'p-4' : 'p-4 sm:p-5'
        } flex flex-col justify-between cursor-pointer`}
      >
        <div>
          {/* Clean Header */}
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
            <div className="flex items-center gap-3 min-w-0">
              {showMascots && (
                <div className="shrink-0 rounded-xl bg-white/[0.04] border border-white/[0.06] p-1">
                  <AnimeMascot kind={server.mascot} online={online} className={compact ? 'w-8 h-8 sm:w-7 sm:h-7' : 'w-9 h-9 sm:w-8 sm:h-8'} />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    title={
                      online && !probeUnavailable
                        ? telemetry?.source === 'demo'
                          ? 'Demo mode'
                          : 'Online'
                        : online && probeUnavailable
                          ? privacy.redactText(telemetry?.error || 'Host probe unavailable')
                          : tailnetUp
                            ? `Tailnet active${telemetry?.tailnetEndpoint ? ` (${privacy.redactText(telemetry.tailnetEndpoint)})` : ''} · SSH unavailable`
                            : 'Offline'
                    }
                    className={`h-2.5 w-2.5 sm:h-2 sm:w-2 shrink-0 rounded-full ${
                      online && !probeUnavailable
                        ? 'bg-emerald-400'
                        : online || tailnetUp
                          ? 'bg-amber-400 animate-pulse'
                          : 'bg-rose-400'
                    }`}
                  />
                  <h2 className="truncate text-base sm:text-[15px] font-semibold tracking-tight ink-1">
                    {displayName}
                  </h2>
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 min-w-0">
                  <p className="truncate text-xs ink-3">
                    {!online && tailnetUp
                      ? `Tailnet ${telemetry?.tailnetEndpoint ? privacy.redactText(telemetry.tailnetEndpoint).toLowerCase() : 'active'}${lastSeenRel ? ` · seen ${lastSeenRel}` : ''}`
                      : !online && lastSeenRel
                        ? `Offline · last seen ${lastSeenRel}`
                        : `${telemetry?.uptime || server.os} · ${server.role}`}
                  </p>
                  {routeBadge && routeBadge.isFallback && (
                    <span
                      title={`Connection route: ${privacy.redactText(routeBadge.label)}`}
                      className="hidden sm:inline-flex rounded-full border px-2 py-0.5 text-xs sm:text-[11px] font-medium shrink-0 badge-amber"
                    >
                      {privacy.redactText(routeBadge.label)}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void copyIp();
              }}
              title="Copy Tailscale IP"
              className="bg-[var(--surface-chip)] border border-[var(--surface-border)] sm:bg-transparent sm:border-transparent inline-flex self-start min-h-[38px] sm:min-h-0 items-center gap-1.5 sm:gap-1 rounded-xl sm:rounded-lg px-3 py-1.5 sm:px-2 sm:py-1.5 font-mono text-xs sm:text-[11px] ink-2 sm:ink-3 hover:bg-white/[0.06] hover:ink-1 transition cursor-pointer shrink-0"
            >
              <span>{displayIp}</span>
              {copied ? <Check className="w-4 h-4 sm:w-3 sm:h-3 text-emerald-400" /> : <Copy className="w-4 h-4 sm:w-3 sm:h-3 opacity-65 sm:opacity-55" />}
            </button>
          </div>

          {/* 2×2 Metric Cells on mobile / Calm Tabular Linear Bars on sm+ */}
          <div className={`grid grid-cols-2 gap-2.5 sm:grid-cols-1 sm:gap-2.5 ${compact ? 'mt-3.5' : 'mt-4'}`}>
            {metricRows.map((row) => {
              const ratio = row.percent === null ? 0 : Math.max(0, Math.min(1, row.percent / 100));
              return (
                <div
                  key={row.label}
                  className="bg-[var(--surface-chip)] border border-[var(--surface-border)] rounded-xl p-3 space-y-1.5 sm:bg-transparent sm:border-transparent sm:border-0 sm:rounded-none sm:p-0 sm:space-y-1 min-w-0"
                >
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="font-medium ink-2">{row.label}</span>
                    <span className="hidden sm:flex items-baseline gap-2 font-mono tabular-nums min-w-0">
                      <span className="truncate text-[11px] ink-3">{row.sublabel}</span>
                      <span className="font-semibold ink-1 w-9 text-right">
                        {row.percent === null ? '—' : `${Math.round(row.percent)}%`}
                      </span>
                    </span>
                  </div>
                  <div className="sm:hidden font-mono text-lg font-semibold leading-tight ink-1 tabular-nums">
                    {row.percent === null ? '—' : `${Math.round(row.percent)}%`}
                  </div>
                  <div className="h-1.5 sm:h-[3px] w-full overflow-hidden rounded-full bg-white/[0.07]">
                    <div
                      className="h-full w-full origin-left rounded-full motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-[var(--ease-out)]"
                      style={{ transform: `scaleX(${ratio})`, backgroundColor: row.color }}
                    />
                  </div>
                  <p className="sm:hidden truncate font-mono text-xs ink-3">{row.sublabel}</p>
                </div>
              );
            })}

            <div className="sm:hidden bg-[var(--surface-chip)] border border-[var(--surface-border)] rounded-xl p-3 space-y-1.5 min-w-0">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="font-medium ink-2">{mobileFourthMetric.label}</span>
              </div>
              <div className="font-mono text-lg font-semibold leading-tight ink-1 tabular-nums truncate">
                {mobileFourthMetric.value}
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
                <div
                  className="h-full w-full origin-left rounded-full motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-[var(--ease-out)]"
                  style={{
                    transform: `scaleX(${Math.max(0, Math.min(1, mobileFourthMetric.percent / 100))})`,
                    backgroundColor: mobileFourthMetric.color,
                  }}
                />
              </div>
              <p className="truncate font-mono text-xs ink-3">{mobileFourthMetric.sublabel}</p>
            </div>
          </div>

          {/* Clean Hairline Trend + Summary Meta */}
          <div className="mt-3.5 border-t border-white/[0.045] pt-2.5 space-y-2" onClick={(e) => e.stopPropagation()}>
            <AreaSparkline values={cpuHistory} stroke={accent.stroke} label={`${displayName} CPU history`} />
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs ink-3 tabular-nums">
              {metaItems.map((m, idx) => (
                <React.Fragment key={m.text}>
                  {idx > 0 && <span aria-hidden="true">·</span>}
                  <span className={m.toneClass || 'ink-2'}>{m.text}</span>
                </React.Fragment>
              ))}
            </div>
          </div>

          {edgeStorage && (
            <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl surface-chip px-3 py-2 sm:px-2.5 sm:py-1.5 text-xs sm:text-[11px] ink-2">
              <span className="truncate font-mono">
                {edgeStorage.stagedFilesCount ?? 0} staged · {edgeStorage.stagedSizeMb ?? 0} MB
              </span>
              <span className="shrink-0 font-mono ink-3">
                {edgeStorage.daysUntilCleanup !== undefined
                  ? `Purge ${edgeStorage.daysUntilCleanup}d`
                  : edgeStorage.cleanupStatus || 'Archive OK'}
              </span>
            </div>
          )}

          {telemetry?.error && (!online || probeUnavailable) && (
            <div
              title={privacy.redactText(telemetry.error)}
              className={`mt-2.5 truncate rounded-xl border px-3 py-2 sm:px-2.5 sm:py-1.5 text-xs ${
                online || tailnetUp ? 'pill-warn' : 'pill-err'
              }`}
            >
              {privacy.redactText(telemetry.error)}
            </div>
          )}
        </div>

        {/* Balanced Action Row on Mobile / Unified Ghost Footer on sm+ */}
        <div
          onClick={(e) => e.stopPropagation()}
          className="mt-3.5 sm:mt-3 flex flex-wrap items-center gap-2 sm:gap-0.5 pt-3 sm:pt-2 border-t border-white/[0.045]"
        >
          {server.sshEnabled && (
            <button
              type="button"
              disabled={readOnly}
              onClick={() => onOpenTerminal(server)}
              title={readOnly ? 'Disabled in READ_ONLY mode' : 'Open SSH shell'}
              className="flex-1 min-w-[calc(50%-0.25rem)] sm:flex-none sm:min-w-0 justify-center sm:justify-start inline-flex min-h-[42px] sm:min-h-[32px] items-center gap-1.5 sm:gap-1 rounded-xl sm:rounded-lg bg-[var(--surface-chip)] border border-[var(--surface-border)] sm:bg-transparent sm:border-transparent px-3 py-2 sm:px-2 sm:py-1 text-xs sm:text-[11.5px] font-medium ink-1 sm:ink-2 hover:bg-white/[0.06] hover:ink-1 active:bg-white/[0.09] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-[background-color,color] duration-150 whitespace-nowrap"
            >
              <Terminal className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
              SSH
            </button>
          )}
          <button
            type="button"
            onClick={() => onBrowseFiles(server)}
            title="Browse files via SSH / local FS"
            className="flex-1 min-w-[calc(50%-0.25rem)] sm:flex-none sm:min-w-0 justify-center sm:justify-start inline-flex min-h-[42px] sm:min-h-[32px] items-center gap-1.5 sm:gap-1 rounded-xl sm:rounded-lg bg-[var(--surface-chip)] border border-[var(--surface-border)] sm:bg-transparent sm:border-transparent px-3 py-2 sm:px-2 sm:py-1 text-xs sm:text-[11.5px] font-medium ink-1 sm:ink-2 hover:bg-white/[0.06] hover:ink-1 active:bg-white/[0.09] cursor-pointer transition-[background-color,color] duration-150 whitespace-nowrap"
          >
            <FolderOpen className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
            Files
          </button>
          {onOpenJobs && server.sshEnabled && (server.metricsMode === 'local-linux' || server.metricsMode === 'ssh-linux') && (
            <button
              type="button"
              onClick={() => onOpenJobs(server.id)}
              title={`Manage scheduled jobs on ${displayName}`}
              className="flex-1 min-w-[calc(50%-0.25rem)] sm:flex-none sm:min-w-0 justify-center sm:justify-start inline-flex min-h-[42px] sm:min-h-[32px] items-center gap-1.5 sm:gap-1 rounded-xl sm:rounded-lg bg-[var(--surface-chip)] border border-[var(--surface-border)] sm:bg-transparent sm:border-transparent px-3 py-2 sm:px-2 sm:py-1 text-xs sm:text-[11.5px] font-medium ink-1 sm:ink-2 hover:bg-white/[0.06] hover:ink-1 active:bg-white/[0.09] cursor-pointer transition-[background-color,color] duration-150 whitespace-nowrap"
            >
              <CalendarClock className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
              Jobs
            </button>
          )}
          {(server.externalLinks?.consoleUrl || server.externalLinks?.casaosUrl) && (
            <a
              {...privacy.linkProps(server.externalLinks.consoleUrl || server.externalLinks.casaosUrl)}
              title={`Open ${
                server.externalLinks.consoleLabel || (server.externalLinks.casaosUrl ? 'CasaOS' : 'Console')
              } on ${displayName}`}
              className="flex-1 min-w-[calc(50%-0.25rem)] sm:flex-none sm:min-w-0 justify-center sm:justify-start inline-flex min-h-[42px] sm:min-h-[32px] items-center gap-1.5 sm:gap-1 rounded-xl sm:rounded-lg bg-[var(--surface-chip)] border border-[var(--surface-border)] sm:bg-transparent sm:border-transparent px-3 py-2 sm:px-2 sm:py-1 text-xs sm:text-[11.5px] font-medium ink-1 sm:ink-2 hover:bg-white/[0.06] hover:ink-1 active:bg-white/[0.09] transition-[background-color,color] duration-150 whitespace-nowrap"
            >
              <AppIcon name={server.externalLinks.consoleIcon || 'layout-grid'} className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
              {server.externalLinks.consoleLabel || (server.externalLinks.casaosUrl ? 'CasaOS' : 'Console')}
            </a>
          )}
          <button
            type="button"
            onClick={() => setDetailsOpen(true)}
            title="Inspect full host telemetry, swap & disks"
            className="flex-1 min-w-[calc(50%-0.25rem)] sm:flex-none sm:min-w-0 sm:ml-auto justify-center sm:justify-start inline-flex min-h-[42px] sm:min-h-[32px] items-center gap-1 sm:gap-0.5 rounded-xl sm:rounded-lg bg-[var(--surface-chip)] border border-[var(--surface-border)] sm:bg-transparent sm:border-transparent px-3 py-2 sm:px-2 sm:py-1 text-xs sm:text-[11.5px] font-medium ink-1 sm:ink-2 hover:ink-1 hover:bg-white/[0.06] active:bg-white/[0.09] transition-[background-color,color] duration-150 cursor-pointer whitespace-nowrap"
          >
            Inspect <ArrowUpRight className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
          </button>
        </div>
      </article>

      <HostDetailDrawer
        open={detailsOpen}
        server={server}
        telemetry={telemetry}
        readOnly={readOnly}
        hostFsPrefix={hostFsPrefix}
        onClose={() => setDetailsOpen(false)}
        onOpenTerminal={onOpenTerminal}
        onBrowseFiles={onBrowseFiles}
        onInspectDisks={onInspectDisks}
        onDiagnoseHost={onDiagnoseHost}
        onViewSecurityFindings={onViewSecurityFindings}
        onShowInTailmesh={onShowInTailmesh}
      />
    </>
  );
};
