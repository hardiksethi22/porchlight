import http from 'node:http';
import https from 'node:https';
import {
  isNotificationTargetMuted,
  mapNotificationKeyToRuleKey,
  type NotificationAlertSource,
  type NotificationDeliveryResult,
  type NotificationDryRunItem,
  type NotificationDryRunResult,
  type NotificationHistoryEntry,
  type NotificationRuleKey,
  type NotificationSeverity,
} from '../../shared/notifications.js';
import { logger } from '../logger.js';
import {
  isInQuietHours,
  NTFY_TOPIC_RE,
  redactNotificationSecret,
  sanitizeNotificationHeader,
  shouldDeliverSeverity,
  signWebhookPayload,
  stripSurroundingSlashes,
  validateNotificationEndpointUrl,
  validateTelegramConfig,
} from './security.js';
import {
  getChannelSecret,
  getHistoryEntryById,
  getResolvedChannels,
  loadNotificationState,
  markHistoryEntryEscalated,
  recordChannelDeliveryStats,
  recordChannelTestResult,
  recordNotificationHistory,
  updateHistoryEntryDeliveries,
  type StoredNotificationChannel,
} from './store.js';

export interface NotificationEventPayload {
  key: string;
  ruleKey?: NotificationRuleKey;
  title: string;
  message: string;
  severity: NotificationSeverity;
  tags?: string;
  source?: NotificationAlertSource;
  timestamp?: string;
}

const SEND_TIMEOUT_MS = 4500;

export interface NotificationPostRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
  resolvedAddress?: { address: string; family: number };
}

export interface NotificationPostResponse {
  ok: boolean;
  status: number;
  bodyText?: string;
}

export type NotificationPostFn = (req: NotificationPostRequest) => Promise<NotificationPostResponse>;

const MAX_ERROR_BODY_BYTES = 2048;

export function extractUpstreamErrorDetail(
  bodyText: string | undefined,
  secrets: ReadonlyArray<string | undefined>,
): string {
  if (!bodyText) return '';
  const trimmed = bodyText.trim();
  if (!trimmed) return '';
  let candidate = '';
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { description?: unknown; error?: unknown; message?: unknown };
      if (typeof parsed.description === 'string') candidate = parsed.description;
      else if (typeof parsed.error === 'string') candidate = parsed.error;
      else if (typeof parsed.message === 'string') candidate = parsed.message;
    } catch {
      return '';
    }
  }
  if (!candidate) return '';
  return redactNotificationSecret(sanitizeNotificationHeader(candidate, 160), secrets);
}

/**
 * Posts a notification payload over node:http(s) pinned to the previously validated
 * DNS address so a rebinding response cannot redirect delivery to cloud IMDS.
 * Redirects are never followed automatically.
 */
export function sendPinnedPostRequest(input: NotificationPostRequest): Promise<NotificationPostResponse> {
  return new Promise((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(input.url);
    } catch (err) {
      reject(err);
      return;
    }
    const isHttps = parsed.protocol === 'https:';
    const transport = isHttps ? https : http;
    const pinned = input.resolvedAddress;
    const bodyBuf = Buffer.from(input.body, 'utf8');
    const hostname = parsed.hostname.replace(/^\[|\]$/g, '');

    const req = transport.request(
      {
        protocol: parsed.protocol,
        hostname,
        port: parsed.port ? Number(parsed.port) : undefined,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        headers: {
          ...input.headers,
          'Content-Length': String(bodyBuf.byteLength),
        },
        signal: input.signal,
        ...(isHttps ? { servername: hostname } : {}),
        ...(pinned
          ? {
              lookup: (_host, opts, cb) => {
                if (typeof opts === 'object' && opts?.all) {
                  cb(null, [{ address: pinned.address, family: pinned.family }]);
                  return;
                }
                cb(null, pinned.address, pinned.family);
              },
            }
          : {}),
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 200 && status < 300) {
          res.resume();
          resolve({ ok: true, status });
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          resolve({
            ok: false,
            status,
            bodyText: total > 0 ? Buffer.concat(chunks).toString('utf8') : undefined,
          });
        };
        res.on('data', (chunk: Buffer) => {
          if (total < MAX_ERROR_BODY_BYTES) {
            const remaining = MAX_ERROR_BODY_BYTES - total;
            chunks.push(chunk.length > remaining ? chunk.subarray(0, remaining) : chunk);
            total += Math.min(chunk.length, remaining);
          }
          if (total >= MAX_ERROR_BODY_BYTES) {
            res.destroy();
            done();
          }
        });
        res.on('end', done);
        res.on('error', done);
      },
    );

    req.on('error', reject);
    req.end(bodyBuf);
  });
}

