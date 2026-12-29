import type { Express, Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { OverviewPayload } from '../../shared/types.js';
import { isReadOnlyMode } from '../auth.js';
import { collectAlertCandidates } from '../ntfyAlerts.js';
import { buildDemoNotificationsSnapshot } from '../notifications/demo.js';
import {
  buildNotificationDryRun,
  dispatchNotification,
  dispatchToChannel,
  retryNotificationDelivery,
} from '../notifications/dispatch.js';
import {
  isValidTimeZone,
  NTFY_TOPIC_RE,
  stripSurroundingSlashes,
  validateNotificationEndpointUrl,
  validateTelegramConfig,
} from '../notifications/security.js';
import {
  ackNotificationHistory,
  addNotificationChannel,
  addTargetMute,
  buildNotificationsSnapshot,
  clearNotificationHistory,
  deleteNotificationChannel,
  getChannelSecret,
  getResolvedChannels,
  loadNotificationState,
  recordChannelTestResult,
  removeTargetMute,
  setNotificationSnooze,
  updateNotificationChannel,
  updateNotificationSettings,
} from '../notifications/store.js';

const ChannelKindSchema = z.enum(['ntfy', 'telegram', 'discord', 'gotify', 'webhook']);
const MinSeveritySchema = z.enum(['info', 'warning', 'critical']);
const ChannelIdSchema = z.string().trim().regex(/^(?:ch-[a-f0-9]{12}|env-[a-z]+)$/);
const HeaderNameSchema = z.string().trim().regex(/^[A-Za-z0-9-]{1,64}$/, 'Invalid HTTP header name');

const CreateChannelSchema = z.object({
  name: z.string().trim().min(1).max(60),
  kind: ChannelKindSchema,
  enabled: z.boolean().optional(),
  minSeverity: MinSeveritySchema.optional(),
  sendRecovery: z.boolean().optional(),
  endpoint: z.string().trim().max(512).optional(),
  topic: z.string().trim().max(120).optional(),
  chatId: z.string().trim().max(64).optional(),
  webhookHeader: HeaderNameSchema.optional(),
  secret: z.string().trim().max(1024).optional(),
});

const UpdateChannelSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  enabled: z.boolean().optional(),
  minSeverity: MinSeveritySchema.optional(),
  sendRecovery: z.boolean().optional(),
  endpoint: z.string().trim().max(512).optional(),
  topic: z.string().trim().max(120).optional(),
  chatId: z.string().trim().max(64).optional(),
  webhookHeader: z.union([HeaderNameSchema, z.literal('')]).optional(),
  secret: z.string().trim().max(1024).optional(),
});

const RuleChannelsSchema = z.record(z.string(), z.array(z.string().trim().max(40)).max(25)).optional();

const UpdateSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  rules: z
    .object({
      hostOffline: z.boolean().optional(),
      diskSmartFailure: z.boolean().optional(),
      diskBadSectors: z.boolean().optional(),
      diskHighUsage: z.boolean().optional(),
      diskHighPct: z.number().int().min(50).max(99).optional(),
      highTemp: z.boolean().optional(),
      tempHighC: z.number().int().min(45).max(110).optional(),
      lowBattery: z.boolean().optional(),
      batteryLowPct: z.number().int().min(5).max(90).optional(),
      appDown: z.boolean().optional(),
      frigateDegraded: z.boolean().optional(),
      containerUnhealthy: z.boolean().optional(),
      containerUpdatesDigest: z.boolean().optional(),
      packetFilterDrift: z.boolean().optional(),
      tailscaleKeyExpiry: z.boolean().optional(),
      keyExpiryWarnDays: z.number().int().min(1).max(90).optional(),
      failedJobs: z.boolean().optional(),
      auditCritical: z.boolean().optional(),
      cooldownMs: z.number().int().min(10_000).max(24 * 60 * 60 * 1000).optional(),
      debouncePolls: z.number().int().min(1).max(5).optional(),
      quietHours: z
        .object({
          enabled: z.boolean().optional(),
          startHour: z.number().int().min(0).max(23).optional(),
          endHour: z.number().int().min(0).max(23).optional(),
          allowCritical: z.boolean().optional(),
          timezone: z.string().trim().max(64).refine((tz) => !tz || isValidTimeZone(tz), 'Invalid IANA timezone').optional(),
          daysMode: z.enum(['all', 'weekdays', 'weekends']).optional(),
        })
        .optional(),
      ruleChannels: RuleChannelsSchema,
      escalation: z
        .object({
          enabled: z.boolean().optional(),
          afterMinutes: z.number().int().min(5).max(240).optional(),
          channelIds: z.array(z.string().trim().max(40)).max(25).optional(),
        })
        .optional(),
      digest: z
        .object({
          enabled: z.boolean().optional(),
          frequency: z.enum(['daily', 'weekly']).optional(),
          hour: z.number().int().min(0).max(23).optional(),
          channelIds: z.array(z.string().trim().max(40)).max(25).optional(),
        })
        .optional(),
    })
    .optional(),
});

