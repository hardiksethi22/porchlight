import { useEffect, useRef } from 'react';

const IGNORE_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [data-swipe-ignore], .react-flow, .xterm, [role="slider"], pre, code, .overflow-x-auto';

function hasHorizontalScrollableAncestor(target: EventTarget | null, boundary: HTMLElement): boolean {
  let node = target instanceof HTMLElement ? target : null;
  while (node && node !== boundary) {
    if (node.matches(IGNORE_SELECTOR)) return true;
    const style = window.getComputedStyle(node);
    if (
      (style.overflowX === 'auto' || style.overflowX === 'scroll') &&
      node.scrollWidth > node.clientWidth + 4
    ) {
      return true;
    }
    node = node.parentElement;
  }
  return false;
}

function rubberBand(delta: number, max = 96): number {
  const sign = delta < 0 ? -1 : 1;
  const abs = Math.abs(delta);
  return sign * Math.min(max, (abs * 0.55) / (1 + abs / (max * 2.4)));
}

export interface HorizontalSwipeOptions {
  enabled?: boolean;
  edgeGuardPx?: number;
  thresholdPx?: number;
  velocityThreshold?: number;
  visualRef?: React.RefObject<HTMLElement | null>;
  onSwipeLeft?: () => void;
  onSwipeRight?: () => void;
}

/**
 * Horizontal swipe navigation with direct transform tracking, axis locking,
 * Android edge-back guard, and velocity-aware commit (zero React state per move).
 */
export function useHorizontalSwipe<T extends HTMLElement>(
  ref: React.RefObject<T | null>,
  options: HorizontalSwipeOptions,
) {
  const optsRef = useRef(options);
  optsRef.current = options;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    let active = false;
    let locked: 'h' | 'v' | null = null;
    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let lastDx = 0;
    let hasMoved = false;

    const getVisualEl = () => optsRef.current.visualRef?.current ?? el;

    const resetTransform = (animate: boolean) => {
      if (!hasMoved) return;
      const targetEl = getVisualEl();
      const reduceMotion =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      targetEl.style.transition = animate && !reduceMotion ? 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)' : '';
      targetEl.style.transform = '';
      if (animate && !reduceMotion) {
        window.setTimeout(() => {
          if (!active) targetEl.style.transition = '';
        }, 240);
      }
      hasMoved = false;
    };

    const onTouchStart = (e: TouchEvent) => {
      const opts = optsRef.current;
      if (!opts.enabled || e.touches.length !== 1) return;
      if (document.querySelector('[role="dialog"]')) return;
      const touch = e.touches[0];
      const guard = opts.edgeGuardPx ?? 28;
      // Preserve Android system edge-back gesture.
      if (touch.clientX < guard || touch.clientX > window.innerWidth - guard) return;
      if (hasHorizontalScrollableAncestor(e.target, el)) return;

      active = true;
      locked = null;
      startX = touch.clientX;
      startY = touch.clientY;
      startTime = performance.now();
      lastDx = 0;
      getVisualEl().style.transition = '';
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!active || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (!locked) {
        if (Math.abs(dx) < 14 && Math.abs(dy) < 14) return;
        locked = Math.abs(dx) > Math.abs(dy) * 1.55 ? 'h' : 'v';
        if (locked === 'v') {
          active = false;
          return;
        }
      }

      lastDx = dx;
      const opts = optsRef.current;
      const canMove = (dx < 0 && Boolean(opts.onSwipeLeft)) || (dx > 0 && Boolean(opts.onSwipeRight));
      const visualDx = canMove ? rubberBand(dx, 64) : rubberBand(dx, 18);
      hasMoved = true;
      getVisualEl().style.transform = `translate3d(${visualDx}px, 0, 0)`;
    };

    const onTouchEnd = () => {
      if (!active) return;
      active = false;
      const dx = lastDx;
      const dt = Math.max(1, performance.now() - startTime);
      const velocity = Math.abs(dx) / dt;
      const opts = optsRef.current;
      const threshold = opts.thresholdPx ?? 72;
      const velThreshold = opts.velocityThreshold ?? 0.45;
      const shouldCommit = locked === 'h' && (Math.abs(dx) >= threshold || (Math.abs(dx) >= 36 && velocity >= velThreshold));
      resetTransform(true);
      locked = null;
      if (!shouldCommit) return;
      if (dx < 0 && opts.onSwipeLeft) {
        navigator.vibrate?.(8);
        opts.onSwipeLeft();
      } else if (dx > 0 && opts.onSwipeRight) {
        navigator.vibrate?.(8);
        opts.onSwipeRight();
      }
    };

    const onTouchCancel = () => {
      active = false;
      locked = null;
      resetTransform(true);
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: true });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchCancel, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchCancel);
      el.style.transform = '';
      el.style.transition = '';
    };
  }, [ref]);
}

