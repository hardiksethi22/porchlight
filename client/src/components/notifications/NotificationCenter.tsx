import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  Eye,
  EyeOff,
  FlaskConical,
  Lock,
  MessageSquare,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Shield,
  SlidersHorizontal,
  Trash2,
  Webhook,
  Zap,
} from 'lucide-react';
import type {
  NotificationAlertSource,
  NotificationChannelKind,
  NotificationDryRunResult,
  NotificationMinSeverity,
  NotificationQuietDaysMode,
  NotificationRuleKey,
  NotificationRulesConfig,
  NotificationSeverity,
  NotificationsSnapshot,
  SanitizedNotificationChannel,
} from '../../../../shared/notifications';
import { formatRelativeTimestamp } from '../../utils/health';
import {
  buildChannelPayload,
  buildStaticDemoNotificationsSnapshot,
  COMMON_TIMEZONES,
  createEmptyChannelDraft,
  formatMuteRemaining,
  getProviderMeta,
  NOTIFICATION_PROVIDER_META,
  NOTIFICATION_RULE_META,
  validateChannelDraft,
  type ChannelDraft,
} from '../../utils/notifications';
import { usePrivacy } from '../../utils/privacy';
import { DetailSideCard } from '../DetailSideCard';
import { GlassSelect } from '../GlassSelect';

export type NotificationCenterTab = 'inbox' | 'channels' | 'rules';
type InboxFilter = 'all' | 'unread' | 'critical' | 'failed';

interface NotificationCenterProps {
  open: boolean;
  initialTab?: NotificationCenterTab;
  demoMode: boolean;
  staticDemo: boolean;
  readOnly: boolean;
  /** Bumped by App.tsx whenever the SSE stream emits a live notification event. */
  liveVersion?: number;
  knownTargets?: Array<{ value: string; label: string; hint?: string }>;
  onNavigateSource?: (source: NotificationAlertSource) => void;
  onUnreadChange?: (count: number) => void;
  onClose: () => void;
}

const SEVERITY_DOT: Record<NotificationSeverity, string> = {
  critical: 'bg-rose-400',
  warning: 'bg-amber-400',
  info: 'bg-sky-400',
  recovery: 'bg-emerald-400',
};

const COOLDOWN_PRESETS = [
  { label: '5m', ms: 5 * 60_000 },
  { label: '15m', ms: 15 * 60_000 },
  { label: '30m', ms: 30 * 60_000 },
  { label: '1h', ms: 60 * 60_000 },
];

const SNOOZE_PRESETS = [
  { label: '1h', minutes: 60 },
  { label: '4h', minutes: 240 },
  { label: '24h', minutes: 1440 },
];

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, h) => ({
  value: String(h),
  label: `${String(h).padStart(2, '0')}:00`,
}));

const BROWSER_PUSH_KEY = 'porchlight_browser_push_v1';

