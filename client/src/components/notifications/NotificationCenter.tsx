import React from 'react';
import {
  ArrowRight,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  RefreshCw,
  RotateCcw,
  Send,
  Shield,
} from 'lucide-react';
import type { NotificationAlertSource } from '../../../../shared/notifications';
import { formatRelativeTimestamp } from '../../utils/health';
import { formatMuteRemaining } from '../../utils/notifications';
import { usePrivacy } from '../../utils/privacy';
import { DetailSideCard } from '../DetailSideCard';
import { ProviderIcon, SEVERITY_DOT, SNOOZE_PRESETS, useNotificationsState } from './shared';

interface NotificationCenterProps {
  open: boolean;
  demoMode: boolean;
  staticDemo: boolean;
  readOnly: boolean;
  /** Bumped by App.tsx whenever the SSE stream emits a live notification event. */
  liveVersion?: number;
  onNavigateSource?: (source: NotificationAlertSource) => void;
  onOpenFullPage?: () => void;
  onUnreadChange?: (count: number) => void;
  onClose: () => void;
}

/**
 * Lightweight quick-peek drawer opened from the topbar bell.
 * Full management (channels, rule x channel routing matrix, schedules, dry-run) lives on `#notifications`.
 */
export const NotificationCenter: React.FC<NotificationCenterProps> = ({
  open,
  demoMode,
  staticDemo,
  readOnly,
  liveVersion = 0,
  onNavigateSource,
  onOpenFullPage,
  onUnreadChange,
  onClose,
}) => {
  const privacy = usePrivacy();
  const state = useNotificationsState({
    active: open,
    demoMode,
    staticDemo,
    readOnly,
    liveVersion,
    onUnreadChange,
  });

  const { snapshot, loading, busyKey, feedback, effectiveReadOnly } = state;
  const muteLabel = formatMuteRemaining(snapshot?.mutedUntil ?? null);
  const enabledChannelCount = snapshot?.channels.filter((c) => c.enabled).length ?? 0;
  const recentHistory = (snapshot?.history ?? []).slice(0, 12);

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
            : 'Recent alerts & quick controls'
      }
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          {snapshot && snapshot.unreadCount > 0 && !effectiveReadOnly ? (
            <button
              type="button"
              disabled={busyKey === 'ack-all'}
              onClick={() => void state.handleAck()}
              className="surface-chip shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ink-2 hover:ink-1 cursor-pointer disabled:opacity-50"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              Mark all read
            </button>
          ) : (
            <span />
          )}
          {onOpenFullPage && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenFullPage();
              }}
              className="liquid-pill shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer"
            >
              Open Notification Center
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-4">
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

        {snapshot && (
          <div className="space-y-3.5">
            {/* Quick Snooze + Send Test */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--surface-border)]">
              <div className="flex flex-wrap items-center gap-1.5">
                {muteLabel ? (
                  <button
                    type="button"
                    disabled={effectiveReadOnly || busyKey === 'snooze'}
                    onClick={() => void state.handleSnooze(0)}
                    className="pill-warn shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium cursor-pointer disabled:opacity-50"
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
                        onClick={() => void state.handleSnooze(p.minutes)}
                        className="surface-chip shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-medium ink-2 hover:ink-1 cursor-pointer disabled:opacity-50"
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
                onClick={() => void state.handleBroadcastTest()}
                className="surface-chip shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium ink-1 cursor-pointer disabled:opacity-40"
              >
                {busyKey === 'test-all' ? (
                  <RefreshCw className="w-3 h-3 animate-spin" />
                ) : (
                  <Send className="w-3 h-3" />
                )}
                Send test
              </button>
            </div>

            {enabledChannelCount === 0 && (
              <div className="liquid-glass-subtle rounded-2xl p-4 text-center space-y-2.5">
                <p className="text-xs ink-2">
                  Connect ntfy, Telegram, Discord, Gotify, or a webhook/Slack URL to receive alerts.
                </p>
                {onOpenFullPage && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenFullPage();
                    }}
                    className="liquid-pill inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer"
                  >
                    Configure channels
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {recentHistory.length === 0 ? (
              <div className="py-10 text-center space-y-1.5">
                <Bell className="w-6 h-6 ink-3 mx-auto opacity-50" />
                <p className="text-xs font-medium ink-2">All quiet</p>
                <p className="text-[11px] ink-3">Recent alerts and recoveries will appear here.</p>
              </div>
            ) : (
              <div className="divide-y divide-[var(--surface-border)]">
                {recentHistory.map((entry) => {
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
                          <p className="text-[11.5px] ink-3 leading-snug line-clamp-2">
                            {privacy.redactText(entry.message)}
                          </p>
                          {entry.deliveries.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              {entry.deliveries.map((d) => (
                                <span
                                  key={`${entry.id}-${d.channelId}`}
                                  title={d.error ? privacy.redactText(d.error) : d.latencyMs !== undefined ? `${d.latencyMs}ms` : 'Sent'}
                                  className={`inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                                    d.ok ? 'pill-ok shrink-0 whitespace-nowrap' : 'pill-err'
                                  }`}
                                >
                                  <ProviderIcon kind={d.kind} className="w-2.5 h-2.5 shrink-0" />
                                  <span className="shrink-0">{d.channelName}</span>
                                  {!d.ok && d.error && (
                                    <span className="truncate opacity-90">· {privacy.redactText(d.error)}</span>
                                  )}
                                </span>
                              ))}
                              {hasFailedDelivery && !effectiveReadOnly && (
                                <button
                                  type="button"
                                  disabled={busyKey === `retry-${entry.id}`}
                                  onClick={() => void state.handleRetryDelivery(entry.id)}
                                  className="surface-chip shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ink-1 cursor-pointer disabled:opacity-50"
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
                                  className="shrink-0 whitespace-nowrap inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10.5px] font-medium ink-2 hover:ink-1 cursor-pointer"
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
                          onClick={() => void state.handleAck(entry.id)}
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

            {snapshot.history.length > recentHistory.length && onOpenFullPage && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenFullPage();
                }}
                className="w-full surface-chip rounded-xl py-2 text-xs font-medium ink-2 hover:ink-1 cursor-pointer"
              >
                View all {snapshot.history.length} alerts in Notification Center →
              </button>
            )}
          </div>
        )}
      </div>
    </DetailSideCard>
  );
};