export interface PullToRefreshOptions {
  enabled?: boolean;
  thresholdPx?: number;
  onRefresh: () => void | Promise<void>;
}

/**
 * Native-style pull-to-refresh strictly when the scroll container is at scrollTop === 0.
 * Directly updates the indicator transform/opacity with zero React state updates per move.
 */
export function usePullToRefresh<S extends HTMLElement, I extends HTMLElement>(
  scrollRef: React.RefObject<S | null>,
  indicatorRef: React.RefObject<I | null>,
  options: PullToRefreshOptions,
) {
  const optsRef = useRef(options);
  optsRef.current = options;

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;

    let pulling = false;
    let armed = false;
    let startY = 0;
    let startX = 0;
    let pullDist = 0;

    const updateIndicator = (dist: number, animate: boolean) => {
      const ind = indicatorRef.current;
      if (!ind) return;
      const reduceMotion =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const threshold = optsRef.current.thresholdPx ?? 72;
      const progress = Math.min(1, Math.max(0, dist / threshold));
      ind.style.transition =
        animate && !reduceMotion ? 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out' : '';
      ind.style.transform = dist > 0 ? `translate3d(-50%, ${Math.min(dist, 84) - 44}px, 0) scale(${0.85 + 0.15 * progress})` : 'translate3d(-50%, -48px, 0) scale(0.85)';
      ind.style.opacity = String(progress);
      ind.dataset.armed = progress >= 1 ? 'true' : 'false';
    };

    const onTouchStart = (e: TouchEvent) => {
      if (!optsRef.current.enabled || e.touches.length !== 1) return;
      if (scroller.scrollTop > 2) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (hasHorizontalScrollableAncestor(e.target, scroller)) return;
      startY = e.touches[0].clientY;
      startX = e.touches[0].clientX;
      pullDist = 0;
      armed = false;
      pulling = true;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!pulling || e.touches.length !== 1) return;
      if (scroller.scrollTop > 2) {
        pulling = false;
        updateIndicator(0, true);
        return;
      }
      const dy = e.touches[0].clientY - startY;
      const dx = e.touches[0].clientX - startX;
      if (dy <= 0 || Math.abs(dx) > Math.abs(dy) * 1.1) {
        if (pullDist > 0) updateIndicator(0, true);
        if (dy <= -6 || Math.abs(dx) > 16) pulling = false;
        return;
      }
      const threshold = optsRef.current.thresholdPx ?? 72;
      pullDist = rubberBand(dy, 92);
      const nowArmed = pullDist >= threshold * 0.72;
      if (nowArmed && !armed) navigator.vibrate?.(10);
      armed = nowArmed;
      updateIndicator(pullDist, false);
    };

    const onTouchEnd = () => {
      if (!pulling) return;
      pulling = false;
      const shouldRefresh = armed;
      armed = false;
      pullDist = 0;
      updateIndicator(0, true);
      if (shouldRefresh) {
        void optsRef.current.onRefresh();
      }
    };

    const onTouchCancel = () => {
      pulling = false;
      armed = false;
      pullDist = 0;
      updateIndicator(0, true);
    };

    scroller.addEventListener('touchstart', onTouchStart, { passive: true });
    scroller.addEventListener('touchmove', onTouchMove, { passive: true });
    scroller.addEventListener('touchend', onTouchEnd, { passive: true });
    scroller.addEventListener('touchcancel', onTouchCancel, { passive: true });
    return () => {
      scroller.removeEventListener('touchstart', onTouchStart);
      scroller.removeEventListener('touchmove', onTouchMove);
      scroller.removeEventListener('touchend', onTouchEnd);
      scroller.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [scrollRef, indicatorRef]);
}
