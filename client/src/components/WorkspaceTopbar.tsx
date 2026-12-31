import React from 'react';
import {
  Bell,
  Eye,
  EyeOff,
  LogOut,
  Menu,
  RefreshCw,
  Search,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Stethoscope,
} from 'lucide-react';
import { pageTitle, type NavPage } from '../app/navigation';
import { usePrivacy } from '../utils/privacy';

export type DoctorAlertTone = 'none' | 'warn' | 'fail';

interface WorkspaceTopbarProps {
  page: NavPage;
  brandDisplayName: string;
  demoMode: boolean;
  readOnly: boolean;
  /** Pages that live in the navigation drawer on mobile get a highlighted menu button. */
  isDrawerHostedActive: boolean;
  showTour: boolean;
  tourOpen: boolean;
  tourStep: number;
  tourStepCount: number;
  doctorAlertTone: DoctorAlertTone;
  unreadNotifications?: number;
  refreshing: boolean;
  onOpenMobileNav: () => void;
  onBrandClick: () => void;
  onTourButton: () => void;
  onOpenDoctor: () => void;
  onOpenNotifications: () => void;
  onOpenPalette: () => void;
  onOpenSettings: () => void;
  onRefresh: () => void;
  /** Present only when password auth is active. */
  onLogout?: () => void;
}

