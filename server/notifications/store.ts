import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_NOTIFICATION_RULES,
  type CreateNotificationChannelRequest,
  type NotificationAlertSource,
  type NotificationChannelKind,
  type NotificationDeliveryResult,
  type NotificationHistoryEntry,
  type NotificationMinSeverity,
  type NotificationRuleKey,
  type NotificationRulesConfig,
  type NotificationSeverity,
  type NotificationsSnapshot,
  type NotificationTargetMute,
  type SanitizedNotificationChannel,
  type UpdateNotificationChannelRequest,
  type UpdateNotificationSettingsRequest,
} from '../../shared/notifications.js';
import { isReadOnlyMode } from '../auth.js';
import { writeFileAtomicSync } from '../atomicWrite.js';
import { isValidTimeZone, stripSurroundingSlashes, stripTrailingSlashes } from './security.js';

const MAX_HISTORY_ENTRIES = 100;
const MAX_CHANNELS = 25;
const MAX_TARGET_MUTES = 50;

export interface NotificationStreamEvent {
  type: 'alert' | 'updated';
  unreadCount: number;
  entry?: NotificationHistoryEntry;
}

type NotificationListener = (event: NotificationStreamEvent) => void;
const notificationListeners = new Set<NotificationListener>();

export function subscribeNotificationEvents(listener: NotificationListener): () => void {
  notificationListeners.add(listener);
  return () => {
    notificationListeners.delete(listener);
  };
}

export function emitNotificationEvent(event: NotificationStreamEvent): void {
  for (const listener of notificationListeners) {
    try {
      listener(event);
    } catch {
      // Never let a disconnected SSE listener break delivery or persistence.
    }
  }
}

export interface StoredNotificationChannel {
  id: string;
  name: string;
  kind: NotificationChannelKind;
  enabled: boolean;
  minSeverity: NotificationMinSeverity;
  sendRecovery: boolean;
  endpoint?: string;
  topic?: string;
  chatId?: string;
  webhookHeader?: string;
  createdAt: string;
  lastTestAt?: string;
  lastTestOk?: boolean;
  lastTestError?: string;
  sentCount?: number;
  failedCount?: number;
  lastSentAt?: string;
  lastLatencyMs?: number;
  lastError?: string;
  envManaged?: boolean;
}

export interface StoredNotificationState {
  enabled: boolean;
  mutedUntil: string | null;
  targetMutes: NotificationTargetMute[];
  rules: NotificationRulesConfig;
  channels: StoredNotificationChannel[];
  history: NotificationHistoryEntry[];
  lastDigestSentAt?: string | null;
}

export function resolveNotificationsFilePath(cwd = process.cwd()): string {
  if (process.env.HOMELAB_NOTIFICATIONS_FILE?.trim()) {
    return process.env.HOMELAB_NOTIFICATIONS_FILE.trim();
  }
  const dataDir = path.resolve(cwd, 'data');
  if (fs.existsSync(dataDir)) {
    return path.join(dataDir, 'notifications.json');
  }
  return path.resolve(cwd, 'config/notifications.json');
}

export function resolveNotificationsSecretsPath(cwd = process.cwd()): string {
  if (process.env.HOMELAB_NOTIFICATIONS_SECRETS?.trim()) {
    return process.env.HOMELAB_NOTIFICATIONS_SECRETS.trim();
  }
  const dataDir = path.resolve(cwd, 'data');
  if (fs.existsSync(dataDir)) {
    return path.join(dataDir, 'notifications.secrets.json');
  }
  return path.resolve(cwd, 'config/notifications.secrets.json');
}

function defaultState(): StoredNotificationState {
  return {
    enabled: true,
    mutedUntil: null,
    targetMutes: [],
    rules: {
      ...DEFAULT_NOTIFICATION_RULES,
      quietHours: { ...DEFAULT_NOTIFICATION_RULES.quietHours },
      ruleChannels: {},
      escalation: { ...DEFAULT_NOTIFICATION_RULES.escalation! },
      digest: { ...DEFAULT_NOTIFICATION_RULES.digest! },
    },
    channels: [],
    history: [],
    lastDigestSentAt: null,
  };
}

