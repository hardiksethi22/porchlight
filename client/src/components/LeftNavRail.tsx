import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  AppWindow,
  Bell,
  CalendarClock,
  Compass,
  FolderOpen,
  GitBranch,
  HardDrive,
  LayoutDashboard,
  PanelLeftClose,
  PanelLeftOpen,
  Share2,
  ShieldAlert,
  Terminal,
  X,
} from 'lucide-react';
import type { BrandConfig } from '../../../shared/types';
import { usePrivacy } from '../utils/privacy';
import { PorchlightMark } from './AppIcon';
import { FreshnessIndicator, streamStateLabel, type StreamState } from './FreshnessIndicator';
import { GitHubStarLink } from './GitHubStarLink';

export type LeftNavPage =
  | 'overview'
  | 'apps'
  | 'flows'
  | 'tailmesh'
  | 'audit'
  | 'notifications'
  | 'servers'
  | 'jobs'
  | 'files'
  | 'terminals';

export type WorkspaceNavGroupId = 'monitor' | 'network' | 'infrastructure';

export interface WorkspaceNavItem {
  id: LeftNavPage;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  group: WorkspaceNavGroupId;
}

export const WORKSPACE_NAV_GROUPS: Array<{
  id: WorkspaceNavGroupId;
  label: string;
  items: WorkspaceNavItem[];
}> = [
  {
    id: 'monitor',
    label: 'Monitor',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard, group: 'monitor' },
      { id: 'apps', label: 'Apps', icon: AppWindow, group: 'monitor' },
      { id: 'flows', label: 'Flows', icon: GitBranch, group: 'monitor' },
    ],
  },
  {
    id: 'network',
    label: 'Network & Posture',
    items: [
      { id: 'tailmesh', label: 'Tailmesh', icon: Share2, group: 'network' },
      { id: 'audit', label: 'Security Audit', icon: ShieldAlert, group: 'network' },
      { id: 'notifications', label: 'Notifications', icon: Bell, group: 'network' },
    ],
  },
  {
    id: 'infrastructure',
    label: 'Infrastructure',
    items: [
      { id: 'servers', label: 'Nodes & Disks', icon: HardDrive, group: 'infrastructure' },
      { id: 'jobs', label: 'Jobs', icon: CalendarClock, group: 'infrastructure' },
      { id: 'files', label: 'Files', icon: FolderOpen, group: 'infrastructure' },
      { id: 'terminals', label: 'Terminals', icon: Terminal, group: 'infrastructure' },
    ],
  },
];

export const WORKSPACE_NAV_ITEMS: WorkspaceNavItem[] = WORKSPACE_NAV_GROUPS.flatMap((g) => g.items);

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// Badges are visual-only counts (aria-hidden); assistive tech gets this description as sr-only text,
// so the accessible name is still derived from content and always contains the visible label.
function navBadgeDescription(
  id: LeftNavPage,
  counts: {
    auditCriticalCount: number;
    upgradesCount: number;
    tabsCount: number;
    tailmeshAlertCount: number;
    jobsFailedCount: number;
    unreadNotifications: number;
  },
): string | null {
  if (id === 'audit' && counts.auditCriticalCount > 0)
    return plural(counts.auditCriticalCount, 'critical finding', 'critical findings');
  if (id === 'notifications' && counts.unreadNotifications > 0)
    return plural(counts.unreadNotifications, 'unread notification', 'unread notifications');
  if (id === 'servers' && counts.upgradesCount > 0)
    return plural(counts.upgradesCount, 'image update available', 'image updates available');
  if (id === 'terminals' && counts.tabsCount > 0) return plural(counts.tabsCount, 'open tab', 'open tabs');
  if (id === 'tailmesh' && counts.tailmeshAlertCount > 0)
    return plural(counts.tailmeshAlertCount, 'policy drift or isolation issue', 'policy drift or isolation issues');
  if (id === 'jobs' && counts.jobsFailedCount > 0)
    return plural(counts.jobsFailedCount, 'failed job', 'failed jobs');
  return null;
}

