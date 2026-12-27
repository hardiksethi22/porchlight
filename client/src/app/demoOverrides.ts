import type { OverviewPayload, SanitizedHomelabConfig } from '../../../shared/types';

export const DEMO_CONTAINER_STATES_KEY = 'homelab_demo_container_states_v1';

export interface DemoContainerOverride {
  state: 'running' | 'exited';
  status: string;
}

export type DemoContainerOverrideMap = Record<string, DemoContainerOverride>;

export function demoContainerKey(serverId: string, containerName: string): string {
  return `${serverId}:${containerName.toLowerCase()}`;
}

export function loadDemoContainerOverrides(): DemoContainerOverrideMap {
  try {
    const raw = sessionStorage.getItem(DEMO_CONTAINER_STATES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: DemoContainerOverrideMap = {};
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        val &&
        typeof val === 'object' &&
        ((val as DemoContainerOverride).state === 'running' ||
          (val as DemoContainerOverride).state === 'exited') &&
        typeof (val as DemoContainerOverride).status === 'string'
      ) {
        out[key] = {
          state: (val as DemoContainerOverride).state,
          status: (val as DemoContainerOverride).status,
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveDemoContainerOverrides(overrides: DemoContainerOverrideMap): void {
  try {
    sessionStorage.setItem(DEMO_CONTAINER_STATES_KEY, JSON.stringify(overrides));
  } catch {
    // ignore
  }
}

export function applyDemoContainerOverrides(
  base: OverviewPayload,
  cfg: SanitizedHomelabConfig,
  overrides: DemoContainerOverrideMap,
): OverviewPayload {
  if (Object.keys(overrides).length === 0) return base;

  const containers = base.containers.map((c) => {
    const override = overrides[demoContainerKey(c.serverId, c.name)];
    if (!override) return c;
    const nextHealth: OverviewPayload['containers'][number]['health'] =
      override.state === 'exited' ? 'none' : c.health === 'none' ? 'healthy' : c.health;
    return {
      ...c,
      state: override.state,
      status: override.status,
      health: nextHealth,
      cpuPercent: override.state === 'exited' ? 0 : c.cpuPercent,
    };
  });

  const hosts = { ...base.hosts };
  for (const srv of cfg.servers) {
    const host = hosts[srv.id];
    if (!host) continue;
    const srvContainers = containers.filter((c) => c.serverId === srv.id);
    hosts[srv.id] = {
      ...host,
      containersRunning: srvContainers.filter((c) => c.state === 'running').length,
      containersTotal: srvContainers.length,
    };
  }

  const appHealth = { ...base.appHealth };
  const appInsights = { ...base.appInsights };
  const allApps = [...cfg.apps, ...(base.discoveredApps || [])];
  for (const app of allApps) {
    if (!app.containerName) continue;
    const override = overrides[demoContainerKey(app.serverId, app.containerName)];
    if (!override || override.state !== 'exited') continue;
    appHealth[app.id] = {
      ...(appHealth[app.id] || { appId: app.id, checkedAt: base.timestamp }),
      state: 'offline',
      reachable: false,
      statusCode: undefined,
      latencyMs: undefined,
      reason: 'Container stopped (demo)',
      checkedAt: base.timestamp,
    };
    if (appInsights[app.id]) {
      appInsights[app.id] = {
        ...appInsights[app.id],
        status: 'offline',
        summary: 'Container stopped (simulated)',
        metrics: [],
        updatedAt: base.timestamp,
      };
    }
  }

  return { ...base, containers, hosts, appHealth, appInsights };
}
