export type NotificationChannelKind = 'ntfy' | 'telegram' | 'discord' | 'gotify' | 'webhook';

export type NotificationSeverity = 'critical' | 'warning' | 'info' | 'recovery';

export type NotificationMinSeverity = 'info' | 'warning' | 'critical';

export type NotificationQuietDaysMode = 'all' | 'weekdays' | 'weekends';

export type NotificationRuleKey =
  | 'hostOffline'
  | 'diskSmartFailure'
  | 'diskBadSectors'
  | 'diskHighUsage'
  | 'highTemp'
  | 'lowBattery'
  | 'appDown'
  | 'frigateDegraded'
  | 'containerUnhealthy'
  | 'containerUpdatesDigest'
  | 'packetFilterDrift'
  | 'tailscaleKeyExpiry'
  | 'failedJobs'
  | 'auditCritical';

export interface NotificationQuietHours {
  enabled: boolean;
  /** Hour (0–23), inclusive. */
  startHour: number;
  /** Hour (0–23), exclusive. */
  endHour: number;
  allowCritical: boolean;
  /** Optional IANA timezone name (e.g. "Asia/Kolkata", "UTC"). Falls back to server local time. */
  timezone?: string;
  /** Days active for quiet hours. Defaults to "all". */
  daysMode?: NotificationQuietDaysMode;
}

export interface NotificationEscalationConfig {
  enabled: boolean;
  /** Re-send unacknowledged critical alerts after this many minutes. */
  afterMinutes: number;
  /** Target channel IDs for escalated delivery (empty = all enabled critical channels). */
  channelIds: string[];
}

export interface NotificationDigestConfig {
  enabled: boolean;
  frequency: 'daily' | 'weekly';
  /** Local hour (0–23) to send digest summary. */
  hour: number;
  /** Target channel IDs for digests (empty = all enabled info channels). */
  channelIds: string[];
}

export interface NotificationTargetMute {
  /** Target identifier: serverId, appId, container name, or alert key prefix. */
  target: string;
  label?: string;
  mutedUntil: string;
  reason?: string;
}

export interface NotificationRulesConfig {
  hostOffline: boolean;
  diskSmartFailure: boolean;
  diskBadSectors: boolean;
  diskHighUsage: boolean;
  diskHighPct: number;
  highTemp: boolean;
  tempHighC: number;
  lowBattery: boolean;
  batteryLowPct: number;
  appDown: boolean;
  frigateDegraded: boolean;
  containerUnhealthy: boolean;
  containerUpdatesDigest: boolean;
  packetFilterDrift: boolean;
  tailscaleKeyExpiry: boolean;
  keyExpiryWarnDays: number;
  failedJobs: boolean;
  auditCritical: boolean;
  cooldownMs: number;
  debouncePolls: number;
  quietHours: NotificationQuietHours;
  /** Per-rule channel ID routing override. Empty/omitted routes to all enabled channels matching minSeverity. */
  ruleChannels?: Partial<Record<NotificationRuleKey, string[]>>;
  escalation?: NotificationEscalationConfig;
  digest?: NotificationDigestConfig;
}

export interface SanitizedNotificationChannel {
  id: string;
  name: string;
  kind: NotificationChannelKind;
  enabled: boolean;
  minSeverity: NotificationMinSeverity;
  sendRecovery: boolean;
  /** Non-secret URL (ntfy base URL, gotify URL, webhook URL). Omitted for Discord/Telegram where URLs carry credentials. */
  endpoint?: string;
  /** ntfy topic name. */
  topic?: string;
  /** Telegram chat ID (numeric or @channel). */
  chatId?: string;
  /** Optional custom webhook HTTP header name (never contains secret value). */
  webhookHeader?: string;
  /** True when a secret token/webhook URL/signing key is stored server-side. */
  hasSecret: boolean;
  /** True when sourced read-only from environment variables. */
  envManaged?: boolean;
  createdAt: string;
  lastTestAt?: string;
  lastTestOk?: boolean;
  lastTestError?: string;
  /** Delivery health metrics (observability). */
  sentCount?: number;
  failedCount?: number;
  lastSentAt?: string;
  lastLatencyMs?: number;
  lastError?: string;
}

export interface NotificationDeliveryResult {
  channelId: string;
  channelName: string;
  kind: NotificationChannelKind;
  ok: boolean;
  status?: number;
  error?: string;
  latencyMs?: number;
}

export interface NotificationAlertSource {
  kind: 'server' | 'app' | 'container' | 'tailmesh' | 'audit' | 'jobs';
  id?: string;
  serverId?: string;
  label?: string;
}

export interface NotificationHistoryEntry {
  id: string;
  key: string;
  title: string;
  message: string;
  severity: NotificationSeverity;
  timestamp: string;
  acknowledged: boolean;
  escalatedAt?: string;
  source?: NotificationAlertSource;
  deliveries: NotificationDeliveryResult[];
}

