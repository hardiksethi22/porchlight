import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  Clock,
  FlaskConical,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Shield,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type {
  NotificationAlertSource,
  NotificationChannelKind,
  NotificationQuietDaysMode,
  NotificationRuleKey,
  NotificationSeverity,
  SanitizedNotificationChannel,
} from '../../../../shared/notifications';
import { formatRelativeTimestamp } from '../../utils/health';
import {
  COMMON_TIMEZONES,
  createEmptyChannelDraft,
  formatMuteRemaining,
  NOTIFICATION_PROVIDER_META,
  NOTIFICATION_RULE_META,
  type ChannelDraft,
} from '../../utils/notifications';
import { usePrivacy } from '../../utils/privacy';
import { useHorizontalSwipe } from '../../hooks/useSwipeGestures';
import { GlassSelect } from '../GlassSelect';
import { OldHouseContext } from '../CozyBackdrop';
import { playHouseSound } from '../../utils/oldHouseAudio';
import {
  ChannelForm,
  computeDeliveryRate,
  COOLDOWN_PRESETS,
  HOUR_OPTIONS,
  ProviderIcon,
  SEVERITY_DOT,
  SNOOZE_PRESETS,
  Toggle,
  useNotificationsState,
} from './shared';

type NotificationsPageTab = 'inbox' | 'channels' | 'routing' | 'schedules';
type InboxFilter = 'all' | 'unread' | 'critical' | 'failed';
const TAB_ORDER: ReadonlyArray<NotificationsPageTab> = ['inbox', 'channels', 'routing', 'schedules'];

export interface NotificationPageProps {
  demoMode: boolean;
  staticDemo: boolean;
  readOnly: boolean;
  liveVersion?: number;
  knownTargets?: Array<{ value: string; label: string; hint?: string }>;
  onNavigateSource?: (source: NotificationAlertSource) => void;
  onUnreadChange?: (count: number) => void;
}

const RULE_GROUPS: Array<{ id: 'infra' | 'containers' | 'network'; title: string }> = [
  { id: 'infra', title: 'Infrastructure' },
  { id: 'containers', title: 'Services & Jobs' },
  { id: 'network', title: 'Tailmesh & Security' },
];