const SnoozeSchema = z.object({
  durationMinutes: z.number().int().min(0).max(1440),
});

const TargetMuteSchema = z.object({
  target: z.string().trim().min(1).max(120),
  label: z.string().trim().max(80).optional(),
  durationMinutes: z.number().int().min(1).max(7 * 24 * 60),
  reason: z.string().trim().max(160).optional(),
});

const AckSchema = z.object({
  id: z.string().trim().max(64).optional(),
});

const RetrySchema = z.object({
  channelId: z.string().trim().max(40).optional(),
});

const RuleKeySchema = z.enum([
  'hostOffline',
  'diskSmartFailure',
  'diskBadSectors',
  'diskHighUsage',
  'highTemp',
  'lowBattery',
  'appDown',
  'frigateDegraded',
  'containerUnhealthy',
  'containerUpdatesDigest',
  'packetFilterDrift',
  'tailscaleKeyExpiry',
  'failedJobs',
  'auditCritical',
]);

const TestAlertSchema = z.object({
  ruleKey: RuleKeySchema.optional(),
  severity: z.enum(['info', 'warning', 'critical', 'recovery']).optional(),
  title: z.string().trim().min(1).max(120).optional(),
  message: z.string().trim().min(1).max(500).optional(),
  channelId: ChannelIdSchema.optional(),
});

async function validateChannelInput(
  kind: z.infer<typeof ChannelKindSchema>,
  fields: { endpoint?: string; topic?: string; chatId?: string; secret?: string },
  existingSecret?: string,
): Promise<string | null> {
  const effectiveSecret = fields.secret !== undefined ? fields.secret : existingSecret;

  if (kind === 'ntfy') {
    const check = await validateNotificationEndpointUrl(fields.endpoint ?? '', 'ntfy');
    if (!check.ok) return check.error;
    const topic = stripSurroundingSlashes((fields.topic ?? '').trim());
    if (!NTFY_TOPIC_RE.test(topic)) {
      return 'ntfy topic must match [A-Za-z0-9._-]';
    }
    return null;
  }

  if (kind === 'telegram') {
    const check = validateTelegramConfig(effectiveSecret ?? '', fields.chatId ?? '');
    return check.ok ? null : check.error;
  }

  if (kind === 'discord') {
    const check = await validateNotificationEndpointUrl(effectiveSecret ?? '', 'discord');
    return check.ok ? null : check.error;
  }

  if (kind === 'gotify') {
    const check = await validateNotificationEndpointUrl(fields.endpoint ?? '', 'gotify');
    if (!check.ok) return check.error;
    if (!effectiveSecret?.trim()) return 'Gotify app token is required';
    return null;
  }

  const check = await validateNotificationEndpointUrl(fields.endpoint ?? '', 'webhook');
  return check.ok ? null : check.error;
}