const VALID_RULE_KEYS = new Set<NotificationRuleKey>([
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

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function normalizeRuleChannels(
  raw?: Partial<Record<NotificationRuleKey, string[]>>,
): Partial<Record<NotificationRuleKey, string[]>> {
  const out = new Map<NotificationRuleKey, string[]>();
  if (!raw || typeof raw !== 'object') return {};
  for (const [k, v] of Object.entries(raw)) {
    if (!VALID_RULE_KEYS.has(k as NotificationRuleKey) || !Array.isArray(v)) continue;
    const cleaned = Array.from(
      new Set(v.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).map((id) => id.trim())),
    ).slice(0, MAX_CHANNELS);
    if (cleaned.length > 0) {
      out.set(k as NotificationRuleKey, cleaned);
    }
  }
  return Object.fromEntries(out) as Partial<Record<NotificationRuleKey, string[]>>;
}

function normalizeRules(
  raw?: Partial<Omit<NotificationRulesConfig, 'quietHours' | 'escalation' | 'digest'>> & {
    quietHours?: Partial<NotificationRulesConfig['quietHours']>;
    escalation?: Partial<NonNullable<NotificationRulesConfig['escalation']>>;
    digest?: Partial<NonNullable<NotificationRulesConfig['digest']>>;
  },
): NotificationRulesConfig {
  const base = DEFAULT_NOTIFICATION_RULES;
  const rawQh = raw?.quietHours;
  const rawEsc = raw?.escalation;
  const rawDig = raw?.digest;
  const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);
  const num = (v: unknown, fallback: number, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : fallback;
  const tz = typeof rawQh?.timezone === 'string' && isValidTimeZone(rawQh.timezone) ? rawQh.timezone.trim() : undefined;
  const daysMode =
    rawQh?.daysMode === 'weekdays' || rawQh?.daysMode === 'weekends' || rawQh?.daysMode === 'all'
      ? rawQh.daysMode
      : 'all';
  return {
    hostOffline: bool(raw?.hostOffline, base.hostOffline),
    diskSmartFailure: bool(raw?.diskSmartFailure, base.diskSmartFailure),
    diskBadSectors: bool(raw?.diskBadSectors, base.diskBadSectors),
    diskHighUsage: bool(raw?.diskHighUsage, base.diskHighUsage),
    diskHighPct: num(raw?.diskHighPct, base.diskHighPct, 50, 99),
    highTemp: bool(raw?.highTemp, base.highTemp),
    tempHighC: num(raw?.tempHighC, base.tempHighC, 45, 110),
    lowBattery: bool(raw?.lowBattery, base.lowBattery),
    batteryLowPct: num(raw?.batteryLowPct, base.batteryLowPct, 5, 90),
    appDown: bool(raw?.appDown, base.appDown),
    frigateDegraded: bool(raw?.frigateDegraded, base.frigateDegraded),
    containerUnhealthy: bool(raw?.containerUnhealthy, base.containerUnhealthy),
    containerUpdatesDigest: bool(raw?.containerUpdatesDigest, base.containerUpdatesDigest),
    packetFilterDrift: bool(raw?.packetFilterDrift, base.packetFilterDrift),
    tailscaleKeyExpiry: bool(raw?.tailscaleKeyExpiry, base.tailscaleKeyExpiry),
    keyExpiryWarnDays: num(raw?.keyExpiryWarnDays, base.keyExpiryWarnDays, 1, 90),
    failedJobs: bool(raw?.failedJobs, base.failedJobs),
    auditCritical: bool(raw?.auditCritical, base.auditCritical),
    cooldownMs: num(raw?.cooldownMs, base.cooldownMs, 10_000, 24 * 60 * 60 * 1000),
    debouncePolls: num(raw?.debouncePolls, base.debouncePolls, 1, 5),
    quietHours: {
      enabled: bool(rawQh?.enabled, base.quietHours.enabled),
      startHour: num(rawQh?.startHour, base.quietHours.startHour, 0, 23),
      endHour: num(rawQh?.endHour, base.quietHours.endHour, 0, 23),
      allowCritical: bool(rawQh?.allowCritical, base.quietHours.allowCritical),
      ...(tz ? { timezone: tz } : {}),
      daysMode,
    },
    ruleChannels: normalizeRuleChannels(raw?.ruleChannels),
    escalation: {
      enabled: bool(rawEsc?.enabled, false),
      afterMinutes: num(rawEsc?.afterMinutes, 15, 5, 240),
      channelIds: Array.isArray(rawEsc?.channelIds)
        ? Array.from(new Set(rawEsc.channelIds.filter((s): s is string => typeof s === 'string' && s.trim().length > 0))).slice(0, MAX_CHANNELS)
        : [],
    },
    digest: {
      enabled: bool(rawDig?.enabled, false),
      frequency: rawDig?.frequency === 'weekly' ? 'weekly' : 'daily',
      hour: num(rawDig?.hour, 9, 0, 23),
      channelIds: Array.isArray(rawDig?.channelIds)
        ? Array.from(new Set(rawDig.channelIds.filter((s): s is string => typeof s === 'string' && s.trim().length > 0))).slice(0, MAX_CHANNELS)
        : [],
    },
  };
}

function normalizeTargetMutes(raw: unknown): NotificationTargetMute[] {
  if (!Array.isArray(raw)) return [];
  const out: NotificationTargetMute[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const m = item as Partial<NotificationTargetMute>;
    if (typeof m.target !== 'string' || !m.target.trim()) continue;
    if (typeof m.mutedUntil !== 'string' || Number.isNaN(Date.parse(m.mutedUntil))) continue;
    out.push({
      target: m.target.trim().slice(0, 120),
      ...(typeof m.label === 'string' && m.label.trim() ? { label: m.label.trim().slice(0, 80) } : {}),
      mutedUntil: m.mutedUntil,
      ...(typeof m.reason === 'string' && m.reason.trim() ? { reason: m.reason.trim().slice(0, 160) } : {}),
    });
    if (out.length >= MAX_TARGET_MUTES) break;
  }
  return out;
}

export function loadNotificationState(cwd = process.cwd()): StoredNotificationState {
  const filePath = resolveNotificationsFilePath(cwd);
  if (!fs.existsSync(filePath)) return defaultState();
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<StoredNotificationState>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      mutedUntil: typeof parsed.mutedUntil === 'string' && !Number.isNaN(Date.parse(parsed.mutedUntil))
        ? parsed.mutedUntil
        : null,
      targetMutes: normalizeTargetMutes(parsed.targetMutes),
      rules: normalizeRules(parsed.rules),
      channels: Array.isArray(parsed.channels) ? parsed.channels.slice(0, MAX_CHANNELS) : [],
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, MAX_HISTORY_ENTRIES) : [],
      lastDigestSentAt: typeof parsed.lastDigestSentAt === 'string' ? parsed.lastDigestSentAt : null,
    };
  } catch {
    return defaultState();
  }
}