function mapNtfyPriority(severity: NotificationSeverity): string {
  switch (severity) {
    case 'critical':
      return 'high';
    case 'warning':
      return 'default';
    case 'recovery':
      return 'default';
    case 'info':
    default:
      return 'low';
  }
}

function mapGotifyPriority(severity: NotificationSeverity): number {
  switch (severity) {
    case 'critical':
      return 8;
    case 'warning':
      return 5;
    case 'recovery':
      return 4;
    case 'info':
    default:
      return 2;
  }
}

function mapDiscordColor(severity: NotificationSeverity): number {
  switch (severity) {
    case 'critical':
      return 0xe11d48;
    case 'warning':
      return 0xd97706;
    case 'recovery':
      return 0x10b981;
    case 'info':
    default:
      return 0x3b82f6;
  }
}

function selectEligibleChannels(
  channels: StoredNotificationChannel[],
  event: Pick<NotificationEventPayload, 'key' | 'ruleKey' | 'severity'>,
  ruleChannels: Partial<Record<NotificationRuleKey, string[]>> | undefined,
  force: boolean,
): StoredNotificationChannel[] {
  const effectiveRuleKey = event.ruleKey ?? mapNotificationKeyToRuleKey(event.key);
  const routedIds = effectiveRuleKey ? ruleChannels?.[effectiveRuleKey] : undefined;
  const routeSet = routedIds && routedIds.length > 0 ? new Set(routedIds) : null;

  return channels.filter((c) => {
    if (!c.enabled) return false;
    if (force) return true;
    if (routeSet && !routeSet.has(c.id)) return false;
    return shouldDeliverSeverity(event.severity, c.minSeverity, c.sendRecovery);
  });
}

