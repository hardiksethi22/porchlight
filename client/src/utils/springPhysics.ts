/**
 * Pure maths behind the draggable graph canvases (Flows and Tailmesh).
 *
 * Everything here is deterministic and free of React/DOM so it can be unit tested. The motion is the
 * closed-form solution of a damped harmonic oscillator, so a node travels the same path whether the
 * browser delivers 30, 60 or 144 frames per second and a late frame never changes how stiff a spring feels.
 */

export interface Vec {
  x: number;
  y: number;
}

export interface Box {
  w: number;
  h: number;
}

export interface SpringParams {
  /** Natural angular frequency in rad/s: higher is snappier. */
  omega: number;
  /** Damping ratio: below 1 overshoots slightly, 1 is critical, above 1 is sluggish. */
  zeta: number;
}

/** Position and velocity (units per second) of one simulated node, relative to its layout slot. */
export interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

/** Linear map from the state at the start of a step to the state at its end. */
export interface SpringTransition {
  xx: number;
  xv: number;
  vx: number;
  vv: number;
}

/** Neighbours that trail a dragged node: a gentle, slightly springy follow. */
export const FOLLOW_SPRING: SpringParams = { omega: 15, zeta: 0.78 };
/** Anything returning to its resting place. */
export const SETTLE_SPRING: SpringParams = { omega: 12, zeta: 0.86 };
/** Longest simulation step; a background tab waking up must not teleport nodes. */
export const MAX_STEP_SECONDS = 0.05;
/** Below this distance (px) and speed (px/s) a node is considered to have arrived. */
export const REST_DISTANCE = 0.06;
export const REST_SPEED = 4;
/** Fraction of a drag that 1, 2 and 3 hops away neighbours follow. */
export const HOP_WEIGHTS: readonly number[] = [0.52, 0.2, 0.07];

export function springTransition({ omega, zeta }: SpringParams, dt: number): SpringTransition {
  if (!(dt > 0)) return { xx: 1, xv: 0, vx: 0, vv: 1 };
  const damp = zeta * omega;
  const decay = Math.exp(-damp * dt);
  if (Math.abs(zeta - 1) < 1e-9) {
    return {
      xx: decay * (1 + damp * dt),
      xv: decay * dt,
      vx: -decay * omega * omega * dt,
      vv: decay * (1 - damp * dt),
    };
  }
  const w = omega * Math.sqrt(Math.abs(1 - zeta * zeta));
  const sinK = zeta < 1 ? Math.sin(w * dt) / w : Math.sinh(w * dt) / w;
  const cosK = zeta < 1 ? Math.cos(w * dt) : Math.cosh(w * dt);
  return {
    xx: decay * (cosK + damp * sinK),
    xv: decay * sinK,
    vx: -decay * omega * omega * sinK,
    vv: decay * (cosK - damp * sinK),
  };
}

/** Advances `body` towards `(tx, ty)` in place. */
export function stepBody(body: Body, tx: number, ty: number, tr: SpringTransition): void {
  const dx = body.x - tx;
  const dy = body.y - ty;
  const vx = body.vx;
  const vy = body.vy;
  body.x = tx + tr.xx * dx + tr.xv * vx;
  body.vx = tr.vx * dx + tr.vv * vx;
  body.y = ty + tr.xx * dy + tr.xv * vy;
  body.vy = tr.vx * dy + tr.vv * vy;
}

export function isAtRest(body: Body, tx: number, ty: number): boolean {
  return (
    Math.abs(body.x - tx) < REST_DISTANCE &&
    Math.abs(body.y - ty) < REST_DISTANCE &&
    Math.hypot(body.vx, body.vy) < REST_SPEED
  );
}

export type Adjacency = ReadonlyMap<string, ReadonlySet<string>>;

export function buildAdjacency(edges: ReadonlyArray<{ source: string; target: string }>): Adjacency {
  const map = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    const set = map.get(a);
    if (set) set.add(b);
    else map.set(a, new Set([b]));
  };
  for (const e of edges) {
    if (!e.source || !e.target || e.source === e.target) continue;
    link(e.source, e.target);
    link(e.target, e.source);
  }
  return map;
}

/**
 * How strongly every node reachable from `sourceId` follows a drag of it: nearest neighbours most,
 * fading with each hop. A heavily connected hub is "heavier", so tugging it does not swing the whole canvas.
 */
