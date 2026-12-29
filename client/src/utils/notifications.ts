import {
  DEFAULT_NOTIFICATION_RULES,
  type NotificationChannelKind,
  type NotificationMinSeverity,
  type NotificationRuleKey,
  type NotificationsSnapshot,
} from '../../../shared/notifications';

export const NOTIFICATION_RULE_META: ReadonlyArray<{
  key: NotificationRuleKey;
  label: string;
  description: string;
  group: 'infra' | 'containers' | 'network';
}> = [
  { key: 'hostOffline', label: 'Host offline', description: 'Node stops responding to telemetry probes', group: 'infra' },
  { key: 'diskSmartFailure', label: 'SMART disk failure', description: 'Immediate critical alert when SMART reports FAILED', group: 'infra' },
  { key: 'diskBadSectors', label: 'Disk bad sectors', description: 'Reallocated or pending sectors detected', group: 'infra' },
  { key: 'diskHighUsage', label: 'High disk usage', description: 'Local mount exceeds configured % threshold', group: 'infra' },
  { key: 'highTemp', label: 'High node temperature', description: 'Thermal sensor exceeds configured °C threshold', group: 'infra' },
  { key: 'lowBattery', label: 'Low discharging battery', description: 'Edge node battery drops below threshold while discharging', group: 'infra' },
  { key: 'appDown', label: 'Service unreachable', description: 'Configured app fails health probes', group: 'containers' },
  { key: 'frigateDegraded', label: 'Frigate NVR degraded', description: 'Camera feeds drop or stall', group: 'containers' },
  { key: 'containerUnhealthy', label: 'Container unhealthy', description: 'Container enters unhealthy or restarting state', group: 'containers' },
  { key: 'containerUpdatesDigest', label: 'Container updates available', description: 'Alert when new image tags are detected', group: 'containers' },
  { key: 'failedJobs', label: 'Scheduled job failed', description: 'Cron or systemd timer exits with an error', group: 'containers' },
  { key: 'packetFilterDrift', label: 'PacketFilter drift', description: 'Tailscale enforced filter disagrees with HuJSON', group: 'network' },
  { key: 'tailscaleKeyExpiry', label: 'Tailscale key expiry', description: 'Node key expiring soon without disable-key-expiry', group: 'network' },
  { key: 'auditCritical', label: 'Critical audit finding', description: 'New unacknowledged critical Security Audit finding', group: 'network' },
];

export const COMMON_TIMEZONES = [
  'UTC',
  'Asia/Kolkata',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Tokyo',
  'Asia/Singapore',
  'Australia/Sydney',
] as const;

export interface NotificationProviderMeta {
  kind: NotificationChannelKind;
  label: string;
  shortHint: string;
  defaultEndpoint?: string;
  endpointLabel?: string;
  endpointPlaceholder?: string;
  secretLabel: string;
  secretPlaceholder: string;
  secretRequired: boolean;
}

export const NOTIFICATION_PROVIDER_META: ReadonlyArray<NotificationProviderMeta> = [
  {
    kind: 'ntfy',
    label: 'ntfy',
    shortHint: 'Push to phones & desktops via ntfy.sh or self-hosted.',
    defaultEndpoint: 'https://ntfy.sh',
    endpointLabel: 'Server URL',
    endpointPlaceholder: 'https://ntfy.sh',
    secretLabel: 'Access Token (optional)',
    secretPlaceholder: 'tk_...',
    secretRequired: false,
  },
  {
    kind: 'telegram',
    label: 'Telegram',
    shortHint: 'Create a bot with @BotFather and paste your chat ID.',
    secretLabel: 'Bot Token',
    secretPlaceholder: '123456789:AAH...',
    secretRequired: true,
  },
  {
    kind: 'discord',
    label: 'Discord',
    shortHint: 'Embed alerts into a channel via webhook URL.',
    secretLabel: 'Webhook URL',
    secretPlaceholder: 'https://discord.com/api/webhooks/...',
    secretRequired: true,
  },
  {
    kind: 'gotify',
    label: 'Gotify',
    shortHint: 'Self-hosted push server authenticated via X-Gotify-Key.',
    endpointLabel: 'Server URL',
    endpointPlaceholder: 'https://gotify.example.ts.net',
    secretLabel: 'App Token',
    secretPlaceholder: 'A...',
    secretRequired: true,
  },
  {
    kind: 'webhook',
    label: 'Webhook / Slack',
    shortHint: 'Signed JSON webhook — auto-formats Slack hooks.slack.com URLs.',
    endpointLabel: 'Endpoint URL',
    endpointPlaceholder: 'https://hooks.example.ts.net/porchlight',
    secretLabel: 'Signing Secret (optional)',
    secretPlaceholder: 'HMAC-SHA256 secret...',
    secretRequired: false,
  },
];

