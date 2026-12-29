import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OverviewPayload, TailmeshSnapshot } from '../shared/types.js';
import { isNotificationTargetMuted, mapNotificationKeyToRuleKey } from '../shared/notifications.js';
import {
  buildNotificationDryRun,
  checkNotificationEscalations,
  dispatchNotification,
  retryNotificationDelivery,
} from '../server/notifications/dispatch.js';
import { isInQuietHours, isValidTimeZone } from '../server/notifications/security.js';
import {
  addNotificationChannel,
  addTargetMute,
  buildNotificationsSnapshot,
  loadNotificationState,
  removeTargetMute,
  updateNotificationSettings,
} from '../server/notifications/store.js';
import { collectAlertCandidates } from '../server/ntfyAlerts.js';
import { loadUiPreferences, saveUiPreferences } from '../server/routes/preferences.js';

describe('Notification Engine v2 backend & Preferences sync', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'porchlight-ntf-v2-'));
    vi.stubEnv('HOMELAB_NOTIFICATIONS_FILE', path.join(tmpDir, 'notifications.json'));
    vi.stubEnv('HOMELAB_NOTIFICATIONS_SECRETS', path.join(tmpDir, 'notifications.secrets.json'));
    vi.stubEnv('HOMELAB_PREFERENCES_FILE', path.join(tmpDir, 'ui-prefs.json'));
    vi.stubEnv('READ_ONLY', 'false');
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('validates IANA timezones and honors quietHours timezone + daysMode', () => {
    expect(isValidTimeZone('Asia/Kolkata')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus_Mons')).toBe(false);

    // 2025-01-06 is Monday. 18:00 UTC = 23:30 IST (Asia/Kolkata)
    const monNightIst = new Date('2025-01-06T18:00:00Z');
    expect(
      isInQuietHours(
        { enabled: true, startHour: 22, endHour: 7, allowCritical: true, timezone: 'Asia/Kolkata', daysMode: 'weekdays' },
        monNightIst,
      ),
    ).toBe(true);
    expect(
      isInQuietHours(
        { enabled: true, startHour: 22, endHour: 7, allowCritical: true, timezone: 'UTC', daysMode: 'weekdays' },
        monNightIst,
      ),
    ).toBe(false);
    expect(
      isInQuietHours(
        { enabled: true, startHour: 22, endHour: 7, allowCritical: true, timezone: 'Asia/Kolkata', daysMode: 'weekends' },
        monNightIst,
      ),
    ).toBe(false);
  });

  it('routes alerts via per-rule channelIds, honors target mutes, retries failures, and escalates unacked criticals', async () => {
    const postSpy = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 502 })
      .mockResolvedValueOnce({ ok: true, status: 200 })
      .mockResolvedValueOnce({ ok: true, status: 200 });

    const chA = addNotificationChannel({
      name: 'Ntfy Primary',
      kind: 'ntfy',
      endpoint: 'http://127.0.0.1:9',
      topic: 'alerts-a',
      minSeverity: 'info',
    });
    const chB = addNotificationChannel({
      name: 'Slack Hook',
      kind: 'webhook',
      endpoint: 'https://hooks.slack.com/services/T000/B000/XXXX',
      minSeverity: 'info',
    });

    updateNotificationSettings({
      rules: {
        ruleChannels: { hostOffline: [chA.id] },
        escalation: { enabled: true, afterMinutes: 15, channelIds: [chB.id] },
      },
    });

    expect(mapNotificationKeyToRuleKey('host-offline:nas')).toBe('hostOffline');
    expect(mapNotificationKeyToRuleKey('pf-drift:tailmesh')).toBe('packetFilterDrift');

    // Target mute suppresses nas alerts
    addTargetMute({ target: 'nas', durationMinutes: 60, reason: 'upgrade' });
    expect(isNotificationTargetMuted(loadNotificationState().targetMutes, 'host-offline:nas')?.reason).toBe('upgrade');
    const muted = await dispatchNotification(
      {
        key: 'host-offline:nas',
        title: 'Host offline: nas',
        message: 'down',
        severity: 'critical',
      },
      { postFn: postSpy },
    );
    expect(muted).toBeNull();
    expect(postSpy).not.toHaveBeenCalled();

    removeTargetMute('nas');

    // Dispatch fails once on chA (502); chB is excluded by ruleChannels
    const t0 = new Date('2025-01-06T12:00:00Z');
    const entry = await dispatchNotification(
      { key: 'host-offline:edge', title: 'Host offline: edge', message: 'down', severity: 'critical' },
      { now: t0, postFn: postSpy },
    );
    expect(entry?.deliveries).toHaveLength(1);
    expect(entry?.deliveries[0].ok).toBe(false);
    expect(buildNotificationsSnapshot().channels.find((c) => c.id === chA.id)?.failedCount).toBe(1);

    // Retry succeeds and updates delivery in place
    const retried = await retryNotificationDelivery(entry!.id, undefined, undefined, postSpy);
    expect(retried?.retried[0].ok).toBe(true);
    expect(retried?.entry.deliveries[0].ok).toBe(true);
    expect(buildNotificationsSnapshot().channels.find((c) => c.id === chA.id)?.sentCount).toBe(1);

    // Escalation sends Slack-compatible payload to chB after 16 minutes unacked
    const escalated = await checkNotificationEscalations(new Date(t0.getTime() + 16 * 60_000), undefined, postSpy);
    expect(escalated).toBe(1);
    expect(postSpy).toHaveBeenCalledTimes(3);
    const slackCall = postSpy.mock.calls[2][0];
    expect(slackCall.url).toBe('https://hooks.slack.com/services/T000/B000/XXXX');
    expect(JSON.parse(String(slackCall.body))).toMatchObject({
      text: expect.stringContaining('[ESCALATED]'),
    });

    // Dry run reports exact routing without sending
    const dry = buildNotificationDryRun([
      { key: 'host-offline:edge', ruleKey: 'hostOffline', title: 'Host offline: edge', severity: 'critical' },
    ]);
    expect(dry.wouldFireCount).toBe(1);
    expect(dry.items[0].targetChannelNames).toEqual(['Ntfy Primary']);
  });

  it('collects new v2 alert triggers (disk%, temp, unhealthy container, PF drift, key expiry, jobs, audit)', () => {
    const overview: OverviewPayload = {
      mode: 'live',
      timestamp: new Date().toISOString(),
      hosts: {
        nas: {
          serverId: 'nas',
          online: true,
          source: 'live',
          lastUpdated: new Date().toISOString(),
          uptime: '10d',
          cpuPercent: 12,
          memoryUsedGb: 4,
          memoryTotalGb: 16,
          memoryPercent: 25,
          temperatureC: 84,
          disks: [
            { filesystem: '/dev/sda1', mountpoint: '/', usedGb: 90, totalGb: 100, usedPercent: 90, health: 'warning' },
          ],
          containersRunning: 1,
          containersTotal: 1,
        },
      },
      containers: [
        {
          id: 'c1',
          name: 'immich',
          serverId: 'nas',
          image: 'ghcr.io/immich:v1',
          imageUpdate: { status: 'update-available', currentTag: 'v1', latestTag: 'v2', source: 'wud', checkedAt: '' },
          state: 'running',
          status: 'unhealthy',
          health: 'unhealthy',
          ports: [],
          networks: [],
          mounts: [],
          cpuPercent: 1,
          memoryUsedMb: 128,
          memoryLimitMb: 512,
        },
      ],
      appHealth: {},
      appInsights: {},
      tailscalePeers: [
        {
          hostName: 'edge',
          dnsName: 'edge.ts.net',
          tailscaleIp: '100.64.0.9',
          os: 'linux',
          online: true,
          expiryDisabled: false,
          keyExpiry: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        },
      ],
    };
    const tailmesh = {
      reachabilityMatrix: {
        peerIds: ['a', 'b'],
        cells: [[{ srcPeerId: 'a', dstPeerId: 'b', access: 'scoped', ports: ['tcp:22'], ruleTypes: [], matchingRules: [], isolationChecks: [], drift: 'Drift detected' }]],
      },
    } as unknown as TailmeshSnapshot;

    const candidates = collectAlertCandidates(
      overview,
      { batteryLowPct: 40, diskHighPct: 85, tempHighC: 80, keyExpiryWarnDays: 14 },
      new Set(),
      {
        tailmesh,
        jobs: {
          jobs: [{ id: 'j1', serverId: 'nas', serverName: 'nas', name: 'backup', kind: 'cron', scope: 'user', schedule: '0 3 * * *', command: 'echo', target: 'backup', enabled: true, status: 'failed', isSystem: false, managedByUi: true }],
          serverErrors: {},
          collectedAt: '',
          source: 'live',
        },
        audit: {
          runId: 'r1',
          mode: 'live',
          startedAt: '',
          finishedAt: '',
          durationMs: 10,
          counts: { crit: 1, warn: 0, info: 0, pass: 0 },
          layers: [],
          nodeSummaries: [],
          findings: [{ id: 'f1', nodeId: 'nas', nodeLabel: 'nas', category: 'ssh', layer: 'cloud-edge', severity: 'crit', title: 'Password auth enabled', summary: '', checkedAt: '' }],
        } as unknown as import('../shared/types.js').AuditRunResult,
      },
    );

    const activeKeys = candidates.filter((c) => c.active).map((c) => c.key);
    expect(activeKeys).toEqual(
      expect.arrayContaining([
        'disk-high:nas:/',
        'temp-high:nas',
        'container-unhealthy:nas:immich',
        'container-updates:fleet',
        'ts-key-expiry:edge',
        'pf-drift:tailmesh',
        'job-failed:nas:backup',
        'audit-critical:fleet',
      ]),
    );
  });

  it('persists and merges non-secret UI preferences atomically', () => {
    expect(loadUiPreferences()).toEqual({});
    const saved = saveUiPreferences({
      widgets: [{ id: 'w1', kind: 'tailmesh-drift', size: 'md', hideOnMobile: true }],
      compactOverview: true,
      favoriteAppIds: ['immich'],
    });
    expect(saved.updatedAt).toBeTruthy();
    const merged = saveUiPreferences({ theme: 'white' });
    expect(merged.compactOverview).toBe(true);
    expect(merged.theme).toBe('white');
    expect(merged.widgets?.[0].kind).toBe('tailmesh-drift');
  });
});
