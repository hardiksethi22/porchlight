import type { AuditRunResult, JobsSnapshot, OverviewPayload, TailmeshSnapshot } from '../shared/types.js';
import {
  mapNotificationKeyToRuleKey,
  type NotificationAlertSource,
  type NotificationRuleKey,
  type NotificationRulesConfig,
  type NotificationSeverity,
} from '../shared/notifications.js';
import { isReadOnlyMode } from './auth.js';
import { logger } from './logger.js';
import { checkNotificationEscalations, dispatchNotification } from './notifications/dispatch.js';
import { getResolvedChannels, loadNotificationState } from './notifications/store.js';

export interface NtfyAlertConfig {
  url: string;
  topic: string;
  token?: string;
  batteryLowPct: number;
  cooldownMs: number;
}

export interface AlertEvent {
  key: string;
  title: string;
  message: string;
  priority: 'low' | 'default' | 'high';
  tags: string;
  ruleKey?: NotificationRuleKey;
  source?: NotificationAlertSource;
}

export interface ExtraAlertSources {
  tailmesh?: TailmeshSnapshot | null;
  audit?: AuditRunResult | null;
  jobs?: JobsSnapshot | null;
}

interface ConditionReading {
  key: string;
  ruleKey: NotificationRuleKey;
  active: boolean;
  immediate?: boolean;
  source?: NotificationAlertSource;
  alert: Omit<AlertEvent, 'key' | 'ruleKey' | 'source'>;
  recovery: Omit<AlertEvent, 'key' | 'ruleKey' | 'source'>;
}

const DEFAULT_TOPIC = 'homelab-alerts';
const DEFAULT_BATTERY_LOW_PCT = 40;
const DEFAULT_COOLDOWN_MS = 15 * 60 * 1000;
const SEND_TIMEOUT_MS = 3000;
const DEBOUNCE_POLLS = 2;

export function resolveNtfyAlertConfig(env: NodeJS.ProcessEnv = process.env): NtfyAlertConfig | null {
  const rawUrl = env.NTFY_URL?.trim();
  if (!rawUrl) return null;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const rawTopic = (env.NTFY_TOPIC?.trim() || DEFAULT_TOPIC).replace(/^\/+|\/+$/g, '');
  if (!/^[A-Za-z0-9._-]+$/.test(rawTopic)) {
    return null;
  }

  const rawLow = Number(env.NTFY_BATTERY_LOW_PCT);
  const batteryLowPct = Number.isFinite(rawLow)
    ? Math.max(5, Math.min(90, Math.round(rawLow)))
    : DEFAULT_BATTERY_LOW_PCT;

  const rawCooldown = Number(env.NTFY_ALERT_COOLDOWN_MS);
  const cooldownMs = Number.isFinite(rawCooldown)
    ? Math.max(10_000, Math.min(24 * 60 * 60 * 1000, Math.round(rawCooldown)))
    : DEFAULT_COOLDOWN_MS;

  const token = env.NTFY_TOKEN?.trim() || undefined;
  return {
    url: parsed.href.replace(/\/+$/, ''),
    topic: rawTopic,
    ...(token ? { token } : {}),
    batteryLowPct,
    cooldownMs,
  };
}

