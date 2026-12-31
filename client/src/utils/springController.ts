import {
  FOLLOW_SPRING,
  SETTLE_SPRING,
  MAX_STEP_SECONDS,
  VelocityTracker,
  buildAdjacency,
  clampLength,
  couplingWeights,
  isAtRest,
  separateOverlap,
  springTransition,
  stepBody,
  type Adjacency,
  type Body,
  type Box,
  type Vec,
} from './springPhysics';

/**
 * Drives node positions for the draggable graph canvases without React in the hot path.
 *
 * React Flow owns the node being dragged. This controller owns everything else: the neighbours that
 * trail the drag, the glide after a flick, and the settle back into place. It runs a single
 * `requestAnimationFrame` loop while anything is moving, writes only the nodes that actually changed
 * (through `sink.commit`), and goes completely idle once every node has come to rest.
 */

export interface SpringSink {
  /** Applies absolute node positions to the canvas. Called at most once per animation frame. */
  commit(updates: ReadonlyArray<{ id: string; position: Vec }>): void;
  /** Flags that the user is interacting or nodes are still moving (used to pause decorative animation). */
  setInteracting(active: boolean): void;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SpringEnv {
  raf(callback: (timestamp: number) => void): number;
  caf(handle: number): void;
  now(): number;
  reducedMotion(): boolean;
  storage(): StorageLike | null;
}

export interface SpringConfig {
  /** Layout slot of every draggable node. */
  bases: Readonly<Record<string, Vec>>;
  adjacency: Adjacency;
  /** When on, neighbours follow a drag and a flick glides; off keeps only the gentle drop settle. */
  springEnabled: boolean;
  /** Card size used to keep a dropped node from landing on top of another. */
  nodeSize?: Box;
  /** Where arranged positions are remembered across reloads. */
  storageKey?: string;
  /** Saved layout offsets to start from when a canvas mounts. */
  initialOffsets?: Readonly<Record<string, Vec>>;
}

interface DragState {
  id: string;
  /** Offset of the node when it was picked up; neighbours react to movement since then. */
  origin: Vec;
  coupling: Map<string, number>;
  startedAt: Vec;
  moved: boolean;
}

const ZERO: Vec = { x: 0, y: 0 };
const NO_OFFSETS: Readonly<Record<string, Vec>> = {};
const MOVED_EPSILON = 0.75;
const COMMIT_EPSILON = 0.01;
const DRAG_CLICK_GUARD_PX = 5;
const JUST_DRAGGED_MS = 160;
const MAX_GLIDE_PX = 140;
const FIRST_FRAME_SECONDS = 1 / 60;

export class InteractionStore {
  private current: string | null = null;
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getDragging = (): string | null => this.current;

