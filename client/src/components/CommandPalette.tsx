import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toSafeHref } from '../../../shared/url';
import {
  Bell,
  Compass,
  ExternalLink,
  FolderOpen,
  GitBranch,
  KeyRound,
  Palette,
  ScrollText,
  Search,
  Share2,
  ShieldAlert,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import type {
  AppConfig,
  ContainerInfo,
  FlowGroupConfig,
  IntegrationsConfig,
  SanitizedServerConfig,
} from '../../../shared/types';
import type { NavPage } from '../app/navigation';
import { usePrivacy } from '../utils/privacy';
import { showModal } from '../utils/modal';
import type { CanonicalBackdropTheme } from './CozyBackdrop';
import { THEME_OPTIONS } from './SettingsModal';

function openExternal(rawUrl: string | undefined): void {
  const href = toSafeHref(rawUrl);
  if (href) window.open(href, '_blank', 'noopener,noreferrer');
}

interface CommandPaletteProps {
  open: boolean;
  readOnly?: boolean;
  tailmeshHasPolicy?: boolean;
  servers: SanitizedServerConfig[];
  apps: AppConfig[];
  containers: ContainerInfo[];
  flows: FlowGroupConfig[];
  integrations: IntegrationsConfig;
  onClose: () => void;
  onNavigate: (page: NavPage) => void;
  onOpenTailmeshMatrix: () => void;
  onRunFullAudit: () => void;
  onOpenIntegrations: () => void;
  onOpenNotifications?: () => void;
  onMuteAlerts?: (minutes: number) => void;
  onSendTestAlert?: () => void;
  onTogglePrivacy?: () => void;
  onToggleCompact?: () => void;
  onOpenWidgets?: () => void;
  onApplyLayoutPreset?: (presetId: string) => void;
  onControlContainer?: (serverId: string, containerName: string, action: 'start' | 'stop') => void;
  onSelectTheme: (theme: CanonicalBackdropTheme) => void;
  onOpenFlow: (flowId: string) => void;
  onOpenFiles: (server: SanitizedServerConfig) => void;
  onOpenTerminal: (server: SanitizedServerConfig) => void;
  onOpenLogs: (serverId: string, containerName: string) => void;
  onStartTour?: () => void;
  onOpenGoblinEasterEgg: () => void;
}

type PaletteKind =
  | 'nav'
  | 'tailmesh'
  | 'audit'
  | 'settings'
  | 'alerts'
  | 'theme'
  | 'flow'
  | 'files'
  | 'ssh'
  | 'app'
  | 'logs'
  | 'egg';

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  readOnly = false,
  tailmeshHasPolicy = false,
  servers,
  apps,
  containers,
  flows,
  integrations,
  onClose,
  onNavigate,
  onOpenTailmeshMatrix,
  onRunFullAudit,
  onOpenIntegrations,
  onOpenNotifications,
  onMuteAlerts,
  onSendTestAlert,
  onTogglePrivacy,
  onToggleCompact,
  onOpenWidgets,
  onApplyLayoutPreset,
  onControlContainer,
  onSelectTheme,
  onOpenFlow,
  onOpenFiles,
  onOpenTerminal,
  onOpenLogs,
  onStartTour,
  onOpenGoblinEasterEgg,
}) => {
  const privacy = usePrivacy();
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setSelectedId(null);
    }
  }, [open]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list: Array<{
      id: string;
      kind: PaletteKind;
      title: string;
      subtitle: string;
      onRun: () => void;
    }> = [];

    const pages: Array<{ id: NavPage; label: string; desc: string }> = [
      { id: 'overview', label: 'Overview', desc: 'Dashboard summary & node health' },
      { id: 'apps', label: 'Apps', desc: 'Service launchpad & insights' },
      { id: 'flows', label: 'Flows', desc: 'Interactive architecture topology' },
      { id: 'tailmesh', label: 'Tailmesh', desc: 'Tailscale mesh topology, ACLs & peer ping' },
      { id: 'audit', label: 'Security Audit', desc: 'Multi-node posture audit & drift tracking' },
      { id: 'notifications', label: 'Notifications', desc: 'Alert inbox, channels, routing matrix & dry run' },
      { id: 'servers', label: 'Nodes & Disks', desc: 'Storage health & Docker containers' },
      { id: 'jobs', label: 'Jobs', desc: 'Scheduled systemd timers & cron jobs across servers' },
      { id: 'files', label: 'Files', desc: 'Browse server filesystems & configs' },
      { id: 'terminals', label: readOnly ? 'Logs' : 'Terminals', desc: readOnly ? 'View container logs' : 'Full-page SSH & logs workspace' },
    ];

    list.push(
      {
        id: 'cmd-tailmesh-graph',
        kind: 'tailmesh',
        title: 'Open Tailmesh Graph',
        subtitle: 'Interactive WireGuard mesh peers, DERP relays & subnet zones',
        onRun: () => {
          onNavigate('tailmesh');
          onClose();
        },
      },
      ...(tailmeshHasPolicy
        ? [
            {
              id: 'cmd-tailmesh-matrix',
              kind: 'tailmesh' as PaletteKind,
              title: 'Open Tailmesh Reachability Matrix',
              subtitle: 'Inspect source -> destination ACL/grant ports & isolation checks',
              onRun: () => {
                onOpenTailmeshMatrix();
                onClose();
              },
            },
          ]
        : []),
      {
        id: 'cmd-security-audit',
        kind: 'audit',
        title: 'Open Security Audit',
        subtitle: 'Inspect perimeter layers, node scorecards & findings',
        onRun: () => {
          onNavigate('audit');
          onClose();
        },
      },
      {
        id: 'cmd-run-security-audit',
        kind: 'audit',
        title: 'Run Full Security Audit',
        subtitle: 'Execute strictly read-only multi-node posture & isolation checks',
        onRun: () => {
          onRunFullAudit();
          onClose();
        },
      },
      {
        id: 'cmd-open-integrations',
        kind: 'settings',
        title: 'Open Integrations & API Keys',
        subtitle: 'Configure service tokens, inspect .env overrides & sync live telemetry',
        onRun: () => {
          onOpenIntegrations();
          onClose();
        },
      },
      ...(onOpenNotifications
        ? [
            {
              id: 'cmd-open-notifications',
              kind: 'alerts' as PaletteKind,
              title: 'Open Notification Control Center',
              subtitle: 'Manage ntfy, Telegram, Discord, Gotify, webhooks, quiet hours & alert inbox',
              onRun: () => {
                onOpenNotifications();
                onClose();
              },
            },
          ]
        : []),
      ...(onMuteAlerts && !readOnly
        ? [
            {
              id: 'cmd-mute-1h',
              kind: 'alerts' as PaletteKind,
              title: 'Mute Alerts for 1 hour',
              subtitle: 'Temporarily snooze non-critical & warning deliveries',
              onRun: () => {
                onMuteAlerts(60);
                onClose();
              },
            },
            {
              id: 'cmd-mute-4h',
              kind: 'alerts' as PaletteKind,
              title: 'Mute Alerts for 4 hours',
              subtitle: 'Maintenance snooze across all channels',
              onRun: () => {
                onMuteAlerts(240);
                onClose();
              },
            },
          ]
        : []),
      ...(onSendTestAlert && !readOnly
        ? [
            {
              id: 'cmd-test-alert',
              kind: 'alerts' as PaletteKind,
              title: 'Send Test Notification',
              subtitle: 'Broadcast a test message to all enabled alert channels',
              onRun: () => {
                onSendTestAlert();
                onClose();
              },
            },
          ]
        : []),
      ...(onTogglePrivacy
        ? [
            {
              id: 'cmd-toggle-privacy',
              kind: 'settings' as PaletteKind,
              title: privacy.enabled ? 'Disable Privacy Mode' : 'Enable Privacy Mode',
              subtitle: 'Mask hostnames, IPs & URLs for screenshots (⌘⇧P)',
              onRun: () => {
                onTogglePrivacy();
                onClose();
              },
            },
          ]
        : []),
      ...(onToggleCompact
        ? [
            {
              id: 'cmd-toggle-compact',
              kind: 'settings' as PaletteKind,
              title: 'Toggle Compact Node Cards',
              subtitle: 'Switch between roomy and compact host density',
              onRun: () => {
                onToggleCompact();
                onClose();
              },
            },
          ]
        : []),
      ...(onOpenWidgets
        ? [
            {
              id: 'cmd-open-widgets',
              kind: 'nav' as PaletteKind,
              title: 'Customize Overview Widgets',
              subtitle: 'Add, resize, reorder, or export dashboard widgets',
              onRun: () => {
                onOpenWidgets();
                onClose();
              },
            },
          ]
        : []),
      ...(onApplyLayoutPreset
        ? [
            { id: 'minimal', name: 'Minimal' },
            { id: 'calm-triage', name: 'Calm Triage' },
            { id: 'ops-wallboard', name: 'Ops Wallboard' },
            { id: 'media-dns', name: 'Media & DNS' },
          ].map((preset) => ({
            id: `cmd-layout-${preset.id}`,
            kind: 'nav' as PaletteKind,
            title: `Layout: ${preset.name}`,
            subtitle: 'Switch Overview widget layout preset',
            onRun: () => {
              onApplyLayoutPreset(preset.id);
              onClose();
            },
          }))
        : []),
      ...(onStartTour
        ? [
            {
              id: 'cmd-start-tour',
              kind: 'egg' as PaletteKind,
              title: 'Start Interactive Porchlight Tour',
              subtitle: 'Step-by-step guided walkthrough of every dashboard feature',
              onRun: () => {
                onStartTour();
                onClose();
              },
            },
          ]
        : []),
    );

    pages.forEach((p) => {
      list.push({
        id: `nav-${p.id}`,
        kind: 'nav',
        title: `Go to ${p.label}`,
        subtitle: p.desc,
        onRun: () => {
          onNavigate(p.id);
          onClose();
        },
      });
    });

    flows.forEach((f) => {
      list.push({
        id: `flow-${f.id}`,
        kind: 'flow',
        title: `Flow: ${f.label}`,
        subtitle: f.description,
        onRun: () => {
          onOpenFlow(f.id);
          onClose();
        },
      });
    });

    servers.forEach((s) => {
      const dispName = privacy.redactHostName(s.id, s.name);
      const dispIp = privacy.redactIp(s.tailscaleIp);
      const consoleUrl = s.externalLinks?.consoleUrl || s.externalLinks?.casaosUrl;
      const consoleLabel =
        s.externalLinks?.consoleLabel || (s.externalLinks?.casaosUrl ? 'CasaOS' : 'Console');
      if (consoleUrl) {
        list.push({
          id: `console-${s.id}`,
          kind: 'app',
          title: `Open ${consoleLabel}: ${dispName}`,
          subtitle: `${privacy.redactUrl(consoleUrl)} · Host web UI`,
          onRun: () => {
            if (!privacy.enabled) {
              openExternal(consoleUrl);
            }
            onClose();
          },
        });
      }
      list.push({
        id: `files-${s.id}`,
        kind: 'files',
        title: `Browse files: ${dispName}`,
        subtitle: `${dispIp} · ${s.os}`,
        onRun: () => {
          onOpenFiles(s);
          onClose();
        },
      });
      if (!s.sshEnabled || readOnly) return;
      list.push({
        id: `ssh-${s.id}`,
        kind: 'ssh',
        title: `SSH into ${dispName}`,
        subtitle: `${privacy.redactText(s.sshTarget || dispIp)} · ${s.role}`,
        onRun: () => {
          onOpenTerminal(s);
          onClose();
        },
      });
    });

    const integrationItems: Array<{ id: string; label: string; url?: string }> = [
      { id: 'beszel', label: 'Beszel Metrics', url: integrations.beszelUrl },
      { id: 'dozzle', label: 'Dozzle Logs', url: integrations.dozzleUrl },
      { id: 'portainer', label: 'Portainer', url: integrations.portainerUrl },
      { id: 'kuma', label: 'Uptime Kuma', url: integrations.uptimeKumaUrl },
      { id: 'wud', label: 'What’s Up Docker (WUD)', url: integrations.wudUrl },
      { id: 'ntfy', label: 'ntfy Alerts', url: integrations.ntfyUrl },
    ];
    integrationItems.forEach((item) => {
      if (!item.url) return;
      const url = item.url;
      list.push({
        id: `int-${item.id}`,
        kind: 'app',
        title: `Open ${item.label}`,
        subtitle: privacy.redactUrl(url),
        onRun: () => {
          if (!privacy.enabled) {
            openExternal(url);
          }
          onClose();
        },
      });
    });

    apps.forEach((a) => {
      list.push({
        id: `app-${a.id}`,
        kind: 'app',
        title: `Open ${privacy.redactText(a.name)}`,
        subtitle: `${privacy.redactUrl(a.url)} · ${privacy.redactHostName(a.serverId, a.serverId)}`,
        onRun: () => {
          if (!privacy.enabled) {
            openExternal(a.url);
          }
          onClose();
        },
      });
    });

    containers.forEach((c) => {
      list.push({
        id: `logs-${c.serverId}-${c.id}`,
        kind: 'logs',
        title: `Logs: ${c.name}`,
        subtitle: `${privacy.redactHostName(c.serverId, c.serverId)} · ${privacy.redactText(c.image)}`,
        onRun: () => {
          onOpenLogs(c.serverId, c.name);
          onClose();
        },
      });
      if (onControlContainer && !readOnly) {
        const running = c.state === 'running';
        list.push({
          id: `${running ? 'stop' : 'start'}-${c.serverId}-${c.id}`,
          kind: 'logs',
          title: `${running ? 'Stop' : 'Start'} container: ${c.name}`,
          subtitle: `${privacy.redactHostName(c.serverId, c.serverId)} · ${c.state}`,
          onRun: () => {
            onControlContainer(c.serverId, c.name, running ? 'stop' : 'start');
            onClose();
          },
        });
      }
    });

    THEME_OPTIONS.forEach((t) => {
      list.push({
        id: `theme-${t.id}`,
        kind: 'theme',
        title: `Switch Theme: ${t.label}`,
        subtitle: t.description,
        onRun: () => {
          onSelectTheme(t.id);
          onClose();
        },
      });
    });

    list.push({
      id: 'egg-goblinmine',
      kind: 'egg',
      title: 'Goblinmine Homelab Diagram (Blueprint Easter Egg)',
      subtitle: 'Full interactive Goblinmine/homelab-diagram & live rack blueprint',
      onRun: () => {
        onOpenGoblinEasterEgg();
        onClose();
      },
    });

    if (!q) return list.slice(0, 14);
    return list
      .filter(
        (i) =>
          i.title.toLowerCase().includes(q) ||
          i.subtitle.toLowerCase().includes(q),
      )
      .slice(0, 14);
  }, [
    query,
    servers,
    apps,
    containers,
    flows,
    integrations,
    readOnly,
    privacy,
    onNavigate,
    tailmeshHasPolicy,
    onOpenTailmeshMatrix,
    onRunFullAudit,
    onOpenIntegrations,
    onOpenNotifications,
    onMuteAlerts,
    onSendTestAlert,
    onTogglePrivacy,
    onToggleCompact,
    onOpenWidgets,
    onApplyLayoutPreset,
    onControlContainer,
    onSelectTheme,
    onOpenFlow,
    onOpenFiles,
    onOpenTerminal,
    onOpenLogs,
    onStartTour,
    onOpenGoblinEasterEgg,
    onClose,
  ]);

  // A live update must never put a different action under Enter.
  const firstId = items[0]?.id;
  useEffect(() => {
    if (open && selectedId === null && firstId) setSelectedId(firstId);
  }, [open, firstId, selectedId]);
  const activeIndex = items.findIndex(item => item.id === (selectedId ?? firstId));
  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, query]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <dialog
      ref={showModal}
      className="workspace-modal flex items-start justify-center sm:pt-[min(12dvh,6rem)] sm:px-4"
      onClick={onClose}
      onCancel={onClose}
      aria-label="Command palette"
    >
      <div
        className="glass-popover animate-modal-in flex flex-col max-h-[90dvh] w-full max-w-xl overflow-hidden rounded-b-2xl sm:rounded-2xl pt-[env(safe-area-inset-top,0px)] sm:pt-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 sm:gap-2.5 border-b border-white/10 px-4 py-3.5 sm:py-3">
          <Search className="w-5 h-5 sm:w-4 sm:h-4 ink-2 shrink-0" />
          <input
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-results"
            aria-autocomplete="list"
            aria-activedescendant={activeIndex >= 0 ? `command-${activeIndex}` : undefined}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedId(null);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || !items.length) return;
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedId(items[Math.min(items.length - 1, activeIndex + 1)].id);
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedId(items[Math.max(0, activeIndex - 1)].id);
              } else if (e.key === 'Enter') {
                e.preventDefault();
                items[activeIndex]?.onRun();
              }
            }}
            placeholder="Search views, apps and actions"
            aria-label="Search commands and destinations"
            className="w-full bg-transparent text-base sm:text-sm ink-1 placeholder:text-zinc-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 sm:h-9 sm:w-9 items-center justify-center rounded-xl ink-3 hover:ink-1 surface-chip cursor-pointer shrink-0"
            aria-label="Close search"
          >
            <X className="w-5 h-5 sm:w-4 sm:h-4" />
          </button>
        </div>

        {items.length === 0 && (
          <div role="status" className="p-6 text-center text-sm ink-2">No matches. Try a different name or action.</div>
        )}
        {items.length > 0 && activeIndex < 0 && (
          <div role="status" className="p-3 text-sm ink-2">Results changed. Choose a command to continue.</div>
        )}
        <div id="command-results" role="listbox" aria-label="Results" className="scroll-pane min-h-0 max-h-[65dvh] sm:max-h-96 overflow-y-auto p-2 space-y-1">
          {items.map((item, idx) => (
              <button
                key={item.id}
                id={`command-${idx}`}
                role="option"
                aria-selected={idx === activeIndex}
                tabIndex={-1}
                ref={idx === activeIndex ? selectedRef : null}
                type="button"
                onMouseMove={() => setSelectedId(item.id)}
                onClick={item.onRun}
                className={`flex min-h-[52px] w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors cursor-pointer ${
                  idx === activeIndex ? 'workspace-nav-active' : 'hover:bg-[var(--surface-chip)]'
                }`}
              >
                <div className="flex items-center gap-3 sm:gap-2.5 min-w-0">
                  {item.kind === 'nav' ? (
                    <Compass className="w-5 h-5 sm:w-4 sm:h-4 text-zinc-300 shrink-0" />
                  ) : item.kind === 'tailmesh' ? (
                    <Share2 className="w-5 h-5 sm:w-4 sm:h-4 text-emerald-300 shrink-0" />
                  ) : item.kind === 'audit' ? (
                    <ShieldAlert className="w-5 h-5 sm:w-4 sm:h-4 text-amber-300 shrink-0" />
                  ) : item.kind === 'settings' ? (
                    <KeyRound className="w-5 h-5 sm:w-4 sm:h-4 text-sky-300 shrink-0" />
                  ) : item.kind === 'alerts' ? (
                    <Bell className="w-5 h-5 sm:w-4 sm:h-4 text-amber-300 shrink-0" />
                  ) : item.kind === 'theme' ? (
                    <Palette className="w-5 h-5 sm:w-4 sm:h-4 text-indigo-300 shrink-0" />
                  ) : item.kind === 'flow' ? (
                    <GitBranch className="w-5 h-5 sm:w-4 sm:h-4 text-zinc-300 shrink-0" />
                  ) : item.kind === 'files' ? (
                    <FolderOpen className="w-5 h-5 sm:w-4 sm:h-4 text-zinc-200 shrink-0" />
                  ) : item.kind === 'ssh' ? (
                    <Terminal className="w-5 h-5 sm:w-4 sm:h-4 text-zinc-200 shrink-0" />
                  ) : item.kind === 'logs' ? (
                    <ScrollText className="w-5 h-5 sm:w-4 sm:h-4 text-amber-300 shrink-0" />
                  ) : item.kind === 'egg' ? (
                    <Sparkles className="w-5 h-5 sm:w-4 sm:h-4 text-emerald-300 shrink-0" />
                  ) : (
                    <ExternalLink className="w-5 h-5 sm:w-4 sm:h-4 text-zinc-300 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium ink-1">{item.title}</div>
                    <div className="truncate text-xs ink-2">{item.subtitle}</div>
                  </div>
                </div>
                <span className="hidden sm:block text-[11px] uppercase tracking-wide ink-2 shrink-0">
                  {item.kind}
                </span>
              </button>
            ))}
        </div>
        <div aria-hidden="true" className="hidden sm:flex items-center gap-4 px-5 py-3 border-t border-[var(--surface-border)] text-xs ink-2">
          <span>↑ ↓ Move</span><span>Enter to open</span><span className="ml-auto">Esc to close</span>
        </div>
      </div>
    </dialog>,
    document.body,
  );
};
