import crypto from 'node:crypto';
import dns from 'node:dns';
import net from 'node:net';
import type {
  NotificationChannelKind,
  NotificationMinSeverity,
  NotificationQuietHours,
  NotificationSeverity,
} from '../../shared/notifications.js';

export type HostLookupFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

const BLOCKED_METADATA_HOSTS = new Set([
  'metadata.google.internal',
  'metadata.goog',
  'metadata.aws.internal',
  'instance-data',
]);

const DISCORD_WEBHOOK_HOSTS = new Set([
  'discord.com',
  'discordapp.com',
  'ptb.discord.com',
  'canary.discord.com',
]);

const TELEGRAM_TOKEN_RE = /^\d{5,15}:[A-Za-z0-9_-]{25,80}$/;
const TELEGRAM_CHAT_ID_RE = /^(?:-?\d{1,20}|@[A-Za-z0-9_]{5,32})$/;
export const NTFY_TOPIC_RE = /^[A-Za-z0-9._-]{1,120}$/;

export function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end--;
  return end === value.length ? value : value.slice(0, end);
}

export function stripSurroundingSlashes(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) === 47) start++;
  while (end > start && value.charCodeAt(end - 1) === 47) end--;
  return start === 0 && end === value.length ? value : value.slice(start, end);
}

const SEVERITY_RANK: Record<NotificationMinSeverity, number> = {
  info: 1,
  warning: 2,
  critical: 3,
};

/**
 * Blocks cloud instance metadata endpoints (AWS/GCP/Azure IMDS, Alibaba Cloud,
 * AWS ECS task metadata, and IPv4-mapped IPv6 forms) while allowing loopback,
 * RFC1918 LAN, and Tailscale 100.64/10 self-hosted endpoints.
 */
export function isBlockedMetadataAddress(rawAddress: string): boolean {
  let ip = rawAddress.toLowerCase().replace(/^\[|\]$/g, '');
  const mappedDotted = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mappedDotted) {
    ip = mappedDotted[1];
  } else {
    const mappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      ip = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    }
  }

  const family = net.isIP(ip);
  if (family === 4) {
    return (
      ip === '169.254.169.254' ||
      ip === '169.254.170.2' ||
      ip === '169.254.169.253' ||
      ip === '100.100.100.200'
    );
  }
  if (family === 6) {
    try {
      const normalized = new URL(`http://[${ip}]/`).hostname.toLowerCase().replace(/^\[|\]$/g, '');
      if (normalized === 'fd00:ec2::254') return true;
      const urlMappedHex = normalized.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
      if (urlMappedHex) {
        const hi = parseInt(urlMappedHex[1], 16);
        const lo = parseInt(urlMappedHex[2], 16);
        const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return (
          v4 === '169.254.169.254' ||
          v4 === '169.254.170.2' ||
          v4 === '169.254.169.253' ||
          v4 === '100.100.100.200'
        );
      }
      return false;
    } catch {
      return false;
    }
  }
  return false;
}

const defaultLookup: HostLookupFn = async (hostname: string) => {
  const bare = hostname.replace(/^\[|\]$/g, '');
  const family = net.isIP(bare);
  if (family) return [{ address: bare, family }];
  return dns.promises.lookup(bare, { all: true });
};

export async function validateNotificationEndpointUrl(
  rawUrl: string,
  kind: NotificationChannelKind,
  lookup: HostLookupFn = defaultLookup,
): Promise<{ ok: true; url: string; resolvedAddress?: { address: string; family: number } } | { ok: false; error: string }> {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { ok: false, error: 'Endpoint URL is required' };
  if (/[\r\n\0]/.test(trimmed)) return { ok: false, error: 'Endpoint URL contains invalid characters' };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid URL format' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// URLs are allowed' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Embedded URL credentials are not allowed; use the Secret field' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || BLOCKED_METADATA_HOSTS.has(host) || isBlockedMetadataAddress(host)) {
    return { ok: false, error: 'Endpoint host is blocked by security policy' };
  }

  if (kind === 'discord') {
    if (parsed.protocol !== 'https:') {
      return { ok: false, error: 'Discord webhook URLs must use https://' };
    }
    if (!DISCORD_WEBHOOK_HOSTS.has(host)) {
      return { ok: false, error: 'Discord webhook host must be discord.com' };
    }
    if (!parsed.pathname.startsWith('/api/webhooks/')) {
      return { ok: false, error: 'Discord URL must start with /api/webhooks/' };
    }
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await lookup(host);
  } catch {
    return { ok: false, error: `Could not resolve endpoint host "${host}"` };
  }
  if (resolved.length === 0) {
    return { ok: false, error: `Endpoint host "${host}" resolved to no addresses` };
  }
  if (resolved.some((r) => isBlockedMetadataAddress(r.address))) {
    return { ok: false, error: 'Endpoint resolves to a blocked metadata address' };
  }

  return {
    ok: true,
    url: stripTrailingSlashes(parsed.href),
    resolvedAddress: resolved[0],
  };
}

