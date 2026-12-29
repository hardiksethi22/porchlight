import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Check } from 'lucide-react';
import { subscribeClipboardToasts, type ClipboardToastEvent } from '../utils/clipboard';

const DISMISS_DISTANCE_PX = 36;
const DISMISS_VELOCITY = 0.35;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function rubberBandUp(delta: number): number {
  const abs = Math.abs(delta);
  return -Math.min(20, (abs * 0.25) / (1 + abs / 80));
}

export const ClipboardToastHost: React.FC = () => {
  const [toast, setToast] = useState<ClipboardToastEvent | null>(null);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const autoTimerRef = useRef<number | null>(null);
  const exitTimerRef = useRef<number | null>(null);
  const cleanupEndRef = useRef<(() => void) | null>(null);
  const dismissingRef = useRef(false);
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    baseY: number;
    lastDy: number;
    samples: Array<{ y: number; t: number }>;
  } | null>(null);

  const clearAutoTimer = useCallback(() => {
    if (autoTimerRef.current !== null) {
      window.clearTimeout(autoTimerRef.current);
      autoTimerRef.current = null;
    }
  }, []);

  const clearExitAnimation = useCallback(() => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
    cleanupEndRef.current?.();
    cleanupEndRef.current = null;
  }, []);

  const scheduleAutoDismiss = useCallback(
    (ms = 1900) => {
      clearAutoTimer();
      autoTimerRef.current = window.setTimeout(() => {
        autoTimerRef.current = null;
        setToast(null);
      }, ms);
    },
    [clearAutoTimer],
  );

  useEffect(() => {
    const unsub = subscribeClipboardToasts((ev) => {
      clearExitAnimation();
      dismissingRef.current = false;
      dragRef.current = null;
      const el = pillRef.current;
      if (el) {
        el.style.transition = '';
        el.style.transform = '';
        el.style.opacity = '';
      }
      setToast(ev);
      scheduleAutoDismiss(1900);
    });
    return () => {
      unsub();
      clearAutoTimer();
      clearExitAnimation();
    };
  }, [clearAutoTimer, clearExitAnimation, scheduleAutoDismiss]);

  if (!toast) return null;

  const computeVelocity = (samples: Array<{ y: number; t: number }>) => {
    const recent = samples.slice(-3);
    if (recent.length < 2) return 0;
    const first = recent[0];
    const last = recent[recent.length - 1];
    if (performance.now() - last.t > 100) return 0;
    const dt = last.t - first.t;
    return dt > 0 ? (last.y - first.y) / dt : 0;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const el = pillRef.current;
    if (!el) return;
    clearAutoTimer();
    clearExitAnimation();
    dismissingRef.current = false;
    const currentTransform = window.getComputedStyle(el).transform;
    const baseY =
      currentTransform && currentTransform !== 'none' && typeof DOMMatrixReadOnly !== 'undefined'
        ? new DOMMatrixReadOnly(currentTransform).m42
        : 0;
    el.style.transition = 'none';
    el.setPointerCapture(e.pointerId);
    const now = performance.now();
    dragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      baseY,
      lastDy: baseY,
      samples: [{ y: e.clientY, t: now }],
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const el = pillRef.current;
    if (!drag || !el || drag.pointerId !== e.pointerId) return;
    const now = performance.now();
    drag.samples.push({ y: e.clientY, t: now });
    if (drag.samples.length > 4) drag.samples.shift();
    const rawDy = drag.baseY + (e.clientY - drag.startY);
    drag.lastDy = rawDy;
    const visualY = rawDy < 0 ? rubberBandUp(rawDy) : rawDy;
    el.style.transform = `translate3d(0, ${visualY}px, 0)`;
    el.style.opacity = rawDy > 0 ? String(Math.max(0.2, 1 - rawDy / 110)) : '1';
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    const el = pillRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    drag.samples.push({ y: e.clientY, t: performance.now() });
    const dy = drag.lastDy;
    const velocity = computeVelocity(drag.samples);
    dragRef.current = null;
    if (!el) return;

    const shouldDismiss =
      !cancelled && (dy >= DISMISS_DISTANCE_PX || (dy >= 12 && velocity >= DISMISS_VELOCITY));
    const reduceMotion = prefersReducedMotion();

    if (shouldDismiss) {
      if (reduceMotion) {
        setToast(null);
        return;
      }
      dismissingRef.current = true;
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        clearExitAnimation();
        setToast(null);
      };
      const onEnd = (ev: TransitionEvent) => {
        if (ev.target === el && ev.propertyName === 'transform') done();
      };
      el.addEventListener('transitionend', onEnd);
      cleanupEndRef.current = () => el.removeEventListener('transitionend', onEnd);
      el.style.transition = 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease-out';
      el.style.transform = 'translate3d(0, 72px, 0)';
      el.style.opacity = '0';
      exitTimerRef.current = window.setTimeout(done, 220);
      return;
    }

    if (reduceMotion) {
      el.style.transition = '';
      el.style.transform = '';
      el.style.opacity = '';
      scheduleAutoDismiss(1400);
      return;
    }

    const onEnd = (ev: TransitionEvent) => {
      if (ev.target !== el || ev.propertyName !== 'transform') return;
      clearExitAnimation();
      if (!dragRef.current && !dismissingRef.current) {
        el.style.transition = '';
        el.style.transform = '';
        el.style.opacity = '';
      }
    };
    el.addEventListener('transitionend', onEnd);
    cleanupEndRef.current = () => el.removeEventListener('transitionend', onEnd);
    el.style.transition = 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out';
    el.style.transform = 'translate3d(0, 0, 0)';
    el.style.opacity = '1';
    exitTimerRef.current = window.setTimeout(() => {
      clearExitAnimation();
      if (!dragRef.current && !dismissingRef.current) {
        el.style.transition = '';
        el.style.transform = '';
        el.style.opacity = '';
      }
    }, 240);
    scheduleAutoDismiss(1400);
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] lg:bottom-6 inset-x-4 sm:inset-x-auto sm:right-6 z-[110] flex justify-center sm:justify-end"
    >
      <div
        ref={pillRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishDrag(e, false)}
        onPointerCancel={(e) => finishDrag(e, true)}
        className={`pointer-events-auto touch-pan-x select-none glass-chrome flex max-w-full items-center gap-2.5 sm:gap-2 rounded-full border px-4 py-2.5 sm:px-3.5 sm:py-2 text-[13px] sm:text-xs font-medium ink-1 shadow-xl ${
          toast.success ? 'border-emerald-400/40' : 'border-rose-400/40'
        }`}
      >
        {toast.success ? (
          <Check className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-emerald-400 shrink-0" />
        ) : (
          <AlertCircle className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-rose-400 shrink-0" />
        )}
        <span className="truncate">{toast.message}</span>
      </div>
    </div>
  );
};