export function couplingWeights(
  adjacency: Adjacency,
  sourceId: string,
  hopWeights: readonly number[] = HOP_WEIGHTS,
  hubReference = 3,
): Map<string, number> {
  const out = new Map<string, number>();
  const degree = adjacency.get(sourceId)?.size ?? 0;
  if (degree === 0) return out;
  const hub = Math.min(1, Math.max(0.25, hubReference / degree));
  const seen = new Set<string>([sourceId]);
  let frontier = [sourceId];
  for (let hop = 0; hop < hopWeights.length && frontier.length > 0; hop += 1) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const neighbour of adjacency.get(id) ?? []) {
        if (seen.has(neighbour)) continue;
        seen.add(neighbour);
        next.push(neighbour);
        out.set(neighbour, hopWeights[hop] * hub);
      }
    }
    frontier = next;
  }
  return out;
}

interface Sample {
  x: number;
  y: number;
  t: number;
}

/**
 * Release velocity from the last ~100 ms of pointer movement. A pointer that paused before letting go
 * reports zero, so a node never glides because of a stale, much older flick.
 */
export class VelocityTracker {
  private samples: Sample[] = [];

  constructor(
    private readonly windowMs = 100,
    private readonly staleMs = 70,
    private readonly maxSpeed = 3600,
  ) {}

  reset(): void {
    this.samples.length = 0;
  }

  push(x: number, y: number, t: number): void {
    this.samples.push({ x, y, t });
    const cutoff = t - this.windowMs * 2;
    let drop = 0;
    while (drop < this.samples.length - 2 && this.samples[drop].t < cutoff) drop += 1;
    if (drop > 0) this.samples.splice(0, drop);
  }

  /** Units per second. */
  velocity(now: number): Vec {
    const last = this.samples[this.samples.length - 1];
    if (!last || now - last.t > this.staleMs) return { x: 0, y: 0 };
    let first = last;
    for (let i = this.samples.length - 2; i >= 0; i -= 1) {
      if (last.t - this.samples[i].t > this.windowMs) break;
      first = this.samples[i];
    }
    const span = (last.t - first.t) / 1000;
    if (span < 0.012) return { x: 0, y: 0 };
    const vx = (last.x - first.x) / span;
    const vy = (last.y - first.y) / span;
    const speed = Math.hypot(vx, vy);
    if (speed <= this.maxSpeed) return { x: vx, y: vy };
    const k = this.maxSpeed / speed;
    return { x: vx * k, y: vy * k };
  }
}

export function clampLength(v: Vec, max: number): Vec {
  const len = Math.hypot(v.x, v.y);
  if (len <= max || len === 0) return v;
  const k = max / len;
  return { x: v.x * k, y: v.y * k };
}

/**
 * Nudges a dropped node out of any card it would overlap, by the shortest axis, repeating until it is clear
 * (or `maxPasses` is reached). Returns an offset from the node's layout slot.
 */
export function separateOverlap(
  id: string,
  desired: Vec,
  bases: Readonly<Record<string, Vec>>,
  restOffset: (otherId: string) => Vec,
  size: Box,
  pad = 18,
  maxPasses = 4,
): Vec {
  const myBase = bases[id];
  if (!myBase) return desired;
  const minW = size.w + pad;
  const minH = size.h + pad;
  let outX = desired.x;
  let outY = desired.y;
  for (let pass = 0; pass < maxPasses; pass += 1) {
    let pushed = false;
    for (const [otherId, otherBase] of Object.entries(bases)) {
      if (otherId === id) continue;
      const otherOff = restOffset(otherId);
      const dx = myBase.x + outX - (otherBase.x + otherOff.x);
      const dy = myBase.y + outY - (otherBase.y + otherOff.y);
      const overlapX = minW - Math.abs(dx);
      const overlapY = minH - Math.abs(dy);
      if (overlapX > 0 && overlapY > 0) {
        if (overlapX < overlapY) outX += (dx >= 0 ? 1 : -1) * overlapX;
        else outY += (dy >= 0 ? 1 : -1) * overlapY;
        pushed = true;
      }
    }
    if (!pushed) break;
  }
  return { x: outX, y: outY };
}
