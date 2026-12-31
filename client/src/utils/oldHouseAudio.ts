import { useEffect, useState } from 'react';

export type HouseSound =
  | 'dial'
  | 'hearth'
  | 'door'
  | 'page'
  | 'clack'
  | 'drawer'
  | 'switch'
  | 'chime'
  | 'purr'
  | 'lamp'
  | 'tank'
  | 'steam'
  | 'fridge'
  | 'glass'
  | 'note'
  | 'bell';

const SOUND_KEY = 'homelab_house_sound_v1';
const SOUND_EVENT = 'porchlight:house-sound-change';

let sharedCtx: AudioContext | null = null;
let noiseBuf: AudioBuffer | null = null;

export function isHouseSoundEnabled(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setHouseSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_KEY, enabled ? 'on' : 'off');
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent(SOUND_EVENT, { detail: enabled }));
}

export function useHouseSound(): [boolean, (next: boolean) => void] {
  const [enabled, setEnabled] = useState<boolean>(() => isHouseSoundEnabled());
  useEffect(() => {
    const sync = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      setEnabled(typeof detail === 'boolean' ? detail : isHouseSoundEnabled());
    };
    window.addEventListener(SOUND_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(SOUND_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return [enabled, setHouseSoundEnabled];
}

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    if (!sharedCtx) sharedCtx = new Ctor();
    if (sharedCtx.state === 'suspended') void sharedCtx.resume().catch(() => {});
    return sharedCtx;
  } catch {
    return null;
  }
}

function getNoise(ctx: AudioContext): AudioBuffer {
  if (noiseBuf && noiseBuf.sampleRate === ctx.sampleRate) return noiseBuf;
  const len = Math.floor(ctx.sampleRate * 0.45);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  noiseBuf = buf;
  return buf;
}

function tone(
  ctx: AudioContext,
  freq: number,
  endFreq: number,
  duration: number,
  gainPeak: number,
  type: OscillatorType = 'sine',
  delay = 0,
): void {
  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (endFreq !== freq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(gainPeak, now + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

function burst(
  ctx: AudioContext,
  duration: number,
  filterFreq: number,
  filterType: BiquadFilterType,
  gainPeak: number,
  q = 1.2,
  delay = 0,
): void {
  const now = ctx.currentTime + delay;
  const src = ctx.createBufferSource();
  src.buffer = getNoise(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.frequency.setValueAtTime(filterFreq, now);
  filter.Q.setValueAtTime(q, now);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(gainPeak, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  src.start(now);
  src.stop(now + duration + 0.02);
}

/** Plays a subtle synthesized antique foley sound if Old House audio is enabled. */
export function playHouseSound(sound: HouseSound): void {
  if (!isHouseSoundEnabled()) return;
  const ctx = getContext();
  if (!ctx) return;
  try {
    switch (sound) {
      case 'dial':
        for (let i = 0; i < 4; i++) burst(ctx, 0.025, 1900 + i * 160, 'bandpass', 0.06, 2.5, i * 0.045);
        tone(ctx, 740, 738, 0.24, 0.05, 'triangle', 0.2);
        tone(ctx, 1480, 1476, 0.18, 0.022, 'sine', 0.2);
        break;
      case 'hearth':
        burst(ctx, 0.22, 1200, 'bandpass', 0.09, 1.0);
        burst(ctx, 0.05, 3200, 'highpass', 0.05, 0.8, 0.09);
        tone(ctx, 120, 62, 0.18, 0.04, 'triangle', 0.02);
        break;
      case 'door':
        tone(ctx, 195, 122, 0.36, 0.055, 'sawtooth');
        burst(ctx, 0.06, 520, 'lowpass', 0.08, 1.4, 0.24);
        break;
      case 'page':
        burst(ctx, 0.14, 2400, 'bandpass', 0.06, 1.1);
        burst(ctx, 0.09, 3400, 'highpass', 0.025, 0.9, 0.04);
        break;
      case 'clack':
        burst(ctx, 0.035, 1600, 'bandpass', 0.09, 2.0);
        tone(ctx, 260, 110, 0.04, 0.045, 'square');
        break;
      case 'drawer':
        burst(ctx, 0.22, 260, 'lowpass', 0.09, 1.1);
        tone(ctx, 140, 92, 0.16, 0.04, 'triangle');
        burst(ctx, 0.04, 2100, 'bandpass', 0.045, 3.0, 0.16);
        break;
      case 'switch':
        tone(ctx, 420, 160, 0.035, 0.055, 'triangle');
        burst(ctx, 0.022, 2600, 'bandpass', 0.055, 2.2);
        break;
      case 'chime':
        tone(ctx, 523.25, 522, 0.85, 0.06, 'sine');
        tone(ctx, 1046.5, 1044, 0.55, 0.028, 'sine');
        tone(ctx, 1568, 1566, 0.35, 0.015, 'sine');
        break;
      case 'purr':
        tone(ctx, 640, 880, 0.16, 0.04, 'sine');
        tone(ctx, 145, 118, 0.26, 0.03, 'triangle', 0.12);
        break;
      case 'lamp':
        tone(ctx, 2150, 1780, 0.08, 0.035, 'sine');
        burst(ctx, 0.025, 4200, 'highpass', 0.03, 1.2);
        break;
      case 'tank':
        tone(ctx, 210, 165, 0.28, 0.075, 'triangle');
        tone(ctx, 430, 390, 0.14, 0.025, 'sine', 0.01);
        burst(ctx, 0.12, 620, 'bandpass', 0.03, 1.5, 0.06);
        break;
      case 'steam':
        burst(ctx, 0.28, 3000, 'bandpass', 0.065, 0.8);
        break;
      case 'fridge':
        tone(ctx, 150, 75, 0.11, 0.07, 'triangle');
        burst(ctx, 0.04, 900, 'bandpass', 0.06, 1.6, 0.02);
        break;
      case 'glass':
        tone(ctx, 2680, 2600, 0.14, 0.035, 'sine');
        tone(ctx, 3920, 3840, 0.08, 0.016, 'sine');
        break;
      case 'note':
        burst(ctx, 0.065, 3100, 'bandpass', 0.045, 1.4);
        break;
      case 'bell':
        tone(ctx, 1174.66, 1172, 0.65, 0.055, 'sine');
        tone(ctx, 2349.3, 2344, 0.35, 0.02, 'sine');
        break;
    }
  } catch {
    // ignore Web Audio playback restrictions
  }
}