export interface NotificationsSnapshot {
  enabled: boolean;
  readOnly: boolean;
  mutedUntil: string | null;
  targetMutes?: NotificationTargetMute[];
  envFallbackActive: boolean;
  channels: SanitizedNotificationChannel[];
  rules: NotificationRulesConfig;
  history: NotificationHistoryEntry[];
  unreadCount: number;
}

export interface NotificationDryRunItem {
  key: string;
  ruleKey: NotificationRuleKey;
  title: string;
  severity: NotificationSeverity;
  targetChannelNames: string[];
  suppressedReason?: string;
}

export interface NotificationDryRunResult {
  evaluatedAt: string;
  inQuietHours: boolean;
  globallyMuted: boolean;
  wouldFireCount: number;
  items: NotificationDryRunItem[];
}

export interface CreateNotificationChannelRequest {
  name: string;
  kind: NotificationChannelKind;
  enabled?: boolean;
  minSeverity?: NotificationMinSeverity;
  sendRecovery?: boolean;
  endpoint?: string;
  topic?: string;
  chatId?: string;
  webhookHeader?: string;
  /** Secret credential: ntfy Bearer token, Telegram bot token, Discord webhook URL, Gotify app token, or Webhook HMAC/bearer secret. */
  secret?: string;
}

export interface UpdateNotificationChannelRequest {
  name?: string;
  enabled?: boolean;
  minSeverity?: NotificationMinSeverity;
  sendRecovery?: boolean;
  endpoint?: string;
  topic?: string;
  chatId?: string;
  webhookHeader?: string;
  /** Provide a non-empty string to replace, empty string "" to clear, or omit to leave unchanged. */
  secret?: string;
}

export interface UpdateNotificationSettingsRequest {
  enabled?: boolean;
  rules?: Partial<Omit<NotificationRulesConfig, 'quietHours' | 'escalation' | 'digest'>> & {
    quietHours?: Partial<NotificationQuietHours>;
    escalation?: Partial<NotificationEscalationConfig>;
    digest?: Partial<NotificationDigestConfig>;
  };
}

export const DEFAULT_NOTIFICATION_RULES: NotificationRulesConfig = {
  hostOffline: true,
  diskSmartFailure: true,
  diskBadSectors: true,
  diskHighUsage: true,
  diskHighPct: 85,
  highTemp: false,
  tempHighC: 80,
  lowBattery: true,
  batteryLowPct: 40,
  appDown: true,
  frigateDegraded: true,
  containerUnhealthy: true,
  containerUpdatesDigest: false,
  packetFilterDrift: true,
  tailscaleKeyExpiry: true,
  keyExpiryWarnDays: 14,
  failedJobs: true,
  auditCritical: true,
  cooldownMs: 15 * 60 * 1000,
  debouncePolls: 2,
  quietHours: {
    enabled: false,
    startHour: 22,
    endHour: 7,
    allowCritical: true,
    daysMode: 'all',
  },
  ruleChannels: {},
  escalation: {
    enabled: false,
    afterMinutes: 15,
    channelIds: [],
  },
  digest: {
    enabled: false,
    frequency: 'daily',
    hour: 9,
    channelIds: [],
  },
};

export function mapNotificationKeyToRuleKey(key: string): NotificationRuleKey | null {
  if (key.startsWith('host-offline:')) return 'hostOffline';
  if (key.startsWith('disk-smart-fail:')) return 'diskSmartFailure';
  if (key.startsWith('disk-sectors:')) return 'diskBadSectors';
  if (key.startsWith('disk-high:')) return 'diskHighUsage';
  if (key.startsWith('temp-high:')) return 'highTemp';
  if (key.startsWith('battery-low:')) return 'lowBattery';
  if (key.startsWith('frigate-degraded:')) return 'frigateDegraded';
  if (key.startsWith('app-down:')) return 'appDown';
  if (key.startsWith('container-unhealthy:')) return 'containerUnhealthy';
  if (key.startsWith('container-updates:')) return 'containerUpdatesDigest';
  if (key.startsWith('pf-drift:')) return 'packetFilterDrift';
  if (key.startsWith('ts-key-expiry:')) return 'tailscaleKeyExpiry';
  if (key.startsWith('job-failed:')) return 'failedJobs';
  if (key.startsWith('audit-critical:')) return 'auditCritical';
  return null;
}

export function isNotificationTargetMuted(
  targetMutes: ReadonlyArray<NotificationTargetMute> | undefined,
  key: string,
  nowMs = Date.now(),
): NotificationTargetMute | null {
  if (!targetMutes || targetMutes.length === 0) return null;
  const parts = key.split(':').map((p) => p.toLowerCase());
  for (const mute of targetMutes) {
    const exp = Date.parse(mute.mutedUntil);
    if (Number.isNaN(exp) || exp <= nowMs) continue;
    const t = mute.target.trim().toLowerCase();
    if (!t) continue;
    if (key.toLowerCase() === t || key.toLowerCase().startsWith(`${t}:`) || parts.includes(t)) {
      return mute;
    }
  }
  return null;
}
