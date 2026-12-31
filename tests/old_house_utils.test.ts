import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toShellBase64 } from '../server/shellEncoding.js';
import {
  buildAdjacency,
  clampLength,
  couplingWeights,
  FOLLOW_SPRING,
  isAtRest,
  separateOverlap,
  springTransition,
  stepBody,
  VelocityTracker,
  type Body,
} from '../client/src/utils/springPhysics.js';
import {
  isHouseSoundEnabled,
  playHouseSound,
  setHouseSoundEnabled,
  type HouseSound,
} from '../client/src/utils/oldHouseAudio.js';
import { canCreateWebGLContext } from '../client/src/utils/webgl.js';

describe('toShellBase64', () => {
  it('encodes ASCII, UTF-8, and shell metacharacters safely', () => {
    expect(toShellBase64('hello')).toBe(Buffer.from('hello', 'utf8').toString('base64'));
    expect(toShellBase64("a'b;rm -rf /")).toBe(Buffer.from("a'b;rm -rf /", 'utf8').toString('base64'));
    expect(toShellBase64('café')).toBe(Buffer.from('café', 'utf8').toString('base64'));
    expect(toShellBase64('')).toBe('');
  });
});

describe('springPhysics', () => {
  it('computes identity transition for non-positive dt', () => {
    expect(springTransition(FOLLOW_SPRING, 0)).toEqual({ xx: 1, xv: 0, vx: 0, vv: 1 });
    expect(springTransition(FOLLOW_SPRING, -1)).toEqual({ xx: 1, xv: 0, vx: 0, vv: 1 });
  });

  it('handles underdamped, critically damped, and overdamped transitions', () => {
    for (const zeta of [0.5, 1, 1.4]) {
      const tr = springTransition({ omega: 12, zeta }, 0.016);
      expect(Number.isFinite(tr.xx)).toBe(true);
      expect(tr.xx).toBeGreaterThan(0);
      expect(tr.xx).toBeLessThan(1);
    }
  });

  it('steps a body toward its target and detects rest', () => {
    const body: Body = { x: 100, y: -50, vx: 0, vy: 0 };
    const tr = springTransition({ omega: 15, zeta: 1 }, 0.02);
    for (let i = 0; i < 60; i++) stepBody(body, 0, 0, tr);
    expect(isAtRest(body, 0, 0)).toBe(true);
  });

  it('builds undirected adjacency and fades coupling weights across hops', () => {
    const adj = buildAdjacency([
      { source: 'a', target: 'b' },
      { source: 'b', target: 'c' },
      { source: 'c', target: 'd' },
      { source: 'a', target: 'a' },
      { source: '', target: 'x' },
    ]);
    expect(adj.get('a')?.has('a')).toBe(false);
    const weights = couplingWeights(adj, 'a');
    expect(weights.get('b')).toBeGreaterThan(weights.get('c')!);
    expect(weights.get('c')).toBeGreaterThan(weights.get('d')!);
    expect(couplingWeights(adj, 'isolated').size).toBe(0);
  });

  it('scales down coupling weight for hubs', () => {
    const hubEdges = Array.from({ length: 12 }, (_, i) => ({ source: 'hub', target: `n${i}` }));
    const adj = buildAdjacency(hubEdges);
    const hubW = couplingWeights(adj, 'hub').get('n0')!;
    const leafW = couplingWeights(adj, 'n0').get('hub')!;
    expect(hubW).toBeLessThan(leafW);
  });

  it('tracks release velocity, drops stale samples, and caps speed', () => {
    const tracker = new VelocityTracker(100, 70, 1000);
    expect(tracker.velocity(100)).toEqual({ x: 0, y: 0 });
    tracker.push(0, 0, 0);
    tracker.push(20, 0, 50);
    expect(tracker.velocity(60)).toEqual({ x: 400, y: 0 });
    expect(tracker.velocity(200)).toEqual({ x: 0, y: 0 });
    tracker.reset();
    tracker.push(0, 0, 0);
    tracker.push(500, 0, 50);
    expect(Math.hypot(tracker.velocity(60).x, tracker.velocity(60).y)).toBeCloseTo(1000, 5);
    tracker.reset();
    tracker.push(0, 0, 0);
    tracker.push(10, 0, 5);
    expect(tracker.velocity(6)).toEqual({ x: 0, y: 0 });
  });

  it('clamps vector length and separates overlapping boxes', () => {
    expect(clampLength({ x: 0, y: 0 }, 10)).toEqual({ x: 0, y: 0 });
    expect(clampLength({ x: 3, y: 4 }, 10)).toEqual({ x: 3, y: 4 });
    const clamped = clampLength({ x: 30, y: 40 }, 10);
    expect(Math.hypot(clamped.x, clamped.y)).toBeCloseTo(10, 5);

    const bases = { a: { x: 0, y: 0 }, b: { x: 40, y: 0 } };
    expect(separateOverlap('missing', { x: 5, y: 5 }, bases, () => ({ x: 0, y: 0 }), { w: 100, h: 60 })).toEqual({ x: 5, y: 5 });
    const moved = separateOverlap('a', { x: 0, y: 0 }, bases, () => ({ x: 0, y: 0 }), { w: 100, h: 60 }, 10);
    expect(moved.y !== 0 || Math.abs(moved.x) >= 70).toBe(true);
  });
});