function ProviderIcon({ kind, className = 'w-4 h-4' }: { kind: NotificationChannelKind; className?: string }) {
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

function Toggle({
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
      className="flex w-full items-center justify-between gap-3 py-2 text-left cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed group"
    >
      <div className="min-w-0">
        <span className="block text-[12.5px] font-medium ink-1">{label}</span>
        {description && <span className="block text-[11px] ink-3 leading-snug">{description}</span>}
      </div>
      <span
        aria-hidden="true"
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border motion-safe:transition-colors duration-200 ${
          checked ? 'bg-emerald-500/25 border-emerald-500/45' : 'surface-chip'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 rounded-full shadow-sm motion-safe:transition-transform duration-200 ${
            checked ? 'translate-x-4 bg-emerald-400' : 'translate-x-0.5 bg-zinc-400'
          }`}
        />
      </span>
    </button>
  );
}

export const NotificationCenter: React.FC<NotificationCenterProps> = ({
  open,
  initialTab = 'inbox',
  demoMode,
  staticDemo,
  readOnly,
  liveVersion = 0,
  knownTargets = [],
  onNavigateSource,
  onUnreadChange,
  onClose,
}) => {
  const privacy = usePrivacy();
  const [tab, setTab] = useState<NotificationCenterTab>(initialTab);
  const [snapshot, setSnapshot] = useState<NotificationsSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  // Inbox filters
  const [inboxFilter, setInboxFilter] = useState<InboxFilter>('all');
  const [inboxQuery, setInboxQuery] = useState('');

  // Channel add/edit form
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [draft, setDraft] = useState<ChannelDraft>(() => createEmptyChannelDraft('ntfy'));
  const [secretRevealed, setSecretRevealed] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Rules enhancements
  const [muteTarget, setMuteTarget] = useState('');
  const [muteDuration, setMuteDuration] = useState('120');
  const [dryRun, setDryRun] = useState<NotificationDryRunResult | null>(null);
  const [expandedRouteRule, setExpandedRouteRule] = useState<NotificationRuleKey | null>(null);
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
    if (open) {
      setTab(initialTab);
      setFeedback(null);
      void loadSnapshot();
    }
  }, [open, initialTab, loadSnapshot]);

  useEffect(() => {
    if (open && liveVersion > 0) {
      void loadSnapshot({ silent: true });
    }
  }, [open, liveVersion, loadSnapshot]);

  const effectiveReadOnly = readOnly || Boolean(snapshot?.readOnly);

  const mutateJson = async (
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
  };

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
        text: durationMinutes > 0 ? `Alerts muted for ${durationMinutes >= 60 ? `${durationMinutes / 60}h` : `${durationMinutes}m`}` : 'Alerts resumed',
      });
    }
  };

  const handleAddTargetMute = async () => {
    const target = (muteTarget || knownTargets[0]?.value || '').trim();
    if (!target || effectiveReadOnly) return;
    const durationMinutes = Number(muteDuration) || 120;
    const label = knownTargets.find((t) => t.value === target)?.label;
    if (staticDemo && snapshot) {
      const mutes = [
        ...(snapshot.targetMutes || []).filter((m) => m.target !== target),
        { target, label, mutedUntil: new Date(Date.now() + durationMinutes * 60_000).toISOString() },
      ];
      applySnapshot({ ...snapshot, targetMutes: mutes });
      setFeedback({ tone: 'ok', text: `Muted ${label || target}` });
      return;
    }
    const next = await mutateJson('add-mute', '/api/notifications/mutes', 'POST', {
      target,
      label,
      durationMinutes,
    });
    if (next) setFeedback({ tone: 'ok', text: `Muted ${label || target}` });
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
        snapshot?: NotificationsSnapshot;
      };
      if (!res.ok) throw new Error(data.error || `Retry failed (${res.status})`);
      if (data.snapshot) applySnapshot(data.snapshot);
      setFeedback({
        tone: data.ok ? 'ok' : 'err',
        text: data.ok ? 'Retry delivered successfully' : 'Retry still failing — check channel error',
      });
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

  const handleBroadcastTest = async () => {
    if (effectiveReadOnly) return;
    if (staticDemo) {
      setFeedback({ tone: 'ok', text: 'Demo test simulated (no outbound messages sent)' });
      return;
    }
    setBusyKey('test-all');
    setFeedback(null);
    try {
      const res = await fetch(`/api/notifications/test${qs}`, { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        snapshot?: NotificationsSnapshot;
        entry?: { deliveries: Array<{ channelName: string; ok: boolean; error?: string }> };
      };
      if (!res.ok) throw new Error(data.error || `Test failed (${res.status})`);
      if (data.snapshot) applySnapshot(data.snapshot);
      if (!data.entry || data.entry.deliveries.length === 0) {
        setFeedback({ tone: 'err', text: 'No enabled channels to test yet' });
      } else {
        const passed = data.entry.deliveries.filter((d) => d.ok).length;
        setFeedback({
          tone: passed === data.entry.deliveries.length ? 'ok' : 'err',
          text: `Test delivered to ${passed}/${data.entry.deliveries.length} channels`,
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

  const openAddForm = (kind: NotificationChannelKind = 'ntfy') => {
    setEditingId(null);
    setDraft(createEmptyChannelDraft(kind));
    setSecretRevealed(false);
    setFormError(null);
    setFormOpen(true);
  };

  const openEditForm = (ch: SanitizedNotificationChannel) => {
    setEditingId(ch.id);
    setDraft({
      kind: ch.kind,
      name: ch.name,
      endpoint: ch.endpoint ?? '',
      topic: ch.topic ?? '',
      chatId: ch.chatId ?? '',
      webhookHeader: ch.webhookHeader ?? '',
      secret: '',
      minSeverity: ch.minSeverity,
      sendRecovery: ch.sendRecovery,
    });
    setSecretRevealed(false);
    setFormError(null);
    setFormOpen(true);
  };

  const handleSaveChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    const isEdit = Boolean(editingId);
    const err = validateChannelDraft(draft, isEdit);
    if (err) {
      setFormError(err);
      return;
    }
    setFormError(null);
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
      setFormOpen(false);
      setEditingId(null);
      setFeedback({ tone: 'ok', text: 'Updated in static demo (no disk write)' });
      return;
    }

    const next = await mutateJson(
      'save-channel',
      isEdit ? `/api/notifications/channels/${encodeURIComponent(editingId!)}` : '/api/notifications/channels',
      isEdit ? 'PATCH' : 'POST',
      payload,
    );
    if (next) {
      setFormOpen(false);
      setEditingId(null);
      setFeedback({ tone: 'ok', text: isEdit ? 'Channel updated' : 'Channel added' });
    }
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
    const nextMap = { ...(snapshot.rules.ruleChannels ?? {}) };
    if (nextIds.length > 0) nextMap[ruleKey] = nextIds;
    else delete nextMap[ruleKey];
    void handleRuleUpdate({ ruleChannels: nextMap });
  };

  const filteredHistory = useMemo(() => {
    const items = snapshot?.history ?? [];
    const q = inboxQuery.trim().toLowerCase();
    return items.filter((entry) => {
      if (inboxFilter === 'unread' && (entry.acknowledged || entry.severity === 'recovery')) return false;
      if (inboxFilter === 'critical' && entry.severity !== 'critical') return false;
      if (inboxFilter === 'failed' && !entry.deliveries.some((d) => !d.ok)) return false;
      if (q) {
        return (
          entry.title.toLowerCase().includes(q) ||
          entry.message.toLowerCase().includes(q) ||
          entry.key.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [snapshot?.history, inboxFilter, inboxQuery]);

  const muteLabel = formatMuteRemaining(snapshot?.mutedUntil ?? null);
  const enabledChannelCount = snapshot?.channels.filter((c) => c.enabled).length ?? 0;
  const providerMeta = getProviderMeta(draft.kind);
  const browserTz = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  }, []);
  const tzOptions = useMemo(() => {
    const set = new Set<string>([browserTz, ...COMMON_TIMEZONES]);
    return Array.from(set).map((tz) => ({ value: tz, label: tz }));
  }, [browserTz]);

  return (
    <DetailSideCard
      open={open}
      onClose={onClose}
      title="Notifications"
      subtitle={
        muteLabel
          ? `Muted · ${muteLabel}`
          : snapshot
            ? `${enabledChannelCount} active channel${enabledChannelCount === 1 ? '' : 's'}${snapshot.unreadCount > 0 ? ` · ${snapshot.unreadCount} unread` : ''}`
            : 'Alert inbox & delivery channels'
      }
      footer={
        tab === 'inbox' && snapshot && snapshot.history.length > 0 && !effectiveReadOnly ? (
          <div className="flex w-full items-center justify-between gap-2">
            <button
              type="button"
              disabled={busyKey === 'clear'}
              onClick={() => void handleClearHistory()}
              className="surface-chip inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ink-2 hover:ink-1 cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear log
            </button>
            {snapshot.unreadCount > 0 && (
              <button
                type="button"
                disabled={busyKey === 'ack-all'}
                onClick={() => void handleAck()}
                className="liquid-pill inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Mark all read
              </button>
            )}
          </div>
        ) : undefined
      }
    >
      <div className="space-y-4">
        {/* Clean 3-tab Segmented Bar */}
        <div className="surface-chip grid grid-cols-3 gap-1 rounded-2xl p-1" role="tablist" aria-label="Notification control center sections">
          {([
            { id: 'inbox', label: 'Inbox', icon: Bell, badge: snapshot?.unreadCount || 0 },
            { id: 'channels', label: 'Channels', icon: Send, badge: 0 },
            { id: 'rules', label: 'Rules', icon: SlidersHorizontal, badge: 0 },
          ] as const).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setTab(item.id);
                  setFormOpen(false);
                }}
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                  active ? 'liquid-pill ink-1' : 'ink-2 hover:ink-1'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{item.label}</span>
                {item.badge > 0 && (
                  <span className="rounded-full bg-rose-500/20 text-rose-300 px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {effectiveReadOnly && (
          <div className="pill-warn flex items-center gap-2 rounded-2xl border px-3 py-2 text-[11.5px]">
            <Shield className="w-3.5 h-3.5 shrink-0" />
            <span>Read-only mode active. Changes and test sends are disabled.</span>
          </div>
        )}

        {feedback && (
          <div
            role={feedback.tone === 'err' ? 'alert' : 'status'}
            className={`rounded-2xl border px-3 py-2 text-xs ${feedback.tone === 'err' ? 'pill-err' : 'pill-ok'}`}
          >
            {privacy.redactText(feedback.text)}
          </div>
        )}

        {loading && !snapshot && (
          <div className="space-y-3 py-2" aria-label="Loading notifications">
            {[0, 1, 2].map((i) => (
              <div key={i} className="surface-chip h-16 rounded-2xl animate-pulse opacity-60" />
            ))}
          </div>
        )}

        {/* TAB 1: INBOX */}
        {tab === 'inbox' && snapshot && (
          <div className="space-y-3.5">
            {/* Quick Controls: Snooze + Send Test */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--surface-border)]">
              <div className="flex flex-wrap items-center gap-1.5">
                {muteLabel ? (
                  <button
                    type="button"
                    disabled={effectiveReadOnly || busyKey === 'snooze'}
                    onClick={() => void handleSnooze(0)}
                    className="pill-warn inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium cursor-pointer disabled:opacity-50"
                  >
                    <BellOff className="w-3 h-3" />
                    Resume ({muteLabel})
                  </button>
                ) : (
                  <>
                    <span className="text-[11px] ink-3 mr-0.5">Mute</span>
                    {SNOOZE_PRESETS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        disabled={effectiveReadOnly || busyKey === 'snooze'}
                        onClick={() => void handleSnooze(p.minutes)}
                        className="surface-chip rounded-full px-2.5 py-1 text-[11px] font-medium ink-2 hover:ink-1 cursor-pointer disabled:opacity-50"
                      >
                        {p.label}
                      </button>
                    ))}
                  </>
                )}
              </div>

              <button
                type="button"
                disabled={effectiveReadOnly || busyKey === 'test-all' || enabledChannelCount === 0}
                onClick={() => void handleBroadcastTest()}
                className="surface-chip inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium ink-1 cursor-pointer disabled:opacity-40"
              >
                {busyKey === 'test-all' ? (
                  <RefreshCw className="w-3 h-3 animate-spin" />
                ) : (
                  <Send className="w-3 h-3" />
                )}
                Send test
              </button>
            </div>

            {/* Filter pills + search */}
            {snapshot.history.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {([
                    { id: 'all', label: 'All' },
                    { id: 'unread', label: 'Unread' },
                    { id: 'critical', label: 'Critical' },
                    { id: 'failed', label: 'Failed' },
                  ] as const).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      aria-pressed={inboxFilter === f.id}
                      onClick={() => setInboxFilter(f.id)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-medium cursor-pointer transition ${
                        inboxFilter === f.id ? 'liquid-pill ink-1' : 'surface-chip ink-3 hover:ink-1'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 ink-3 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={inboxQuery}
                    onChange={(e) => setInboxQuery(e.target.value)}
                    placeholder="Filter alerts…"
                    aria-label="Filter alert history"
                    className="surface-chip w-full rounded-xl pl-8 pr-3 py-1.5 text-xs ink-1 placeholder:text-zinc-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {enabledChannelCount === 0 && (
              <div className="liquid-glass-subtle rounded-2xl p-4 text-center space-y-2.5">
                <p className="text-xs ink-2">
                  Connect ntfy, Telegram, Discord, Gotify, or a webhook/Slack URL to receive alerts.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setTab('channels');
                    if (!effectiveReadOnly) openAddForm('ntfy');
                  }}
                  className="liquid-pill inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add channel
                </button>
              </div>
            )}

            {filteredHistory.length === 0 ? (
              <div className="py-10 text-center space-y-1.5">
                <Bell className="w-6 h-6 ink-3 mx-auto opacity-50" />
                <p className="text-xs font-medium ink-2">
                  {snapshot.history.length === 0 ? 'All quiet' : 'No matching alerts'}
                </p>
                <p className="text-[11px] ink-3">
                  {snapshot.history.length === 0
                    ? 'Recent alerts and recoveries will appear here.'
                    : 'Adjust the filter or search query.'}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[var(--surface-border)]">
                {filteredHistory.map((entry) => {
                  const hasFailedDelivery = entry.deliveries.some((d) => !d.ok);
                  return (
                    <div
                      key={entry.id}
                      className={`py-3 flex items-start justify-between gap-3 ${entry.acknowledged ? 'opacity-70' : ''}`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <span
                          className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${SEVERITY_DOT[entry.severity]}`}
                          aria-hidden="true"
                        />
                        <div className="min-w-0 space-y-1 flex-1">
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <span className="text-[12.5px] font-medium ink-1 leading-snug">
                              {privacy.redactText(entry.title)}
                            </span>
                            <span className="font-mono text-[10.5px] ink-3 shrink-0">
                              {formatRelativeTimestamp(entry.timestamp) || 'just now'}
                            </span>
                          </div>
                          <p className="text-[11.5px] ink-3 leading-snug">
                            {privacy.redactText(entry.message)}
                          </p>
                          {entry.deliveries.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              {entry.deliveries.map((d) => (
                                <span
                                  key={`${entry.id}-${d.channelId}`}
                                  title={d.error ? privacy.redactText(d.error) : d.latencyMs !== undefined ? `${d.latencyMs}ms` : 'Sent'}
                                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                                    d.ok ? 'pill-ok' : 'pill-err'
                                  }`}
                                >
                                  <ProviderIcon kind={d.kind} className="w-2.5 h-2.5" />
                                  <span>{d.channelName}</span>
                                  {!d.ok && d.error && (
                                    <span className="opacity-85">· {privacy.redactText(d.error)}</span>
                                  )}
                                </span>
                              ))}
                              {hasFailedDelivery && !effectiveReadOnly && (
                                <button
                                  type="button"
                                  disabled={busyKey === `retry-${entry.id}`}
                                  onClick={() => void handleRetryDelivery(entry.id)}
                                  className="surface-chip inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ink-1 cursor-pointer disabled:opacity-50"
                                >
                                  <RotateCcw className={`w-2.5 h-2.5 ${busyKey === `retry-${entry.id}` ? 'animate-spin' : ''}`} />
                                  Retry
                                </button>
                              )}
                              {entry.source && onNavigateSource && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onNavigateSource(entry.source!);
                                    onClose();
                                  }}
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10.5px] font-medium ink-2 hover:ink-1 cursor-pointer"
                                >
                                  Open <ArrowRight className="w-2.5 h-2.5" />
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                      {!entry.acknowledged && !effectiveReadOnly && (
                        <button
                          type="button"
                          onClick={() => void handleAck(entry.id)}
                          aria-label={`Acknowledge ${entry.title}`}
                          title="Acknowledge"
                          className="surface-chip flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ink-3 hover:ink-1 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: CHANNELS */}
        {tab === 'channels' && snapshot && (
          <div className="space-y-4">
            {!formOpen ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs ink-3">
                    {snapshot.channels.length === 0
                      ? 'No channels configured'
                      : `${enabledChannelCount}/${snapshot.channels.length} enabled`}
                  </p>
                  {!effectiveReadOnly && (
                    <button
                      type="button"
                      onClick={() => openAddForm('ntfy')}
                      className="liquid-pill inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add channel
                    </button>
                  )}
                </div>

                {snapshot.channels.length === 0 ? (
                  <div className="grid grid-cols-1 gap-2">
                    {NOTIFICATION_PROVIDER_META.map((p) => (
                      <button
                        key={p.kind}
                        type="button"
                        disabled={effectiveReadOnly}
                        onClick={() => openAddForm(p.kind)}
                        className="liquid-glass-subtle flex items-center justify-between gap-3 rounded-2xl px-3.5 py-3 text-left hover:bg-white/[0.045] transition cursor-pointer disabled:opacity-50"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="surface-chip flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ink-1">
                            <ProviderIcon kind={p.kind} />
                          </span>
                          <div className="min-w-0">
                            <span className="block text-xs font-semibold ink-1">{p.label}</span>
                            <span className="block text-[11px] ink-3 truncate">{p.shortHint}</span>
                          </div>
                        </div>
                        <Plus className="w-4 h-4 ink-3 shrink-0" />
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--surface-border)]">
                    {snapshot.channels.map((ch) => (
                      <div key={ch.id} className="py-3 space-y-2">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <span className="surface-chip mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ink-1">
                              <ProviderIcon kind={ch.kind} />
                            </span>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[13px] font-semibold ink-1 truncate">{ch.name}</span>
                                <span className="surface-chip rounded-full px-2 py-0.5 text-[10px] font-mono ink-3 uppercase">
                                  {ch.kind}
                                </span>
                                {ch.envManaged && (
                                  <span className="badge-sky inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px]">
                                    <Lock className="w-2.5 h-2.5" /> .env
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 text-[11px] font-mono ink-3 truncate">
                                {ch.kind === 'ntfy'
                                  ? `${privacy.redactUrl(ch.endpoint || '')}/${ch.topic || ''}`
                                  : ch.kind === 'telegram'
                                    ? `Chat ${privacy.redactText(ch.chatId || '')}`
                                    : ch.kind === 'discord'
                                      ? 'Webhook stored securely'
                                      : privacy.redactUrl(ch.endpoint || '')}
                              </p>
                              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] ink-3 font-mono tabular-nums">
                                <span>{ch.minSeverity === 'info' ? 'All alerts' : `${ch.minSeverity}+`}</span>
                                <span>·</span>
                                <span>{ch.sendRecovery ? 'Recovery' : 'No recovery'}</span>
                                {(ch.sentCount !== undefined || ch.failedCount !== undefined) && (
                                  <>
                                    <span>·</span>
                                    <span>
                                      {ch.sentCount ?? 0} sent
                                      {(ch.failedCount ?? 0) > 0 && (
                                        <span className="text-rose-400"> · {ch.failedCount} fail</span>
                                      )}
                                    </span>
                                  </>
                                )}
                                {ch.lastLatencyMs !== undefined && <span>· {ch.lastLatencyMs}ms</span>}
                              </div>
                              {ch.lastError && (
                                <p className="mt-0.5 text-[10.5px] text-rose-400 truncate">
                                  Last error: {privacy.redactText(ch.lastError)}
                                </p>
                              )}
                            </div>
                          </div>

                          {!ch.envManaged && (
                            <button
                              type="button"
                              role="switch"
                              aria-checked={ch.enabled}
                              aria-label={`Toggle ${ch.name}`}
                              disabled={effectiveReadOnly || busyKey === `toggle-${ch.id}`}
                              onClick={() => void handleToggleChannel(ch, !ch.enabled)}
                              className={`relative mt-1 inline-flex h-5 w-9 shrink-0 items-center rounded-full border cursor-pointer disabled:opacity-50 ${
                                ch.enabled ? 'bg-emerald-500/25 border-emerald-500/45' : 'surface-chip'
                              }`}
                            >
                              <span
                                className={`inline-block h-3.5 w-3.5 rounded-full motion-safe:transition-transform duration-200 ${
                                  ch.enabled ? 'translate-x-4 bg-emerald-400' : 'translate-x-0.5 bg-zinc-400'
                                }`}
                              />
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 pl-10">
                          <button
                            type="button"
                            disabled={effectiveReadOnly || busyKey === `test-${ch.id}`}
                            onClick={() => void handleTestChannel(ch)}
                            className="surface-chip inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium ink-2 hover:ink-1 cursor-pointer disabled:opacity-50"
                          >
                            {busyKey === `test-${ch.id}` ? (
                              <RefreshCw className="w-3 h-3 animate-spin" />
                            ) : (
                              <Send className="w-3 h-3" />
                            )}
                            Test
                          </button>
                          {!ch.envManaged && !effectiveReadOnly && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditForm(ch)}
                                className="surface-chip inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium ink-2 hover:ink-1 cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" />
                                Edit
                              </button>
                              <button
                                type="button"
                                disabled={busyKey === `del-${ch.id}`}
                                onClick={() => void handleDeleteChannel(ch)}
                                aria-label={`Delete ${ch.name}`}
                                className="surface-chip inline-flex items-center justify-center rounded-full p-1.5 ink-3 hover:text-rose-400 cursor-pointer disabled:opacity-50"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <form onSubmit={(e) => void handleSaveChannel(e)} className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold ink-1">
                    {editingId ? `Edit ${providerMeta.label} channel` : 'Add notification channel'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setFormOpen(false);
                      setEditingId(null);
                    }}
                    className="text-xs ink-3 hover:ink-1 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>

                {!editingId && (
                  <div className="flex flex-wrap gap-1.5">
                    {NOTIFICATION_PROVIDER_META.map((p) => (
                      <button
                        key={p.kind}
                        type="button"
                        onClick={() => {
                          setDraft(createEmptyChannelDraft(p.kind));
                          setFormError(null);
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-medium cursor-pointer transition ${
                          draft.kind === p.kind ? 'liquid-pill ink-1' : 'surface-chip ink-2 hover:ink-1'
                        }`}
                      >
                        <ProviderIcon kind={p.kind} className="w-3 h-3" />
                        {p.label}
                      </button>
                    ))}
                  </div>
                )}

                <p className="text-[11px] ink-3 leading-snug">{providerMeta.shortHint}</p>

                <div className="space-y-3">
                  <div className="space-y-1">
                    <label htmlFor="ntf-name" className="block text-[11px] font-medium ink-2">
                      Display name
                    </label>
                    <input
                      id="ntf-name"
                      type="text"
                      value={draft.name}
                      onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                      placeholder={`My ${providerMeta.label}`}
                      className="surface-chip w-full rounded-xl px-3 py-2 text-xs ink-1 focus:outline-none"
                    />
                  </div>

                  {providerMeta.endpointLabel && (
                    <div className="space-y-1">
                      <label htmlFor="ntf-endpoint" className="block text-[11px] font-medium ink-2">
                        {providerMeta.endpointLabel}
                      </label>
                      <input
                        id="ntf-endpoint"
                        type="url"
                        value={draft.endpoint}
                        onChange={(e) => setDraft((d) => ({ ...d, endpoint: e.target.value }))}
                        placeholder={providerMeta.endpointPlaceholder}
                        className="surface-chip w-full rounded-xl px-3 py-2 font-mono text-xs ink-1 focus:outline-none"
                      />
                    </div>
                  )}

                  {draft.kind === 'ntfy' && (
                    <div className="space-y-1">
                      <label htmlFor="ntf-topic" className="block text-[11px] font-medium ink-2">
                        Topic
                      </label>
                      <input
                        id="ntf-topic"
                        type="text"
                        value={draft.topic}
                        onChange={(e) => setDraft((d) => ({ ...d, topic: e.target.value }))}
                        placeholder="homelab-alerts"
                        className="surface-chip w-full rounded-xl px-3 py-2 font-mono text-xs ink-1 focus:outline-none"
                      />
                    </div>
                  )}

                  {draft.kind === 'telegram' && (
                    <div className="space-y-1">
                      <label htmlFor="ntf-chatid" className="block text-[11px] font-medium ink-2">
                        Chat ID
                      </label>
                      <input
                        id="ntf-chatid"
                        type="text"
                        value={draft.chatId}
                        onChange={(e) => setDraft((d) => ({ ...d, chatId: e.target.value }))}
                        placeholder="-1001234567890 or @channel"
                        className="surface-chip w-full rounded-xl px-3 py-2 font-mono text-xs ink-1 focus:outline-none"
                      />
                    </div>
                  )}

                  <div className="space-y-1">
                    <label htmlFor="ntf-secret" className="block text-[11px] font-medium ink-2">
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
                        className="surface-chip w-full rounded-xl pl-3 pr-9 py-2 font-mono text-xs ink-1 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setSecretRevealed((r) => !r)}
                        aria-label={secretRevealed ? 'Hide secret' : 'Reveal secret'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 ink-3 hover:ink-1 cursor-pointer"
                      >
                        {secretRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  {draft.kind === 'webhook' && (
                    <div className="space-y-1">
                      <label htmlFor="ntf-header" className="block text-[11px] font-medium ink-2">
                        Custom Auth Header (optional)
                      </label>
                      <input
                        id="ntf-header"
                        type="text"
                        value={draft.webhookHeader}
                        onChange={(e) => setDraft((d) => ({ ...d, webhookHeader: e.target.value }))}
                        placeholder="e.g. X-Webhook-Token"
                        className="surface-chip w-full rounded-xl px-3 py-2 font-mono text-xs ink-1 focus:outline-none"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div className="space-y-1">
                      <span className="block text-[11px] font-medium ink-2">Minimum severity</span>
                      <div className="surface-chip grid grid-cols-3 gap-0.5 rounded-xl p-0.5">
                        {(['info', 'warning', 'critical'] as NotificationMinSeverity[]).map((sev) => (
                          <button
                            key={sev}
                            type="button"
                            onClick={() => setDraft((d) => ({ ...d, minSeverity: sev }))}
                            className={`rounded-lg py-1 text-[10.5px] font-medium capitalize cursor-pointer ${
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
                  <p role="alert" className="pill-err rounded-xl border px-3 py-2 text-xs">
                    {formError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={busyKey === 'save-channel'}
                    className="liquid-pill inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-50"
                  >
                    {busyKey === 'save-channel' && <RefreshCw className="w-3 h-3 animate-spin" />}
                    {editingId ? 'Save changes' : 'Add channel'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* TAB 3: RULES */}
        {tab === 'rules' && snapshot && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--surface-border)]">
              <div className="flex-1 min-w-0">
                <Toggle
                  checked={snapshot.enabled}
                  disabled={effectiveReadOnly}
                  label="Notifications enabled"
                  description="Master switch across all channels"
                  onChange={(v) => void handleToggleMaster(v)}
                />
              </div>
              <button
                type="button"
                disabled={busyKey === 'dry-run'}
                onClick={() => void handleDryRun()}
                className="surface-chip inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] font-medium ink-2 hover:ink-1 cursor-pointer shrink-0 disabled:opacity-50"
              >
                <FlaskConical className="w-3.5 h-3.5" />
                Preview
              </button>
            </div>

            {dryRun && (
              <div className="liquid-glass-subtle rounded-2xl p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold ink-1">
                    Dry run · {dryRun.wouldFireCount} would send
                  </span>
                  <button
                    type="button"
                    onClick={() => setDryRun(null)}
                    className="text-[11px] ink-3 hover:ink-1 cursor-pointer"
                  >
                    Hide
                  </button>
                </div>
                {dryRun.items.length === 0 ? (
                  <p className="text-[11px] ink-3">No active alert conditions right now.</p>
                ) : (
                  <div className="space-y-1.5">
                    {dryRun.items.map((item) => (
                      <div key={item.key} className="flex items-start justify-between gap-2 text-[11px]">
                        <span className="ink-1 truncate">{privacy.redactText(item.title)}</span>
                        <span className={item.suppressedReason ? 'ink-3 shrink-0' : 'text-emerald-400 shrink-0'}>
                          {item.suppressedReason || item.targetChannelNames.join(', ')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <Toggle
              checked={browserPushEnabled}
              label="Browser critical alerts"
              description="Show native desktop notifications while this tab is open"
              onChange={(v) => void handleToggleBrowserPush(v)}
            />

            {/* Grouped Rules + Per-Rule Channel Routing */}
            {([
              { id: 'infra', title: 'Infrastructure' },
              { id: 'containers', title: 'Services & Jobs' },
              { id: 'network', title: 'Tailmesh & Security' },
            ] as const).map((group) => (
              <div key={group.id} className="space-y-1 border-t border-[var(--surface-border)] pt-3">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider ink-3 pb-1">
                  {group.title}
                </div>
                <div className="divide-y divide-[var(--surface-border)]">
                  {NOTIFICATION_RULE_META.filter((r) => r.group === group.id).map((meta) => {
                    const routed = snapshot.rules.ruleChannels?.[meta.key] ?? [];
                    const isRoutingOpen = expandedRouteRule === meta.key;
                    return (
                      <div key={meta.key} className="py-0.5">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 min-w-0">
                            <Toggle
                              checked={Boolean(snapshot.rules[meta.key])}
                              disabled={effectiveReadOnly}
                              label={meta.label}
                              description={meta.description}
                              onChange={(v) => void handleRuleUpdate({ [meta.key]: v })}
                            />
                          </div>
                          {snapshot.channels.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setExpandedRouteRule(isRoutingOpen ? null : meta.key)}
                              className={`surface-chip rounded-full px-2 py-0.5 text-[10px] font-mono shrink-0 cursor-pointer ${
                                routed.length > 0 ? 'ink-1' : 'ink-3'
                              }`}
                            >
                              {routed.length > 0 ? `${routed.length}ch` : 'Route'}
                            </button>
                          )}
                        </div>
                        {isRoutingOpen && (
                          <div className="flex flex-wrap gap-1.5 pb-2 pt-0.5">
                            {snapshot.channels.map((ch) => {
                              const active = routed.includes(ch.id);
                              return (
                                <button
                                  key={ch.id}
                                  type="button"
                                  disabled={effectiveReadOnly}
                                  onClick={() => toggleRuleChannel(meta.key, ch.id)}
                                  className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-medium cursor-pointer disabled:opacity-50 ${
                                    active ? 'liquid-pill ink-1' : 'surface-chip ink-3 hover:ink-1'
                                  }`}
                                >
                                  {ch.name}
                                </button>
                              );
                            })}
                            <span className="w-full text-[10px] ink-3">
                              {routed.length === 0 ? 'Using all enabled channels matching severity.' : 'Only selected channels receive this rule.'}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            {/* Thresholds */}
            <div className="space-y-2.5 border-t border-[var(--surface-border)] pt-3">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider ink-3">
                Thresholds & Timing
              </div>
              {[
                { label: 'Disk %', value: snapshot.rules.diskHighPct, opts: [75, 85, 90, 95], key: 'diskHighPct' as const, suffix: '%' },
                { label: 'Temp', value: snapshot.rules.tempHighC, opts: [70, 80, 85, 90], key: 'tempHighC' as const, suffix: '°C' },
                { label: 'Battery', value: snapshot.rules.batteryLowPct, opts: [20, 30, 40, 50], key: 'batteryLowPct' as const, suffix: '%' },
                { label: 'Key expiry', value: snapshot.rules.keyExpiryWarnDays, opts: [7, 14, 30], key: 'keyExpiryWarnDays' as const, suffix: 'd' },
              ].map((t) => (
                <div key={t.key} className="flex items-center justify-between gap-2 text-xs">
                  <span className="ink-2">{t.label}</span>
                  <div className="flex items-center gap-1">
                    {t.opts.map((val) => (
                      <button
                        key={val}
                        type="button"
                        disabled={effectiveReadOnly}
                        onClick={() => void handleRuleUpdate({ [t.key]: val })}
                        className={`rounded-full px-2 py-0.5 font-mono text-[11px] cursor-pointer disabled:opacity-50 ${
                          t.value === val ? 'liquid-pill ink-1' : 'surface-chip ink-3 hover:ink-1'
                        }`}
                      >
                        {val}{t.suffix}
                      </button>
                    ))}
                  </div>
                </div>
              ))}

              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="ink-2">Cooldown</span>
                <div className="flex items-center gap-1">
                  {COOLDOWN_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      disabled={effectiveReadOnly}
                      onClick={() => void handleRuleUpdate({ cooldownMs: p.ms })}
                      className={`rounded-full px-2 py-0.5 font-mono text-[11px] cursor-pointer disabled:opacity-50 ${
                        snapshot.rules.cooldownMs === p.ms ? 'liquid-pill ink-1' : 'surface-chip ink-3 hover:ink-1'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="ink-2">Confirm polls</span>
                <div className="flex items-center gap-1">
                  {[1, 2, 3, 4].map((n) => (
                    <button
                      key={n}
                      type="button"
                      disabled={effectiveReadOnly}
                      onClick={() => void handleRuleUpdate({ debouncePolls: n })}
                      className={`rounded-full w-6 h-6 font-mono text-[11px] cursor-pointer disabled:opacity-50 ${
                        snapshot.rules.debouncePolls === n ? 'liquid-pill ink-1' : 'surface-chip ink-3 hover:ink-1'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Maintenance Mutes */}
            <div className="border-t border-[var(--surface-border)] pt-3 space-y-2.5">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider ink-3">
                Maintenance Mutes
              </div>
              {knownTargets.length > 0 && !effectiveReadOnly && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <GlassSelect
                    className="flex-1 min-w-[130px]"
                    ariaLabel="Select host or app to mute"
                    value={muteTarget || knownTargets[0]?.value || ''}
                    onChange={setMuteTarget}
                    options={knownTargets}
                  />
                  <GlassSelect
                    className="w-24"
                    ariaLabel="Mute duration"
                    value={muteDuration}
                    onChange={setMuteDuration}
                    options={[
                      { value: '60', label: '1h' },
                      { value: '120', label: '2h' },
                      { value: '240', label: '4h' },
                      { value: '1440', label: '24h' },
                    ]}
                  />
                  <button
                    type="button"
                    disabled={busyKey === 'add-mute'}
                    onClick={() => void handleAddTargetMute()}
                    className="liquid-pill rounded-xl px-3 py-2 text-[11px] font-medium cursor-pointer"
                  >
                    Mute
                  </button>
                </div>
              )}
              {(snapshot.targetMutes || []).length > 0 ? (
                <div className="space-y-1.5">
                  {(snapshot.targetMutes || []).map((m) => (
                    <div key={m.target} className="surface-chip flex items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-xs">
                      <span className="truncate ink-1">
                        {privacy.redactText(m.label || m.target)}{' '}
                        <span className="ink-3 font-mono text-[10.5px]">
                          · {formatMuteRemaining(m.mutedUntil) || 'expiring'}
                        </span>
                      </span>
                      {!effectiveReadOnly && (
                        <button
                          type="button"
                          onClick={() => void handleRemoveTargetMute(m.target)}
                          className="text-[10.5px] ink-3 hover:ink-1 cursor-pointer"
                        >
                          Resume
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] ink-3">No active per-host or per-app mutes.</p>
              )}
            </div>

            {/* Quiet Hours with GlassSelect + Timezone + Days */}
            <div className="border-t border-[var(--surface-border)] pt-3 space-y-2">
              <Toggle
                checked={snapshot.rules.quietHours.enabled}
                disabled={effectiveReadOnly}
                label="Quiet hours"
                description="Pause non-critical alerts overnight"
                onChange={(v) => void handleRuleUpdate({ quietHours: { enabled: v } })}
              />
              {snapshot.rules.quietHours.enabled && (
                <div className="space-y-2.5 pl-1">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <span className="text-[10.5px] ink-3">Start</span>
                      <GlassSelect
                        ariaLabel="Quiet hours start"
                        value={String(snapshot.rules.quietHours.startHour)}
                        onChange={(v) => void handleRuleUpdate({ quietHours: { startHour: Number(v) } })}
                        options={HOUR_OPTIONS}
                      />
                    </div>
                    <div className="space-y-1">
                      <span className="text-[10.5px] ink-3">End</span>
                      <GlassSelect
                        ariaLabel="Quiet hours end"
                        value={String(snapshot.rules.quietHours.endHour)}
                        onChange={(v) => void handleRuleUpdate({ quietHours: { endHour: Number(v) } })}
                        options={HOUR_OPTIONS}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <span className="text-[10.5px] ink-3">Timezone</span>
                      <GlassSelect
                        ariaLabel="Quiet hours timezone"
                        value={snapshot.rules.quietHours.timezone || browserTz}
                        onChange={(v) => void handleRuleUpdate({ quietHours: { timezone: v } })}
                        options={tzOptions}
                      />
                    </div>
                    <div className="space-y-1">
                      <span className="text-[10.5px] ink-3">Days</span>
                      <GlassSelect
                        ariaLabel="Quiet hours days"
                        value={snapshot.rules.quietHours.daysMode || 'all'}
                        onChange={(v) => void handleRuleUpdate({ quietHours: { daysMode: v as NotificationQuietDaysMode } })}
                        options={[
                          { value: 'all', label: 'Every day' },
                          { value: 'weekdays', label: 'Weekdays' },
                          { value: 'weekends', label: 'Weekends' },
                        ]}
                      />
                    </div>
                  </div>
                  <Toggle
                    checked={snapshot.rules.quietHours.allowCritical}
                    disabled={effectiveReadOnly}
                    label="Allow critical alerts"
                    onChange={(v) => void handleRuleUpdate({ quietHours: { allowCritical: v } })}
                  />
                </div>
              )}
            </div>

            {/* Escalation & Digest */}
            <div className="border-t border-[var(--surface-border)] pt-3 space-y-1">
              <Toggle
                checked={Boolean(snapshot.rules.escalation?.enabled)}
                disabled={effectiveReadOnly}
                label="Critical escalation"
                description={`Resend unacked critical alerts after ${snapshot.rules.escalation?.afterMinutes ?? 15}m`}
                onChange={(v) => void handleRuleUpdate({ escalation: { enabled: v } })}
              />
              {snapshot.rules.escalation?.enabled && (
                <div className="flex items-center justify-between gap-2 pb-2 text-xs">
                  <span className="ink-3">Delay</span>
                  <div className="flex items-center gap-1">
                    {[10, 15, 30, 60].map((m) => (
                      <button
                        key={m}
                        type="button"
                        disabled={effectiveReadOnly}
                        onClick={() => void handleRuleUpdate({ escalation: { afterMinutes: m } })}
                        className={`rounded-full px-2 py-0.5 font-mono text-[11px] cursor-pointer disabled:opacity-50 ${
                          (snapshot.rules.escalation?.afterMinutes ?? 15) === m ? 'liquid-pill ink-1' : 'surface-chip ink-3 hover:ink-1'
                        }`}
                      >
                        {m}m
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <Toggle
                checked={Boolean(snapshot.rules.digest?.enabled)}
                disabled={effectiveReadOnly}
                label="Summary digest"
                description={`Send ${snapshot.rules.digest?.frequency ?? 'daily'} summary at ${String(snapshot.rules.digest?.hour ?? 9).padStart(2, '0')}:00`}
                onChange={(v) => void handleRuleUpdate({ digest: { enabled: v } })}
              />
              {snapshot.rules.digest?.enabled && (
                <div className="grid grid-cols-2 gap-2 pb-1">
                  <GlassSelect
                    ariaLabel="Digest frequency"
                    value={snapshot.rules.digest.frequency}
                    onChange={(v) => void handleRuleUpdate({ digest: { frequency: v as 'daily' | 'weekly' } })}
                    options={[
                      { value: 'daily', label: 'Daily' },
                      { value: 'weekly', label: 'Weekly' },
                    ]}
                  />
                  <GlassSelect
                    ariaLabel="Digest hour"
                    value={String(snapshot.rules.digest.hour)}
                    onChange={(v) => void handleRuleUpdate({ digest: { hour: Number(v) } })}
                    options={HOUR_OPTIONS}
                  />
                </div>
              )}
            </div>

            {isDemo && (
              <p className="text-[11px] ink-3">
                Demo mode changes stay in browser memory and never send external alerts.
              </p>
            )}
          </div>
        )}
      </div>
    </DetailSideCard>
  );
};