function saveNotificationState(state: StoredNotificationState, cwd = process.cwd()): void {
  writeFileAtomicSync(
    resolveNotificationsFilePath(cwd),
    JSON.stringify(
      {
        enabled: state.enabled,
        mutedUntil: state.mutedUntil,
        targetMutes: state.targetMutes.slice(0, MAX_TARGET_MUTES),
        rules: state.rules,
        channels: state.channels.filter((c) => !c.envManaged).slice(0, MAX_CHANNELS),
        history: state.history.slice(0, MAX_HISTORY_ENTRIES),
        ...(state.lastDigestSentAt ? { lastDigestSentAt: state.lastDigestSentAt } : {}),
      },
      null,
      2,
    ),
    0o600,
  );
}

function loadNotificationSecretsMap(cwd = process.cwd()): Map<string, string> {
  const filePath = resolveNotificationsSecretsPath(cwd);
  const out = new Map<string, string>();
  if (!fs.existsSync(filePath)) return out;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
    for (const [k, v] of Object.entries(parsed)) {
      if (FORBIDDEN_OBJECT_KEYS.has(k)) continue;
      if (typeof v === 'string' && v.trim()) out.set(k, v.trim());
    }
    return out;
  } catch {
    return out;
  }
}

function saveNotificationSecretsMap(secrets: Map<string, string>, cwd = process.cwd()): void {
  writeFileAtomicSync(
    resolveNotificationsSecretsPath(cwd),
    JSON.stringify(Object.fromEntries(secrets), null, 2),
    0o600,
  );
}