export function getProviderMeta(kind: NotificationChannelKind): NotificationProviderMeta {
  return (
    NOTIFICATION_PROVIDER_META.find((p) => p.kind === kind) ??
    NOTIFICATION_PROVIDER_META[0]
  );
}

export interface ChannelDraft {
  kind: NotificationChannelKind;
  name: string;
  endpoint: string;
  topic: string;
  chatId: string;
  webhookHeader: string;
  secret: string;
  minSeverity: NotificationMinSeverity;
  sendRecovery: boolean;
}

export function createEmptyChannelDraft(kind: NotificationChannelKind = 'ntfy'): ChannelDraft {
  const meta = getProviderMeta(kind);
  return {
    kind,
    name: '',
    endpoint: meta.defaultEndpoint ?? '',
    topic: '',
    chatId: '',
    webhookHeader: '',
    secret: '',
    minSeverity: 'info',
    sendRecovery: true,
  };
}

const NTFY_TOPIC_RE = /^[A-Za-z0-9._-]{1,120}$/;

export function validateChannelDraft(draft: ChannelDraft, isEdit = false): string | null {
  if (!draft.name.trim()) return 'Channel name is required';

  if (draft.kind === 'ntfy') {
    if (!/^https?:\/\//i.test(draft.endpoint.trim())) return 'Enter a valid http:// or https:// server URL';
    const topic = draft.topic.trim().replace(/^\/+|\/+$/g, '');
    if (!NTFY_TOPIC_RE.test(topic)) return 'Enter a valid ntfy topic (letters, numbers, ., _, -)';
    return null;
  }

  if (draft.kind === 'telegram') {
    if (!isEdit && !draft.secret.trim()) return 'Bot token is required';
    if (!draft.chatId.trim()) return 'Chat ID is required (numeric or @channel)';
    return null;
  }

  if (draft.kind === 'discord') {
    if (!isEdit && !draft.secret.trim()) return 'Discord webhook URL is required';
    if (draft.secret.trim() && !draft.secret.trim().startsWith('https://')) {
      return 'Discord webhook URL must start with https://';
    }
    return null;
  }

  if (draft.kind === 'gotify') {
    if (!/^https?:\/\//i.test(draft.endpoint.trim())) return 'Enter a valid http:// or https:// server URL';
    if (!isEdit && !draft.secret.trim()) return 'Gotify app token is required';
    return null;
  }

  if (!/^https?:\/\//i.test(draft.endpoint.trim())) return 'Enter a valid http:// or https:// webhook URL';
  if (draft.webhookHeader.trim() && !/^[A-Za-z0-9-]{1,64}$/.test(draft.webhookHeader.trim())) {
    return 'Custom header name may only contain letters, numbers, and hyphens';
  }
  return null;
}

export function buildChannelPayload(
  draft: ChannelDraft,
  isEdit: boolean,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    name: draft.name.trim(),
    minSeverity: draft.minSeverity,
    sendRecovery: draft.sendRecovery,
  };
  if (!isEdit) {
    payload.kind = draft.kind;
    payload.enabled = true;
  }
  if (draft.kind === 'ntfy') {
    payload.endpoint = draft.endpoint.trim().replace(/\/+$/, '');
    payload.topic = draft.topic.trim().replace(/^\/+|\/+$/g, '');
  } else if (draft.kind === 'telegram') {
    payload.chatId = draft.chatId.trim();
  } else if (draft.kind === 'gotify' || draft.kind === 'webhook') {
    payload.endpoint = draft.endpoint.trim().replace(/\/+$/, '');
    if (draft.kind === 'webhook' && (draft.webhookHeader.trim() || isEdit)) {
      payload.webhookHeader = draft.webhookHeader.trim();
    }
  }
  const secret = draft.secret.trim();
  if (secret) {
    payload.secret = secret;
  }
  return payload;
}

export function formatMuteRemaining(mutedUntil: string | null, nowMs = Date.now()): string | null {
  if (!mutedUntil) return null;
  const endMs = Date.parse(mutedUntil);
  if (Number.isNaN(endMs) || endMs <= nowMs) return null;
  const totalMin = Math.max(1, Math.ceil((endMs - nowMs) / 60_000));
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hrs === 0) return `${mins}m left`;
  if (mins === 0) return `${hrs}h left`;
  return `${hrs}h ${mins}m left`;
}

export function buildStaticDemoNotificationsSnapshot(): NotificationsSnapshot {
  const now = Date.now();
  return {
    enabled: true,
    readOnly: false,
    mutedUntil: null,
    targetMutes: [],
    envFallbackActive: false,
    channels: [
      {
        id: 'demo-ntfy',
        name: 'Home ntfy',
        kind: 'ntfy',
        enabled: true,
        minSeverity: 'info',
        sendRecovery: true,
        endpoint: 'https://ntfy.example.ts.net',
        topic: 'porchlight-alerts',
        hasSecret: true,
        createdAt: new Date(now - 86_400_000 * 14).toISOString(),
        lastTestAt: new Date(now - 3_600_000 * 2).toISOString(),
        lastTestOk: true,
        sentCount: 28,
        failedCount: 0,
        lastSentAt: new Date(now - 18 * 60_000).toISOString(),
        lastLatencyMs: 48,
      },
      {
        id: 'demo-telegram',
        name: 'Ops Telegram',
        kind: 'telegram',
        enabled: true,
        minSeverity: 'warning',
        sendRecovery: true,
        chatId: '-100204819204',
        hasSecret: true,
        createdAt: new Date(now - 86_400_000 * 6).toISOString(),
        lastTestAt: new Date(now - 3_600_000 * 5).toISOString(),
        lastTestOk: true,
        sentCount: 12,
        failedCount: 1,
        lastSentAt: new Date(now - 18 * 60_000).toISOString(),
        lastLatencyMs: 184,
      },
    ],
    rules: {
      ...DEFAULT_NOTIFICATION_RULES,
      quietHours: { ...DEFAULT_NOTIFICATION_RULES.quietHours },
    },
    history: [
      {
        id: 'demo-ntf-1',
        key: 'app-down:radarr',
        title: 'Service unreachable: radarr',
        message: 'radarr returned HTTP 502 on 2 consecutive probes.',
        severity: 'warning',
        timestamp: new Date(now - 18 * 60_000).toISOString(),
        acknowledged: false,
        source: { kind: 'app', id: 'radarr', label: 'radarr' },
        deliveries: [
          { channelId: 'demo-ntfy', channelName: 'Home ntfy', kind: 'ntfy', ok: true, status: 200, latencyMs: 48 },
          { channelId: 'demo-telegram', channelName: 'Ops Telegram', kind: 'telegram', ok: false, status: 502, error: 'HTTP 502', latencyMs: 310 },
        ],
      },
      {
        id: 'demo-ntf-2',
        key: 'battery-low:edge-node',
        title: 'Low battery on edge-node: 34%',
        message: 'Battery is discharging at 34%.',
        severity: 'critical',
        timestamp: new Date(now - 95 * 60_000).toISOString(),
        acknowledged: false,
        source: { kind: 'server', id: 'edge-node', serverId: 'edge-node', label: 'edge-node' },
        deliveries: [
          { channelId: 'demo-ntfy', channelName: 'Home ntfy', kind: 'ntfy', ok: true, status: 200, latencyMs: 41 },
        ],
      },
      {
        id: 'demo-ntf-3',
        key: 'battery-low:edge-node',
        title: 'Battery recovered on edge-node',
        message: 'edge-node battery is now 86% (Charging).',
        severity: 'recovery',
        timestamp: new Date(now - 40 * 60_000).toISOString(),
        acknowledged: true,
        source: { kind: 'server', id: 'edge-node', serverId: 'edge-node', label: 'edge-node' },
        deliveries: [
          { channelId: 'demo-ntfy', channelName: 'Home ntfy', kind: 'ntfy', ok: true, status: 200, latencyMs: 53 },
        ],
      },
    ],
    unreadCount: 2,
  };
}
