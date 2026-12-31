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
    <div className="min-h-dvh flex items-center justify-center p-4 sm:p-6 ink-1">
      <CozyBackdrop theme={theme} />
      <div className="liquid-glass animate-modal-in w-full max-w-sm rounded-3xl p-6 sm:p-8 space-y-6">
        <div className="space-y-4">
          <div className="workspace-mark flex h-12 w-12 items-center justify-center rounded-2xl">
            <PorchlightMark className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold ink-1">Porchlight</h1>
            <p className="mt-1 text-sm ink-2">
              {mode === 'proxy'
                ? 'Reverse-Proxy Authentication Required'
                : 'Sign in to your workspace.'}
            </p>
          </div>
        </div>

        {mode === 'proxy' ? (
          <div className="pill-err rounded-2xl border p-3.5 sm:p-3 text-sm sm:text-xs">
            {reason || 'Missing ForwardAuth user header (Remote-User / Tailscale-User-Login).'}
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4">
            <label htmlFor="admin-password" className="block mb-2 text-sm font-medium ink-2">Admin password</label>
            <input
              id="admin-password"
              ref={passwordRef}
              type="password"
              value={password}
              onChange={(e) => onPasswordChange(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'login-error' : undefined}
              autoComplete="current-password"
              className="glass-input w-full min-h-12 rounded-xl px-4 py-3 text-base ink-1"
            />
            {error && (
              <p id="login-error" role="alert" className="text-sm text-rose-300">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={submitting || !password}
              className="workspace-primary w-full"
            >
              {submitting ? 'Signing in...' : 'Sign In'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