export async function dispatchToChannel(
  channel: StoredNotificationChannel,
  event: NotificationEventPayload,
  options: { secretOverride?: string; cwd?: string; postFn?: NotificationPostFn } = {},
): Promise<NotificationDeliveryResult> {
  const startedAt = Date.now();
  const secret = options.secretOverride ?? getChannelSecret(channel.id, options.cwd);
  const secretsToRedact = [secret];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);

  const safeTitle = sanitizeNotificationHeader(event.title, 120);
  const safeMessage = event.message.replace(/\0/g, '').slice(0, 1800);
  const timestampIso = event.timestamp ?? new Date().toISOString();

  try {
    let targetUrl: string;
    let resolvedAddress: { address: string; family: number } | undefined;
    let headers: Record<string, string> = {};
    let body: string;

    if (channel.kind === 'ntfy') {
      const check = await validateNotificationEndpointUrl(channel.endpoint ?? '', 'ntfy');
      if (!check.ok) {
        return { channelId: channel.id, channelName: channel.name, kind: channel.kind, ok: false, error: check.error };
      }
      const topic = stripSurroundingSlashes((channel.topic ?? '').trim());
      if (!NTFY_TOPIC_RE.test(topic)) {
        return { channelId: channel.id, channelName: channel.name, kind: channel.kind, ok: false, error: 'Invalid ntfy topic name' };
      }
      targetUrl = `${check.url}/${encodeURIComponent(topic)}`;
      resolvedAddress = check.resolvedAddress;
      headers = {
        Title: safeTitle,
        Priority: mapNtfyPriority(event.severity),
        Tags: sanitizeNotificationHeader(event.tags || (event.severity === 'recovery' ? 'white_check_mark' : 'bell'), 120),
        'Content-Type': 'text/plain; charset=utf-8',
      };
      if (secret) headers.Authorization = `Bearer ${secret}`;
      body = safeMessage;
    } else if (channel.kind === 'telegram') {
      const check = validateTelegramConfig(secret ?? '', channel.chatId ?? '');
      if (!check.ok) {
        return { channelId: channel.id, channelName: channel.name, kind: channel.kind, ok: false, error: check.error };
      }
      targetUrl = `https://api.telegram.org/bot${secret!.trim()}/sendMessage`;
      headers = { 'Content-Type': 'application/json' };
      // Send plain text without parse_mode so untrusted host/app names cannot inject formatting or links.
      body = JSON.stringify({
        chat_id: channel.chatId!.trim(),
        text: `${safeTitle}\n\n${safeMessage}`,
        disable_web_page_preview: true,
      });
    } else if (channel.kind === 'discord') {
      const check = await validateNotificationEndpointUrl(secret ?? '', 'discord');
      if (!check.ok) {
        return { channelId: channel.id, channelName: channel.name, kind: channel.kind, ok: false, error: check.error };
      }
      targetUrl = check.url;
      resolvedAddress = check.resolvedAddress;
      headers = { 'Content-Type': 'application/json' };
      body = JSON.stringify({
        username: 'Porchlight',
        embeds: [
          {
            title: safeTitle,
            description: safeMessage,
            color: mapDiscordColor(event.severity),
            timestamp: timestampIso,
          },
        ],
      });
    } else if (channel.kind === 'gotify') {
      const check = await validateNotificationEndpointUrl(channel.endpoint ?? '', 'gotify');
      if (!check.ok) {
        return { channelId: channel.id, channelName: channel.name, kind: channel.kind, ok: false, error: check.error };
      }
      if (!secret) {
        return { channelId: channel.id, channelName: channel.name, kind: channel.kind, ok: false, error: 'Gotify app token is required' };
      }
      targetUrl = `${check.url}/message`;
      resolvedAddress = check.resolvedAddress;
      headers = {
        'Content-Type': 'application/json',
        'X-Gotify-Key': secret,
      };
      body = JSON.stringify({
        title: safeTitle,
        message: safeMessage,
        priority: mapGotifyPriority(event.severity),
      });
    } else {
      const check = await validateNotificationEndpointUrl(channel.endpoint ?? '', 'webhook');
      if (!check.ok) {
        return { channelId: channel.id, channelName: channel.name, kind: channel.kind, ok: false, error: check.error };
      }
      const parsedHost = new URL(check.url).hostname.toLowerCase();
      const isSlack = parsedHost === 'hooks.slack.com';
      const unixTs = String(Math.floor(Date.now() / 1000));
      body = isSlack
        ? JSON.stringify({
            text: `*${safeTitle}*\n${safeMessage}`,
          })
        : JSON.stringify({
            source: 'porchlight',
            key: event.key,
            severity: event.severity,
            title: safeTitle,
            message: safeMessage,
            text: `${safeTitle} — ${safeMessage}`,
            ...(event.source ? { origin: event.source } : {}),
            timestamp: timestampIso,
          });
      headers = {
        'Content-Type': 'application/json',
        'X-Porchlight-Timestamp': unixTs,
      };
      if (secret && !isSlack) {
        headers['X-Porchlight-Signature-256'] = signWebhookPayload(secret, unixTs, body);
        const customHeader = channel.webhookHeader?.trim();
        if (customHeader && /^[A-Za-z0-9-]+$/.test(customHeader)) {
          headers[customHeader] = sanitizeNotificationHeader(secret, 512);
        }
      }
      targetUrl = check.url;
      resolvedAddress = check.resolvedAddress;
    }

    const postFn = options.postFn ?? sendPinnedPostRequest;
    const res = await postFn({
      url: targetUrl,
      headers,
      body,
      signal: controller.signal,
      resolvedAddress,
    });

    const latencyMs = Date.now() - startedAt;
    if (!res.ok) {
      const detail = extractUpstreamErrorDetail(res.bodyText, secretsToRedact);
      const error = res.status >= 300 && res.status < 400
        ? `Unexpected redirect (HTTP ${res.status}) blocked`
        : detail
          ? `HTTP ${res.status}: ${detail}`
          : `HTTP ${res.status}`;
      logger.warn('[notifications] Delivery failed', {
        channelId: channel.id,
        kind: channel.kind,
        status: res.status,
        key: event.key,
      });
      return {
        channelId: channel.id,
        channelName: channel.name,
        kind: channel.kind,
        ok: false,
        status: res.status,
        error,
        latencyMs,
      };
    }
    return {
      channelId: channel.id,
      channelName: channel.name,
      kind: channel.kind,
      ok: true,
      status: res.status,
      latencyMs,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = err instanceof Error && err.name === 'AbortError'
      ? `Timeout (${(SEND_TIMEOUT_MS / 1000).toFixed(1)}s)`
      : redactNotificationSecret(rawMsg, secretsToRedact);
    logger.warn('[notifications] Delivery error', {
      channelId: channel.id,
      kind: channel.kind,
      key: event.key,
      error: safeMsg,
    });
    return {
      channelId: channel.id,
      channelName: channel.name,
      kind: channel.kind,
      ok: false,
      error: safeMsg,
      latencyMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function dispatchNotification(
  event: NotificationEventPayload,
  options: { now?: Date; force?: boolean; cwd?: string; postFn?: NotificationPostFn } = {},
): Promise<NotificationHistoryEntry | null> {
  const now = options.now ?? new Date();
  const state = loadNotificationState(options.cwd);
  if (!options.force) {
    if (!state.enabled) return null;
    if (state.mutedUntil && Date.parse(state.mutedUntil) > now.getTime()) return null;
    if (isNotificationTargetMuted(state.targetMutes, event.key, now.getTime())) return null;
    const isQuiet = isInQuietHours(state.rules.quietHours, now);
    if (isQuiet && !(state.rules.quietHours.allowCritical && event.severity === 'critical')) {
      return null;
    }
  }

  const { channels, secrets } = getResolvedChannels(options.cwd);
  const eligible = selectEligibleChannels(channels, event, state.rules.ruleChannels, Boolean(options.force));
  if (eligible.length === 0) return null;

  const deliveries = await Promise.all(
    eligible.map((channel) =>
      dispatchToChannel(channel, event, {
        secretOverride: secrets[channel.id],
        cwd: options.cwd,
        postFn: options.postFn,
      }),
    ),
  );
  for (const d of deliveries) {
    recordChannelDeliveryStats(d.channelId, { ok: d.ok, error: d.error, latencyMs: d.latencyMs }, options.cwd);
    if (options.force) {
      recordChannelTestResult(d.channelId, { ok: d.ok, error: d.error, latencyMs: d.latencyMs }, options.cwd);
    }
  }
  return recordNotificationHistory(
    {
      key: event.key,
      title: sanitizeNotificationHeader(event.title, 120),
      message: event.message,
      severity: event.severity,
      deliveries,
      source: event.source,
      timestamp: now.toISOString(),
    },
    options.cwd,
  );
}

export async function retryNotificationDelivery(
  historyId: string,
  channelId?: string,
  cwd = process.cwd(),
  postFn?: NotificationPostFn,
): Promise<{ entry: NotificationHistoryEntry; retried: NotificationDeliveryResult[] } | null> {
  const entry = getHistoryEntryById(historyId, cwd);
  if (!entry) return null;
  const { channels, secrets } = getResolvedChannels(cwd);
  const targetChannelIds = channelId
    ? [channelId]
    : entry.deliveries.filter((d) => !d.ok).map((d) => d.channelId);
  if (targetChannelIds.length === 0) {
    return { entry, retried: [] };
  }

  const targets = channels.filter((c) => targetChannelIds.includes(c.id));
  if (targets.length === 0) return { entry, retried: [] };

  const retried = await Promise.all(
    targets.map((channel) =>
      dispatchToChannel(
        channel,
        {
          key: entry.key,
          title: entry.title,
          message: entry.message,
          severity: entry.severity,
          source: entry.source,
          timestamp: entry.timestamp,
        },
        { secretOverride: secrets[channel.id], cwd, postFn },
      ),
    ),
  );
  for (const d of retried) {
    recordChannelDeliveryStats(d.channelId, { ok: d.ok, error: d.error, latencyMs: d.latencyMs }, cwd);
  }
  const updated = updateHistoryEntryDeliveries(historyId, retried, cwd) ?? entry;
  return { entry: updated, retried };
}

export async function checkNotificationEscalations(
  now: Date = new Date(),
  cwd = process.cwd(),
  postFn?: NotificationPostFn,
): Promise<number> {
  const state = loadNotificationState(cwd);
  const esc = state.rules.escalation;
  if (!state.enabled || !esc?.enabled) return 0;
  if (state.mutedUntil && Date.parse(state.mutedUntil) > now.getTime()) return 0;

  const { channels, secrets } = getResolvedChannels(cwd);
  const thresholdMs = esc.afterMinutes * 60_000;
  const targetSet = esc.channelIds.length > 0 ? new Set(esc.channelIds) : null;
  const eligible = channels.filter((c) =>
    c.enabled && (targetSet ? targetSet.has(c.id) : c.minSeverity !== 'info' || true),
  );
  if (eligible.length === 0) return 0;

  let escalated = 0;
  for (const entry of state.history) {
    if (entry.severity !== 'critical' || entry.acknowledged || entry.escalatedAt) continue;
    const ageMs = now.getTime() - Date.parse(entry.timestamp);
    if (Number.isNaN(ageMs) || ageMs < thresholdMs) continue;
    if (isNotificationTargetMuted(state.targetMutes, entry.key, now.getTime())) continue;

    await Promise.all(
      eligible.map((channel) =>
        dispatchToChannel(
          channel,
          {
            key: entry.key,
            title: `[ESCALATED] ${entry.title}`,
            message: `Unacknowledged after ${esc.afterMinutes}m — ${entry.message}`,
            severity: 'critical',
            tags: 'rotating_light,alarm_clock',
            source: entry.source,
          },
          { secretOverride: secrets[channel.id], cwd, postFn },
        ),
      ),
    );
    markHistoryEntryEscalated(entry.id, now.toISOString(), cwd);
    escalated++;
  }
  return escalated;
}

export function buildNotificationDryRun(
  candidates: Array<{
    key: string;
    ruleKey: NotificationRuleKey;
    title: string;
    severity: NotificationSeverity;
  }>,
  now: Date = new Date(),
  cwd = process.cwd(),
): NotificationDryRunResult {
  const state = loadNotificationState(cwd);
  const { channels } = getResolvedChannels(cwd);
  const globallyMuted = Boolean(state.mutedUntil && Date.parse(state.mutedUntil) > now.getTime());
  const inQuietHours = isInQuietHours(state.rules.quietHours, now);

  const items: NotificationDryRunItem[] = candidates.map((c) => {
    const enabled = state.rules[c.ruleKey];
    const targetMute = isNotificationTargetMuted(state.targetMutes, c.key, now.getTime());
    const eligible = selectEligibleChannels(channels, c, state.rules.ruleChannels, false);

    let suppressedReason: string | undefined;
    if (!state.enabled) suppressedReason = 'Notifications master switch is off';
    else if (!enabled) suppressedReason = `Rule "${c.ruleKey}" is disabled`;
    else if (globallyMuted) suppressedReason = 'Global snooze active';
    else if (targetMute) suppressedReason = `Target muted (${targetMute.target})`;
    else if (inQuietHours && !(state.rules.quietHours.allowCritical && c.severity === 'critical')) {
      suppressedReason = 'Suppressed by quiet hours';
    } else if (eligible.length === 0) {
      suppressedReason = 'No enabled channel matches rule routing / severity';
    }

    return {
      key: c.key,
      ruleKey: c.ruleKey,
      title: c.title,
      severity: c.severity,
      targetChannelNames: suppressedReason ? [] : eligible.map((ch) => ch.name),
      ...(suppressedReason ? { suppressedReason } : {}),
    };
  });

  return {
    evaluatedAt: now.toISOString(),
    inQuietHours,
    globallyMuted,
    wouldFireCount: items.filter((i) => !i.suppressedReason).length,
    items,
  };
}