export function collectAlertCandidates(
  snapshot: OverviewPayload,
  thresholds: {
    batteryLowPct: number;
    diskHighPct?: number;
    tempHighC?: number;
    keyExpiryWarnDays?: number;
  },
  configuredAppIds: ReadonlySet<string>,
  extras: ExtraAlertSources = {},
): ConditionReading[] {
  const out: ConditionReading[] = [];
  const diskHighPct = thresholds.diskHighPct ?? 85;
  const tempHighC = thresholds.tempHighC ?? 80;
  const keyExpiryWarnDays = thresholds.keyExpiryWarnDays ?? 14;

  for (const [serverId, host] of Object.entries(snapshot.hosts)) {
    const srvSource: NotificationAlertSource = { kind: 'server', id: serverId, serverId, label: serverId };
    out.push({
      key: `host-offline:${serverId}`,
      ruleKey: 'hostOffline',
      active: !host.online,
      source: srvSource,
      alert: {
        title: `Host offline: ${serverId}`,
        message: host.error || `${serverId} stopped responding to telemetry probes.`,
        priority: 'high',
        tags: 'rotating_light,desktop_computer',
      },
      recovery: {
        title: `Host recovered: ${serverId}`,
        message: `${serverId} is back online (${host.uptime || 'live'}).`,
        priority: 'default',
        tags: 'white_check_mark,desktop_computer',
      },
    });

    if (host.online) {
      for (const disk of host.disks || []) {
        if (disk.isNetworkMount) continue;
        if (disk.smartStatus === 'FAILED') {
          out.push({
            key: `disk-smart-fail:${serverId}:${disk.mountpoint}`,
            ruleKey: 'diskSmartFailure',
            active: true,
            immediate: true,
            source: srvSource,
            alert: {
              title: `SMART FAILED: ${serverId} ${disk.mountpoint}`,
              message: `${disk.filesystem} reported SMART overall-health FAILED.`,
              priority: 'high',
              tags: 'warning,floppy_disk',
            },
            recovery: {
              title: `SMART recovered: ${serverId} ${disk.mountpoint}`,
              message: `${disk.filesystem} is no longer reporting SMART FAILED.`,
              priority: 'default',
              tags: 'white_check_mark,floppy_disk',
            },
          });
        } else if ((disk.smartReallocatedSectors ?? 0) > 0 || (disk.smartPendingSectors ?? 0) > 0) {
          out.push({
            key: `disk-sectors:${serverId}:${disk.mountpoint}`,
            ruleKey: 'diskBadSectors',
            active: true,
            immediate: true,
            source: srvSource,
            alert: {
              title: `Disk sectors warning: ${serverId} ${disk.mountpoint}`,
              message: `${disk.smartReallocatedSectors ?? 0} reallocated, ${disk.smartPendingSectors ?? 0} pending sectors.`,
              priority: 'default',
              tags: 'warning,floppy_disk',
            },
            recovery: {
              title: `Disk sectors cleared: ${serverId} ${disk.mountpoint}`,
              message: `${disk.mountpoint} reports zero reallocated/pending sectors.`,
              priority: 'default',
              tags: 'white_check_mark,floppy_disk',
            },
          });
        } else {
          out.push({
            key: `disk-smart-fail:${serverId}:${disk.mountpoint}`,
            ruleKey: 'diskSmartFailure',
            active: false,
            source: srvSource,
            alert: {
              title: `SMART FAILED: ${serverId} ${disk.mountpoint}`,
              message: `${disk.filesystem} reported SMART overall-health FAILED.`,
              priority: 'high',
              tags: 'warning,floppy_disk',
            },
            recovery: {
              title: `SMART recovered: ${serverId} ${disk.mountpoint}`,
              message: `${disk.filesystem} SMART health is back to ${disk.smartStatus || 'OK'}.`,
              priority: 'default',
              tags: 'white_check_mark,floppy_disk',
            },
          });
          out.push({
            key: `disk-sectors:${serverId}:${disk.mountpoint}`,
            ruleKey: 'diskBadSectors',
            active: false,
            source: srvSource,
            alert: {
              title: `Disk sectors warning: ${serverId} ${disk.mountpoint}`,
              message: 'Reallocated or pending sectors detected.',
              priority: 'default',
              tags: 'warning,floppy_disk',
            },
            recovery: {
              title: `Disk sectors cleared: ${serverId} ${disk.mountpoint}`,
              message: `${disk.mountpoint} reports zero reallocated/pending sectors.`,
              priority: 'default',
              tags: 'white_check_mark,floppy_disk',
            },
          });
        }

        out.push({
          key: `disk-high:${serverId}:${disk.mountpoint}`,
          ruleKey: 'diskHighUsage',
          active: disk.usedPercent >= diskHighPct,
          source: srvSource,
          alert: {
            title: `High disk usage: ${serverId} ${disk.mountpoint} (${Math.round(disk.usedPercent)}%)`,
            message: `${disk.mountpoint} is at ${Math.round(disk.usedPercent)}% (${Math.round(disk.usedGb)}/${Math.round(disk.totalGb)} GB), threshold ${diskHighPct}%.`,
            priority: disk.usedPercent >= 95 ? 'high' : 'default',
            tags: 'floppy_disk,warning',
          },
          recovery: {
            title: `Disk usage recovered: ${serverId} ${disk.mountpoint}`,
            message: `${disk.mountpoint} dropped back to ${Math.round(disk.usedPercent)}%.`,
            priority: 'default',
            tags: 'white_check_mark,floppy_disk',
          },
        });
      }

      if (host.temperatureC !== undefined) {
        out.push({
          key: `temp-high:${serverId}`,
          ruleKey: 'highTemp',
          active: host.temperatureC >= tempHighC,
          source: srvSource,
          alert: {
            title: `High temperature on ${serverId}: ${host.temperatureC.toFixed(1)}°C`,
            message: `Sensor temperature reached ${host.temperatureC.toFixed(1)}°C (threshold ${tempHighC}°C).`,
            priority: 'high',
            tags: 'thermometer,warning',
          },
          recovery: {
            title: `Temperature recovered on ${serverId}`,
            message: `Temperature is now ${host.temperatureC.toFixed(1)}°C.`,
            priority: 'default',
            tags: 'white_check_mark,thermometer',
          },
        });
      }

      const isDischarging = /discharg/i.test(host.batteryStatus || '');
      const lowBattery =
        host.batteryPercent !== undefined && host.batteryPercent <= thresholds.batteryLowPct && isDischarging;
      out.push({
        key: `battery-low:${serverId}`,
        ruleKey: 'lowBattery',
        active: lowBattery,
        immediate: true,
        source: srvSource,
        alert: {
          title: `Low battery on ${serverId}: ${host.batteryPercent ?? '?'}%`,
          message: `Battery is discharging (${host.batteryStatus || 'unknown'}) at ${host.batteryPercent ?? '?'}%.`,
          priority: 'high',
          tags: 'battery,warning',
        },
        recovery: {
          title: `Battery recovered on ${serverId}`,
          message: `${serverId} battery is now ${host.batteryPercent ?? '?'}% (${host.batteryStatus || 'AC'}).`,
          priority: 'default',
          tags: 'electric_plug,white_check_mark',
        },
      });
    }
  }

  for (const c of snapshot.containers || []) {
    out.push({
      key: `container-unhealthy:${c.serverId}:${c.name}`,
      ruleKey: 'containerUnhealthy',
      active: c.health === 'unhealthy' || c.state === 'restarting',
      source: { kind: 'container', id: c.name, serverId: c.serverId, label: c.name },
      alert: {
        title: `Container unhealthy: ${c.name} (${c.serverId})`,
        message: `${c.name} is ${c.state} / health=${c.health} (${c.status}).`,
        priority: 'high',
        tags: 'whale,warning',
      },
      recovery: {
        title: `Container recovered: ${c.name} (${c.serverId})`,
        message: `${c.name} is back to ${c.state} (${c.health}).`,
        priority: 'default',
        tags: 'white_check_mark,whale',
      },
    });
  }

  const updateContainers = (snapshot.containers || []).filter(
    (c) => c.imageUpdate?.status === 'update-available',
  );
  if (updateContainers.length > 0) {
    out.push({
      key: 'container-updates:fleet',
      ruleKey: 'containerUpdatesDigest',
      active: true,
      source: { kind: 'server', label: 'Containers' },
      alert: {
        title: `${updateContainers.length} container update${updateContainers.length === 1 ? '' : 's'} available`,
        message: updateContainers
          .slice(0, 6)
          .map((c) => `${c.name} (${c.imageUpdate?.latestTag || 'new tag'})`)
          .join(', '),
        priority: 'low',
        tags: 'package,arrow_up',
      },
      recovery: {
        title: 'Container updates cleared',
        message: 'All tracked containers are up to date.',
        priority: 'low',
        tags: 'white_check_mark,package',
      },
    });
  }

  for (const [appId, insight] of Object.entries(snapshot.appInsights || {})) {
    if (!/frigate/i.test(appId) || /notify/i.test(appId)) continue;
    const isDegraded = insight.status === 'degraded' || insight.status === 'offline';
    out.push({
      key: `frigate-degraded:${appId}`,
      ruleKey: 'frigateDegraded',
      active: isDegraded,
      source: { kind: 'app', id: appId, label: appId },
      alert: {
        title: `Frigate degraded (${appId})`,
        message: insight.summary,
        priority: 'high',
        tags: 'video_camera,warning',
      },
      recovery: {
        title: `Frigate recovered (${appId})`,
        message: insight.summary,
        priority: 'default',
        tags: 'video_camera,white_check_mark',
      },
    });
  }

  for (const [appId, health] of Object.entries(snapshot.appHealth || {})) {
    if (!configuredAppIds.has(appId)) continue;
    const isDown = health.state === 'unreachable' || health.state === 'offline';
    out.push({
      key: `app-down:${appId}`,
      ruleKey: 'appDown',
      active: isDown,
      source: { kind: 'app', id: appId, label: appId },
      alert: {
        title: `Service unreachable: ${appId}`,
        message: health.reason || `${appId} is ${health.state}.`,
        priority: 'default',
        tags: 'warning,globe_with_meridians',
      },
      recovery: {
        title: `Service recovered: ${appId}`,
        message: `${appId} is ${health.state} again.`,
        priority: 'default',
        tags: 'white_check_mark,globe_with_meridians',
      },
    });
  }

  // Tailscale key expiry (from overview peers or tailmesh snapshot)
  const tsPeers = extras.tailmesh?.peers ?? snapshot.tailscalePeers ?? [];
  const warnMs = keyExpiryWarnDays * 86_400_000;
  const nowMs = Date.now();
  for (const peer of tsPeers) {
    if (peer.expiryDisabled || !peer.keyExpiry) continue;
    const expMs = Date.parse(peer.keyExpiry);
    if (Number.isNaN(expMs) || expMs <= 0 || expMs < Date.UTC(2000, 0, 1)) continue;
    const remainingMs = expMs - nowMs;
    const label = peer.hostName || peer.tailscaleIp;
    out.push({
      key: `ts-key-expiry:${label}`,
      ruleKey: 'tailscaleKeyExpiry',
      active: remainingMs <= warnMs,
      source: { kind: 'tailmesh', label },
      alert: {
        title: `Tailscale key expiring: ${label}`,
        message:
          remainingMs <= 0
            ? `${label}'s node key has expired.`
            : `${label}'s node key expires in ${Math.max(1, Math.ceil(remainingMs / 86_400_000))}d.`,
        priority: remainingMs <= 3 * 86_400_000 ? 'high' : 'default',
        tags: 'key,warning',
      },
      recovery: {
        title: `Tailscale key renewed: ${label}`,
        message: `${label}'s key expiry warning cleared.`,
        priority: 'default',
        tags: 'white_check_mark,key',
      },
    });
  }

  // PacketFilter drift (when tailmesh snapshot is provided)
  if (extras.tailmesh) {
    const driftedCells = extras.tailmesh.reachabilityMatrix.cells.flat().filter((c) => Boolean(c.drift));
    out.push({
      key: 'pf-drift:tailmesh',
      ruleKey: 'packetFilterDrift',
      active: driftedCells.length > 0,
      source: { kind: 'tailmesh', label: 'PacketFilter' },
      alert: {
        title: `Tailscale PacketFilter drift (${driftedCells.length} path${driftedCells.length === 1 ? '' : 's'})`,
        message: driftedCells[0]?.drift || 'Enforced PacketFilter differs from HuJSON policy evaluation.',
        priority: 'default',
        tags: 'shield,warning',
      },
      recovery: {
        title: 'Tailscale PacketFilter drift cleared',
        message: 'Enforced PacketFilter matches policy expectations.',
        priority: 'default',
        tags: 'white_check_mark,shield',
      },
    });
  }

  // Failed scheduled jobs
  if (extras.jobs) {
    for (const job of extras.jobs.jobs) {
      if (job.isSystem) continue;
      out.push({
        key: `job-failed:${job.serverId}:${job.name}`,
        ruleKey: 'failedJobs',
        active: job.status === 'failed',
        source: { kind: 'jobs', id: job.id, serverId: job.serverId, label: job.name },
        alert: {
          title: `Scheduled job failed: ${job.name} (${job.serverName})`,
          message: `Exit status ${job.lastExitCode ?? job.lastResult ?? 'failed'} on ${job.serverName}.`,
          priority: 'default',
          tags: 'alarm_clock,warning',
        },
        recovery: {
          title: `Scheduled job recovered: ${job.name}`,
          message: `${job.name} is back to ${job.status}.`,
          priority: 'default',
          tags: 'white_check_mark,alarm_clock',
        },
      });
    }
  }

  // Security Audit critical findings
  if (extras.audit) {
    const criticals = extras.audit.findings.filter((f) => f.severity === 'crit' && !f.acceptedRisk);
    out.push({
      key: 'audit-critical:fleet',
      ruleKey: 'auditCritical',
      active: criticals.length > 0,
      immediate: true,
      source: { kind: 'audit', label: 'Security Audit' },
      alert: {
        title: `${criticals.length} critical audit finding${criticals.length === 1 ? '' : 's'}`,
        message: criticals.slice(0, 3).map((f) => `${f.nodeLabel}: ${f.title}`).join('; '),
        priority: 'high',
        tags: 'shield,rotating_light',
      },
      recovery: {
        title: 'Critical audit findings cleared',
        message: 'No unacknowledged critical findings remain.',
        priority: 'default',
        tags: 'white_check_mark,shield',
      },
    });
  }

  return out;
}