export function buildEnvSeededChannels(env: NodeJS.ProcessEnv = process.env): {
  channels: StoredNotificationChannel[];
  secrets: Record<string, string>;
} {
  const channels: StoredNotificationChannel[] = [];
  const secrets: Record<string, string> = {};
  const now = new Date(0).toISOString();

  const ntfyUrl = env.NTFY_URL?.trim();
  if (ntfyUrl) {
    const topic = stripSurroundingSlashes(env.NTFY_TOPIC?.trim() || 'homelab-alerts');
    channels.push({
      id: 'env-ntfy',
      name: 'ntfy (.env)',
      kind: 'ntfy',
      enabled: true,
      minSeverity: 'info',
      sendRecovery: true,
      endpoint: stripTrailingSlashes(ntfyUrl),
      topic,
      envManaged: true,
      createdAt: now,
    });
    if (env.NTFY_TOKEN?.trim()) secrets['env-ntfy'] = env.NTFY_TOKEN.trim();
  }

  const tgToken = env.TELEGRAM_BOT_TOKEN?.trim();
  const tgChat = env.TELEGRAM_CHAT_ID?.trim();
  if (tgToken && tgChat) {
    channels.push({
      id: 'env-telegram',
      name: 'Telegram (.env)',
      kind: 'telegram',
      enabled: true,
      minSeverity: 'info',
      sendRecovery: true,
      chatId: tgChat,
      envManaged: true,
      createdAt: now,
    });
    secrets['env-telegram'] = tgToken;
  }

  const discordUrl = env.DISCORD_WEBHOOK_URL?.trim();
  if (discordUrl) {
    channels.push({
      id: 'env-discord',
      name: 'Discord (.env)',
      kind: 'discord',
      enabled: true,
      minSeverity: 'info',
      sendRecovery: true,
      envManaged: true,
      createdAt: now,
    });
    secrets['env-discord'] = discordUrl;
  }

  const gotifyUrl = env.GOTIFY_URL?.trim();
  const gotifyToken = env.GOTIFY_TOKEN?.trim();
  if (gotifyUrl && gotifyToken) {
    channels.push({
      id: 'env-gotify',
      name: 'Gotify (.env)',
      kind: 'gotify',
      enabled: true,
      minSeverity: 'info',
      sendRecovery: true,
      endpoint: stripTrailingSlashes(gotifyUrl),
      envManaged: true,
      createdAt: now,
    });
    secrets['env-gotify'] = gotifyToken;
  }

  const webhookUrl = env.ALERT_WEBHOOK_URL?.trim();
  if (webhookUrl) {
    channels.push({
      id: 'env-webhook',
      name: 'Webhook (.env)',
      kind: 'webhook',
      enabled: true,
      minSeverity: 'info',
      sendRecovery: true,
      endpoint: stripTrailingSlashes(webhookUrl),
      envManaged: true,
      createdAt: now,
    });
    if (env.ALERT_WEBHOOK_SECRET?.trim()) secrets['env-webhook'] = env.ALERT_WEBHOOK_SECRET.trim();
  }

  return { channels, secrets };
}

export function getResolvedChannels(
  cwd = process.cwd(),
  env: NodeJS.ProcessEnv = process.env,
): { channels: StoredNotificationChannel[]; secrets: Record<string, string>; envFallbackActive: boolean } {
  const state = loadNotificationState(cwd);
  const storedSecrets = Object.fromEntries(loadNotificationSecretsMap(cwd));
  const envSeed = buildEnvSeededChannels(env);
  return {
    channels: [...envSeed.channels, ...state.channels],
    secrets: { ...storedSecrets, ...envSeed.secrets },
    envFallbackActive: envSeed.channels.length > 0,
  };
}

