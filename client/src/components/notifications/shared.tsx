import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, MessageSquare, Radio, RefreshCw, Send, Webhook, Zap } from 'lucide-react';
import type {
  NotificationChannelKind,
  NotificationDryRunResult,
  NotificationMinSeverity,
  NotificationRuleKey,
  NotificationRulesConfig,
  NotificationSeverity,
  NotificationsSnapshot,
  SanitizedNotificationChannel,
} from '../../../../shared/notifications';
import {
  buildChannelPayload,
  buildStaticDemoNotificationsSnapshot,
  createEmptyChannelDraft,
  formatMuteRemaining,
  getProviderMeta,
  NOTIFICATION_PROVIDER_META,
  validateChannelDraft,
  type ChannelDraft,
} from '../../utils/notifications';

export const SEVERITY_DOT: Record<NotificationSeverity, string> = {
  critical: 'bg-rose-400',
  warning: 'bg-amber-400',
  info: 'bg-sky-400',
  recovery: 'bg-emerald-400',
};

export const COOLDOWN_PRESETS = [
  { label: '5m', ms: 5 * 60_000 },
  { label: '15m', ms: 15 * 60_000 },
  { label: '30m', ms: 30 * 60_000 },
  { label: '1h', ms: 60 * 60_000 },
];

export const SNOOZE_PRESETS = [
  { label: '1h', minutes: 60 },
  { label: '4h', minutes: 240 },
  { label: '24h', minutes: 1440 },
];

export const HOUR_OPTIONS = Array.from({ length: 24 }, (_, h) => ({
  value: String(h),
  label: `${String(h).padStart(2, '0')}:00`,
}));

export const BROWSER_PUSH_KEY = 'porchlight_browser_push_v1';

export function ProviderIcon({ kind, className = 'w-4 h-4' }: { kind: NotificationChannelKind; className?: string }) {
  switch (kind) {
    case 'ntfy':
      return <Radio className={className} />;
    case 'telegram':
      return <Send className={className} />;
    case 'discord':
      return <MessageSquare className={className} />;
    case 'gotify':
      return <Zap className={className} />;
    case 'webhook':
    default:
      return <Webhook className={className} />;
  }
}

export function Toggle({
  checked,
  disabled,
  label,
  description,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  description?: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex w-full min-h-[44px] sm:min-h-0 min-w-[48px] items-center justify-between gap-3 py-2.5 sm:py-2 text-left cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed group"
    >
      <div className="min-w-0">
        <span className="block text-[14px] sm:text-[12.5px] font-medium ink-1">{label}</span>
        {description && <span className="block mt-0.5 sm:mt-0 text-xs sm:text-[11px] ink-3 leading-snug">{description}</span>}
      </div>
      <span
        aria-hidden="true"
        className={`relative inline-flex h-7 w-12 sm:h-5 sm:w-9 shrink-0 items-center rounded-full border motion-safe:transition-colors duration-200 ${
          checked ? 'bg-emerald-500/25 border-emerald-500/45' : 'surface-chip'
        }`}
      >
        <span
          className={`inline-block h-5 w-5 sm:h-3.5 sm:w-3.5 rounded-full shadow-sm motion-safe:transition-transform duration-200 ${
            checked ? 'translate-x-[23px] sm:translate-x-4 bg-emerald-400' : 'translate-x-[3px] sm:translate-x-0.5 bg-zinc-400'
          }`}
        />
      </span>
    </button>
  );
}

export function computeDeliveryRate(channels: ReadonlyArray<SanitizedNotificationChannel>): {
  sent: number;
  failed: number;
  ratePct: number | null;
} {
  let sent = 0;
  let failed = 0;
  for (const c of channels) {
    sent += c.sentCount ?? 0;
    failed += c.failedCount ?? 0;
  }
  const total = sent + failed;
  return { sent, failed, ratePct: total > 0 ? Math.round((sent / total) * 100) : null };
}