interface LeftNavRailProps {
  brand: BrandConfig;
  demoMode: boolean;
  staticDemo?: boolean;
  readOnly?: boolean;
  upgradesCount: number;
  tabsCount: number;
  auditCriticalCount?: number;
  tailmeshAlertCount?: number;
  jobsFailedCount?: number;
  unreadNotifications?: number;
  activePage: LeftNavPage;
  collapsed: boolean;
  mobileOpen: boolean;
  lastUpdatedAt: number | null;
  streamState: StreamState;
  staleAfterSec: number;
  onCloseMobile: () => void;
  onToggleCollapse: () => void;
  onNavigate: (page: LeftNavPage) => void;
  onToggleDemoMode: () => void;
  onBrandClick: () => void;
  onOpenGoblin: () => void;
}

export const LeftNavRail: React.FC<LeftNavRailProps> = ({
  brand,
  demoMode,
  staticDemo = false,
  readOnly = false,
  upgradesCount,
  tabsCount,
  auditCriticalCount = 0,
  tailmeshAlertCount = 0,
  jobsFailedCount = 0,
  unreadNotifications = 0,
  activePage,
  collapsed,
  mobileOpen,
  lastUpdatedAt,
  streamState,
  staleAfterSec,
  onCloseMobile,
  onToggleCollapse,
  onNavigate,
  onToggleDemoMode,
  onBrandClick,
  onOpenGoblin,
}) => {
  const privacy = usePrivacy();
  const displayBrand = privacy.redactBrandName(brand.name);
  const mobileDrawerRef = useRef<HTMLElement | null>(null);
  const mobileBackdropRef = useRef<HTMLDivElement | null>(null);
  const onCloseMobileRef = useRef(onCloseMobile);
  onCloseMobileRef.current = onCloseMobile;
  const enterAnimsRef = useRef<Animation[]>([]);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    locked: null | 'h' | 'v';
    captured: boolean;
    samples: Array<{ x: number; t: number }>;
  } | null>(null);
  const dismissingRef = useRef(false);
  const suppressClickRef = useRef(false);
  const transitionTimerRef = useRef<number | null>(null);

  const clearTransitionTimer = () => {
    if (transitionTimerRef.current !== null) {
      window.clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!mobileOpen) {
      dragRef.current = null;
      dismissingRef.current = false;
      suppressClickRef.current = false;
      clearTransitionTimer();
      return;
    }
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;
    const drawer = mobileDrawerRef.current;
    const backdrop = mobileBackdropRef.current;
    const anims: Animation[] = [];
    if (drawer && typeof drawer.animate === 'function') {
      anims.push(
        drawer.animate(
          [
            { transform: 'translate3d(-100%, 0, 0)' },
            { transform: 'translate3d(0, 0, 0)' },
          ],
          { duration: 240, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'none' },
        ),
      );
    }
    if (backdrop && typeof backdrop.animate === 'function') {
      anims.push(
        backdrop.animate(
          [{ opacity: 0 }, { opacity: 1 }],
          { duration: 180, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'none' },
        ),
      );
    }
    enterAnimsRef.current = anims;
    return () => {
      for (const a of anims) a.cancel();
      enterAnimsRef.current = [];
    };
  }, [mobileOpen]);

  useEffect(() => () => clearTransitionTimer(), []);

  const rubberBandRight = (dx: number) =>
    dx > 0 ? ((dx * 100) / (100 + dx * 0.55)) * 0.25 : dx;

  const recordSample = (x: number, t: number) => {
    const drag = dragRef.current;
    if (!drag) return;
    drag.samples.push({ x, t });
    if (drag.samples.length > 4) drag.samples.shift();
  };

  const computeVelocityX = (samples: Array<{ x: number; t: number }>) => {
    const recent = samples.slice(-3);
    if (recent.length < 2) return 0;
    const first = recent[0];
    const last = recent[recent.length - 1];
    if (performance.now() - last.t > 100) return 0;
    const dt = last.t - first.t;
    return dt > 0 ? (last.x - first.x) / dt : 0;
  };

  const handleDrawerPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (dismissingRef.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    clearTransitionTimer();
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      locked: null,
      captured: false,
      samples: [{ x: e.clientX, t: performance.now() }],
    };
  };

  const handleDrawerPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (drag.locked === null) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dy) > Math.abs(dx)) {
        drag.locked = 'v';
        return;
      }
      drag.locked = 'h';
      for (const a of enterAnimsRef.current) a.cancel();
      enterAnimsRef.current = [];
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.captured = true;
      } catch {
        // pointer may no longer be active
      }
    }
    if (drag.locked !== 'h') return;
    recordSample(e.clientX, performance.now());
    const tx = rubberBandRight(dx);
    const drawer = mobileDrawerRef.current;
    const backdrop = mobileBackdropRef.current;
    if (drawer) {
      drawer.style.transition = 'none';
      drawer.style.transform = `translate3d(${tx}px, 0, 0)`;
    }
    if (backdrop && drawer) {
      const width = drawer.getBoundingClientRect().width || 296;
      backdrop.style.transition = 'none';
      backdrop.style.opacity = String(Math.max(0, Math.min(1, 1 + tx / width)));
    }
  };

  const finishDrawerDrag = (e: React.PointerEvent<HTMLElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    recordSample(e.clientX, performance.now());
    const wasHorizontal = drag.locked === 'h';
    const captured = drag.captured;
    const dx = e.clientX - drag.startX;
    const velocity = computeVelocityX(drag.samples);
    dragRef.current = null;
    if (captured) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore if already released
      }
    }
    if (!wasHorizontal) return;
    if (Math.abs(dx) > 10) {
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
    }

    const drawer = mobileDrawerRef.current;
    const backdrop = mobileBackdropRef.current;
    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!cancelled && (dx < -80 || velocity < -0.42)) {
      if (!drawer || reduceMotion) {
        onCloseMobileRef.current();
        return;
      }
      dismissingRef.current = true;
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        clearTransitionTimer();
        drawer.removeEventListener('transitionend', onEnd);
        onCloseMobileRef.current();
      };
      const onEnd = (ev: TransitionEvent) => {
        if (ev.target === drawer && ev.propertyName === 'transform') done();
      };
      drawer.addEventListener('transitionend', onEnd);
      drawer.style.transition = 'transform 220ms var(--ease-drawer)';
      drawer.style.transform = 'translate3d(-100%, 0, 0)';
      if (backdrop) {
        backdrop.style.transition = 'opacity 200ms var(--ease-out)';
        backdrop.style.opacity = '0';
      }
      transitionTimerRef.current = window.setTimeout(done, 280);
      return;
    }

    if (!drawer) return;
    if (reduceMotion) {
      drawer.style.transition = '';
      drawer.style.transform = '';
      if (backdrop) {
        backdrop.style.transition = '';
        backdrop.style.opacity = '';
      }
      return;
    }
    const clearStyles = () => {
      if (!dragRef.current && !dismissingRef.current) {
        drawer.style.transition = '';
        drawer.style.transform = '';
        if (backdrop) {
          backdrop.style.transition = '';
          backdrop.style.opacity = '';
        }
      }
    };
    const onEnd = (ev: TransitionEvent) => {
      if (ev.target !== drawer || ev.propertyName !== 'transform') return;
      clearTransitionTimer();
      drawer.removeEventListener('transitionend', onEnd);
      clearStyles();
    };
    drawer.addEventListener('transitionend', onEnd);
    drawer.style.transition = 'transform 240ms var(--ease-drawer)';
    drawer.style.transform = 'translate3d(0, 0, 0)';
    if (backdrop) {
      backdrop.style.transition = 'opacity 220ms var(--ease-out)';
      backdrop.style.opacity = '1';
    }
    transitionTimerRef.current = window.setTimeout(() => {
      drawer.removeEventListener('transitionend', onEnd);
      clearStyles();
    }, 300);
  };

  const renderBody = (isMobileDrawer: boolean) => {
    const slim = collapsed && !isMobileDrawer;

    return (
      <div className="flex h-full flex-col justify-between">
        {/* Top Brand + Collapse */}
        <div
          className={`shrink-0 px-3.5 pb-3 border-b border-white/[0.045] ${
            isMobileDrawer ? 'pt-[max(1rem,env(safe-area-inset-top,0px))]' : 'pt-4'
          }`}
        >
          <div className={`flex items-center ${slim ? 'flex-col gap-2.5' : 'justify-between gap-2'}`}>
            <button
              type="button"
              onClick={() => {
                onBrandClick();
                if (isMobileDrawer) onCloseMobile();
              }}
              title={`${displayBrand} · Go to Home`}
              className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer group"
            >
              <span
                className={`surface-chip flex shrink-0 items-center justify-center rounded-xl border-amber-300/20 group-hover:border-amber-300/35 transition-[border-color,background-color] duration-150 ${
                  isMobileDrawer ? 'h-9 w-9' : 'h-8 w-8'
                }`}
              >
                <PorchlightMark className={`${isMobileDrawer ? 'w-5 h-5' : 'w-[18px] h-[18px]'} ink-1`} />
              </span>
              {!slim && (
                <span
                  className={`truncate font-semibold tracking-tight ink-1 group-hover:text-white transition-colors duration-150 ${
                    isMobileDrawer ? 'text-base' : 'text-sm'
                  }`}
                >
                  {displayBrand}
                </span>
              )}
            </button>

            {isMobileDrawer ? (
              <button
                type="button"
                onClick={onCloseMobile}
                className="surface-chip flex h-10 w-10 items-center justify-center rounded-xl ink-2 hover:ink-1 cursor-pointer shrink-0 transition"
                aria-label="Close navigation"
              >
                <X className="w-5 h-5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onToggleCollapse}
                title={slim ? 'Expand sidebar' : 'Collapse sidebar'}
                className="rounded-xl p-1.5 ink-3 hover:bg-white/[0.06] hover:ink-1 cursor-pointer shrink-0 transition"
                aria-label={slim ? 'Expand sidebar' : 'Collapse sidebar'}
              >
                {slim ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
              </button>
            )}
          </div>

          {!slim && (
            <div className="mt-2.5 flex items-center justify-between px-0.5">
              {staticDemo ? (
                <div
                  data-stream-state={streamState}
                  title="Static browser demo — clone the repo or run Docker for live telemetry"
                  className="inline-flex items-center gap-1.5 text-xs font-medium ink-2 cursor-default"
                >
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-amber-400" />
                  <span role="status">{streamStateLabel(streamState, demoMode)}</span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={onToggleDemoMode}
                  data-stream-state={streamState}
                  title={`Switch to ${demoMode ? 'Live telemetry' : 'Demo preview'}`}
                  className={`inline-flex items-center gap-1.5 text-xs font-medium ink-2 hover:ink-1 cursor-pointer transition ${
                    isMobileDrawer ? 'min-h-[40px] py-1' : ''
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${
                      demoMode
                        ? 'bg-amber-400'
                        : streamState === 'live'
                          ? 'bg-emerald-400 animate-pulse'
                          : streamState === 'reconnecting'
                            ? 'bg-rose-400'
                            : 'bg-slate-400'
                    }`}
                  />
                  <span role="status">{streamStateLabel(streamState, demoMode)}</span>
                </button>
              )}
              <FreshnessIndicator
                lastUpdatedAt={lastUpdatedAt}
                streamState={streamState}
                staleAfterSec={staleAfterSec}
              />
            </div>
          )}
        </div>

        {/* Workspace Navigation */}
        <div className="scroll-pane flex-1 min-h-0 overflow-y-auto px-2.5 py-3.5">
          <nav
            className={slim ? 'space-y-3' : 'space-y-4'}
            aria-label="Primary navigation"
          >
            {WORKSPACE_NAV_GROUPS.map((group) => (
              <div key={group.id} className="space-y-0.5">
                {!slim && (
                  <div className={`px-3 pb-1 font-medium ink-3 ${isMobileDrawer ? 'text-xs' : 'text-[11px]'}`}>
                    {group.label}
                  </div>
                )}
                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = activePage === item.id;
                    const label = item.id === 'terminals' && readOnly ? 'Logs' : item.label;
                    const badgeDescription = navBadgeDescription(item.id, {
                      auditCriticalCount,
                      upgradesCount,
                      tabsCount,
                      tailmeshAlertCount,
                      jobsFailedCount,
                      unreadNotifications,
                    });
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          onNavigate(item.id);
                          if (isMobileDrawer) onCloseMobile();
                        }}
                        title={label}
                        aria-current={active ? 'page' : undefined}
                        className={`group relative flex w-full items-center whitespace-nowrap ${
                          slim
                            ? 'justify-center px-2 py-2 rounded-lg text-[13px]'
                            : isMobileDrawer
                              ? 'justify-between gap-2.5 min-h-[48px] px-3 py-2.5 rounded-xl text-[14px]'
                              : 'justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[13px]'
                        } font-medium transition-colors duration-150 ease-[var(--ease-out)] cursor-pointer ${
                          active
                            ? 'bg-white/[0.08] ink-1'
                            : 'ink-2 hover:ink-1 hover:bg-white/[0.04]'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <span className="relative shrink-0">
                            <Icon
                              className={`${isMobileDrawer ? 'w-5 h-5' : 'w-4 h-4'} ${
                                active ? 'ink-1' : 'ink-3 group-hover:ink-1'
                              }`}
                            />
                            {slim && item.id === 'audit' && auditCriticalCount > 0 && (
                              <span aria-hidden="true" className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-rose-400" />
                            )}
                            {slim && item.id === 'notifications' && unreadNotifications > 0 && (
                              <span aria-hidden="true" className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-rose-400" />
                            )}
                            {slim && item.id === 'servers' && upgradesCount > 0 && (
                              <span aria-hidden="true" className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-amber-400" />
                            )}
                            {slim && item.id === 'tailmesh' && tailmeshAlertCount > 0 && (
                              <span aria-hidden="true" className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-amber-400" />
                            )}
                            {slim && item.id === 'jobs' && jobsFailedCount > 0 && (
                              <span aria-hidden="true" className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-rose-400" />
                            )}
                          </span>
                          <span className={slim ? 'sr-only' : 'truncate'}>{label}</span>
                          {badgeDescription && <span className="sr-only">, {badgeDescription}</span>}
                        </span>

                        {/* Show badges ONLY for active/actionable states */}
                        {!slim && (
                          <>
                            {item.id === 'audit' && auditCriticalCount > 0 && (
                              <span
                                aria-hidden="true"
                                className={`pill-err shrink-0 rounded-full border font-mono leading-none tabular-nums ${
                                  isMobileDrawer ? 'px-2 py-0.5 text-xs' : 'px-1.5 py-0.5 text-[11px]'
                                }`}
                              >
                                {auditCriticalCount}
                              </span>
                            )}
                            {item.id === 'notifications' && unreadNotifications > 0 && (
                              <span
                                aria-hidden="true"
                                className={`pill-err shrink-0 rounded-full border font-mono leading-none tabular-nums ${
                                  isMobileDrawer ? 'px-2 py-0.5 text-xs' : 'px-1.5 py-0.5 text-[11px]'
                                }`}
                              >
                                {unreadNotifications}
                              </span>
                            )}
                            {item.id === 'servers' && upgradesCount > 0 && (
                              <span
                                aria-hidden="true"
                                className={`pill-warn shrink-0 rounded-full border font-mono leading-none tabular-nums ${
                                  isMobileDrawer ? 'px-2 py-0.5 text-xs' : 'px-1.5 py-0.5 text-[11px]'
                                }`}
                              >
                                {upgradesCount}
                              </span>
                            )}
                            {item.id === 'tailmesh' && tailmeshAlertCount > 0 && (
                              <span aria-hidden="true" className={`${isMobileDrawer ? 'h-2.5 w-2.5' : 'h-2 w-2'} shrink-0 rounded-full bg-amber-400`} />
                            )}
                            {item.id === 'jobs' && jobsFailedCount > 0 && (
                              <span aria-hidden="true" className={`${isMobileDrawer ? 'h-2.5 w-2.5' : 'h-2 w-2'} shrink-0 rounded-full bg-rose-400`} />
                            )}
                            {item.id === 'terminals' && tabsCount > 0 && (
                              <span
                                aria-hidden="true"
                                className={`surface-chip shrink-0 rounded-md font-mono ink-1 leading-none tabular-nums ${
                                  isMobileDrawer ? 'px-2 py-0.5 text-xs' : 'px-1.5 py-0.5 text-[11px]'
                                }`}
                              >
                                {tabsCount}
                              </span>
                            )}
                          </>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </div>

        {/* Bottom Tools Dock */}
        <div
          className={`shrink-0 p-2.5 border-t border-white/[0.045] ${
            isMobileDrawer ? 'pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]' : ''
          }`}
        >
          <button
            type="button"
            onClick={() => {
              onOpenGoblin();
              if (isMobileDrawer) onCloseMobile();
            }}
            title="Hardware Rack Blueprint"
            className={`flex w-full items-center ${
              slim
                ? 'justify-center p-2.5 text-xs'
                : isMobileDrawer
                  ? 'justify-center gap-2 min-h-[48px] px-3 py-2.5 text-[14px]'
                  : 'justify-center gap-1.5 px-3 py-2 text-xs'
            } rounded-xl font-medium ink-2 hover:bg-white/[0.06] hover:ink-1 cursor-pointer transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]`}
          >
            <Compass className={`${isMobileDrawer ? 'w-5 h-5' : 'w-4 h-4'} shrink-0`} />
            {!slim && <span>Rack Blueprint</span>}
          </button>
          <GitHubStarLink
            compact={slim}
            className={`mt-1.5 w-full ${isMobileDrawer ? 'min-h-[48px]' : 'min-h-[30px]'}`}
          />
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop Permanent Docked Rail */}
      <aside
        className={`glass-rail hidden lg:flex flex-col shrink-0 h-full border-r border-[var(--surface-border)] motion-safe:transition-[width] motion-safe:duration-200 motion-safe:ease-[var(--ease-out)] ${
          collapsed ? 'w-[64px]' : 'w-[216px]'
        }`}
      >
        {renderBody(false)}
      </aside>

      {/* Mobile / Tablet Slide-over Drawer */}
      {mobileOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={mobileBackdropRef}
            className="fixed inset-0 z-[95] flex lg:hidden bg-black/55 backdrop-blur-sm"
            onClick={onCloseMobile}
            role="dialog"
            aria-modal="true"
            aria-label="Workspace navigation"
          >
            <aside
              ref={mobileDrawerRef}
              onPointerDown={handleDrawerPointerDown}
              onPointerMove={handleDrawerPointerMove}
              onPointerUp={(e) => finishDrawerDrag(e, false)}
              onPointerCancel={(e) => finishDrawerDrag(e, true)}
              onClickCapture={(e) => {
                if (suppressClickRef.current) {
                  e.preventDefault();
                  e.stopPropagation();
                  suppressClickRef.current = false;
                }
              }}
              className="glass-rail touch-pan-y h-dvh w-[296px] max-w-[85vw] border-r border-white/[0.1] shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              {renderBody(true)}
            </aside>
          </div>,
          document.body,
        )}
    </>
  );
};