export function getChannelSecret(channelId: string, cwd = process.cwd(), env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (FORBIDDEN_OBJECT_KEYS.has(channelId)) return undefined;
  if (channelId.startsWith('env-')) {
    return new Map(Object.entries(buildEnvSeededChannels(env).secrets)).get(channelId);
  }
  return loadNotificationSecretsMap(cwd).get(channelId);
}

function sanitizeChannel(
  ch: StoredNotificationChannel,
  secrets: Record<string, string>,
): SanitizedNotificationChannel {
  const hasSecret = Boolean(secrets[ch.id]);
  return {
    id: ch.id,
    name: ch.name,
    kind: ch.kind,
    enabled: ch.enabled,
    minSeverity: ch.minSeverity,
    sendRecovery: ch.sendRecovery,
    ...(ch.kind !== 'discord' && ch.endpoint ? { endpoint: ch.endpoint } : {}),
    ...(ch.topic ? { topic: ch.topic } : {}),
    ...(ch.chatId ? { chatId: ch.chatId } : {}),
    ...(ch.webhookHeader ? { webhookHeader: ch.webhookHeader } : {}),
    hasSecret,
    ...(ch.envManaged ? { envManaged: true } : {}),
    createdAt: ch.createdAt,
    ...(ch.lastTestAt ? { lastTestAt: ch.lastTestAt } : {}),
    ...(ch.lastTestOk !== undefined ? { lastTestOk: ch.lastTestOk } : {}),
    ...(ch.lastTestError ? { lastTestError: ch.lastTestError } : {}),
    ...(ch.sentCount !== undefined ? { sentCount: ch.sentCount } : {}),
    ...(ch.failedCount !== undefined ? { failedCount: ch.failedCount } : {}),
    ...(ch.lastSentAt ? { lastSentAt: ch.lastSentAt } : {}),
    ...(ch.lastLatencyMs !== undefined ? { lastLatencyMs: ch.lastLatencyMs } : {}),
    ...(ch.lastError ? { lastError: ch.lastError } : {}),
  };
}

export function countUnreadHistory(history: ReadonlyArray<NotificationHistoryEntry>): number {
  return history.filter((entry) => !entry.acknowledged && entry.severity !== 'recovery').length;
}

export function buildNotificationsSnapshot(
  cwd = process.cwd(),
  env: NodeJS.ProcessEnv = process.env,
): NotificationsSnapshot {
  const state = loadNotificationState(cwd);
  const { channels, secrets, envFallbackActive } = getResolvedChannels(cwd, env);
  const nowMs = Date.now();
  const activeMute =
    state.mutedUntil && Date.parse(state.mutedUntil) > nowMs ? state.mutedUntil : null;
  const activeTargetMutes = state.targetMutes.filter((m) => Date.parse(m.mutedUntil) > nowMs);
  return {
    enabled: state.enabled,
    readOnly: isReadOnlyMode(),
    mutedUntil: activeMute,
    targetMutes: activeTargetMutes,
    envFallbackActive,
    channels: channels.map((c) => sanitizeChannel(c, secrets)),
    rules: state.rules,
    history: state.history,
    unreadCount: countUnreadHistory(state.history),
  };
}

