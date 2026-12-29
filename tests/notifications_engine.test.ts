import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomelabConfig } from '../shared/types.js';
import { createAppRuntime } from '../server/index.js';
import {
  addNotificationChannel,
  ackNotificationHistory,
  buildNotificationsSnapshot,
  clearNotificationHistory,
  deleteNotificationChannel,
  loadNotificationState,
  recordNotificationHistory,
  setNotificationSnooze,
  updateNotificationChannel,
  updateNotificationSettings,
} from '../server/notifications/store.js';
import { dispatchNotification, dispatchToChannel } from '../server/notifications/dispatch.js';

const BASE_CONFIG: HomelabConfig = {
  demoMode: false,
  brand: { name: 'Porchlight', subtitle: 'Test', defaultBackdrop: 'graphite', showMascots: false },
  integrations: {},
  servers: [
    {
      id: 'home',
      name: 'home',
      hostname: 'home',
      role: 'Core',
      mascot: 'home-kun',
      accent: 'sky',
      os: 'Ubuntu',
      arch: 'x86_64',
      tailscaleIp: '100.68.44.10',
      specs: { cores: 4, cpuModel: 'i5', memoryGb: 8 },
      docker: { mode: 'none' },
      metricsMode: 'local-linux',
    },
  ],
  apps: [],
  flows: [],
};

let tmpDir: string;
const savedEnv: Record<string, string | undefined> = {};
const ENV_KEYS = [
  'HOMELAB_NOTIFICATIONS_FILE',
  'HOMELAB_NOTIFICATIONS_SECRETS',
  'READ_ONLY',
  'ALLOW_INSECURE_NO_AUTH',
  'NTFY_URL',
  'NTFY_TOPIC',
  'NTFY_TOKEN',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_CHAT_ID',
  'DISCORD_WEBHOOK_URL',
  'GOTIFY_URL',
  'GOTIFY_TOKEN',
  'ALERT_WEBHOOK_URL',
  'ALERT_WEBHOOK_SECRET',
];

function clearNotifEnv() {
  for (const k of ENV_KEYS) delete process.env[k];
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'porchlight-notif-test-'));
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  clearNotifEnv();
  process.env.HOMELAB_NOTIFICATIONS_FILE = path.join(tmpDir, 'notifications.json');
  process.env.HOMELAB_NOTIFICATIONS_SECRETS = path.join(tmpDir, 'notifications.secrets.json');
  process.env.READ_ONLY = 'false';
  process.env.ALLOW_INSECURE_NO_AUTH = 'true';
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('notification store persistence and secret isolation', () => {
  it('stores secrets in a separate 0600 file and never exposes them in snapshots', () => {
    const ch = addNotificationChannel({
      name: 'My Telegram',
      kind: 'telegram',
      chatId: '-1001234567890',
      secret: '123456789:AAH_abcdefghijklmnopqrstuvwxyz12345',
    });

    const configFileRaw = fs.readFileSync(process.env.HOMELAB_NOTIFICATIONS_FILE!, 'utf8');
    const secretsFileRaw = fs.readFileSync(process.env.HOMELAB_NOTIFICATIONS_SECRETS!, 'utf8');
    expect(configFileRaw).not.toContain('AAH_abcdefghijklmnopqrstuvwxyz12345');
    expect(secretsFileRaw).toContain('AAH_abcdefghijklmnopqrstuvwxyz12345');

    const mode = fs.statSync(process.env.HOMELAB_NOTIFICATIONS_SECRETS!).mode & 0o777;
    expect(mode).toBe(0o600);

    const snap = buildNotificationsSnapshot();
    expect(snap.channels).toHaveLength(1);
    expect(snap.channels[0]).toMatchObject({
      id: ch.id,
      name: 'My Telegram',
      kind: 'telegram',
      chatId: '-1001234567890',
      hasSecret: true,
    });
    expect(JSON.stringify(snap)).not.toContain('AAH_abcdefghijklmnopqrstuvwxyz12345');

    // Update without secret keeps existing secret; empty string clears it
    updateNotificationChannel(ch.id, { name: 'Ops Telegram' });
    expect(buildNotificationsSnapshot().channels[0].hasSecret).toBe(true);
    updateNotificationChannel(ch.id, { secret: '' });
    expect(buildNotificationsSnapshot().channels[0].hasSecret).toBe(false);

    deleteNotificationChannel(ch.id);
    expect(buildNotificationsSnapshot().channels).toHaveLength(0);
  });

  it('seeds env-managed channels without persisting their tokens to disk', () => {
    process.env.NTFY_URL = 'http://127.0.0.1:8086';
    process.env.NTFY_TOPIC = 'ops';
    process.env.NTFY_TOKEN = 'tk_env_secret_value';
    process.env.TELEGRAM_BOT_TOKEN = '999999:AAH_envTelegramSecretTokenValue12345';
    process.env.TELEGRAM_CHAT_ID = '424242';

    const snap = buildNotificationsSnapshot();
    expect(snap.envFallbackActive).toBe(true);
    expect(snap.channels.map((c) => c.kind).sort()).toEqual(['ntfy', 'telegram']);
    expect(snap.channels.every((c) => c.envManaged === true && c.hasSecret === true)).toBe(true);
    expect(JSON.stringify(snap)).not.toContain('tk_env_secret_value');
    expect(JSON.stringify(snap)).not.toContain('AAH_envTelegramSecretTokenValue12345');
  });

  it('caps history at 100 entries, tracks unread count, acknowledges, clears, and snoozes', () => {
    for (let i = 0; i < 105; i++) {
      recordNotificationHistory({
        key: `k-${i}`,
        title: `Alert ${i}`,
        message: `msg ${i}`,
        severity: i % 5 === 0 ? 'recovery' : 'warning',
        deliveries: [],
      });
    }
    let snap = buildNotificationsSnapshot();
    expect(snap.history).toHaveLength(100);
    expect(snap.history[0].title).toBe('Alert 104');
    // Recovery entries do not inflate unread badge
    const expectedUnread = snap.history.filter((e) => !e.acknowledged && e.severity !== 'recovery').length;
    expect(snap.unreadCount).toBe(expectedUnread);

    ackNotificationHistory(snap.history[0].id);
    expect(buildNotificationsSnapshot().unreadCount).toBe(expectedUnread - 1);

    ackNotificationHistory();
    expect(buildNotificationsSnapshot().unreadCount).toBe(0);

    const base = new Date(Date.now() + 3600_000);
    setNotificationSnooze(60, base);
    expect(buildNotificationsSnapshot().mutedUntil).toBe(new Date(base.getTime() + 60 * 60_000).toISOString());
    setNotificationSnooze(0);
    expect(buildNotificationsSnapshot().mutedUntil).toBeNull();

    clearNotificationHistory();
    snap = buildNotificationsSnapshot();
    expect(snap.history).toHaveLength(0);
    expect(snap.unreadCount).toBe(0);

    updateNotificationSettings({
      enabled: false,
      rules: { batteryLowPct: 25, quietHours: { enabled: true, startHour: 23, endHour: 6 } },
    });
    const state = loadNotificationState();
    expect(state.enabled).toBe(false);
    expect(state.rules.batteryLowPct).toBe(25);
    expect(state.rules.quietHours).toEqual({
      enabled: true,
      startHour: 23,
      endHour: 6,
      allowCritical: true,
      daysMode: 'all',
    });
  });
});