  setDragging(id: string | null): void {
    if (id === this.current) return;
    this.current = id;
    for (const listener of [...this.listeners]) listener();
  }
}

export function browserSpringEnv(): SpringEnv {
  return {
    raf: (callback) => window.requestAnimationFrame(callback),
    caf: (handle) => window.cancelAnimationFrame(handle),
    now: () => performance.now(),
    reducedMotion: () =>
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    storage: () => {
      try {
        return window.localStorage;
      } catch {
        return null;
      }
    },
  };
}

export function loadSavedOffsets(storage: StorageLike | null, storageKey?: string): Record<string, Vec> {
  if (!storage || !storageKey) return {};
  try {
    const raw = storage.getItem(storageKey);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, Vec> = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue;
      const { x, y } = value as Record<string, unknown>;
      if (typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)) {
        out[id] = { x, y };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveOffsets(storage: StorageLike | null, storageKey: string | undefined, anchors: Record<string, Vec>): void {
  if (!storage || !storageKey) return;
  try {
    const entries = Object.entries(anchors).filter(([, v]) => Math.hypot(v.x, v.y) > MOVED_EPSILON);
    if (entries.length === 0) storage.removeItem(storageKey);
    else storage.setItem(storageKey, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Storage can be full or blocked; the arrangement simply will not persist.
  }
}

export class SpringController {
  readonly interaction = new InteractionStore();

  private readonly listeners = new Set<() => void>();
  private hasMovedFlag = false;

  private bases: Readonly<Record<string, Vec>> = NO_OFFSETS;
  private adjacency: Adjacency = buildAdjacency([]);
  private springEnabled = true;
  private nodeSize: Box | undefined;
  private storageKey: string | undefined;
  private initialOffsets: Readonly<Record<string, Vec>> = NO_OFFSETS;

  private sink: SpringSink | null = null;
  private anchors: Record<string, Vec> = {};
  private readonly bodies = new Map<string, Body>();
  private readonly active = new Set<string>();
  private readonly committed = new Map<string, Vec>();
  private drag: DragState | null = null;
  private readonly tracker = new VelocityTracker();
  private frame: number | null = null;
  private lastFrameAt: number | null = null;
  private lastDragEndAt = Number.NEGATIVE_INFINITY;

  constructor(private readonly env: SpringEnv = browserSpringEnv()) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getHasMoved = (): boolean => this.hasMovedFlag;

  /** Cheap and idempotent: safe to call on every commit. */
  configure(config: SpringConfig): void {
    this.bases = config.bases;
    this.adjacency = config.adjacency;
    this.springEnabled = config.springEnabled;
    this.nodeSize = config.nodeSize;
    this.storageKey = config.storageKey;
    this.initialOffsets = config.initialOffsets ?? NO_OFFSETS;
  }

  /**
   * Binds the controller to a freshly mounted canvas. `positions` are the absolute positions the canvas
   * was created with. Returns the detach function.
   */
  attach(sink: SpringSink, positions: Readonly<Record<string, Vec>>): () => void {
    this.teardown();
    this.sink = sink;
    this.anchors = {};
    for (const [id, offset] of Object.entries(this.initialOffsets)) this.anchors[id] = { x: offset.x, y: offset.y };
    for (const [id, position] of Object.entries(positions)) this.committed.set(id, { x: position.x, y: position.y });
    this.setHasMoved(Object.keys(this.anchors).length > 0);
    this.syncPositions();
    return () => {
      if (this.sink === sink) this.teardown();
    };
  }

  /** Re-applies layout slots after the layout changed without remounting the canvas. */
  syncPositions(): void {
    if (!this.sink) return;
    const updates: Array<{ id: string; position: Vec }> = [];
    for (const [id, base] of Object.entries(this.bases)) {
      if (this.drag?.id === id) continue;
      const offset = this.offsetOf(id);
      this.collect(updates, id, base.x + offset.x, base.y + offset.y);
    }
    if (updates.length > 0) this.sink.commit(updates);
  }

  wasJustDragged(): boolean {
    return this.env.now() - this.lastDragEndAt < JUST_DRAGGED_MS;
  }

  dragStart(id: string, position: Vec): void {
    const base = this.bases[id];
    if (!base || !this.sink) return;
    const offset = { x: position.x - base.x, y: position.y - base.y };
    const reduce = this.env.reducedMotion();
    const coupling =
      this.springEnabled && !reduce ? couplingWeights(this.adjacency, id) : new Map<string, number>();
    this.drag = { id, origin: offset, coupling, startedAt: offset, moved: false };
    this.bodies.set(id, { x: offset.x, y: offset.y, vx: 0, vy: 0 });
    this.active.delete(id);
    this.committed.set(id, { x: position.x, y: position.y });
    this.tracker.reset();
    this.tracker.push(position.x, position.y, this.env.now());
    for (const neighbour of coupling.keys()) this.active.add(neighbour);
    this.sink.setInteracting(true);
    this.interaction.setDragging(id);
    if (coupling.size > 0) this.ensureLoop();
  }

  drag_(id: string, position: Vec): void {
    const drag = this.drag;
    const base = this.bases[id];
    if (!drag || drag.id !== id || !base) return;
    const body = this.bodyFor(id);
    body.x = position.x - base.x;
    body.y = position.y - base.y;
    if (!drag.moved && Math.hypot(body.x - drag.startedAt.x, body.y - drag.startedAt.y) > DRAG_CLICK_GUARD_PX) {
      drag.moved = true;
    }
    this.committed.set(id, { x: position.x, y: position.y });
    this.tracker.push(position.x, position.y, this.env.now());
  }

  dragStop(id: string, position: Vec): void {
    const drag = this.drag;
    const base = this.bases[id];
    if (!drag || drag.id !== id || !base) return;
    this.drag = null;
    this.interaction.setDragging(null);
    if (drag.moved) this.lastDragEndAt = this.env.now();

    const offset = { x: position.x - base.x, y: position.y - base.y };
    const reduce = this.env.reducedMotion();
    const velocity = this.springEnabled && !reduce ? this.tracker.velocity(this.env.now()) : ZERO;
    this.tracker.reset();
    this.committed.set(id, { x: position.x, y: position.y });

    const glide = clampLength({ x: velocity.x / SETTLE_SPRING.omega, y: velocity.y / SETTLE_SPRING.omega }, MAX_GLIDE_PX);
    const size = this.nodeSize;
    const wanted = { x: offset.x + glide.x, y: offset.y + glide.y };
    const rest = size ? separateOverlap(id, wanted, this.bases, (other) => this.restOf(other), size) : wanted;
    if (Math.hypot(rest.x, rest.y) > MOVED_EPSILON) this.anchors[id] = rest;
    else delete this.anchors[id];
    saveOffsets(this.env.storage(), this.storageKey, this.anchors);
    this.setHasMoved(Object.keys(this.anchors).length > 0);

    this.bodies.set(id, { x: offset.x, y: offset.y, vx: velocity.x, vy: velocity.y });
    this.active.add(id);
    this.settleOrSnap(reduce);
  }

  resetNode(id: string): void {
    if (!this.anchors[id] && !this.bodies.has(id)) return;
    delete this.anchors[id];
    saveOffsets(this.env.storage(), this.storageKey, this.anchors);
    this.setHasMoved(Object.keys(this.anchors).length > 0);
    if (!this.bodies.has(id)) this.bodies.set(id, { ...this.offsetOf(id), vx: 0, vy: 0 });
    this.active.add(id);
    this.settleOrSnap(this.env.reducedMotion());
  }

  resetAll(): void {
    this.drag = null;
    this.interaction.setDragging(null);
    this.tracker.reset();
    for (const id of Object.keys(this.anchors)) {
      if (!this.bodies.has(id)) this.bodies.set(id, { ...this.anchors[id], vx: 0, vy: 0 });
    }
    this.anchors = {};
    saveOffsets(this.env.storage(), this.storageKey, this.anchors);
    this.setHasMoved(false);
    for (const id of this.bodies.keys()) this.active.add(id);
    this.settleOrSnap(this.env.reducedMotion());
  }

  private settleOrSnap(reduce: boolean): void {
    if (!this.sink) return;
    if (reduce) {
      this.cancelFrame();
      const updates: Array<{ id: string; position: Vec }> = [];
      for (const id of this.active) {
        const base = this.bases[id];
        if (!base) continue;
        const rest = this.anchors[id] ?? ZERO;
        this.collect(updates, id, base.x + rest.x, base.y + rest.y);
      }
      this.bodies.clear();
      this.active.clear();
      if (updates.length > 0) this.sink.commit(updates);
      this.sink.setInteracting(false);
      return;
    }
    this.ensureLoop();
  }

  private readonly tick = (timestamp: number): void => {
    this.frame = null;
    const sink = this.sink;
    if (!sink) return;
    const dt =
      this.lastFrameAt === null
        ? FIRST_FRAME_SECONDS
        : Math.min(MAX_STEP_SECONDS, Math.max(0, (timestamp - this.lastFrameAt) / 1000));
    this.lastFrameAt = timestamp;
    const follow = springTransition(FOLLOW_SPRING, dt);
    const settle = springTransition(SETTLE_SPRING, dt);

    const drag = this.drag;
    const dragBody = drag ? this.bodies.get(drag.id) : undefined;
    const pullX = drag && dragBody ? dragBody.x - drag.origin.x : 0;
    const pullY = drag && dragBody ? dragBody.y - drag.origin.y : 0;

    const updates: Array<{ id: string; position: Vec }> = [];
    for (const id of this.active) {
      if (drag && id === drag.id) continue;
      const base = this.bases[id];
      const body = this.bodies.get(id);
      if (!base || !body) {
        this.active.delete(id);
        continue;
      }
      const rest = this.anchors[id] ?? ZERO;
      const weight = drag ? drag.coupling.get(id) : undefined;
      let tx = rest.x;
      let ty = rest.y;
      let transition = settle;
      if (weight !== undefined) {
        tx += weight * pullX;
        ty += weight * pullY;
        transition = follow;
      }
      stepBody(body, tx, ty, transition);
      if (weight === undefined && isAtRest(body, tx, ty)) {
        body.x = tx;
        body.y = ty;
        this.active.delete(id);
        this.bodies.delete(id);
      }
      this.collect(updates, id, base.x + body.x, base.y + body.y);
    }
    if (updates.length > 0) sink.commit(updates);

    if (this.active.size > 0 || (drag !== null && drag.coupling.size > 0)) {
      this.frame = this.env.raf(this.tick);
    } else {
      this.lastFrameAt = null;
      if (this.drag === null) sink.setInteracting(false);
    }
  };

  private ensureLoop(): void {
    if (this.frame !== null || !this.sink) return;
    this.lastFrameAt = null;
    this.frame = this.env.raf(this.tick);
  }

  private cancelFrame(): void {
    if (this.frame !== null) {
      this.env.caf(this.frame);
      this.frame = null;
    }
    this.lastFrameAt = null;
  }

  private teardown(): void {
    this.cancelFrame();
    this.sink?.setInteracting(false);
    this.sink = null;
    this.drag = null;
    this.bodies.clear();
    this.active.clear();
    this.committed.clear();
    this.tracker.reset();
    this.interaction.setDragging(null);
  }

  private collect(updates: Array<{ id: string; position: Vec }>, id: string, x: number, y: number): void {
    const last = this.committed.get(id);
    if (last && Math.abs(last.x - x) < COMMIT_EPSILON && Math.abs(last.y - y) < COMMIT_EPSILON) return;
    const position = { x, y };
    this.committed.set(id, position);
    updates.push({ id, position });
  }

  private bodyFor(id: string): Body {
    let body = this.bodies.get(id);
    if (!body) {
      body = { x: 0, y: 0, vx: 0, vy: 0 };
      this.bodies.set(id, body);
    }
    return body;
  }

  /** Where a node is drawn right now, relative to its layout slot. */
  private offsetOf(id: string): Vec {
    return this.bodies.get(id) ?? this.anchors[id] ?? ZERO;
  }

  /** Where a node will come to rest. */
  private restOf(id: string): Vec {
    return this.anchors[id] ?? ZERO;
  }

  private setHasMoved(value: boolean): void {
    if (value === this.hasMovedFlag) return;
    this.hasMovedFlag = value;
    for (const listener of [...this.listeners]) listener();
  }
}