export function addNotificationChannel(
  input: CreateNotificationChannelRequest,
  cwd = process.cwd(),
): StoredNotificationChannel {
  const state = loadNotificationState(cwd);
  if (state.channels.length >= MAX_CHANNELS) {
    throw new Error(`Maximum of ${MAX_CHANNELS} notification channels reached`);
  }
  const id = `ch-${crypto.randomBytes(6).toString('hex')}`;
  const channel: StoredNotificationChannel = {
    id,
    name: input.name.trim(),
    kind: input.kind,
    enabled: input.enabled ?? true,
    minSeverity: input.minSeverity ?? 'info',
    sendRecovery: input.sendRecovery ?? true,
    ...(input.kind !== 'discord' && input.kind !== 'telegram' && input.endpoint
      ? { endpoint: stripTrailingSlashes(input.endpoint.trim()) }
      : {}),
    ...(input.topic?.trim() ? { topic: stripSurroundingSlashes(input.topic.trim()) } : {}),
    ...(input.chatId?.trim() ? { chatId: input.chatId.trim() } : {}),
    ...(input.webhookHeader?.trim() ? { webhookHeader: input.webhookHeader.trim() } : {}),
    createdAt: new Date().toISOString(),
    sentCount: 0,
    failedCount: 0,
  };

  state.channels.push(channel);
  saveNotificationState(state, cwd);

  const trimmedSecret = input.secret?.trim();
  if (trimmedSecret) {
    const secrets = loadNotificationSecretsMap(cwd);
    secrets.set(id, trimmedSecret);
    saveNotificationSecretsMap(secrets, cwd);
  }
  emitNotificationEvent({ type: 'updated', unreadCount: countUnreadHistory(state.history) });
  return channel;
}

export function updateNotificationChannel(
  id: string,
  updates: UpdateNotificationChannelRequest,
  cwd = process.cwd(),
): StoredNotificationChannel | null {
  if (id.startsWith('env-')) {
    throw new Error('Environment-managed channels must be updated via .env');
  }
  const state = loadNotificationState(cwd);
  const idx = state.channels.findIndex((c) => c.id === id);
  if (idx === -1) return null;

  const existing = state.channels[idx];
  const next: StoredNotificationChannel = {
    ...existing,
    ...(updates.name !== undefined ? { name: updates.name.trim() } : {}),
    ...(updates.enabled !== undefined ? { enabled: updates.enabled } : {}),
    ...(updates.minSeverity !== undefined ? { minSeverity: updates.minSeverity } : {}),
    ...(updates.sendRecovery !== undefined ? { sendRecovery: updates.sendRecovery } : {}),
    ...(updates.endpoint !== undefined && existing.kind !== 'discord' && existing.kind !== 'telegram'
      ? { endpoint: stripTrailingSlashes(updates.endpoint.trim()) || undefined }
      : {}),
    ...(updates.topic !== undefined ? { topic: stripSurroundingSlashes(updates.topic.trim()) || undefined } : {}),
    ...(updates.chatId !== undefined ? { chatId: updates.chatId.trim() || undefined } : {}),
    ...(updates.webhookHeader !== undefined
      ? { webhookHeader: updates.webhookHeader.trim() || undefined }
      : {}),
  };

  state.channels[idx] = next;
  saveNotificationState(state, cwd);

  if (updates.secret !== undefined) {
    const secrets = loadNotificationSecretsMap(cwd);
    const trimmed = updates.secret.trim();
    if (trimmed) secrets.set(id, trimmed);
    else secrets.delete(id);
    saveNotificationSecretsMap(secrets, cwd);
  }
  emitNotificationEvent({ type: 'updated', unreadCount: countUnreadHistory(state.history) });
  return next;
}

export function recordChannelTestResult(
  id: string,
  result: Pick<NotificationDeliveryResult, 'ok' | 'error' | 'latencyMs'>,
  cwd = process.cwd(),
): void {
  if (id.startsWith('env-')) return;
  const state = loadNotificationState(cwd);
  const ch = state.channels.find((c) => c.id === id);
  if (!ch) return;
  ch.lastTestAt = new Date().toISOString();
  ch.lastTestOk = result.ok;
  ch.lastTestError = result.error;
  if (result.latencyMs !== undefined) ch.lastLatencyMs = result.latencyMs;
  saveNotificationState(state, cwd);
}