/**
 * Tracks alertable telemetry conditions across polls and emits notifications
 * strictly on state transitions after an initial silent baseline snapshot.
 */
export class AlertTracker {
  private initialized = false;
  private activeStates = new Map<string, boolean>();
  private pendingCounts = new Map<string, number>();
  private lastSentAt = new Map<string, number>();

  evaluate(
    snapshot: OverviewPayload,
    options: {
      batteryLowPct: number;
      diskHighPct?: number;
      tempHighC?: number;
      keyExpiryWarnDays?: number;
      cooldownMs: number;
      configuredAppIds: ReadonlySet<string>;
      debouncePolls?: number;
      now?: number;
      extras?: ExtraAlertSources;
    },
  ): AlertEvent[] {
    if (snapshot.mode === 'demo') return [];
    const now = options.now ?? Date.now();
    const requiredPolls = Math.max(1, Math.min(5, Math.round(options.debouncePolls ?? DEBOUNCE_POLLS)));
    const readings = collectAlertCandidates(
      snapshot,
      {
        batteryLowPct: options.batteryLowPct,
        diskHighPct: options.diskHighPct,
        tempHighC: options.tempHighC,
        keyExpiryWarnDays: options.keyExpiryWarnDays,
      },
      options.configuredAppIds,
      options.extras,
    );

    if (!this.initialized) {
      for (const r of readings) {
        this.activeStates.set(r.key, r.active);
      }
      this.initialized = true;
      return [];
    }

    const events: AlertEvent[] = [];
    for (const r of readings) {
      const prev = this.activeStates.get(r.key) ?? false;
      if (r.active === prev) {
        this.pendingCounts.delete(r.key);
        continue;
      }

      if (r.active) {
        const count = (this.pendingCounts.get(r.key) ?? 0) + 1;
        this.pendingCounts.set(r.key, count);
        if (!r.immediate && count < requiredPolls) continue;
        this.pendingCounts.delete(r.key);
        this.activeStates.set(r.key, true);
        const last = this.lastSentAt.get(r.key);
        if (last === undefined || now - last >= options.cooldownMs) {
          this.lastSentAt.set(r.key, now);
          events.push({ key: r.key, ruleKey: r.ruleKey, source: r.source, ...r.alert });
        }
      } else {
        this.pendingCounts.delete(r.key);
        this.activeStates.set(r.key, false);
        events.push({ key: r.key, ruleKey: r.ruleKey, source: r.source, ...r.recovery });
      }
    }
    return events;
  }