export interface ChannelFormProps {
  editingId: string | null;
  draft: ChannelDraft;
  setDraft: React.Dispatch<React.SetStateAction<ChannelDraft>>;
  busy: boolean;
  formError: string | null;
  setFormError: (err: string | null) => void;
  onCancel: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const ChannelForm: React.FC<ChannelFormProps> = ({
  editingId,
  draft,
  setDraft,
  busy,
  formError,
  setFormError,
  onCancel,
  onSubmit,
}) => {
  const [secretRevealed, setSecretRevealed] = useState(false);
  const providerMeta = getProviderMeta(draft.kind);

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-base sm:text-sm font-semibold ink-1">
          {editingId ? `Edit ${providerMeta.label} channel` : 'Add notification channel'}
        </h3>
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex min-h-[40px] sm:min-h-0 items-center px-3 sm:px-0 text-sm sm:text-xs font-medium ink-2 sm:ink-3 hover:ink-1 cursor-pointer"
        >
          Cancel
        </button>
      </div>

      {!editingId && (
        <div className="flex flex-wrap gap-2 sm:gap-1.5">
          {NOTIFICATION_PROVIDER_META.map((p) => (
            <button
              key={p.kind}
              type="button"
              onClick={() => {
                setDraft(createEmptyChannelDraft(p.kind));
                setFormError(null);
              }}
              className={`shrink-0 whitespace-nowrap inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-full px-3.5 sm:px-3 py-2 sm:py-1.5 text-xs sm:text-[11px] font-medium cursor-pointer transition ${
                draft.kind === p.kind ? 'liquid-pill ink-1' : 'surface-chip ink-2 hover:ink-1'
              }`}
            >
              <ProviderIcon kind={p.kind} className="w-4 h-4 sm:w-3 sm:h-3" />
              {p.label}
            </button>
          ))}
        </div>
      )}

      <p className="text-[13px] sm:text-[11.5px] ink-3 leading-relaxed sm:leading-snug">{providerMeta.shortHint}</p>

      <div className="space-y-3.5 sm:space-y-3">
        <div className="space-y-1.5 sm:space-y-1">
          <label htmlFor="ntf-name" className="block text-xs sm:text-[11px] font-medium ink-2">
            Display name
          </label>
          <input
            id="ntf-name"
            type="text"
            value={draft.name}
            onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
            placeholder={`My ${providerMeta.label}`}
            className="surface-chip min-h-[44px] sm:min-h-0 w-full rounded-xl px-3.5 sm:px-3 py-2.5 sm:py-2 text-base sm:text-xs ink-1 focus:outline-none"
          />
        </div>

        {providerMeta.endpointLabel && (
          <div className="space-y-1.5 sm:space-y-1">
            <label htmlFor="ntf-endpoint" className="block text-xs sm:text-[11px] font-medium ink-2">
              {providerMeta.endpointLabel}
            </label>
            <input
              id="ntf-endpoint"
              type="url"
              value={draft.endpoint}
              onChange={(e) => setDraft((d) => ({ ...d, endpoint: e.target.value }))}
              placeholder={providerMeta.endpointPlaceholder}
              className="surface-chip min-h-[44px] sm:min-h-0 w-full rounded-xl px-3.5 sm:px-3 py-2.5 sm:py-2 font-mono text-base sm:text-xs ink-1 focus:outline-none"
            />
          </div>
        )}

        {draft.kind === 'ntfy' && (
          <div className="space-y-1.5 sm:space-y-1">
            <label htmlFor="ntf-topic" className="block text-xs sm:text-[11px] font-medium ink-2">
              Topic
            </label>
            <input
              id="ntf-topic"
              type="text"
              value={draft.topic}
              onChange={(e) => setDraft((d) => ({ ...d, topic: e.target.value }))}
              placeholder="homelab-alerts"
              className="surface-chip min-h-[44px] sm:min-h-0 w-full rounded-xl px-3.5 sm:px-3 py-2.5 sm:py-2 font-mono text-base sm:text-xs ink-1 focus:outline-none"
            />
          </div>
        )}

        {draft.kind === 'telegram' && (
          <div className="space-y-1.5 sm:space-y-1">
            <label htmlFor="ntf-chatid" className="block text-xs sm:text-[11px] font-medium ink-2">
              Chat ID
            </label>
            <input
              id="ntf-chatid"
              type="text"
              value={draft.chatId}
              onChange={(e) => setDraft((d) => ({ ...d, chatId: e.target.value }))}
              placeholder="-1001234567890 or numeric user ID"
              className="surface-chip min-h-[44px] sm:min-h-0 w-full rounded-xl px-3.5 sm:px-3 py-2.5 sm:py-2 font-mono text-base sm:text-xs ink-1 focus:outline-none"
            />
            <p className="text-xs sm:text-[10.5px] ink-3">
              Use your numeric user/group chat ID (not the bot&apos;s own @username).
            </p>
          </div>
        )}

        <div className="space-y-1.5 sm:space-y-1">
          <label htmlFor="ntf-secret" className="block text-xs sm:text-[11px] font-medium ink-2">
            {providerMeta.secretLabel}
          </label>
          <div className="relative">
            <input
              id="ntf-secret"
              type={secretRevealed ? 'text' : 'password'}
              value={draft.secret}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setDraft((d) => ({ ...d, secret: e.target.value }))}
              placeholder={editingId ? 'Leave blank to keep saved secret' : providerMeta.secretPlaceholder}
              className="surface-chip min-h-[44px] sm:min-h-0 w-full rounded-xl pl-3.5 pr-12 sm:pl-3 sm:pr-9 py-2.5 sm:py-2 font-mono text-base sm:text-xs ink-1 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setSecretRevealed((r) => !r)}
              aria-label={secretRevealed ? 'Hide secret' : 'Reveal secret'}
              className="absolute right-1 sm:right-2.5 top-1/2 -translate-y-1/2 flex h-10 w-10 sm:h-auto sm:w-auto items-center justify-center rounded-lg ink-3 hover:ink-1 cursor-pointer"
            >
              {secretRevealed ? <EyeOff className="w-4 h-4 sm:w-3.5 sm:h-3.5" /> : <Eye className="w-4 h-4 sm:w-3.5 sm:h-3.5" />}
            </button>
          </div>
        </div>