export function recordChannelDeliveryStats(
  id: string,
  result: Pick<NotificationDeliveryResult, 'ok' | 'error' | 'latencyMs'>,
  cwd = process.cwd(),
): void {
  if (id.startsWith('env-')) return;
  const state = loadNotificationState(cwd);
  const ch = state.channels.find((c) => c.id === id);
  if (!ch) return;
  if (result.ok) {
    ch.sentCount = (ch.sentCount ?? 0) + 1;
    ch.lastSentAt = new Date().toISOString();
    ch.lastError = undefined;
  } else {
    ch.failedCount = (ch.failedCount ?? 0) + 1;
    ch.lastError = result.error;
  }
  if (result.latencyMs !== undefined) ch.lastLatencyMs = result.latencyMs;
  saveNotificationState(state, cwd);
}

export function deleteNotificationChannel(id: string, cwd = process.cwd()): boolean {
  if (id.startsWith('env-')) {
    throw new Error('Environment-managed channels must be removed from .env');
  }
  const state = loadNotificationState(cwd);
  const before = state.channels.length;
  state.channels = state.channels.filter((c) => c.id !== id);
  if (state.channels.length === before) return false;
  saveNotificationState(state, cwd);

  const secrets = loadNotificationSecretsMap(cwd);
  if (secrets.delete(id)) {
    saveNotificationSecretsMap(secrets, cwd);
  }
  emitNotificationEvent({ type: 'updated', unreadCount: countUnreadHistory(state.history) });
  return true;
}

export function updateNotificationSettings(
  updates: UpdateNotificationSettingsRequest,
  cwd = process.cwd(),
): StoredNotificationState {
  const state = loadNotificationState(cwd);
  if (typeof updates.enabled === 'boolean') state.enabled = updates.enabled;
  if (updates.rules) {
    state.rules = normalizeRules({
      ...state.rules,
      ...updates.rules,
      quietHours: {
        ...state.rules.quietHours,
        ...(updates.rules.quietHours ?? {}),
      },
      escalation: {
        ...(state.rules.escalation ?? DEFAULT_NOTIFICATION_RULES.escalation!),
        ...(updates.rules.escalation ?? {}),
      },
      digest: {
        ...(state.rules.digest ?? DEFAULT_NOTIFICATION_RULES.digest!),
        ...(updates.rules.digest ?? {}),
      },
      ruleChannels:
        updates.rules.ruleChannels !== undefined
          ? updates.rules.ruleChannels
          : state.rules.ruleChannels,
    });
  }
  saveNotificationState(state, cwd);
  emitNotificationEvent({ type: 'updated', unreadCount: countUnreadHistory(state.history) });
  return state;
}

export function setNotificationSnooze(
  durationMinutes: number,
  now: Date = new Date(),
  cwd = process.cwd(),
): string | null {
  const state = loadNotificationState(cwd);
  if (durationMinutes <= 0) {
    state.mutedUntil = null;
  } else {
    const clamped = Math.min(24 * 60, Math.round(durationMinutes));
    state.mutedUntil = new Date(now.getTime() + clamped * 60_000).toISOString();
  }
  saveNotificationState(state, cwd);
  emitNotificationEvent({ type: 'updated', unreadCount: countUnreadHistory(state.history) });
  return state.mutedUntil;
}

export function addTargetMute(
  input: { target: string; label?: string; durationMinutes: number; reason?: string },
  now: Date = new Date(),
  cwd = process.cwd(),
): NotificationTargetMute[] {
  const state = loadNotificationState(cwd);
  const nowMs = now.getTime();
  const target = input.target.trim().slice(0, 120);
  if (!target) return state.targetMutes;
  const active = state.targetMutes.filter(
    (m) => Date.parse(m.mutedUntil) > nowMs && m.target.toLowerCase() !== target.toLowerCase(),
  );
  if (input.durationMinutes > 0) {
    const clamped = Math.min(7 * 24 * 60, Math.round(input.durationMinutes));
    active.push({
      target,
      ...(input.label?.trim() ? { label: input.label.trim().slice(0, 80) } : {}),
      mutedUntil: new Date(nowMs + clamped * 60_000).toISOString(),
      ...(input.reason?.trim() ? { reason: input.reason.trim().slice(0, 160) } : {}),
    });
  }
  state.targetMutes = active.slice(0, MAX_TARGET_MUTES);
  saveNotificationState(state, cwd);
  emitNotificationEvent({ type: 'updated', unreadCount: countUnreadHistory(state.history) });
  return state.targetMutes;
}