describe('oldHouseAudio', () => {
  const store = new Map<string, string>();
  const origWindow = globalThis.window;
  const origLocalStorage = globalThis.localStorage;

  beforeEach(() => {
    store.clear();
    const makeParam = () => ({
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    });
    class FakeAudioContext {
      sampleRate = 8000;
      currentTime = 0;
      state = 'suspended';
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      createOscillator = vi.fn(() => ({
        type: 'sine',
        frequency: makeParam(),
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      }));
      createGain = vi.fn(() => ({ gain: makeParam(), connect: vi.fn() }));
      createBiquadFilter = vi.fn(() => ({
        type: 'bandpass',
        frequency: makeParam(),
        Q: makeParam(),
        connect: vi.fn(),
      }));
      createBuffer = vi.fn((_c: number, len: number) => ({
        sampleRate: 8000,
        getChannelData: () => new Float32Array(len),
      }));
      createBufferSource = vi.fn(() => ({
        buffer: null,
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      }));
    }
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
    });
    vi.stubGlobal('window', {
      AudioContext: FakeAudioContext,
      dispatchEvent: vi.fn(),
    });
  });

  afterEach(() => {
    if (origWindow === undefined) vi.unstubAllGlobals();
    else {
      vi.stubGlobal('window', origWindow);
      vi.stubGlobal('localStorage', origLocalStorage);
    }
  });

  it('toggles sound preference and plays every foley sound without throwing', () => {
    expect(isHouseSoundEnabled()).toBe(true);
    setHouseSoundEnabled(false);
    expect(isHouseSoundEnabled()).toBe(false);
    playHouseSound('dial');
    setHouseSoundEnabled(true);
    const sounds: HouseSound[] = [
      'dial', 'hearth', 'door', 'page', 'clack', 'drawer', 'switch', 'chime',
      'purr', 'lamp', 'tank', 'steam', 'fridge', 'glass', 'note', 'bell',
    ];
    for (const s of sounds) {
      expect(() => playHouseSound(s)).not.toThrow();
    }
  });
});

describe('canCreateWebGLContext', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns false when document is undefined or context creation fails', () => {
    vi.stubGlobal('document', undefined);
    expect(canCreateWebGLContext()).toBe(false);

    vi.stubGlobal('document', {
      createElement: () => ({ getContext: () => null }),
    });
    expect(canCreateWebGLContext()).toBe(false);

    vi.stubGlobal('document', {
      createElement: () => ({
        getContext: () => { throw new Error('blocked'); },
      }),
    });
    expect(canCreateWebGLContext()).toBe(false);
  });

  it('returns true when webgl2 or webgl context is available', () => {
    vi.stubGlobal('document', {
      createElement: () => ({ getContext: (kind: string) => (kind === 'webgl2' ? {} : null) }),
    });
    expect(canCreateWebGLContext()).toBe(true);

    vi.stubGlobal('document', {
      createElement: () => ({ getContext: (kind: string) => (kind === 'webgl' ? {} : null) }),
    });
    expect(canCreateWebGLContext()).toBe(true);
  });
});