        {draft.kind === 'webhook' && (
          <div className="space-y-1.5 sm:space-y-1">
            <label htmlFor="ntf-header" className="block text-xs sm:text-[11px] font-medium ink-2">
              Custom Auth Header (optional)
            </label>
            <input
              id="ntf-header"
              type="text"
              value={draft.webhookHeader}
              onChange={(e) => setDraft((d) => ({ ...d, webhookHeader: e.target.value }))}
              placeholder="e.g. X-Webhook-Token"
              className="surface-chip min-h-[44px] sm:min-h-0 w-full rounded-xl px-3.5 sm:px-3 py-2.5 sm:py-2 font-mono text-base sm:text-xs ink-1 focus:outline-none"
            />
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-3 pt-1">
          <div className="space-y-1.5 sm:space-y-1">
            <span className="block text-xs sm:text-[11px] font-medium ink-2">Minimum severity</span>
            <div className="surface-chip grid grid-cols-3 gap-1 sm:gap-0.5 rounded-xl p-1 sm:p-0.5">
              {(['info', 'warning', 'critical'] as NotificationMinSeverity[]).map((sev) => (
                <button
                  key={sev}
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, minSeverity: sev }))}
                  className={`min-h-[40px] sm:min-h-0 rounded-lg py-2 sm:py-1 text-xs sm:text-[10.5px] font-medium capitalize cursor-pointer ${
                    draft.minSeverity === sev ? 'liquid-pill ink-1' : 'ink-3 hover:ink-1'
                  }`}
                >
                  {sev === 'info' ? 'All' : sev === 'warning' ? 'Warn' : 'Crit'}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-end pb-0.5">
            <Toggle
              checked={draft.sendRecovery}
              label="Recoveries"
              onChange={(v) => setDraft((d) => ({ ...d, sendRecovery: v }))}
            />
          </div>
        </div>
      </div>

      {formError && (
        <p role="alert" className="pill-err rounded-xl border px-3.5 py-2.5 sm:px-3 sm:py-2 text-[13px] sm:text-xs">
          {formError}
        </p>
      )}

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="submit"
          disabled={busy}
          className="liquid-pill min-h-[44px] sm:min-h-0 w-full sm:w-auto justify-center inline-flex items-center gap-1.5 rounded-full px-5 sm:px-4 py-2.5 sm:py-1.5 text-sm sm:text-xs font-medium cursor-pointer disabled:opacity-50"
        >
          {busy && <RefreshCw className="w-4 h-4 sm:w-3 sm:h-3 animate-spin" />}
          {editingId ? 'Save changes' : 'Add channel'}
        </button>
      </div>
    </form>
  );
};