describe('multi-channel notification dispatch', () => {
  it('delivers signed JSON webhooks and ntfy headers to a real local server with redirect: manual', async () => {
    const received: Array<{ url: string; headers: http.IncomingHttpHeaders; body: string }> = [];
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        received.push({ url: req.url || '', headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const ntfyCh = addNotificationChannel({
        name: 'Local ntfy',
        kind: 'ntfy',
        endpoint: `http://127.0.0.1:${port}`,
        topic: 'homelab',
        secret: 'ntfy-bearer-tok',
      });
      const hookCh = addNotificationChannel({
        name: 'Signed Hook',
        kind: 'webhook',
        endpoint: `http://127.0.0.1:${port}/hook`,
        secret: 'hmac-secret-key',
      });
      const gotifyCh = addNotificationChannel({
        name: 'Local Gotify',
        kind: 'gotify',
        endpoint: `http://127.0.0.1:${port}`,
        secret: 'gotify-app-key',
      });

      const entry = await dispatchNotification({
        key: 'host-offline:home',
        title: 'Host offline: home\r\nInjected: nope',
        message: 'home stopped responding',
        severity: 'critical',
        tags: 'rotating_light',
      });

      expect(entry?.deliveries).toHaveLength(3);
      expect(entry?.deliveries.every((d) => d.ok)).toBe(true);

      const ntfyReq = received.find((r) => r.url === '/homelab');
      expect(ntfyReq?.headers.authorization).toBe('Bearer ntfy-bearer-tok');
      expect(ntfyReq?.headers.title).toBe('Host offline: home Injected: nope');
      expect(ntfyReq?.headers.priority).toBe('high');

      const hookReq = received.find((r) => r.url === '/hook');
      expect(hookReq?.headers['x-porchlight-signature-256']).toMatch(/^sha256=[0-9a-f]{64}$/);
      expect(hookReq?.headers['x-porchlight-timestamp']).toMatch(/^\d+$/);
      expect(JSON.parse(hookReq?.body || '{}')).toMatchObject({
        key: 'host-offline:home',
        severity: 'critical',
      });

      const gotifyReq = received.find((r) => r.url === '/message');
      expect(gotifyReq?.headers['x-gotify-key']).toBe('gotify-app-key');
      expect(JSON.parse(gotifyReq?.body || '{}')).toMatchObject({ priority: 8 });

      expect(buildNotificationsSnapshot().channels.find((c) => c.id === ntfyCh.id)?.id).toBe(ntfyCh.id);
      expect(hookCh.kind).toBe('webhook');
      expect(gotifyCh.kind).toBe('gotify');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('redacts Telegram bot token on HTTP failure and suppresses non-critical alerts during quiet hours or snooze', async () => {
    const botToken = '123456789:AAH_superSecretTelegramTokenValue12345';
    const postSpy = vi.fn().mockResolvedValue({ ok: false, status: 401 });
    const tg = addNotificationChannel({
      name: 'TG',
      kind: 'telegram',
      chatId: '12345',
      secret: botToken,
    });

    const result = await dispatchToChannel(
      tg,
      {
        key: 'test',
        title: 'Test',
        message: 'Hello',
        severity: 'info',
      },
      { postFn: postSpy },
    );
    expect(result.ok).toBe(false);
    expect(result.status).toBe(401);
    expect(result.error).not.toContain(botToken);

    // Snooze suppresses dispatch completely
    setNotificationSnooze(30);
    const snoozed = await dispatchNotification(
      {
        key: 'app-down:jf',
        title: 'Down',
        message: 'Down',
        severity: 'warning',
      },
      { postFn: postSpy },
    );
    expect(snoozed).toBeNull();
    setNotificationSnooze(0);

    // Quiet hours suppresses warning when allowCritical is true, allows critical
    updateNotificationSettings({
      rules: { quietHours: { enabled: true, startHour: 0, endHour: 23, allowCritical: true } },
    });
    postSpy.mockReset();
    postSpy.mockResolvedValue({ ok: true, status: 200 });
    const warnSkipped = await dispatchNotification(
      { key: 'w', title: 'Warn', message: 'Warn', severity: 'warning' },
      { now: new Date('2026-12-29T12:00:00Z'), postFn: postSpy },
    );
    expect(warnSkipped).toBeNull();
    expect(postSpy).not.toHaveBeenCalled();

    const critSent = await dispatchNotification(
      { key: 'c', title: 'Crit', message: 'Crit', severity: 'critical' },
      { now: new Date('2026-12-29T12:00:00Z'), postFn: postSpy },
    );
    expect(critSent?.deliveries).toHaveLength(1);
    expect(postSpy).toHaveBeenCalledTimes(1);
  });
});

describe('notifications HTTP routes security and contracts', () => {
  async function startTestServer(demoMode = false, readOnly = false) {
    process.env.READ_ONLY = readOnly ? 'true' : 'false';
    const { app } = createAppRuntime({
      config: { ...BASE_CONFIG, demoMode },
      configPath: 'memory',
      usingExampleFallback: false,
    });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    return {
      baseUrl: `http://127.0.0.1:${port}`,
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  }

  it('enforces READ_ONLY=true on all mutating endpoints while allowing GET', async () => {
    const srv = await startTestServer(false, true);
    try {
      const getRes = await fetch(`${srv.baseUrl}/api/notifications`);
      expect(getRes.status).toBe(200);
      expect((await getRes.json()).readOnly).toBe(true);

      for (const [method, url] of [
        ['PUT', '/api/notifications/settings'],
        ['POST', '/api/notifications/snooze'],
        ['POST', '/api/notifications/channels'],
        ['POST', '/api/notifications/test'],
        ['POST', '/api/notifications/history/ack'],
        ['DELETE', '/api/notifications/history'],
      ]) {
        const res = await fetch(`${srv.baseUrl}${url}`, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: method === 'DELETE' ? undefined : '{}',
        });
        expect(res.status, `${method} ${url}`).toBe(403);
      }
    } finally {
      await srv.close();
    }
  });

  it('validates SSRF/URLs, masks secrets, supports full CRUD, and isolates demo mode', async () => {
    const srv = await startTestServer(false, false);
    try {
      const badRes = await fetch(`${srv.baseUrl}/api/notifications/channels`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'IMDS',
          kind: 'webhook',
          endpoint: 'http://169.254.169.254/latest/meta-data/',
        }),
      });
      expect(badRes.status).toBe(400);

      const createRes = await fetch(`${srv.baseUrl}/api/notifications/channels`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Ops Discord',
          kind: 'discord',
          secret: 'https://discord.com/api/webhooks/123456789/super_secret_discord_token',
        }),
      });
      expect(createRes.status).toBe(201);
      const created = await createRes.json();
      expect(JSON.stringify(created)).not.toContain('super_secret_discord_token');
      expect(created.channel.hasSecret).toBe(true);
      expect(created.channel.endpoint).toBeUndefined();

      const delRes = await fetch(`${srv.baseUrl}/api/notifications/channels/${created.channel.id}`, {
        method: 'DELETE',
      });
      expect(delRes.status).toBe(200);
    } finally {
      await srv.close();
    }

    const demoSrv = await startTestServer(true, false);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const snapRes = await globalThis.fetch(`${demoSrv.baseUrl}/api/notifications`);
      expect(snapRes.status).toBe(200);
      const snap = await snapRes.json();
      expect(snap.channels.length).toBeGreaterThanOrEqual(2);
      expect(snap.history.length).toBeGreaterThanOrEqual(1);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(`${demoSrv.baseUrl}/api/notifications`);
    } finally {
      await demoSrv.close();
    }
  });
});