export function validateTelegramConfig(
  botToken: string,
  chatId: string,
): { ok: true } | { ok: false; error: string } {
  const token = botToken.trim();
  const chat = chatId.trim();
  if (!TELEGRAM_TOKEN_RE.test(token)) {
    return { ok: false, error: 'Invalid Telegram bot token format (expected 123456:ABC...)' };
  }
  if (!TELEGRAM_CHAT_ID_RE.test(chat)) {
    return { ok: false, error: 'Invalid Telegram chat ID (expected numeric ID or @channel)' };
  }
  return { ok: true };
}

export function sanitizeNotificationHeader(value: string, maxLen = 120): string {
  const safeMax = Math.max(0, Math.min(maxLen, 2048));
  const scanLimit = Math.min(value.length, Math.max(safeMax * 4, 256));
  let out = '';
  let lastWasSpace = false;
  for (let i = 0; i < scanLimit; i++) {
    if (out.length >= safeMax) break;
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      if (!lastWasSpace && out.length > 0) {
        out += ' ';
        lastWasSpace = true;
      }
      continue;
    }
    const ch = value[i];
    if (ch === ' ') {
      if (!lastWasSpace && out.length > 0) {
        out += ' ';
        lastWasSpace = true;
      }
    } else {
      out += ch;
      lastWasSpace = false;
    }
  }
  return out.trim().slice(0, safeMax);
}

export function redactNotificationSecret(text: string, secrets: ReadonlyArray<string | undefined>): string {
  let out = text;
  for (const secret of secrets) {
    const trimmed = secret?.trim();
    if (!trimmed || trimmed.length < 4) continue;
    out = out.split(trimmed).join('[redacted]');
  }
  // Extra safety: scrub any Telegram bot URL tokens even if not explicitly listed
  out = out.replace(/\/bot\d{5,15}:[A-Za-z0-9_-]{20,}/g, '/bot[redacted]');
  return out.length > 260 ? `${out.slice(0, 260)}…` : out;
}

export function signWebhookPayload(secret: string, timestamp: string, rawBody: string): string {
  const digest = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  return `sha256=${digest}`;
}

export function isValidTimeZone(tz: string): boolean {
  if (!tz || !tz.trim()) return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

function getHourAndWeekday(date: Date, timeZone?: string): { hour: number; isWeekend: boolean } {
  const tz = timeZone && isValidTimeZone(timeZone) ? timeZone.trim() : undefined;
  if (tz) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hour12: false,
        hour: '2-digit',
        weekday: 'short',
      }).formatToParts(date);
      const hourStr = parts.find((p) => p.type === 'hour')?.value ?? '0';
      const weekday = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
      const parsedHour = parseInt(hourStr, 10);
      return {
        hour: Number.isFinite(parsedHour) ? parsedHour % 24 : date.getHours(),
        isWeekend: weekday === 'Sat' || weekday === 'Sun',
      };
    } catch {
      // fall through to server local time
    }
  }
  const day = date.getDay();
  return { hour: date.getHours(), isWeekend: day === 0 || day === 6 };
}

export function isInQuietHours(quietHours: NotificationQuietHours, hourOrDate: number | Date): boolean {
  if (!quietHours.enabled) return false;
  let hour: number;
  if (hourOrDate instanceof Date) {
    const info = getHourAndWeekday(hourOrDate, quietHours.timezone);
    hour = info.hour;
    const mode = quietHours.daysMode ?? 'all';
    if (mode === 'weekdays' && info.isWeekend) return false;
    if (mode === 'weekends' && !info.isWeekend) return false;
  } else {
    hour = ((Math.floor(hourOrDate) % 24) + 24) % 24;
  }
  const start = ((Math.floor(quietHours.startHour) % 24) + 24) % 24;
  const end = ((Math.floor(quietHours.endHour) % 24) + 24) % 24;
  if (start === end) return false;
  if (start < end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

export function shouldDeliverSeverity(
  severity: NotificationSeverity,
  minSeverity: NotificationMinSeverity,
  sendRecovery: boolean,
): boolean {
  if (severity === 'recovery') return sendRecovery;
  return SEVERITY_RANK[severity] >= SEVERITY_RANK[minSeverity];
}