export function removeTargetMute(target: string, cwd = process.cwd()): boolean {
  const state = loadNotificationState(cwd);
  const before = state.targetMutes.length;
  state.targetMutes = state.targetMutes.filter((m) => m.target.toLowerCase() !== target.trim().toLowerCase());
  if (state.targetMutes.length === before) return false;
  saveNotificationState(state, cwd);
  emitNotificationEvent({ type: 'updated', unreadCount: countUnreadHistory(state.history) });
  return true;
}

export function recordNotificationHistory(
  entry: {
    key: string;
    title: string;
    message: string;
    severity: NotificationSeverity;
    deliveries: NotificationDeliveryResult[];
    source?: NotificationAlertSource;
    timestamp?: string;
  },
  cwd = process.cwd(),
): NotificationHistoryEntry {
  const state = loadNotificationState(cwd);
  const record: NotificationHistoryEntry = {
    id: `ntf-${crypto.randomBytes(6).toString('hex')}`,
    key: entry.key,
    title: entry.title,
    message: entry.message,
    severity: entry.severity,
    timestamp: entry.timestamp ?? new Date().toISOString(),
    acknowledged: entry.severity === 'recovery',
    ...(entry.source ? { source: entry.source } : {}),
    deliveries: entry.deliveries,
  };
  state.history = [record, ...state.history].slice(0, MAX_HISTORY_ENTRIES);
  saveNotificationState(state, cwd);
  emitNotificationEvent({
    type: 'alert',
    unreadCount: countUnreadHistory(state.history),
    entry: record,
  });
  return record;
}

export function getHistoryEntryById(id: string, cwd = process.cwd()): NotificationHistoryEntry | null {
  const state = loadNotificationState(cwd);
  return state.history.find((h) => h.id === id) ?? null;
}

export function updateHistoryEntryDeliveries(
  id: string,
  replacements: NotificationDeliveryResult[],
  cwd = process.cwd(),
): NotificationHistoryEntry | null {
  const state = loadNotificationState(cwd);
  const entry = state.history.find((h) => h.id === id);
  if (!entry) return null;
  const byCh = new Map(entry.deliveries.map((d) => [d.channelId, d]));
  for (const r of replacements) byCh.set(r.channelId, r);
  entry.deliveries = Array.from(byCh.values());
  saveNotificationState(state, cwd);
  emitNotificationEvent({ type: 'updated', unreadCount: countUnreadHistory(state.history), entry });
  return entry;
}

export function markHistoryEntryEscalated(id: string, escalatedAt: string, cwd = process.cwd()): void {
  const state = loadNotificationState(cwd);
  const entry = state.history.find((h) => h.id === id);
  if (!entry) return;
  entry.escalatedAt = escalatedAt;
  saveNotificationState(state, cwd);
}

export function setLastDigestSentAt(iso: string, cwd = process.cwd()): void {
  const state = loadNotificationState(cwd);
  state.lastDigestSentAt = iso;
  saveNotificationState(state, cwd);
}

export function ackNotificationHistory(id?: string, cwd = process.cwd()): number {
  const state = loadNotificationState(cwd);
  let count = 0;
  for (const entry of state.history) {
    if ((!id || entry.id === id) && !entry.acknowledged) {
      entry.acknowledged = true;
      count++;
    }
  }
  if (count > 0) {
    saveNotificationState(state, cwd);
    emitNotificationEvent({ type: 'updated', unreadCount: countUnreadHistory(state.history) });
  }
  return count;
}

export function clearNotificationHistory(cwd = process.cwd()): void {
  const state = loadNotificationState(cwd);
  state.history = [];
  saveNotificationState(state, cwd);
  emitNotificationEvent({ type: 'updated', unreadCount: 0 });
}