/** Slim contextual top bar: page title, live context and global actions. */
export const WorkspaceTopbar: React.FC<WorkspaceTopbarProps> = ({
  page,
  brandDisplayName,
  demoMode,
  readOnly,
  isDrawerHostedActive,
  showTour,
  tourOpen,
  tourStep,
  tourStepCount,
  doctorAlertTone,
  unreadNotifications = 0,
  refreshing,
  onOpenMobileNav,
  onBrandClick,
  onTourButton,
  onOpenDoctor,
  onOpenNotifications,
  onOpenPalette,
  onOpenSettings,
  onRefresh,
  onLogout,
}) => {
  const privacy = usePrivacy();

  return (
    <header className="glass-chrome shrink-0 pt-[env(safe-area-inset-top,0px)] px-2 sm:px-5 xl:px-7 border-b border-[var(--surface-border)] z-40">
      <div className="h-[60px] flex items-center justify-between gap-1 sm:gap-3">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
          <button
            type="button"
            onClick={onOpenMobileNav}
            aria-haspopup="dialog"
            className={`lg:hidden relative flex items-center justify-center h-11 w-11 rounded-xl cursor-pointer shrink-0 transition-colors ${
              isDrawerHostedActive
                ? 'workspace-nav-active'
                : 'ink-2 hover:ink-1'
            }`}
            aria-label="Open navigation drawer"
            title={
              isDrawerHostedActive
                ? `Open menu (currently on ${page})`
                : 'Open navigation drawer'
            }
          >
            <Menu className="w-5 h-5" />
          </button>

          {/* Mobile Navigation Title + Live Context */}
          <div className="lg:hidden min-w-0 flex-1">
            <h1 className="truncate text-base font-semibold tracking-tight ink-1 leading-tight">
              {pageTitle(page, readOnly, true)}
            </h1>
            <button
              type="button"
              onClick={onBrandClick}
              className="flex items-center gap-1.5 text-xs ink-3 truncate max-w-full cursor-pointer"
              title={`${brandDisplayName} · Go to Overview`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                  demoMode ? 'bg-amber-400' : 'bg-emerald-400'
                }`}
              />
              {readOnly && <span className="shrink-0">Read-only</span>}
              <span className={`truncate ${readOnly ? 'hidden min-[420px]:inline' : ''}`}>{brandDisplayName}</span>
            </button>
          </div>

          <h1 className="hidden lg:block truncate text-xl font-semibold tracking-tight ink-1">
            {pageTitle(page, readOnly)}
          </h1>

          {readOnly && (
            <span
              className="surface-chip ink-2 hidden lg:inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium whitespace-nowrap"
              title="SSH terminals & mutations disabled by READ_ONLY=true"
            >
              <Shield className="w-3 h-3" /> Read-Only
            </span>
          )}
        </div>

        <div className="flex items-center sm:gap-2 shrink-0">
          {showTour && (
            <button
              type="button"
              onClick={onTourButton}
              title="Interactive Feature Walkthrough"
              aria-label={
                tourOpen
                  ? `Tour ${tourStep + 1}/${tourStepCount}: interactive feature walkthrough`
                  : 'Tour: interactive feature walkthrough'
              }
              aria-pressed={tourOpen}
              className={`inline-flex items-center justify-center gap-1.5 rounded-full h-10 min-w-[40px] sm:min-w-0 px-2.5 sm:h-8 text-xs font-medium cursor-pointer transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] ${
                tourOpen
                  ? 'liquid-pill ink-1'
                  : 'text-[#8dc7ff] hover:bg-white/[0.06]'
              }`}
            >
              <Sparkles className="w-5 h-5 sm:w-3.5 sm:h-3.5 shrink-0" />
              <span className="hidden sm:inline text-xs">
                {/* Trailing space keeps "Tour 1/9" one phrase for the accessible-name check (WCAG 2.5.3). */}
                <span className="hidden sm:inline">Tour{tourOpen ? ' ' : ''}</span>
                {tourOpen && (
                  <span className="font-mono tabular-nums">
                    {tourStep + 1}/{tourStepCount}
                  </span>
                )}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenPalette}
            className="workspace-search inline-flex items-center justify-center gap-2 rounded-xl h-11 w-11 sm:h-9 sm:w-auto xl:w-56 sm:px-3 text-[13px] cursor-pointer"
            title="Quick Jump (Cmd+K or /)"
            aria-keyshortcuts="Meta+K Control+K /"
          >
            <Search className="w-5 h-5 sm:w-4 sm:h-4 ink-2" aria-hidden="true" />
            {/* Name comes from this text so it always matches what sighted users see. */}
            <span className="sr-only sm:not-sr-only font-medium ink-2">Search</span>
            <kbd
              aria-hidden="true"
              className="hidden md:inline ml-auto rounded bg-[var(--surface-chip)] px-1.5 py-0.5 text-[11px] font-sans ink-2"
            >
              ⌘K
            </kbd>
          </button>

          <div className="glass-toolbar-group p-0.5 sm:p-[3px]" role="group" aria-label="Workspace actions">
            <button
              type="button"
              onClick={onOpenNotifications}
              title={
                unreadNotifications > 0
                  ? `Notifications (${unreadNotifications} unread)`
                  : 'Notifications & Alert Channels'
              }
              aria-label={
                unreadNotifications > 0
                  ? `Notifications, ${unreadNotifications} unread`
                  : 'Notifications'
              }
              className="relative inline-flex items-center justify-center rounded-full h-10 w-10 sm:h-7 sm:w-7 ink-2 hover:bg-white/[0.07] hover:ink-1 cursor-pointer transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.96]"
            >
              <Bell className="w-5 h-5 sm:w-3.5 sm:h-3.5" />
              {unreadNotifications > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute top-2 right-2 sm:top-1 sm:right-1 h-2 w-2 sm:h-1.5 sm:w-1.5 rounded-full bg-rose-400"
                />
              )}
            </button>

            <button
              type="button"
              onClick={onOpenDoctor}
              title="Run Cluster Doctor diagnostics (DNS, Docker, Syncthing & Edge)"
              aria-label="Open Cluster Doctor diagnostics"
              className="hidden sm:inline-flex relative items-center justify-center gap-1.5 rounded-full h-7 px-2.5 text-xs font-medium ink-2 hover:bg-white/[0.07] hover:ink-1 cursor-pointer transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.96]"
            >
              <Stethoscope className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Doctor</span>
              {doctorAlertTone !== 'none' && (
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full ${
                    doctorAlertTone === 'fail' ? 'bg-rose-400' : 'bg-amber-400'
                  }`}
                />
              )}
            </button>

            <button
              type="button"
              onClick={privacy.toggle}
              title="Privacy / Screenshot Redaction Mode (⌘⇧P / Ctrl+Shift+P)"
              // Accessible name must contain the visible "Privacy"/"Masked" text (WCAG 2.5.3).
              aria-label={privacy.enabled ? 'Masked: Privacy Mode on' : 'Privacy Mode'}
              aria-pressed={privacy.enabled}
              aria-keyshortcuts="Meta+Shift+P Control+Shift+P"
              className={`hidden sm:inline-flex items-center justify-center gap-1.5 rounded-full h-7 px-2.5 text-xs font-medium cursor-pointer transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.96] ${
                privacy.enabled
                  ? 'pill-ok border'
                  : 'ink-2 hover:bg-white/[0.07] hover:ink-1'
              }`}
            >
              {privacy.enabled ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span className="hidden md:inline">{privacy.enabled ? 'Masked' : 'Privacy'}</span>
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              className="hidden sm:inline-flex items-center justify-center rounded-full h-7 w-7 ink-2 hover:bg-white/[0.07] hover:ink-1 cursor-pointer transition-colors"
              title="Settings — Appearance, Themes & Integrations"
              aria-label="Settings"
            >
              <SlidersHorizontal className="w-5 h-5 sm:w-3.5 sm:h-3.5" />
            </button>

            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              aria-busy={refreshing}
              className="hidden sm:inline-flex items-center justify-center rounded-full h-7 w-7 ink-2 hover:bg-white/[0.07] hover:ink-1 cursor-pointer transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.96]"
              title="Refresh metrics now"
              aria-label="Refresh metrics"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>

            {onLogout && (
              <button
                type="button"
                onClick={onLogout}
                className="hidden sm:inline-flex items-center justify-center rounded-full h-7 w-7 ink-2 hover:bg-white/[0.07] hover:ink-1 cursor-pointer transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.96]"
                title="Sign out"
                aria-label="Sign out"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