export const NotificationPage: React.FC<NotificationPageProps> = ({
  demoMode,
  staticDemo,
  readOnly,
  liveVersion = 0,
  knownTargets = [],
  onNavigateSource,
  onUnreadChange,
}) => {
  const privacy = usePrivacy();
  const house = React.useContext(OldHouseContext);
  const state = useNotificationsState({
    active: true,
    demoMode,
    staticDemo,
    readOnly,
    liveVersion,
    onUnreadChange,
  });

  const [tab, setTab] = useState<NotificationsPageTab>('inbox');
  const tabPanelRef = useRef<HTMLDivElement | null>(null);
  const [isMobileSwipe, setIsMobileSwipe] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 1023px)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 1023px)');
    const onChange = () => setIsMobileSwipe(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const tabIndex = TAB_ORDER.indexOf(tab);
  useHorizontalSwipe(tabPanelRef, {
    enabled: isMobileSwipe,
    onSwipeLeft: tabIndex < TAB_ORDER.length - 1 ? () => setTab(TAB_ORDER[tabIndex + 1]) : undefined,
    onSwipeRight: tabIndex > 0 ? () => setTab(TAB_ORDER[tabIndex - 1]) : undefined,
  });

  const [inboxFilter, setInboxFilter] = useState<InboxFilter>('all');
  const [channelFilter, setChannelFilter] = useState('all');
  const [inboxQuery, setInboxQuery] = useState('');

  // Channel editor state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [draft, setDraft] = useState<ChannelDraft>(() => createEmptyChannelDraft('ntfy'));
  const [formError, setFormError] = useState<string | null>(null);

  // Rule test simulator
  const [testRuleKey, setTestRuleKey] = useState<string>('hostOffline');
  const [testSeverity, setTestSeverity] = useState<NotificationSeverity>('warning');
  const [testChannelId, setTestChannelId] = useState<string>('all');
  const [testTitle, setTestTitle] = useState('');
  const [testMessage, setTestMessage] = useState('');

  // Maintenance mutes
  const [muteTarget, setMuteTarget] = useState('');
  const [muteDuration, setMuteDuration] = useState('120');
  const [muteReason, setMuteReason] = useState('');

  const { snapshot, loading, busyKey, feedback, dryRun, effectiveReadOnly, isDemo } = state;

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

  const filteredHistory = useMemo(() => {
    const items = snapshot?.history ?? [];
    const q = inboxQuery.trim().toLowerCase();
    return items.filter((entry) => {
      if (inboxFilter === 'unread' && (entry.acknowledged || entry.severity === 'recovery')) return false;
      if (inboxFilter === 'critical' && entry.severity !== 'critical') return false;
      if (inboxFilter === 'failed' && !entry.deliveries.some((d) => !d.ok)) return false;
      if (channelFilter !== 'all' && !entry.deliveries.some((d) => d.channelId === channelFilter)) return false;
      if (q) {
        return (
          entry.title.toLowerCase().includes(q) ||
          entry.message.toLowerCase().includes(q) ||
          entry.key.toLowerCase().includes(q) ||
          entry.deliveries.some((d) => d.error?.toLowerCase().includes(q) || d.channelName.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [snapshot?.history, inboxFilter, channelFilter, inboxQuery]);

  const openAddForm = (kind: NotificationChannelKind = 'ntfy') => {
    setEditingId(null);
    setDraft(createEmptyChannelDraft(kind));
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
    setFormError(null);
    setFormOpen(true);
  };

  const handleSaveChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await state.saveChannel(draft, editingId);
    if (res.error) {
      setFormError(res.error);
      return;
    }
    if (res.ok) {
      setFormOpen(false);
      setEditingId(null);
      setFormError(null);
    }
  };

  const toggleIdInList = (list: ReadonlyArray<string>, id: string): string[] =>
    list.includes(id) ? list.filter((item) => item !== id) : [...list, id];

  const muteLabel = formatMuteRemaining(snapshot?.mutedUntil ?? null);
  const enabledChannelCount = snapshot?.channels.filter((c) => c.enabled).length ?? 0;
  const totalChannelCount = snapshot?.channels.length ?? 0;
  const deliveryStats = computeDeliveryRate(snapshot?.channels ?? []);

  const channelFilterOptions = useMemo(
    () => [
      { value: 'all', label: 'All channels' },
      ...(snapshot?.channels ?? []).map((c) => ({ value: c.id, label: c.name })),
    ],
    [snapshot?.channels],
  );

  const ruleTestOptions = useMemo(
    () => [
      { value: 'none', label: 'General test alert' },
      ...NOTIFICATION_RULE_META.map((r) => ({ value: r.key, label: r.label })),
    ],
    [],
  );

  return (
    <div className="space-y-5">
      {/* Open 4-column summary ledger */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border-y border-[var(--surface-border)]">
        <div className="p-3.5 sm:p-4 border-b border-r lg:border-b-0 border-[var(--surface-border)]">
          <div className="flex items-center justify-between text-xs sm:text-[11px] ink-3">
            <span className="inline-flex items-center gap-1.5">
              <Send className="w-4 h-4 sm:w-3.5 sm:h-3.5" /> Channels
            </span>
            <span className="font-mono tabular-nums">{snapshot?.enabled ? 'ON' : 'OFF'}</span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5 font-mono tabular-nums">
            <span className="text-2xl font-semibold ink-1">{enabledChannelCount}</span>
            <span className="text-xs ink-3">/ {totalChannelCount} enabled</span>
          </div>
        </div>

        <div className="p-3.5 sm:p-4 border-b lg:border-b-0 lg:border-r border-[var(--surface-border)]">
          <div className="flex items-center justify-between text-xs sm:text-[11px] ink-3">
            <span className="inline-flex items-center gap-1.5">
              <Bell className="w-4 h-4 sm:w-3.5 sm:h-3.5" /> Unread
            </span>
            <span className="font-mono tabular-nums">{snapshot?.history.length ?? 0} total</span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5 font-mono tabular-nums">
            <span className="text-2xl font-semibold ink-1">{snapshot?.unreadCount ?? 0}</span>
            <span className="text-xs ink-3">in inbox</span>
          </div>
        </div>

        <div className="p-3.5 sm:p-4 border-r border-[var(--surface-border)]">
          <div className="flex items-center justify-between text-xs sm:text-[11px] ink-3">
            <span>Delivery rate</span>
            <span className="font-mono tabular-nums text-rose-400">
              {deliveryStats.failed > 0 ? `${deliveryStats.failed} fail` : ''}
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5 font-mono tabular-nums">
            <span className="text-2xl font-semibold ink-1">
              {deliveryStats.ratePct !== null ? `${deliveryStats.ratePct}%` : '—'}
            </span>
            <span className="text-xs ink-3">{deliveryStats.sent} sent</span>
          </div>
        </div>

        <div className="p-3.5 sm:p-4">
          <div className="flex items-center justify-between text-xs sm:text-[11px] ink-3">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="w-4 h-4 sm:w-3.5 sm:h-3.5" /> Delivery window
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className={`text-sm font-semibold ${muteLabel ? 'text-amber-300' : 'ink-1'}`}>
              {muteLabel
                ? `Muted (${muteLabel})`
                : snapshot?.rules.quietHours.enabled
                  ? `Quiet ${String(snapshot.rules.quietHours.startHour).padStart(2, '0')}–${String(snapshot.rules.quietHours.endHour).padStart(2, '0')}`
                  : 'Always active'}
            </span>
          </div>
        </div>
      </div>

      {/* Toolbar: Segmented tabs + quick controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="surface-chip grid grid-cols-4 sm:inline-flex w-full sm:w-auto items-center gap-1 rounded-2xl p-1"
          role="tablist"
          aria-label="Notification center sections"
        >
          {([
            { id: 'inbox', label: 'Inbox', icon: Bell, badge: snapshot?.unreadCount || 0 },
            { id: 'channels', label: 'Channels', icon: Send, badge: 0 },
            { id: 'routing', label: 'Routing', icon: SlidersHorizontal, badge: 0 },
            { id: 'schedules', label: 'Schedules', icon: Clock, badge: 0 },
          ] as const).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(item.id)}
                className={`shrink-0 whitespace-nowrap inline-flex min-h-[44px] sm:min-h-0 items-center justify-center gap-1 sm:gap-1.5 rounded-xl px-1 sm:px-3 py-2 sm:py-1.5 text-xs font-medium transition cursor-pointer ${
                  active ? 'liquid-pill ink-1' : 'ink-2 hover:ink-1'
                }`}
              >
                <Icon className="hidden sm:block w-3.5 h-3.5 shrink-0" />
                <span>{item.label}</span>
                {item.badge > 0 && (
                  <span className="rounded-full bg-rose-500/20 text-rose-300 px-1.5 py-0.5 font-mono text-xs sm:text-[11px] leading-none tabular-nums">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {muteLabel ? (
            <button
              type="button"
              disabled={effectiveReadOnly || busyKey === 'snooze'}
              onClick={() => void state.handleSnooze(0)}
              className="pill-warn shrink-0 whitespace-nowrap inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-full border px-3.5 sm:px-3 py-2 sm:py-1.5 text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              <BellOff className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              Resume ({muteLabel})
            </button>
          ) : (
            <div className="flex items-center gap-1.5 sm:gap-1">
              <span className="text-xs sm:text-[11px] ink-3 mr-0.5">Mute</span>
              {SNOOZE_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  disabled={effectiveReadOnly || busyKey === 'snooze'}
                  onClick={() => void state.handleSnooze(p.minutes)}
                  className="surface-chip shrink-0 whitespace-nowrap min-h-[40px] sm:min-h-0 min-w-[44px] sm:min-w-0 rounded-full px-3 sm:px-2.5 py-2 sm:py-1 text-xs sm:text-[11px] font-medium ink-2 hover:ink-1 cursor-pointer disabled:opacity-50"
                >
                  {p.label}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            disabled={effectiveReadOnly || busyKey === 'test-all' || enabledChannelCount === 0}
            onClick={() => void state.handleBroadcastTest()}
            className="surface-chip shrink-0 whitespace-nowrap inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-full px-3.5 sm:px-3 py-2 sm:py-1.5 text-xs font-medium ink-1 cursor-pointer disabled:opacity-40"
          >
            {busyKey === 'test-all' ? <RefreshCw className="w-4 h-4 sm:w-3.5 sm:h-3.5 animate-spin" /> : <Send className="w-4 h-4 sm:w-3.5 sm:h-3.5" />}
            Send test
          </button>

          <button
            type="button"
            onClick={() => void state.loadSnapshot()}
            aria-label="Refresh notifications"
            className="surface-chip flex h-10 w-10 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-full ink-2 hover:ink-1 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {effectiveReadOnly && (
        <div className={house ? 'house-sticky flex items-center gap-2 px-4 py-2.5 text-xs' : 'pill-warn flex items-center gap-2 rounded-2xl border px-3.5 py-2.5 text-xs'}>
          <Shield className="w-4 h-4 shrink-0" />
          <span>Read-only mode active. Channel changes, rule updates, and test sends are disabled.</span>
        </div>
      )}

      {feedback && (
        <div
          role={feedback.tone === 'err' ? 'alert' : 'status'}
          className={`rounded-2xl border px-3.5 py-2.5 text-xs ${feedback.tone === 'err' ? 'pill-err' : 'pill-ok'}`}
        >
          {privacy.redactText(feedback.text)}
        </div>
      )}

      {loading && !snapshot && (
        <div className="space-y-3" aria-label="Loading notifications">
          {[0, 1, 2].map((i) => (
            <div key={i} className="surface-chip h-20 rounded-2xl animate-pulse opacity-60" />
          ))}
        </div>
      )}

      <div ref={tabPanelRef} className="space-y-4">
      {/* TAB 1: INBOX & DELIVERY LOG */}
      {tab === 'inbox' && snapshot && (
        <div className="liquid-glass rounded-3xl p-4 sm:p-5 space-y-4">
          {house && (
            <header className="gazette-masthead">
              <h2>The Porchlight Gazette</h2>
              <div>
                <span>House dispatches</span>
                <span>{filteredHistory.length} of {snapshot.history.length} notices</span>
                <span>{snapshot.unreadCount} unread</span>
              </div>
            </header>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 sm:gap-1.5">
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
                  onClick={() => {
                    if (house) playHouseSound('page');
                    setInboxFilter(f.id);
                  }}
                  className={`shrink-0 whitespace-nowrap min-h-[38px] sm:min-h-0 rounded-full px-3.5 sm:px-3 py-1.5 sm:py-1 text-xs sm:text-[11px] font-medium cursor-pointer transition ${
                    inboxFilter === f.id ? 'liquid-pill ink-1' : 'surface-chip ink-3 hover:ink-1'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              {snapshot.channels.length > 0 && (
                <GlassSelect
                  className="w-full sm:w-40"
                  triggerClassName="min-h-[44px] sm:min-h-[34px] text-base sm:text-xs"
                  ariaLabel="Filter by channel"
                  value={channelFilter}
                  onChange={setChannelFilter}
                  options={channelFilterOptions}
                />
              )}
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 sm:w-3.5 sm:h-3.5 ink-3 absolute left-3.5 sm:left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={inboxQuery}
                  onChange={(e) => setInboxQuery(e.target.value)}
                  placeholder="Filter alerts or errors…"
                  aria-label="Filter alert history"
                  className="surface-chip min-h-[44px] sm:min-h-0 w-full rounded-xl pl-10 sm:pl-8 pr-3.5 sm:pr-3 py-2.5 sm:py-1.5 text-base sm:text-xs ink-1 placeholder:text-zinc-500 focus:outline-none"
                />
              </div>
              {snapshot.unreadCount > 0 && !effectiveReadOnly && (
                <button
                  type="button"
                  disabled={busyKey === 'ack-all'}
                  onClick={() => void state.handleAck()}
                  className="liquid-pill shrink-0 whitespace-nowrap inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-full px-3.5 sm:px-3 py-2 sm:py-1.5 text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  <CheckCheck className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                  Mark all read
                </button>
              )}
              {snapshot.history.length > 0 && !effectiveReadOnly && (
                <button
                  type="button"
                  disabled={busyKey === 'clear'}
                  onClick={() => void state.handleClearHistory()}
                  className="surface-chip shrink-0 whitespace-nowrap inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-full px-3.5 sm:px-3 py-2 sm:py-1.5 text-xs font-medium ink-2 hover:ink-1 cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                  Clear log
                </button>
              )}
            </div>
          </div>

          {filteredHistory.length === 0 ? (
            <div className="py-14 text-center space-y-2">
              <Bell className="w-7 h-7 ink-3 mx-auto opacity-50" />
              <p className="text-sm font-medium ink-2">
                {snapshot.history.length === 0 ? 'All quiet' : 'No matching alerts'}
              </p>
              <p className="text-xs ink-3">
                {snapshot.history.length === 0
                  ? 'Recent alerts, delivery outcomes, and recoveries will appear here.'
                  : 'Adjust the status, channel, or search filters.'}
              </p>
            </div>
          ) : (
            <div className={house ? 'gazette-news' : 'space-y-3 sm:space-y-0 sm:divide-y sm:divide-[var(--surface-border)]'}>
              {filteredHistory.map((entry) => {
                const hasFailed = entry.deliveries.some((d) => !d.ok);
                return (
                  <div
                    key={entry.id}
                    role={house ? 'article' : undefined}
                    className="p-4 sm:px-0 sm:py-3.5 rounded-2xl border border-[var(--surface-border)] bg-white/[0.025] sm:rounded-none sm:border-0 sm:bg-transparent flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <span
                        className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${SEVERITY_DOT[entry.severity]}`}
                        aria-hidden="true"
                      />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                          <span role={house ? 'heading' : undefined} aria-level={house ? 3 : undefined}
                            className={`text-[14px] sm:text-[13px] ${entry.acknowledged ? 'ink-2' : 'font-semibold ink-1'}`}>
                            {privacy.redactText(entry.title)}
                          </span>
                          <span className="font-mono text-xs sm:text-[10.5px] ink-3 shrink-0 uppercase">
                            {entry.severity}
                          </span>
                          <span className="font-mono text-xs sm:text-[10.5px] ink-3 shrink-0">
                            {formatRelativeTimestamp(entry.timestamp) || 'just now'}
                          </span>
                        </div>
                        <p className="text-[13px] sm:text-xs ink-2 leading-relaxed">
                          {privacy.redactText(entry.message)}
                        </p>
                        {entry.deliveries.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            {entry.deliveries.map((d) => (
                              <span
                                key={`${entry.id}-${d.channelId}`}
                                title={d.error ? privacy.redactText(d.error) : d.latencyMs !== undefined ? `${d.latencyMs}ms` : 'Sent'}
                                className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 sm:py-0.5 text-xs sm:text-[10.5px] font-medium ${
                                  d.ok ? 'pill-ok shrink-0 whitespace-nowrap' : 'pill-err'
                                }`}
                              >
                                <ProviderIcon kind={d.kind} className="w-4 h-4 sm:w-3 sm:h-3 shrink-0" />
                                <span className="shrink-0">{d.channelName}</span>
                                {d.ok && d.latencyMs !== undefined && (
                                  <span className="font-mono">{d.latencyMs}ms</span>
                                )}
                                {!d.ok && d.error && (
                                  <span className="truncate opacity-95">· {privacy.redactText(d.error)}</span>
                                )}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 sm:gap-1.5 shrink-0 pt-1 sm:pt-0">
                      {hasFailed && !effectiveReadOnly && (
                        <button
                          type="button"
                          disabled={busyKey === `retry-${entry.id}`}
                          onClick={() => void state.handleRetryDelivery(entry.id)}
                          className="surface-chip shrink-0 whitespace-nowrap inline-flex min-h-[38px] sm:min-h-0 items-center gap-1.5 sm:gap-1 rounded-full px-3.5 sm:px-2.5 py-1.5 sm:py-1 text-xs sm:text-[11px] font-medium ink-1 cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className={`w-4 h-4 sm:w-3 sm:h-3 ${busyKey === `retry-${entry.id}` ? 'animate-spin' : ''}`} />
                          Retry
                        </button>
                      )}
                      {entry.source && onNavigateSource && (
                        <button
                          type="button"
                          onClick={() => onNavigateSource(entry.source!)}
                          className="surface-chip shrink-0 whitespace-nowrap inline-flex min-h-[38px] sm:min-h-0 items-center gap-1.5 sm:gap-1 rounded-full px-3.5 sm:px-2.5 py-1.5 sm:py-1 text-xs sm:text-[11px] font-medium ink-2 hover:ink-1 cursor-pointer"
                        >
                          Open <ArrowRight className="w-4 h-4 sm:w-3 sm:h-3" />
                        </button>
                      )}
                      {!entry.acknowledged && !effectiveReadOnly && (
                        <button
                          type="button"
                          onClick={() => void state.handleAck(entry.id)}
                          aria-label={`Acknowledge ${privacy.redactText(entry.title)}`}
                          title="Acknowledge"
                          className="surface-chip inline-flex min-h-[38px] sm:min-h-0 sm:h-7 sm:w-7 shrink-0 items-center justify-center gap-1.5 rounded-full px-3.5 sm:px-0 text-xs font-medium ink-2 sm:ink-3 hover:ink-1 cursor-pointer"
                        >
                          <Check className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                          <span className="sm:hidden">Mark read</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: CHANNELS */}
      {tab === 'channels' && snapshot && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <section className="liquid-glass lg:col-span-7 rounded-3xl p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[15px] sm:text-sm font-semibold ink-1">Configured Channels</h2>
                <p className="text-xs ink-3">
                  {totalChannelCount === 0
                    ? 'Add ntfy, Telegram, Discord, Gotify, or a webhook.'
                    : `${enabledChannelCount}/${totalChannelCount} enabled`}
                </p>
              </div>
              {!effectiveReadOnly && (
                <button
                  type="button"
                  onClick={() => openAddForm('ntfy')}
                  className="liquid-pill shrink-0 whitespace-nowrap inline-flex min-h-[40px] sm:min-h-0 items-center gap-1.5 rounded-full px-4 sm:px-3.5 py-2 sm:py-1.5 text-xs font-medium cursor-pointer"
                >
                  <Plus className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                  Add channel
                </button>
              )}
            </div>

            {snapshot.channels.length === 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-2">
                {NOTIFICATION_PROVIDER_META.map((p) => (
                  <button
                    key={p.kind}
                    type="button"
                    disabled={effectiveReadOnly}
                    onClick={() => openAddForm(p.kind)}
                    className="liquid-glass-subtle flex min-h-[60px] sm:min-h-0 items-center justify-between gap-3 rounded-2xl p-4 sm:px-3.5 sm:py-3 text-left hover:bg-white/[0.045] transition cursor-pointer disabled:opacity-50"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="surface-chip flex h-10 w-10 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-xl ink-1">
                        <ProviderIcon kind={p.kind} />
                      </span>
                      <div className="min-w-0">
                        <span className="block text-sm sm:text-xs font-semibold ink-1">{p.label}</span>
                        <span className="block text-xs sm:text-[11px] ink-3 truncate">{p.shortHint}</span>
                      </div>
                    </div>
                    <Plus className="w-5 h-5 sm:w-4 sm:h-4 ink-3 shrink-0" />
                  </button>
                ))}
              </div>
            ) : (
              <div className="space-y-3 sm:space-y-0 sm:divide-y sm:divide-[var(--surface-border)]">
                {snapshot.channels.map((ch) => {
                  const sent = ch.sentCount ?? 0;
                  const failed = ch.failedCount ?? 0;
                  const total = sent + failed;
                  const rate = total > 0 ? Math.round((sent / total) * 100) : null;
                  return (
                    <div
                      key={ch.id}
                      className="p-4 sm:px-0 sm:py-3.5 rounded-2xl border border-[var(--surface-border)] bg-white/[0.025] sm:rounded-none sm:border-0 sm:bg-transparent space-y-3 sm:space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <span className="surface-chip mt-0.5 flex h-10 w-10 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl ink-1">
                            <ProviderIcon kind={ch.kind} />
                          </span>
                          <div className="min-w-0 space-y-1 sm:space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[15px] sm:text-[13.5px] font-semibold ink-1 truncate">{ch.name}</span>
                              <span className="surface-chip shrink-0 whitespace-nowrap rounded-full px-2.5 sm:px-2 py-0.5 text-xs sm:text-[11px] font-mono ink-3 uppercase">
                                {ch.kind}
                              </span>
                              {ch.envManaged && (
                                <span className="badge-sky shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-full border px-2 sm:px-1.5 py-0.5 text-xs sm:text-[11px]">
                                  <Lock className="w-4 h-4 sm:w-3 sm:h-3" /> .env
                                </span>
                              )}
                              {rate !== null && (
                                <span
                                  className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 sm:px-2 py-0.5 font-mono text-xs sm:text-[11px] tabular-nums ${
                                    rate >= 90 ? 'pill-ok' : rate >= 50 ? 'pill-warn' : 'pill-err'
                                  }`}
                                >
                                  {rate}% ok
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {!ch.envManaged && (
                          <button
                            type="button"
                            role="switch"
                            aria-checked={ch.enabled}
                            aria-label={`Toggle ${ch.name}`}
                            disabled={effectiveReadOnly || busyKey === `toggle-${ch.id}`}
                            onClick={() => void state.handleToggleChannel(ch, !ch.enabled)}
                            className="inline-flex min-h-[44px] min-w-[48px] sm:min-h-0 sm:min-w-0 shrink-0 items-center justify-end sm:mt-1 cursor-pointer disabled:opacity-50"
                          >
                            <span
                              aria-hidden="true"
                              className={`relative inline-flex h-7 w-12 sm:h-5 sm:w-9 items-center rounded-full border motion-safe:transition-colors duration-200 ${
                                ch.enabled ? 'bg-emerald-500/25 border-emerald-500/45' : 'surface-chip'
                              }`}
                            >
                              <span
                                className={`inline-block h-5 w-5 sm:h-3.5 sm:w-3.5 rounded-full motion-safe:transition-transform duration-200 ${
                                  ch.enabled ? 'translate-x-[23px] sm:translate-x-4 bg-emerald-400' : 'translate-x-[3px] sm:translate-x-0.5 bg-zinc-400'
                                }`}
                              />
                            </span>
                          </button>
                        )}
                      </div>

                      <div className="space-y-1 sm:pl-12">
                        <p className="text-xs sm:text-[11.5px] font-mono ink-3 break-all sm:truncate">
                          {ch.kind === 'ntfy'
                            ? `${privacy.redactUrl(ch.endpoint || '')}/${ch.topic || ''}`
                            : ch.kind === 'telegram'
                              ? `Chat ${privacy.redactText(ch.chatId || '')}`
                              : ch.kind === 'discord'
                                ? 'Webhook stored securely'
                                : privacy.redactUrl(ch.endpoint || '')}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs sm:text-[11px] ink-3 font-mono tabular-nums">
                          <span>{ch.minSeverity === 'info' ? 'All severities' : `${ch.minSeverity}+`}</span>
                          <span>·</span>
                          <span>{ch.sendRecovery ? 'Recoveries on' : 'No recoveries'}</span>
                          <span>·</span>
                          <span>
                            {sent} sent
                            {failed > 0 && <span className="text-rose-400"> · {failed} fail</span>}
                          </span>
                          {ch.lastLatencyMs !== undefined && <span>· {ch.lastLatencyMs}ms</span>}
                        </div>
                        {ch.lastError && (
                          <p className="text-xs sm:text-[11px] text-rose-400 break-words">
                            Last error: {privacy.redactText(ch.lastError)}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 sm:gap-1.5 pl-0 sm:pl-12">
                        <button
                          type="button"
                          disabled={effectiveReadOnly || busyKey === `test-${ch.id}`}
                          onClick={() => void state.handleTestChannel(ch)}
                          className="surface-chip shrink-0 whitespace-nowrap inline-flex min-h-[42px] sm:min-h-0 flex-1 sm:flex-none items-center justify-center gap-1.5 sm:gap-1 rounded-full px-3 sm:px-2.5 py-2 sm:py-1 text-xs sm:text-[11px] font-medium ink-2 hover:ink-1 cursor-pointer disabled:opacity-50"
                        >
                          {busyKey === `test-${ch.id}` ? (
                            <RefreshCw className="w-4 h-4 sm:w-3 sm:h-3 animate-spin" />
                          ) : (
                            <Send className="w-4 h-4 sm:w-3 sm:h-3" />
                          )}
                          Test
                        </button>
                        {!ch.envManaged && !effectiveReadOnly && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditForm(ch)}
                              className="surface-chip shrink-0 whitespace-nowrap inline-flex min-h-[42px] sm:min-h-0 flex-1 sm:flex-none items-center justify-center gap-1.5 sm:gap-1 rounded-full px-3 sm:px-2.5 py-2 sm:py-1 text-xs sm:text-[11px] font-medium ink-2 hover:ink-1 cursor-pointer"
                            >
                              <Pencil className="w-4 h-4 sm:w-3 sm:h-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={busyKey === `del-${ch.id}`}
                              onClick={() => void state.handleDeleteChannel(ch)}
                              aria-label={`Delete ${ch.name}`}
                              className="surface-chip inline-flex min-h-[42px] sm:min-h-0 flex-1 sm:flex-none sm:h-7 sm:w-7 shrink-0 items-center justify-center gap-1.5 rounded-full px-3 sm:px-0 text-xs font-medium ink-3 hover:text-rose-400 cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-4 h-4 sm:w-3 sm:h-3" />
                              <span className="sm:hidden">Delete</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="liquid-glass lg:col-span-5 rounded-3xl p-4 sm:p-5">
            {formOpen && !effectiveReadOnly ? (
              <ChannelForm
                editingId={editingId}
                draft={draft}
                setDraft={setDraft}
                busy={busyKey === 'save-channel'}
                formError={formError}
                setFormError={setFormError}
                onCancel={() => {
                  setFormOpen(false);
                  setEditingId(null);
                  setFormError(null);
                }}
                onSubmit={(e) => void handleSaveChannel(e)}
              />
            ) : (
              <div className="space-y-3">
                <h3 className="text-[15px] sm:text-sm font-semibold ink-1">Quick Add Provider</h3>
                <p className="text-xs ink-3">
                  Credentials are stored with mode <span className="font-mono">0600</span> and never sent back to the browser.
                </p>
                <div className="space-y-2 pt-1">
                  {NOTIFICATION_PROVIDER_META.map((p) => (
                    <button
                      key={p.kind}
                      type="button"
                      disabled={effectiveReadOnly}
                      onClick={() => openAddForm(p.kind)}
                      className="liquid-glass-subtle w-full flex min-h-[56px] sm:min-h-0 items-center justify-between gap-3 rounded-2xl p-4 sm:px-3.5 sm:py-2.5 text-left hover:bg-white/[0.045] transition cursor-pointer disabled:opacity-50"
                    >
                      <div className="flex items-center gap-3 sm:gap-2.5 min-w-0">
                        <ProviderIcon kind={p.kind} className="w-5 h-5 sm:w-4 sm:h-4 shrink-0 ink-2" />
                        <div className="min-w-0">
                          <div className="text-sm sm:text-xs font-semibold ink-1">{p.label}</div>
                          <div className="text-xs sm:text-[11px] ink-3 truncate">{p.shortHint}</div>
                        </div>
                      </div>
                      <Plus className="w-4 h-4 sm:w-3.5 sm:h-3.5 ink-3 shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: ROUTING MATRIX & RULE TESTER */}
      {tab === 'routing' && snapshot && (
        <div className="space-y-4">
          <div className="liquid-glass rounded-3xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-3 border-b border-[var(--surface-border)]">
              <div className="w-full lg:w-auto lg:min-w-0 lg:flex-1 lg:max-w-md">
                <Toggle
                  checked={snapshot.enabled}
                  disabled={effectiveReadOnly}
                  label="Notifications enabled"
                  description="Master switch across all channels and rules"
                  onChange={(v) => void state.handleToggleMaster(v)}
                />
              </div>
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="ink-3 shrink-0">Confirm polls</span>
                  <div className="flex items-center gap-1.5 sm:gap-1">
                    {[1, 2, 3, 4].map((n) => (
                      <button
                        key={n}
                        type="button"
                        disabled={effectiveReadOnly}
                        onClick={() => void state.handleRuleUpdate({ debouncePolls: n })}
                        className={`rounded-full min-h-[40px] min-w-[40px] sm:min-h-0 sm:min-w-0 sm:w-7 sm:h-7 font-mono text-xs sm:text-[11px] cursor-pointer disabled:opacity-50 ${
                          snapshot.rules.debouncePolls === n ? 'liquid-pill ink-1' : 'surface-chip ink-3 hover:ink-1'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="ink-3 shrink-0 sm:ml-2">Cooldown</span>
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-1">
                  {COOLDOWN_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      disabled={effectiveReadOnly}
                      onClick={() => void state.handleRuleUpdate({ cooldownMs: p.ms })}
                      className={`shrink-0 whitespace-nowrap min-h-[40px] sm:min-h-0 rounded-full px-3 sm:px-2.5 py-1.5 sm:py-1 font-mono text-xs sm:text-[11px] cursor-pointer disabled:opacity-50 ${
                        snapshot.rules.cooldownMs === p.ms ? 'liquid-pill ink-1' : 'surface-chip ink-3 hover:ink-1'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Mobile Routing Rule Cards */}
            <div className="md:hidden space-y-5">
              {RULE_GROUPS.map((group) => (
                <div key={group.id} className="space-y-2.5">
                  <div className="text-xs font-semibold uppercase tracking-wider ink-3">
                    {group.title}
                  </div>
                  {NOTIFICATION_RULE_META.filter((r) => r.group === group.id).map((meta) => {
                    const routed = snapshot.rules.ruleChannels?.[meta.key] ?? [];
                    const enabled = Boolean(snapshot.rules[meta.key]);
                    return (
                      <div
                        key={meta.key}
                        className="rounded-2xl border border-[var(--surface-border)] bg-white/[0.025] p-4 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold ink-1">{meta.label}</div>
                            <div className="mt-0.5 text-xs ink-3 leading-snug">{meta.description}</div>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={enabled}
                            aria-label={meta.label}
                            disabled={effectiveReadOnly}
                            onClick={() => void state.handleRuleUpdate({ [meta.key]: !enabled })}
                            className="inline-flex min-h-[44px] min-w-[48px] shrink-0 items-center justify-end cursor-pointer disabled:opacity-50"
                          >
                            <span
                              aria-hidden="true"
                              className={`relative inline-flex h-7 w-12 items-center rounded-full border motion-safe:transition-colors duration-200 ${
                                enabled ? 'bg-emerald-500/25 border-emerald-500/45' : 'surface-chip'
                              }`}
                            >
                              <span
                                className={`inline-block h-5 w-5 rounded-full motion-safe:transition-transform duration-200 ${
                                  enabled ? 'translate-x-[23px] bg-emerald-400' : 'translate-x-[3px] bg-zinc-400'
                                }`}
                              />
                            </span>
                          </button>
                        </div>

                        {snapshot.channels.length === 0 ? (
                          <div className="text-xs ink-3">No channels configured</div>
                        ) : (
                          <div className="flex flex-wrap gap-2">
                            {snapshot.channels.map((ch) => {
                              const explicitlySelected = routed.includes(ch.id);
                              const implicitAll = routed.length === 0;
                              return (
                                <button
                                  key={ch.id}
                                  type="button"
                                  role="checkbox"
                                  aria-checked={explicitlySelected}
                                  aria-label={`Route ${meta.label} to ${ch.name}`}
                                  disabled={effectiveReadOnly}
                                  onClick={() => state.toggleRuleChannel(meta.key, ch.id)}
                                  className={`inline-flex min-h-[38px] shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium cursor-pointer transition disabled:opacity-50 ${
                                    explicitlySelected
                                      ? 'pill-ok'
                                      : implicitAll
                                        ? 'surface-chip ink-2 opacity-80 hover:opacity-100'
                                        : 'border-[var(--surface-border)] ink-3 hover:bg-white/[0.04]'
                                  }`}
                                >
                                  <ProviderIcon kind={ch.kind} className="w-4 h-4 shrink-0" />
                                  <span>{ch.name}</span>
                                  {(explicitlySelected || implicitAll) && (
                                    <Check className={`w-4 h-4 shrink-0 ${explicitlySelected ? '' : 'opacity-45'}`} />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>

            {/* Desktop Rule x Channel Routing Table */}
            <div className="hidden md:block overflow-x-auto scroll-pane">
              <table className="w-full text-left border-collapse min-w-[600px]">
                <thead>
                  <tr className="border-b border-[var(--surface-border)] text-[11px] font-medium ink-3">
                    <th className="py-2 pr-4">Rule</th>
                    <th className="py-2 px-3 w-20 text-center">Enabled</th>
                    {snapshot.channels.length === 0 ? (
                      <th className="py-2 px-3">Channels</th>
                    ) : (
                      snapshot.channels.map((ch) => (
                        <th key={ch.id} className="py-2 px-2.5 text-center whitespace-nowrap">
                          <span className="inline-flex items-center gap-1 ink-2">
                            <ProviderIcon kind={ch.kind} className="w-3 h-3" />
                            {ch.name}
                          </span>
                        </th>
                      ))
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--surface-border)] text-xs">
                  {RULE_GROUPS.map((group) => (
                    <React.Fragment key={group.id}>
                      <tr>
                        <td
                          colSpan={2 + Math.max(1, snapshot.channels.length)}
                          className="pt-4 pb-1.5 text-[10.5px] font-semibold uppercase tracking-wider ink-3"
                        >
                          {group.title}
                        </td>
                      </tr>
                      {NOTIFICATION_RULE_META.filter((r) => r.group === group.id).map((meta) => {
                        const routed = snapshot.rules.ruleChannels?.[meta.key] ?? [];
                        const enabled = Boolean(snapshot.rules[meta.key]);
                        return (
                          <tr key={meta.key} className="hover:bg-white/[0.02]">
                            <td className="py-2.5 pr-4">
                              <div className="font-medium ink-1">{meta.label}</div>
                              <div className="text-[11px] ink-3">{meta.description}</div>
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <button
                                type="button"
                                role="switch"
                                aria-checked={enabled}
                                aria-label={meta.label}
                                disabled={effectiveReadOnly}
                                onClick={() => void state.handleRuleUpdate({ [meta.key]: !enabled })}
                                className={`relative inline-flex h-5 w-9 items-center rounded-full border cursor-pointer disabled:opacity-50 ${
                                  enabled ? 'bg-emerald-500/25 border-emerald-500/45' : 'surface-chip'
                                }`}
                              >
                                <span
                                  className={`inline-block h-3.5 w-3.5 rounded-full motion-safe:transition-transform duration-200 ${
                                    enabled ? 'translate-x-4 bg-emerald-400' : 'translate-x-0.5 bg-zinc-400'
                                  }`}
                                />
                              </button>
                            </td>
                            {snapshot.channels.length === 0 ? (
                              <td className="py-2.5 px-3 text-[11px] ink-3">No channels configured</td>
                            ) : (
                              snapshot.channels.map((ch) => {
                                const explicitlySelected = routed.includes(ch.id);
                                const implicitAll = routed.length === 0;
                                return (
                                  <td key={ch.id} className="py-2.5 px-2.5 text-center">
                                    <button
                                      type="button"
                                      role="checkbox"
                                      aria-checked={explicitlySelected}
                                      aria-label={`Route ${meta.label} to ${ch.name}`}
                                      disabled={effectiveReadOnly}
                                      onClick={() => state.toggleRuleChannel(meta.key, ch.id)}
                                      className={`inline-flex h-6 w-6 items-center justify-center rounded-lg border cursor-pointer transition disabled:opacity-50 ${
                                        explicitlySelected
                                          ? 'pill-ok'
                                          : implicitAll
                                            ? 'surface-chip opacity-60 hover:opacity-100'
                                            : 'border-[var(--surface-border)] hover:bg-white/[0.04]'
                                      }`}
                                      title={
                                        explicitlySelected
                                          ? 'Explicitly routed to this channel'
                                          : implicitAll
                                            ? 'Receives alert via default (all enabled channels matching severity)'
                                            : 'Excluded from this rule'
                                      }
                                    >
                                      {(explicitlySelected || implicitAll) && (
                                        <Check className={`w-3 h-3 ${explicitlySelected ? '' : 'opacity-45'}`} />
                                      )}
                                    </button>
                                  </td>
                                );
                              })
                            )}
                          </tr>
                        );
                      })}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs sm:text-[11px] ink-3">
              Faint checks indicate default routing (all enabled channels matching minimum severity). Selecting any channel restricts that rule to the checked channels only.
            </p>
          </div>

          {/* Thresholds + Rule-Specific Test Composer */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <section className="liquid-glass lg:col-span-6 rounded-3xl p-4 sm:p-5 space-y-3">
              <h3 className="text-[15px] sm:text-sm font-semibold ink-1">Thresholds</h3>
              {[
                { label: 'Disk usage', value: snapshot.rules.diskHighPct, opts: [75, 85, 90, 95], key: 'diskHighPct' as const, suffix: '%' },
                { label: 'Node temperature', value: snapshot.rules.tempHighC, opts: [70, 80, 85, 90], key: 'tempHighC' as const, suffix: '°C' },
                { label: 'Edge battery', value: snapshot.rules.batteryLowPct, opts: [20, 30, 40, 50], key: 'batteryLowPct' as const, suffix: '%' },
                { label: 'Tailscale key expiry', value: snapshot.rules.keyExpiryWarnDays, opts: [7, 14, 30], key: 'keyExpiryWarnDays' as const, suffix: 'd' },
              ].map((t) => (
                <div key={t.key} className="flex flex-wrap items-center justify-between gap-2 py-1.5 sm:py-1 text-[13px] sm:text-xs">
                  <span className="ink-2">{t.label}</span>
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-1">
                    {t.opts.map((val) => (
                      <button
                        key={val}
                        type="button"
                        disabled={effectiveReadOnly}
                        onClick={() => void state.handleRuleUpdate({ [t.key]: val })}
                        className={`shrink-0 whitespace-nowrap min-h-[40px] sm:min-h-0 rounded-full px-3 sm:px-2.5 py-1.5 sm:py-1 font-mono text-xs sm:text-[11px] cursor-pointer disabled:opacity-50 ${
                          t.value === val ? 'liquid-pill ink-1' : 'surface-chip ink-3 hover:ink-1'
                        }`}
                      >
                        {val}{t.suffix}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </section>

            <section className="liquid-glass lg:col-span-6 rounded-3xl p-4 sm:p-5 space-y-3.5 sm:space-y-3">
              <div>
                <h3 className="text-[15px] sm:text-sm font-semibold ink-1">Rule-Specific Test Composer</h3>
                <p className="text-[13px] sm:text-[11.5px] ink-3">
                  Simulate an alert with custom severity or rule routing to verify delivery.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-2.5">
                <div className="space-y-1.5 sm:space-y-1">
                  <span className="block text-xs sm:text-[11px] ink-3">Rule</span>
                  <GlassSelect
                    triggerClassName="min-h-[44px] sm:min-h-[34px] text-base sm:text-xs"
                    ariaLabel="Test alert rule"
                    value={testRuleKey}
                    onChange={setTestRuleKey}
                    options={ruleTestOptions}
                  />
                </div>
                <div className="space-y-1.5 sm:space-y-1">
                  <span className="block text-xs sm:text-[11px] ink-3">Channel</span>
                  <GlassSelect
                    triggerClassName="min-h-[44px] sm:min-h-[34px] text-base sm:text-xs"
                    ariaLabel="Test alert channel"
                    value={testChannelId}
                    onChange={setTestChannelId}
                    options={channelFilterOptions}
                  />
                </div>
              </div>
              <div className="space-y-1.5 sm:space-y-1">
                <span className="block text-xs sm:text-[11px] ink-3">Severity</span>
                <div className="surface-chip grid grid-cols-4 gap-1 sm:gap-0.5 rounded-xl p-1 sm:p-0.5">
                  {(['info', 'warning', 'critical', 'recovery'] as NotificationSeverity[]).map((sev) => (
                    <button
                      key={sev}
                      type="button"
                      onClick={() => setTestSeverity(sev)}
                      className={`min-h-[40px] sm:min-h-0 rounded-lg py-2 sm:py-1 text-xs sm:text-[11px] font-medium capitalize cursor-pointer ${
                        testSeverity === sev ? 'liquid-pill ink-1' : 'ink-3 hover:ink-1'
                      }`}
                    >
                      {sev}
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="text"
                value={testTitle}
                onChange={(e) => setTestTitle(e.target.value)}
                placeholder="Optional custom title"
                aria-label="Custom test alert title"
                className="surface-chip min-h-[44px] sm:min-h-0 w-full rounded-xl px-3.5 sm:px-3 py-2.5 sm:py-1.5 text-base sm:text-xs ink-1 focus:outline-none"
              />
              <input
                type="text"
                value={testMessage}
                onChange={(e) => setTestMessage(e.target.value)}
                placeholder="Optional custom message"
                aria-label="Custom test alert message"
                className="surface-chip min-h-[44px] sm:min-h-0 w-full rounded-xl px-3.5 sm:px-3 py-2.5 sm:py-1.5 text-base sm:text-xs ink-1 focus:outline-none"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={effectiveReadOnly || busyKey === 'test-rule' || snapshot.channels.length === 0}
                  onClick={() =>
                    void state.handleBroadcastTest({
                      ruleKey: testRuleKey !== 'none' ? (testRuleKey as NotificationRuleKey) : undefined,
                      severity: testSeverity,
                      title: testTitle.trim() || undefined,
                      message: testMessage.trim() || undefined,
                      channelId: testChannelId !== 'all' ? testChannelId : undefined,
                    })
                  }
                  className="liquid-pill shrink-0 whitespace-nowrap inline-flex min-h-[44px] sm:min-h-0 w-full sm:w-auto items-center justify-center gap-1.5 rounded-full px-5 sm:px-4 py-2.5 sm:py-1.5 text-sm sm:text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  {busyKey === 'test-rule' ? <RefreshCw className="w-4 h-4 sm:w-3.5 sm:h-3.5 animate-spin" /> : <Send className="w-4 h-4 sm:w-3.5 sm:h-3.5" />}
                  Send simulated alert
                </button>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* TAB 4: SCHEDULES, MUTES & DRY-RUN PREVIEW */}
      {tab === 'schedules' && snapshot && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-7 space-y-4">
            <section className="liquid-glass rounded-3xl p-4 sm:p-5 space-y-3.5 sm:space-y-3">
              <h2 className="text-[15px] sm:text-sm font-semibold ink-1">Browser Alerts & Maintenance Mutes</h2>
              <Toggle
                checked={state.browserPushEnabled}
                label="Browser critical alerts"
                description="Show native desktop notifications while this tab is open"
                onChange={(v) => void state.handleToggleBrowserPush(v)}
              />

              <div className="border-t border-[var(--surface-border)] pt-3.5 sm:pt-3 space-y-3 sm:space-y-2.5">
                <div className="text-xs sm:text-[11px] font-semibold uppercase tracking-wider ink-3">
                  Maintenance Mutes
                </div>
                {knownTargets.length > 0 && !effectiveReadOnly && (
                  <div className="space-y-2.5 sm:space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <GlassSelect
                        className="flex-1 min-w-[160px]"
                        triggerClassName="min-h-[44px] sm:min-h-[34px] text-base sm:text-xs"
                        ariaLabel="Select host or app to mute"
                        value={muteTarget || knownTargets[0]?.value || ''}
                        onChange={setMuteTarget}
                        options={knownTargets}
                      />
                      <GlassSelect
                        className="w-28 sm:w-24"
                        triggerClassName="min-h-[44px] sm:min-h-[34px] text-base sm:text-xs"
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
                    </div>
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                      <input
                        type="text"
                        value={muteReason}
                        onChange={(e) => setMuteReason(e.target.value)}
                        placeholder="Optional reason (e.g. OS upgrade)"
                        aria-label="Maintenance mute reason"
                        className="surface-chip min-h-[44px] sm:min-h-0 flex-1 rounded-xl px-3.5 sm:px-3 py-2.5 sm:py-1.5 text-base sm:text-xs ink-1 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={busyKey === 'add-mute'}
                        onClick={async () => {
                          const target = muteTarget || knownTargets[0]?.value || '';
                          const label = knownTargets.find((t) => t.value === target)?.label;
                          const ok = await state.handleAddTargetMute(target, Number(muteDuration) || 120, label, muteReason);
                          if (ok) setMuteReason('');
                        }}
                        className="liquid-pill shrink-0 whitespace-nowrap min-h-[44px] sm:min-h-0 w-full sm:w-auto rounded-xl px-4 sm:px-3.5 py-2.5 sm:py-1.5 text-sm sm:text-xs font-medium cursor-pointer disabled:opacity-50"
                      >
                        Mute target
                      </button>
                    </div>
                  </div>
                )}

                {(snapshot.targetMutes || []).length > 0 ? (
                  <div className="space-y-2 sm:space-y-1.5">
                    {(snapshot.targetMutes || []).map((m) => (
                      <div key={m.target} className="surface-chip flex items-center justify-between gap-2 rounded-xl px-3.5 sm:px-3 py-2.5 sm:py-2 text-[13px] sm:text-xs">
                        <div className="min-w-0">
                          <span className="font-medium ink-1">{privacy.redactText(m.label || m.target)}</span>
                          <span className="ml-2 ink-3 font-mono text-xs sm:text-[10.5px]">
                            {formatMuteRemaining(m.mutedUntil) || 'expiring'}
                          </span>
                          {m.reason && (
                            <span className="block text-xs sm:text-[11px] ink-3 truncate">{privacy.redactText(m.reason)}</span>
                          )}
                        </div>
                        {!effectiveReadOnly && (
                          <button
                            type="button"
                            onClick={() => void state.handleRemoveTargetMute(m.target)}
                            className="shrink-0 whitespace-nowrap inline-flex min-h-[40px] sm:min-h-0 items-center px-3 sm:px-0 text-xs sm:text-[11px] font-medium ink-3 hover:ink-1 cursor-pointer"
                          >
                            Resume
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs ink-3">No active per-host or per-app mutes.</p>
                )}
              </div>
            </section>

            <section className="liquid-glass rounded-3xl p-4 sm:p-5 space-y-4">
              <div className="space-y-2">
                <Toggle
                  checked={snapshot.rules.quietHours.enabled}
                  disabled={effectiveReadOnly}
                  label="Quiet hours"
                  description="Pause non-critical alerts during your quiet window"
                  onChange={(v) => void state.handleRuleUpdate({ quietHours: { enabled: v } })}
                />
                {snapshot.rules.quietHours.enabled && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-2 pl-0 sm:pl-1">
                    <div className="space-y-1.5 sm:space-y-1">
                      <span className="text-xs sm:text-[10.5px] ink-3">Start</span>
                      <GlassSelect
                        triggerClassName="min-h-[44px] sm:min-h-[34px] text-base sm:text-xs"
                        ariaLabel="Quiet hours start"
                        value={String(snapshot.rules.quietHours.startHour)}
                        onChange={(v) => void state.handleRuleUpdate({ quietHours: { startHour: Number(v) } })}
                        options={HOUR_OPTIONS}
                      />
                    </div>
                    <div className="space-y-1.5 sm:space-y-1">
                      <span className="text-xs sm:text-[10.5px] ink-3">End</span>
                      <GlassSelect
                        triggerClassName="min-h-[44px] sm:min-h-[34px] text-base sm:text-xs"
                        ariaLabel="Quiet hours end"
                        value={String(snapshot.rules.quietHours.endHour)}
                        onChange={(v) => void state.handleRuleUpdate({ quietHours: { endHour: Number(v) } })}
                        options={HOUR_OPTIONS}
                      />
                    </div>
                    <div className="space-y-1.5 sm:space-y-1">
                      <span className="text-xs sm:text-[10.5px] ink-3">Timezone</span>
                      <GlassSelect
                        triggerClassName="min-h-[44px] sm:min-h-[34px] text-base sm:text-xs"
                        ariaLabel="Quiet hours timezone"
                        value={snapshot.rules.quietHours.timezone || browserTz}
                        onChange={(v) => void state.handleRuleUpdate({ quietHours: { timezone: v } })}
                        options={tzOptions}
                      />
                    </div>
                    <div className="space-y-1.5 sm:space-y-1">
                      <span className="text-xs sm:text-[10.5px] ink-3">Days</span>
                      <GlassSelect
                        triggerClassName="min-h-[44px] sm:min-h-[34px] text-base sm:text-xs"
                        ariaLabel="Quiet hours days"
                        value={snapshot.rules.quietHours.daysMode || 'all'}
                        onChange={(v) => void state.handleRuleUpdate({ quietHours: { daysMode: v as NotificationQuietDaysMode } })}
                        options={[
                          { value: 'all', label: 'Every day' },
                          { value: 'weekdays', label: 'Weekdays' },
                          { value: 'weekends', label: 'Weekends' },
                        ]}
                      />
                    </div>
                    <div className="col-span-2 sm:col-span-4">
                      <Toggle
                        checked={snapshot.rules.quietHours.allowCritical}
                        disabled={effectiveReadOnly}
                        label="Allow critical alerts during quiet hours"
                        onChange={(v) => void state.handleRuleUpdate({ quietHours: { allowCritical: v } })}
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="border-t border-[var(--surface-border)] pt-3 space-y-2.5 sm:space-y-2">
                <Toggle
                  checked={Boolean(snapshot.rules.escalation?.enabled)}
                  disabled={effectiveReadOnly}
                  label="Critical escalation"
                  description={`Resend unacked critical alerts after ${snapshot.rules.escalation?.afterMinutes ?? 15}m`}
                  onChange={(v) => void state.handleRuleUpdate({ escalation: { enabled: v } })}
                />
                {snapshot.rules.escalation?.enabled && (
                  <div className="space-y-3 sm:space-y-2.5 pl-0 sm:pl-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="ink-3">Delay</span>
                      {[10, 15, 30, 60].map((m) => (
                        <button
                          key={m}
                          type="button"
                          disabled={effectiveReadOnly}
                          onClick={() => void state.handleRuleUpdate({ escalation: { afterMinutes: m } })}
                          className={`shrink-0 whitespace-nowrap min-h-[40px] sm:min-h-0 rounded-full px-3.5 sm:px-2.5 py-1.5 sm:py-0.5 font-mono text-xs sm:text-[11px] cursor-pointer disabled:opacity-50 ${
                            (snapshot.rules.escalation?.afterMinutes ?? 15) === m ? 'liquid-pill ink-1' : 'surface-chip ink-3 hover:ink-1'
                          }`}
                        >
                          {m}m
                        </button>
                      ))}
                    </div>
                    {snapshot.channels.length > 0 && (
                      <div className="space-y-1.5 sm:space-y-1">
                        <span className="block text-xs sm:text-[11px] ink-3">Escalation channels (empty = all enabled)</span>
                        <div className="flex flex-wrap gap-2 sm:gap-1.5">
                          {snapshot.channels.map((ch) => {
                            const selected = (snapshot.rules.escalation?.channelIds ?? []).includes(ch.id);
                            return (
                              <button
                                key={ch.id}
                                type="button"
                                disabled={effectiveReadOnly}
                                onClick={() =>
                                  void state.handleRuleUpdate({
                                    escalation: {
                                      channelIds: toggleIdInList(snapshot.rules.escalation?.channelIds ?? [], ch.id),
                                    },
                                  })
                                }
                                className={`shrink-0 whitespace-nowrap min-h-[40px] sm:min-h-0 rounded-full px-3.5 sm:px-2.5 py-1.5 sm:py-1 text-xs sm:text-[11px] font-medium cursor-pointer disabled:opacity-50 ${
                                  selected ? 'liquid-pill ink-1' : 'surface-chip ink-3 hover:ink-1'
                                }`}
                              >
                                {ch.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="border-t border-[var(--surface-border)] pt-3 space-y-2.5 sm:space-y-2">
                <Toggle
                  checked={Boolean(snapshot.rules.digest?.enabled)}
                  disabled={effectiveReadOnly}
                  label="Summary digest config"
                  description={`Saved for ${snapshot.rules.digest?.frequency ?? 'daily'} summary at ${String(snapshot.rules.digest?.hour ?? 9).padStart(2, '0')}:00 (automated digest sender not wired yet)`}
                  onChange={(v) => void state.handleRuleUpdate({ digest: { enabled: v } })}
                />
                {snapshot.rules.digest?.enabled && (
                  <div className="space-y-3 sm:space-y-2.5 pl-0 sm:pl-1">
                    <div className="grid grid-cols-2 gap-2.5 sm:gap-2 max-w-none sm:max-w-xs">
                      <GlassSelect
                        triggerClassName="min-h-[44px] sm:min-h-[34px] text-base sm:text-xs"
                        ariaLabel="Digest frequency"
                        value={snapshot.rules.digest.frequency}
                        onChange={(v) => void state.handleRuleUpdate({ digest: { frequency: v as 'daily' | 'weekly' } })}
                        options={[
                          { value: 'daily', label: 'Daily' },
                          { value: 'weekly', label: 'Weekly' },
                        ]}
                      />
                      <GlassSelect
                        triggerClassName="min-h-[44px] sm:min-h-[34px] text-base sm:text-xs"
                        ariaLabel="Digest hour"
                        value={String(snapshot.rules.digest.hour)}
                        onChange={(v) => void state.handleRuleUpdate({ digest: { hour: Number(v) } })}
                        options={HOUR_OPTIONS}
                      />
                    </div>
                    {snapshot.channels.length > 0 && (
                      <div className="space-y-1.5 sm:space-y-1">
                        <span className="block text-xs sm:text-[11px] ink-3">Digest channels (empty = all enabled)</span>
                        <div className="flex flex-wrap gap-2 sm:gap-1.5">
                          {snapshot.channels.map((ch) => {
                            const selected = (snapshot.rules.digest?.channelIds ?? []).includes(ch.id);
                            return (
                              <button
                                key={ch.id}
                                type="button"
                                disabled={effectiveReadOnly}
                                onClick={() =>
                                  void state.handleRuleUpdate({
                                    digest: {
                                      channelIds: toggleIdInList(snapshot.rules.digest?.channelIds ?? [], ch.id),
                                    },
                                  })
                                }
                                className={`shrink-0 whitespace-nowrap min-h-[40px] sm:min-h-0 rounded-full px-3.5 sm:px-2.5 py-1.5 sm:py-1 text-xs sm:text-[11px] font-medium cursor-pointer disabled:opacity-50 ${
                                  selected ? 'liquid-pill ink-1' : 'surface-chip ink-3 hover:ink-1'
                                }`}
                              >
                                {ch.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>
          </div>

          <section className="liquid-glass lg:col-span-5 rounded-3xl p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-2">
              <div>
                <h2 className="text-[15px] sm:text-sm font-semibold ink-1">Dry-Run Preview</h2>
                <p className="text-xs ink-3">
                  Evaluates live conditions against rules, mutes, and quiet hours without sending.
                </p>
              </div>
              <button
                type="button"
                disabled={busyKey === 'dry-run'}
                onClick={() => void state.handleDryRun()}
                className="liquid-pill shrink-0 whitespace-nowrap inline-flex min-h-[44px] sm:min-h-0 w-full sm:w-auto items-center justify-center gap-1.5 rounded-full px-4 sm:px-3.5 py-2.5 sm:py-1.5 text-sm sm:text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                {busyKey === 'dry-run' ? <RefreshCw className="w-4 h-4 sm:w-3.5 sm:h-3.5 animate-spin" /> : <FlaskConical className="w-4 h-4 sm:w-3.5 sm:h-3.5" />}
                Run preview
              </button>
            </div>

            {!dryRun ? (
              <div className="py-10 text-center text-xs ink-3">
                Run a preview to inspect which active alerts would fire right now and which channels would receive them.
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap items-center gap-2 font-mono text-xs sm:text-[11px]">
                  <span className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 sm:py-0.5 ${dryRun.wouldFireCount > 0 ? 'pill-warn' : 'pill-ok'}`}>
                    {dryRun.wouldFireCount} would send
                  </span>
                  {dryRun.globallyMuted && (
                    <span className="pill-warn shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 sm:py-0.5">
                      Globally muted
                    </span>
                  )}
                  {dryRun.inQuietHours && (
                    <span className="badge-sky shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 sm:py-0.5">
                      In quiet hours
                    </span>
                  )}
                </div>

                {dryRun.items.length === 0 ? (
                  <p className="text-xs ink-3">No active alert conditions right now.</p>
                ) : (
                  <div className="space-y-2.5 sm:space-y-0 sm:divide-y sm:divide-[var(--surface-border)]">
                    {dryRun.items.map((item) => (
                      <div key={item.key} className="p-3.5 sm:px-0 sm:py-2.5 rounded-2xl border border-[var(--surface-border)] bg-white/[0.025] sm:rounded-none sm:border-0 sm:bg-transparent space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-[13px] sm:text-xs font-medium ink-1 min-w-0 break-words">
                            {privacy.redactText(item.title)}
                          </span>
                          <span
                            className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 sm:px-2 py-0.5 font-mono text-xs sm:text-[11px] uppercase ${
                              item.suppressedReason ? 'surface-chip ink-3' : 'pill-warn'
                            }`}
                          >
                            {item.severity}
                          </span>
                        </div>
                        <div className={`text-xs sm:text-[11px] ${item.suppressedReason ? 'ink-3' : 'text-emerald-400'}`}>
                          {item.suppressedReason || `Would send → ${item.targetChannelNames.join(', ')}`}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {isDemo && (
              <p className="text-xs sm:text-[11px] ink-3 pt-2 border-t border-[var(--surface-border)]">
                Demo mode changes stay in browser memory and never send external alerts.
              </p>
            )}
          </section>
        </div>
      )}
      </div>
    </div>
  );
};
