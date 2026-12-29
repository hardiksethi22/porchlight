import React, { useEffect, useRef } from 'react';
import type { BackdropTheme } from '../../../shared/types';
import { PorchlightMark } from './AppIcon';
import { CozyBackdrop } from './CozyBackdrop';

interface LoginScreenProps {
  mode: 'proxy' | 'password';
  reason?: string;
  theme: BackdropTheme;
  password: string;
  error: string;
  submitting: boolean;
  onPasswordChange: (value: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}

/** Sign-in card for password auth, or an explanation when proxy auth is missing. */
export const LoginScreen: React.FC<LoginScreenProps> = ({
  mode,
  reason,
  theme,
  password,
  error,
  submitting,
  onPasswordChange,
  onSubmit,
}) => {
  const passwordRef = useRef<HTMLInputElement>(null);

  // The card's only job is to take a password, so be ready for typing.
  useEffect(() => {
    if (mode === 'password') passwordRef.current?.focus();
  }, [mode]);

  return (
    <div className="min-h-screen flex items-center justify-center p-4 sm:p-6 ink-1">
      <CozyBackdrop theme={theme} />
      <div className="liquid-glass animate-modal-in w-full max-w-sm rounded-2xl p-6 space-y-5 shadow-xl shadow-black/25">
        <div className="flex items-center gap-3 sm:gap-2.5">
          <div className="surface-chip flex h-10 w-10 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl border-amber-300/20">
            <PorchlightMark className="w-5 h-5 ink-1" />
          </div>
          <div>
            <h1 className="text-base sm:text-sm font-semibold ink-1">Porchlight</h1>
            <p className="text-xs sm:text-[11px] ink-2 sm:ink-3">
              {mode === 'proxy'
                ? 'Reverse-Proxy Authentication Required'
                : 'Sign in to access live infrastructure telemetry'}
            </p>
          </div>
        </div>

        {mode === 'proxy' ? (
          <div className="pill-err rounded-2xl border p-3.5 sm:p-3 text-sm sm:text-xs">
            {reason || 'Missing ForwardAuth user header (Remote-User / Tailscale-User-Login).'}
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-3.5 sm:space-y-3">
            <input
              ref={passwordRef}
              type="password"
              value={password}
              onChange={(e) => onPasswordChange(e.target.value)}
              placeholder="Admin password"
              aria-label="Admin password"
              aria-invalid={error ? true : undefined}
              autoComplete="current-password"
              className="surface-chip w-full min-h-[50px] sm:min-h-0 rounded-xl px-4 sm:px-3 py-3 sm:py-2 text-base sm:text-sm ink-1 placeholder:text-zinc-500 focus:outline-none focus:border-white/35"
            />
            {error && (
              <p role="alert" className="text-[13px] sm:text-xs text-rose-300">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={submitting || !password}
              className="liquid-pill w-full min-h-[50px] sm:min-h-0 rounded-xl py-3 sm:py-2 text-sm sm:text-xs font-semibold ink-1 cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Signing in...' : 'Sign In'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