export function registerNotificationRoutes(
  app: Express,
  isReqDemo: (req: Request) => boolean,
  options?: {
    getOverview?: () => Promise<OverviewPayload>;
    configuredAppIds?: ReadonlySet<string>;
  },
): void {
  const testLimiter = rateLimit({
    windowMs: 60_000,
    limit: 12,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    validate: { trustProxy: false, xForwardedForHeader: false },
  });

  app.get('/api/notifications', (req, res) => {
    if (isReqDemo(req)) {
      const snap = buildDemoNotificationsSnapshot();
      res.json({ ...snap, readOnly: isReadOnlyMode() });
      return;
    }
    res.json(buildNotificationsSnapshot());
  });

  app.get('/api/notifications/dry-run', async (req, res) => {
    if (isReqDemo(req)) {
      res.json({
        evaluatedAt: new Date().toISOString(),
        inQuietHours: false,
        globallyMuted: false,
        wouldFireCount: 1,
        items: [
          {
            key: 'app-down:radarr',
            ruleKey: 'appDown',
            title: 'Service unreachable: radarr',
            severity: 'warning',
            targetChannelNames: ['Home ntfy', 'Ops Telegram'],
          },
          {
            key: 'disk-high:home-node:/',
            ruleKey: 'diskHighUsage',
            title: 'High disk usage: home-node / (87%)',
            severity: 'warning',
            targetChannelNames: [],
            suppressedReason: 'Demo preview (no live alert)',
          },
        ],
      });
      return;
    }
    try {
      const ov = options?.getOverview ? await options.getOverview() : null;
      const state = loadNotificationState();
      const candidates = ov
        ? collectAlertCandidates(
            ov,
            {
              batteryLowPct: state.rules.batteryLowPct,
              diskHighPct: state.rules.diskHighPct,
              tempHighC: state.rules.tempHighC,
              keyExpiryWarnDays: state.rules.keyExpiryWarnDays,
            },
            options?.configuredAppIds ?? new Set<string>(),
          )
            .filter((r) => r.active)
            .map((r) => ({
              key: r.key,
              ruleKey: r.ruleKey,
              title: r.alert.title,
              severity: (r.alert.priority === 'high' ? 'critical' : r.alert.priority === 'low' ? 'info' : 'warning') as
                | 'critical'
                | 'warning'
                | 'info',
            }))
        : [];
      res.json(buildNotificationDryRun(candidates));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.put('/api/notifications/settings', (req, res) => {
    if (isReadOnlyMode()) {
      res.status(403).json({ error: 'Notification changes disabled in READ_ONLY mode' });
      return;
    }
    const parsed = UpdateSettingsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid notification settings' });
      return;
    }
    if (isReqDemo(req)) {
      res.json(buildDemoNotificationsSnapshot());
      return;
    }
    updateNotificationSettings(parsed.data as Parameters<typeof updateNotificationSettings>[0]);
    res.json(buildNotificationsSnapshot());
  });

  app.post('/api/notifications/snooze', (req, res) => {
    if (isReadOnlyMode()) {
      res.status(403).json({ error: 'Notification changes disabled in READ_ONLY mode' });
      return;
    }
    const parsed = SnoozeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'durationMinutes integer (0..1440) required' });
      return;
    }
    if (isReqDemo(req)) {
      const snap = buildDemoNotificationsSnapshot();
      snap.mutedUntil = parsed.data.durationMinutes > 0
        ? new Date(Date.now() + parsed.data.durationMinutes * 60_000).toISOString()
        : null;
      res.json(snap);
      return;
    }
    setNotificationSnooze(parsed.data.durationMinutes);
    res.json(buildNotificationsSnapshot());
  });

  app.post('/api/notifications/mutes', (req, res) => {
    if (isReadOnlyMode()) {
      res.status(403).json({ error: 'Notification changes disabled in READ_ONLY mode' });
      return;
    }
    const parsed = TargetMuteSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid maintenance mute' });
      return;
    }
    if (isReqDemo(req)) {
      const snap = buildDemoNotificationsSnapshot();
      snap.targetMutes = [
        {
          target: parsed.data.target,
          label: parsed.data.label,
          mutedUntil: new Date(Date.now() + parsed.data.durationMinutes * 60_000).toISOString(),
          reason: parsed.data.reason,
        },
      ];
      res.json(snap);
      return;
    }
    addTargetMute(parsed.data);
    res.json(buildNotificationsSnapshot());
  });

  app.delete('/api/notifications/mutes/:target', (req, res) => {
    if (isReadOnlyMode()) {
      res.status(403).json({ error: 'Notification changes disabled in READ_ONLY mode' });
      return;
    }
    const target = String(req.params.target || '').trim();
    if (!target || target.length > 120) {
      res.status(400).json({ error: 'Invalid mute target' });
      return;
    }
    if (isReqDemo(req)) {
      res.json(buildDemoNotificationsSnapshot());
      return;
    }
    removeTargetMute(target);
    res.json(buildNotificationsSnapshot());
  });

  app.post('/api/notifications/channels', async (req, res) => {
    if (isReadOnlyMode()) {
      res.status(403).json({ error: 'Notification changes disabled in READ_ONLY mode' });
      return;
    }
    const parsed = CreateChannelSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid channel payload' });
      return;
    }
    const validationErr = await validateChannelInput(parsed.data.kind, parsed.data);
    if (validationErr) {
      res.status(400).json({ error: validationErr });
      return;
    }
    if (isReqDemo(req)) {
      res.status(201).json({ snapshot: buildDemoNotificationsSnapshot(), demoMode: true });
      return;
    }
    try {
      const created = addNotificationChannel(parsed.data);
      const snapshot = buildNotificationsSnapshot();
      const channel = snapshot.channels.find((c) => c.id === created.id);
      res.status(201).json({ channel, snapshot });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch('/api/notifications/channels/:id', async (req, res) => {
    if (isReadOnlyMode()) {
      res.status(403).json({ error: 'Notification changes disabled in READ_ONLY mode' });
      return;
    }
    const parsedId = ChannelIdSchema.safeParse(req.params.id);
    if (!parsedId.success) {
      res.status(400).json({ error: 'Invalid channel id' });
      return;
    }
    const parsed = UpdateChannelSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid channel update' });
      return;
    }
    if (isReqDemo(req)) {
      res.json({ snapshot: buildDemoNotificationsSnapshot(), demoMode: true });
      return;
    }
    const { channels } = getResolvedChannels();
    const existing = channels.find((c) => c.id === parsedId.data);
    if (!existing) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }
    if (existing.envManaged) {
      res.status(400).json({ error: 'Environment-managed channels must be updated via .env' });
      return;
    }

    const validationErr = await validateChannelInput(
      existing.kind,
      {
        endpoint: parsed.data.endpoint ?? existing.endpoint,
        topic: parsed.data.topic ?? existing.topic,
        chatId: parsed.data.chatId ?? existing.chatId,
        secret: parsed.data.secret,
      },
      getChannelSecret(existing.id),
    );
    if (validationErr) {
      res.status(400).json({ error: validationErr });
      return;
    }

    try {
      updateNotificationChannel(parsedId.data, parsed.data);
      res.json({ snapshot: buildNotificationsSnapshot() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete('/api/notifications/channels/:id', (req, res) => {
    if (isReadOnlyMode()) {
      res.status(403).json({ error: 'Notification changes disabled in READ_ONLY mode' });
      return;
    }
    const parsedId = ChannelIdSchema.safeParse(req.params.id);
    if (!parsedId.success) {
      res.status(400).json({ error: 'Invalid channel id' });
      return;
    }
    if (isReqDemo(req)) {
      res.json({ ok: true, snapshot: buildDemoNotificationsSnapshot(), demoMode: true });
      return;
    }
    try {
      const deleted = deleteNotificationChannel(parsedId.data);
      if (!deleted) {
        res.status(404).json({ error: 'Channel not found' });
        return;
      }
      res.json({ ok: true, snapshot: buildNotificationsSnapshot() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/notifications/channels/:id/test', testLimiter, async (req, res) => {
    if (isReadOnlyMode()) {
      res.status(403).json({ error: 'Notification test sends disabled in READ_ONLY mode' });
      return;
    }
    const parsedId = ChannelIdSchema.safeParse(req.params.id);
    if (!parsedId.success) {
      res.status(400).json({ error: 'Invalid channel id' });
      return;
    }
    if (isReqDemo(req)) {
      res.json({
        ok: true,
        delivery: {
          channelId: parsedId.data,
          channelName: 'Demo Channel',
          kind: 'ntfy',
          ok: true,
          status: 200,
          latencyMs: 42,
        },
        demoMode: true,
      });
      return;
    }
    const { channels } = getResolvedChannels();
    const channel = channels.find((c) => c.id === parsedId.data);
    if (!channel) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }
    const delivery = await dispatchToChannel(channel, {
      key: 'test',
      title: 'Porchlight test notification',
      message: `Test delivery to "${channel.name}" succeeded at ${new Date().toISOString()}.`,
      severity: 'info',
      tags: 'bell,white_check_mark',
    });
    recordChannelTestResult(channel.id, { ok: delivery.ok, error: delivery.error, latencyMs: delivery.latencyMs });
    res.json({ ok: delivery.ok, delivery, snapshot: buildNotificationsSnapshot() });
  });

  app.post('/api/notifications/test', testLimiter, async (req, res) => {
    if (isReadOnlyMode()) {
      res.status(403).json({ error: 'Notification test sends disabled in READ_ONLY mode' });
      return;
    }
    const parsed = TestAlertSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid test notification payload' });
      return;
    }
    if (isReqDemo(req)) {
      res.json({ ok: true, demoMode: true, snapshot: buildDemoNotificationsSnapshot() });
      return;
    }
    const { ruleKey, severity, title, message, channelId } = parsed.data;
    const eventTitle = title || (ruleKey ? `Porchlight test: ${ruleKey}` : 'Porchlight test alert');
    const eventMessage =
      message ||
      `Test alert${ruleKey ? ` simulating rule "${ruleKey}"` : ''} sent at ${new Date().toISOString()}.`;
    const eventSeverity = severity ?? 'info';

    if (channelId) {
      const { channels } = getResolvedChannels();
      const channel = channels.find((c) => c.id === channelId);
      if (!channel) {
        res.status(404).json({ error: 'Channel not found' });
        return;
      }
      const delivery = await dispatchToChannel(channel, {
        key: ruleKey ? `test:${ruleKey}` : 'test',
        ruleKey,
        title: eventTitle,
        message: eventMessage,
        severity: eventSeverity,
        tags: 'bell,white_check_mark',
      });
      recordChannelTestResult(channel.id, { ok: delivery.ok, error: delivery.error, latencyMs: delivery.latencyMs });
      res.json({
        ok: delivery.ok,
        delivery,
        snapshot: buildNotificationsSnapshot(),
      });
      return;
    }

    const entry = await dispatchNotification(
      {
        key: ruleKey ? `test:${ruleKey}` : 'test',
        ruleKey,
        title: eventTitle,
        message: eventMessage,
        severity: eventSeverity,
        tags: 'bell,white_check_mark',
      },
      { force: true },
    );
    res.json({
      ok: entry ? entry.deliveries.every((d) => d.ok) : false,
      entry,
      snapshot: buildNotificationsSnapshot(),
    });
  });

  app.post('/api/notifications/history/:id/retry', testLimiter, async (req, res) => {
    if (isReadOnlyMode()) {
      res.status(403).json({ error: 'Notification retry disabled in READ_ONLY mode' });
      return;
    }
    const id = String(req.params.id || '').trim();
    if (!id || !/^ntf-[a-f0-9]{12}$/.test(id)) {
      res.status(400).json({ error: 'Invalid history entry id' });
      return;
    }
    const parsed = RetrySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid retry request' });
      return;
    }
    if (isReqDemo(req)) {
      res.json({ ok: true, demoMode: true, snapshot: buildDemoNotificationsSnapshot() });
      return;
    }
    const result = await retryNotificationDelivery(id, parsed.data.channelId);
    if (!result) {
      res.status(404).json({ error: 'History entry not found' });
      return;
    }
    res.json({
      ok: result.retried.every((d) => d.ok),
      entry: result.entry,
      snapshot: buildNotificationsSnapshot(),
    });
  });

  app.post('/api/notifications/history/ack', (req, res) => {
    if (isReadOnlyMode()) {
      res.status(403).json({ error: 'Notification changes disabled in READ_ONLY mode' });
      return;
    }
    const parsed = AckSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid acknowledge request' });
      return;
    }
    if (isReqDemo(req)) {
      const snap = buildDemoNotificationsSnapshot();
      snap.history = snap.history.map((h) =>
        !parsed.data.id || h.id === parsed.data.id ? { ...h, acknowledged: true } : h,
      );
      snap.unreadCount = snap.history.filter((h) => !h.acknowledged && h.severity !== 'recovery').length;
      res.json({ snapshot: snap });
      return;
    }
    ackNotificationHistory(parsed.data.id);
    res.json({ snapshot: buildNotificationsSnapshot() });
  });

  app.delete('/api/notifications/history', (req, res) => {
    if (isReadOnlyMode()) {
      res.status(403).json({ error: 'Notification changes disabled in READ_ONLY mode' });
      return;
    }
    if (isReqDemo(req)) {
      const snap = buildDemoNotificationsSnapshot();
      snap.history = [];
      snap.unreadCount = 0;
      res.json({ snapshot: snap });
      return;
    }
    clearNotificationHistory();
    res.json({ snapshot: buildNotificationsSnapshot() });
  });
}