  reset(): void {
    this.initialized = false;
    this.activeStates.clear();
    this.pendingCounts.clear();
    this.lastSentAt.clear();
  }
}

export async function sendNtfyAlert(config: NtfyAlertConfig, event: AlertEvent): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = {
      Title: event.title.replace(/[\r\n]+/g, ' ').slice(0, 120),
      Priority: event.priority,
      Tags: event.tags,
      'Content-Type': 'text/plain; charset=utf-8',
    };
    if (config.token) {
      headers.Authorization = `Bearer ${config.token}`;
    }
    const res = await fetch(`${config.url}/${encodeURIComponent(config.topic)}`, {
      method: 'POST',
      headers,
      body: event.message,
      signal: controller.signal,
      redirect: 'manual',
    });
    if (!res.ok) {
      logger.warn('[ntfy] Alert delivery failed', { status: res.status, key: event.key });
      return false;
    }
    return true;
  } catch (err) {
    logger.warn('[ntfy] Alert delivery error', {
      key: event.key,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  } finally {
    clearTimeout(timer);
  }
}

const defaultTracker = new AlertTracker();

export function resetAlertTracker(): void {
  defaultTracker.reset();
}

function mapAlertSeverity(event: AlertEvent): NotificationSeverity {
  if (/recover|cleared/i.test(event.title)) return 'recovery';
  if (event.priority === 'high') return 'critical';
  if (event.priority === 'low') return 'info';
  return 'warning';
}

function isRuleEnabled(event: AlertEvent, rules: NotificationRulesConfig): boolean {
  const rk = event.ruleKey ?? mapNotificationKeyToRuleKey(event.key);
  if (!rk) return true;
  return Boolean(rules[rk]);
}

export function processAlertTransitions(
  snapshot: OverviewPayload,
  configuredAppIds: ReadonlySet<string>,
  extras: ExtraAlertSources = {},
): void {
  if (snapshot.mode === 'demo' || isReadOnlyMode()) return;
  const state = loadNotificationState();
  if (!state.enabled) return;
  const { channels } = getResolvedChannels();
  if (!channels.some((c) => c.enabled)) return;

  const events = defaultTracker.evaluate(snapshot, {
    batteryLowPct: state.rules.batteryLowPct,
    diskHighPct: state.rules.diskHighPct,
    tempHighC: state.rules.tempHighC,
    keyExpiryWarnDays: state.rules.keyExpiryWarnDays,
    cooldownMs: state.rules.cooldownMs,
    debouncePolls: state.rules.debouncePolls,
    configuredAppIds,
    extras,
  });
  for (const event of events) {
    if (!isRuleEnabled(event, state.rules)) continue;
    void dispatchNotification({
      key: event.key,
      ruleKey: event.ruleKey,
      title: event.title,
      message: event.message,
      severity: mapAlertSeverity(event),
      tags: event.tags,
      source: event.source,
    });
  }
  void checkNotificationEscalations();
}