export interface RuleTestInput {
  ruleKey?: NotificationRuleKey;
  severity: NotificationSeverity;
  title?: string;
  message?: string;
  channelId?: string;
}

export function useNotificationsState({
  active,
  demoMode,
  staticDemo,
  readOnly,
  liveVersion = 0,
  onUnreadChange,
}: {
  active: boolean;
  demoMode: boolean;
  staticDemo: boolean;
  readOnly: boolean;
  liveVersion?: number;
  onUnreadChange?: (count: number) => void;
}) {
  const [snapshot, setSnapshot] = useState<NotificationsSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [dryRun, setDryRun] = useState<NotificationDryRunResult | null>(null);
  const [browserPushEnabled, setBrowserPushEnabled] = useState(() => {
    try {
      return localStorage.getItem(BROWSER_PUSH_KEY) === '1';
    } catch {
      return false;
    }
  });

  const isDemo = staticDemo || demoMode;
  const qs = demoMode ? '?demo=1' : '';
  const snapshotSeqRef = useRef(0);

  const applySnapshot = useCallback(
    (next: NotificationsSnapshot) => {
      snapshotSeqRef.current += 1;
      setSnapshot(next);
      onUnreadChange?.(next.unreadCount);
    },
    [onUnreadChange],
  );

  const loadSnapshot = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (staticDemo) {
        setSnapshot((prev) => {
          const next = prev ?? buildStaticDemoNotificationsSnapshot();
          onUnreadChange?.(next.unreadCount);
          return next;
        });
        return;
      }
      const seq = ++snapshotSeqRef.current;
      if (!opts?.silent) setLoading(true);
      try {
        const res = await fetch(`/api/notifications${qs}`);
        if (!res.ok) throw new Error(`Failed to load notifications (${res.status})`);
        const data = (await res.json()) as NotificationsSnapshot;
        if (seq === snapshotSeqRef.current) {
          applySnapshot(data);
        }
      } catch (err) {
        if (!opts?.silent) {
          setFeedback({ tone: 'err', text: err instanceof Error ? err.message : String(err) });
        }
      } finally {
        if (!opts?.silent) setLoading(false);
      }
    },
    [applySnapshot, onUnreadChange, qs, staticDemo],
  );

  useEffect(() => {
    if (active) {
      setFeedback(null);
      void loadSnapshot();
    }
  }, [active, loadSnapshot]);

  // Silent SSE refresh never resets the active tab, open form, feedback, or loading state.
  useEffect(() => {
    if (active && liveVersion > 0) {
      void loadSnapshot({ silent: true });
    }
  }, [active, liveVersion, loadSnapshot]);

  const effectiveReadOnly = readOnly || Boolean(snapshot?.readOnly);

  const mutateJson = useCallback(
    async (
      key: string,
      url: string,
      method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
      body?: unknown,
    ): Promise<NotificationsSnapshot | null> => {
      setBusyKey(key);
      setFeedback(null);
      try {
        const res = await fetch(`${url}${qs}`, {
          method,
          headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          snapshot?: NotificationsSnapshot;
        } & Partial<NotificationsSnapshot>;
        if (!res.ok) {
          throw new Error(data.error || `Request failed (${res.status})`);
        }
        const nextSnap = data.snapshot ?? (Array.isArray(data.channels) ? (data as NotificationsSnapshot) : null);
        if (nextSnap) applySnapshot(nextSnap);
        return nextSnap;
      } catch (err) {
        setFeedback({ tone: 'err', text: err instanceof Error ? err.message : String(err) });
        return null;
      } finally {
        setBusyKey(null);
      }
    },
    [applySnapshot, qs],
  );

  const handleToggleMaster = async (enabled: boolean) => {
    if (effectiveReadOnly) return;
    if (staticDemo && snapshot) {
      applySnapshot({ ...snapshot, enabled });
      return;
    }
    await mutateJson('master', '/api/notifications/settings', 'PUT', { enabled });
  };

  const handleSnooze = async (durationMinutes: number) => {
    if (effectiveReadOnly) return;
    if (staticDemo && snapshot) {
      applySnapshot({
        ...snapshot,
        mutedUntil: durationMinutes > 0 ? new Date(Date.now() + durationMinutes * 60_000).toISOString() : null,
      });
      return;
    }
    const next = await mutateJson('snooze', '/api/notifications/snooze', 'POST', { durationMinutes });
    if (next) {
      setFeedback({
        tone: 'ok',
        text:
          durationMinutes > 0
            ? `Alerts muted for ${durationMinutes >= 60 ? `${durationMinutes / 60}h` : `${durationMinutes}m`}`
            : 'Alerts resumed',
      });
    }
  };

  const handleAddTargetMute = async (target: string, durationMinutes: number, label?: string, reason?: string) => {
    const cleanTarget = target.trim();
    if (!cleanTarget || effectiveReadOnly) return false;
    const cleanReason = reason?.trim() || undefined;
    if (staticDemo && snapshot) {
      const mutes = [
        ...(snapshot.targetMutes || []).filter((m) => m.target !== cleanTarget),
        {
          target: cleanTarget,
          label,
          reason: cleanReason,
          mutedUntil: new Date(Date.now() + durationMinutes * 60_000).toISOString(),
        },
      ];
      applySnapshot({ ...snapshot, targetMutes: mutes });
      setFeedback({ tone: 'ok', text: `Muted ${label || cleanTarget}` });
      return true;
    }
    const next = await mutateJson('add-mute', '/api/notifications/mutes', 'POST', {
      target: cleanTarget,
      label,
      durationMinutes,
      reason: cleanReason,
    });
    if (next) {
      setFeedback({ tone: 'ok', text: `Muted ${label || cleanTarget}` });
      return true;
    }
    return false;
  };

  const handleRemoveTargetMute = async (target: string) => {
    if (effectiveReadOnly) return;
    if (staticDemo && snapshot) {
      applySnapshot({
        ...snapshot,
        targetMutes: (snapshot.targetMutes || []).filter((m) => m.target !== target),
      });
      return;
    }
    await mutateJson(`rm-mute-${target}`, `/api/notifications/mutes/${encodeURIComponent(target)}`, 'DELETE');
  };

  const handleRetryDelivery = async (entryId: string, channelId?: string) => {
    if (effectiveReadOnly) return;
    if (staticDemo && snapshot) {
      const history = snapshot.history.map((h) =>
        h.id !== entryId
          ? h
          : {
              ...h,
              deliveries: h.deliveries.map((d) =>
                !channelId || d.channelId === channelId ? { ...d, ok: true, status: 200, error: undefined, latencyMs: 64 } : d,
              ),
            },
      );
      applySnapshot({ ...snapshot, history });
      setFeedback({ tone: 'ok', text: 'Simulated retry succeeded' });
      return;
    }
    setBusyKey(`retry-${entryId}`);
    setFeedback(null);
    try {
      const res = await fetch(`/api/notifications/history/${encodeURIComponent(entryId)}/retry${qs}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(channelId ? { channelId } : {}),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        entry?: { deliveries?: Array<{ ok: boolean; error?: string; channelName?: string }> };
        snapshot?: NotificationsSnapshot;
      };
      if (!res.ok) throw new Error(data.error || `Retry failed (${res.status})`);
      if (data.snapshot) applySnapshot(data.snapshot);
      if (data.ok) {
        setFeedback({ tone: 'ok', text: 'Retry delivered successfully' });
      } else {
        const failed = data.entry?.deliveries?.find((d) => !d.ok);
        setFeedback({
          tone: 'err',
          text: failed?.error
            ? `${failed.channelName || 'Channel'}: ${failed.error}`
            : 'Retry still failing — check channel error',
        });
      }
    } catch (err) {
      setFeedback({ tone: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDryRun = async () => {
    setBusyKey('dry-run');
    setFeedback(null);
    if (staticDemo) {
      setDryRun({
        evaluatedAt: new Date().toISOString(),
        inQuietHours: false,
        globallyMuted: Boolean(formatMuteRemaining(snapshot?.mutedUntil ?? null)),
        wouldFireCount: 1,
        items: [
          {
            key: 'app-down:radarr',
            ruleKey: 'appDown',
            title: 'Service unreachable: radarr',
            severity: 'warning',
            targetChannelNames: (snapshot?.channels || []).filter((c) => c.enabled).map((c) => c.name),
          },
        ],
      });
      setBusyKey(null);
      return;
    }
    try {
      const res = await fetch(`/api/notifications/dry-run${qs}`);
      if (!res.ok) throw new Error(`Preview failed (${res.status})`);
      setDryRun((await res.json()) as NotificationDryRunResult);
    } catch (err) {
      setFeedback({ tone: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleBrowserPush = async (next: boolean) => {
    if (!next) {
      setBrowserPushEnabled(false);
      try {
        localStorage.setItem(BROWSER_PUSH_KEY, '0');
      } catch {
        // ignore
      }
      return;
    }
    if (typeof Notification === 'undefined') {
      setFeedback({ tone: 'err', text: 'Browser notifications are not supported in this browser' });
      return;
    }
    const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (perm === 'granted') {
      setBrowserPushEnabled(true);
      try {
        localStorage.setItem(BROWSER_PUSH_KEY, '1');
      } catch {
        // ignore
      }
      setFeedback({ tone: 'ok', text: 'Browser push alerts enabled for critical events' });
    } else {
      setFeedback({ tone: 'err', text: 'Browser notification permission denied' });
    }
  };

  const handleAck = async (id?: string) => {
    if (effectiveReadOnly) return;
    if (staticDemo && snapshot) {
      const history = snapshot.history.map((h) => (!id || h.id === id ? { ...h, acknowledged: true } : h));
      applySnapshot({
        ...snapshot,
        history,
        unreadCount: history.filter((h) => !h.acknowledged && h.severity !== 'recovery').length,
      });
      return;
    }
    await mutateJson(id ? `ack-${id}` : 'ack-all', '/api/notifications/history/ack', 'POST', id ? { id } : {});
  };

  const handleClearHistory = async () => {
    if (effectiveReadOnly) return;
    if (staticDemo && snapshot) {
      applySnapshot({ ...snapshot, history: [], unreadCount: 0 });
      return;
    }
    await mutateJson('clear', '/api/notifications/history', 'DELETE');
  };

  const handleBroadcastTest = async (input?: RuleTestInput) => {
    if (effectiveReadOnly) return;
    if (staticDemo) {
      setFeedback({ tone: 'ok', text: 'Demo test simulated (no outbound messages sent)' });
      return;
    }
    setBusyKey(input ? 'test-rule' : 'test-all');
    setFeedback(null);
    try {
      const res = await fetch(`/api/notifications/test${qs}`, {
        method: 'POST',
        headers: input ? { 'Content-Type': 'application/json' } : undefined,
        body: input ? JSON.stringify(input) : undefined,
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        snapshot?: NotificationsSnapshot;
        delivery?: { ok: boolean; channelName?: string; latencyMs?: number; error?: string };
        entry?: { deliveries: Array<{ channelName: string; ok: boolean; error?: string }> };
      };
      if (!res.ok) throw new Error(data.error || `Test failed (${res.status})`);
      if (data.snapshot) applySnapshot(data.snapshot);
      if (data.delivery) {
        if (data.delivery.ok) {
          setFeedback({
            tone: 'ok',
            text: `Delivered to ${data.delivery.channelName || 'channel'}${
              data.delivery.latencyMs !== undefined ? ` · ${data.delivery.latencyMs}ms` : ''
            }`,
          });
        } else {
          setFeedback({
            tone: 'err',
            text: `${data.delivery.channelName || 'Channel'}: ${data.delivery.error || 'Delivery failed'}`,
          });
        }
        return;
      }
      if (!data.entry || data.entry.deliveries.length === 0) {
        setFeedback({ tone: 'err', text: 'No enabled channels to test yet' });
      } else {
        const passed = data.entry.deliveries.filter((d) => d.ok).length;
        const firstErr = data.entry.deliveries.find((d) => !d.ok);
        setFeedback({
          tone: passed === data.entry.deliveries.length ? 'ok' : 'err',
          text:
            passed === data.entry.deliveries.length
              ? `Test delivered to ${passed}/${data.entry.deliveries.length} channels`
              : `Delivered ${passed}/${data.entry.deliveries.length}${firstErr?.error ? ` — ${firstErr.channelName}: ${firstErr.error}` : ''}`,
        });
      }
    } catch (err) {
      setFeedback({ tone: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyKey(null);
    }
  };

  const handleTestChannel = async (ch: SanitizedNotificationChannel) => {
    if (effectiveReadOnly) return;
    if (staticDemo) {
      setFeedback({ tone: 'ok', text: `Simulated delivery to ${ch.name} · 42ms` });
      return;
    }
    setBusyKey(`test-${ch.id}`);
    setFeedback(null);
    try {
      const res = await fetch(`/api/notifications/channels/${encodeURIComponent(ch.id)}/test${qs}`, {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        snapshot?: NotificationsSnapshot;
        delivery?: { ok: boolean; latencyMs?: number; error?: string };
      };
      if (!res.ok) throw new Error(data.error || `Test failed (${res.status})`);
      if (data.snapshot) applySnapshot(data.snapshot);
      if (data.delivery?.ok) {
        setFeedback({
          tone: 'ok',
          text: `Delivered to ${ch.name}${data.delivery.latencyMs !== undefined ? ` · ${data.delivery.latencyMs}ms` : ''}`,
        });
      } else {
        setFeedback({
          tone: 'err',
          text: `${ch.name}: ${data.delivery?.error || 'Delivery failed'}`,
        });
      }
    } catch (err) {
      setFeedback({ tone: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleChannel = async (ch: SanitizedNotificationChannel, enabled: boolean) => {
    if (effectiveReadOnly || ch.envManaged) return;
    if (staticDemo && snapshot) {
      applySnapshot({
        ...snapshot,
        channels: snapshot.channels.map((item) => (item.id === ch.id ? { ...item, enabled } : item)),
      });
      return;
    }
    await mutateJson(`toggle-${ch.id}`, `/api/notifications/channels/${encodeURIComponent(ch.id)}`, 'PATCH', {
      enabled,
    });
  };

  const handleDeleteChannel = async (ch: SanitizedNotificationChannel) => {
    if (effectiveReadOnly || ch.envManaged) return;
    if (staticDemo && snapshot) {
      applySnapshot({
        ...snapshot,
        channels: snapshot.channels.filter((item) => item.id !== ch.id),
      });
      return;
    }
    await mutateJson(`del-${ch.id}`, `/api/notifications/channels/${encodeURIComponent(ch.id)}`, 'DELETE');
  };

  const saveChannel = async (
    draft: ChannelDraft,
    editingId: string | null,
  ): Promise<{ ok: boolean; error?: string }> => {
    const isEdit = Boolean(editingId);
    const err = validateChannelDraft(draft, isEdit);
    if (err) return { ok: false, error: err };
    const payload = buildChannelPayload(draft, isEdit);

    if (staticDemo && snapshot) {
      if (isEdit && editingId) {
        applySnapshot({
          ...snapshot,
          channels: snapshot.channels.map((c) =>
            c.id === editingId
              ? {
                  ...c,
                  name: draft.name.trim(),
                  endpoint: draft.kind === 'discord' || draft.kind === 'telegram' ? undefined : draft.endpoint.trim(),
                  topic: draft.topic.trim() || undefined,
                  chatId: draft.chatId.trim() || undefined,
                  minSeverity: draft.minSeverity,
                  sendRecovery: draft.sendRecovery,
                  hasSecret: c.hasSecret || Boolean(draft.secret.trim()),
                }
              : c,
          ),
        });
      } else {
        applySnapshot({
          ...snapshot,
          channels: [
            ...snapshot.channels,
            {
              id: `demo-${Date.now()}`,
              name: draft.name.trim(),
              kind: draft.kind,
              enabled: true,
              minSeverity: draft.minSeverity,
              sendRecovery: draft.sendRecovery,
              endpoint: draft.kind === 'discord' || draft.kind === 'telegram' ? undefined : draft.endpoint.trim(),
              topic: draft.topic.trim() || undefined,
              chatId: draft.chatId.trim() || undefined,
              hasSecret: Boolean(draft.secret.trim()),
              createdAt: new Date().toISOString(),
            },
          ],
        });
      }
      setFeedback({ tone: 'ok', text: 'Updated in static demo (no disk write)' });
      return { ok: true };
    }

    const next = await mutateJson(
      'save-channel',
      isEdit ? `/api/notifications/channels/${encodeURIComponent(editingId!)}` : '/api/notifications/channels',
      isEdit ? 'PATCH' : 'POST',
      payload,
    );
    if (next) {
      setFeedback({ tone: 'ok', text: isEdit ? 'Channel updated' : 'Channel added' });
      return { ok: true };
    }
    return { ok: false };
  };

  const handleRuleUpdate = async (
    patch: Partial<Omit<NotificationRulesConfig, 'quietHours' | 'escalation' | 'digest'>> & {
      quietHours?: Partial<NotificationRulesConfig['quietHours']>;
      escalation?: Partial<NonNullable<NotificationRulesConfig['escalation']>>;
      digest?: Partial<NonNullable<NotificationRulesConfig['digest']>>;
    },
  ) => {
    if (!snapshot || effectiveReadOnly) return;
    const nextRules: NotificationRulesConfig = {
      ...snapshot.rules,
      ...patch,
      quietHours: {
        ...snapshot.rules.quietHours,
        ...(patch.quietHours ?? {}),
      },
      escalation: {
        enabled: snapshot.rules.escalation?.enabled ?? false,
        afterMinutes: snapshot.rules.escalation?.afterMinutes ?? 15,
        channelIds: snapshot.rules.escalation?.channelIds ?? [],
        ...(patch.escalation ?? {}),
      },
      digest: {
        enabled: snapshot.rules.digest?.enabled ?? false,
        frequency: snapshot.rules.digest?.frequency ?? 'daily',
        hour: snapshot.rules.digest?.hour ?? 9,
        channelIds: snapshot.rules.digest?.channelIds ?? [],
        ...(patch.digest ?? {}),
      },
      ruleChannels: patch.ruleChannels ?? snapshot.rules.ruleChannels,
    };
    if (staticDemo) {
      applySnapshot({ ...snapshot, rules: nextRules });
      return;
    }
    await mutateJson('rules', '/api/notifications/settings', 'PUT', { rules: patch });
  };

  const toggleRuleChannel = (ruleKey: NotificationRuleKey, channelId: string) => {
    if (!snapshot || effectiveReadOnly) return;
    const cur = snapshot.rules.ruleChannels?.[ruleKey] ?? [];
    const nextIds = cur.includes(channelId) ? cur.filter((id) => id !== channelId) : [...cur, channelId];
    const nextMap = new Map(Object.entries(snapshot.rules.ruleChannels ?? {}));
    if (nextIds.length > 0) nextMap.set(ruleKey, nextIds);
    else nextMap.delete(ruleKey);
    void handleRuleUpdate({
      ruleChannels: Object.fromEntries(nextMap) as Partial<Record<NotificationRuleKey, string[]>>,
    });
  };

  return {
    snapshot,
    loading,
    busyKey,
    feedback,
    setFeedback,
    dryRun,
    setDryRun,
    browserPushEnabled,
    isDemo,
    effectiveReadOnly,
    loadSnapshot,
    handleToggleMaster,
    handleSnooze,
    handleAddTargetMute,
    handleRemoveTargetMute,
    handleRetryDelivery,
    handleDryRun,
    handleToggleBrowserPush,
    handleAck,
    handleClearHistory,
    handleBroadcastTest,
    handleTestChannel,
    handleToggleChannel,
    handleDeleteChannel,
    saveChannel,
    handleRuleUpdate,
    toggleRuleChannel,
  };
}
