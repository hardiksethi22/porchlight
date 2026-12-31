import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { playHouseSound } from '../utils/oldHouseAudio';
import { canCreateWebGLContext } from '../utils/webgl';

export type VillageStop =
  | { kind: 'house'; id: string }
  | { kind: 'civic'; id: 'library' | 'callbox' | 'station' | 'postoffice' | 'police' };

export interface VillageHouseData {
  id: string;
  name: string;
  title: string;
  archetype: 'watchtower' | 'homestead' | 'cabin';
  online: boolean;
  cpu: number | null;
  ram: number | null;
  disk: number | null;
  tempC: number | null;
  litRatio: number;
}

export interface Village3DProps {
  houses: VillageHouseData[];
  appsTotal: number;
  appsReachable: number;
  peersOnline: number;
  peersTotal: number;
  jobsFailed: number;
  jobsRunning?: number;
  unreadMail: number;
  auditCrit: number;
  auditWarn: number;
  activeStop: VillageStop | null;
  onSelectStop: (stop: VillageStop) => void;
  onUnavailable: () => void;
  onToggle2D?: () => void;
}

interface PinEntry {
  key: string;
  stop: VillageStop;
  label: string;
  sublabel: string;
  toneClass: string;
  anchor: THREE.Vector3;
}

interface SmokePuff {
  mesh: THREE.Mesh;
  origin: THREE.Vector3;
  phase: number;
  speed: number;
  driftX: number;
  baseScale: number;
}

interface VillagerRig {
  group: THREE.Group;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  armPivot?: THREE.Group;
  lanternMat?: THREE.MeshStandardMaterial;
  waypoints: THREE.Vector3[];
  speed: number;
  phase: number;
  strideFreq: number;
  role?: 'stationmaster' | 'constable';
}

const DEFAULT_CAM_POS = new THREE.Vector3(0, 17.6, 42.5);
const DEFAULT_TARGET = new THREE.Vector3(0, 1.15, 0.8);

const HOUSE_SPOTS: ReadonlyArray<[number, number]> = [
  [-15.5, -10.5],
  [0.0, -11.2],
  [15.5, -10.2],
];

const LIBRARY_POS: [number, number] = [-15.8, 4.8];
const CALLBOX_POS: [number, number] = [-6.8, 4.4];
const STATION_POS: [number, number] = [9.2, -4.7];
const POSTOFFICE_POS: [number, number] = [5.0, 4.8];
const POLICE_POS: [number, number] = [14.2, 4.6];

function getFittedCamPos(aspect: number): THREE.Vector3 {
  if (aspect >= 1.15) return DEFAULT_CAM_POS.clone();
  const scale = Math.min(1.8, Math.max(1.0, 1.12 / Math.max(aspect, 0.45)));
  return new THREE.Vector3(0, 15.8 * scale, 36.5 * scale);
}

function stopKey(s: VillageStop | null): string {
  return s ? `${s.kind}:${s.id}` : '';
}

function getBrookCenterX(z: number): number {
  return 0.25 + Math.sin(z * 0.2) * 1.45;
}

function getTerrainHeight(x: number, z: number): number {
  const ridge = Math.max(0, (-z - 4.2) / 11);
  let y = Math.pow(ridge, 1.28) * 2.55;
  y += Math.sin(x * 0.11) * Math.cos(z * 0.14) * 0.2;

  // Keep the middle railway corridor & southern meadow smooth and level.
  if (z > -4.6 && z < 15.5) {
    const midFlat = z < -1.0 ? (z + 4.6) / 3.6 : 1;
    y *= 1 - midFlat * 0.85;
  }

  // Gentle moonlit brook winding from the ridge pond down under the trestle & bridge.
  const brookX = getBrookCenterX(z);
  const distToBrook = Math.abs(x - brookX);
  if (distToBrook < 2.35 && z > -6.5 && z < 17.5) {
    const dip = Math.cos((distToBrook / 2.35) * (Math.PI / 2));
    y -= dip * 0.72;
  }

  // Flatten house pads smoothly so foundations sit level.
  const pads: ReadonlyArray<[number, number, number, number]> = [
    [-15.5, -10.5, 4.3, 1.35],
    [0.0, -11.2, 4.8, 1.55],
    [15.5, -10.2, 4.3, 1.22],
  ];
  for (const [px, pz, rad, targetY] of pads) {
    const d = Math.hypot(x - px, z - pz);
    if (d < rad) {
      const w = 1 - d / rad;
      const smooth = w * w * (3 - 2 * w);
      y = y * (1 - smooth) + targetY * smooth;
    }
  }
  return Math.max(-0.58, y);
}

function makeCanvasTexture(
  w: number,
  h: number,
  paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) paint(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  return tex;
}

function tagInteractive(obj: THREE.Object3D, stop: VillageStop): void {
  obj.userData.villageStop = stop;
  obj.traverse((child) => {
    child.userData.villageStop = stop;
  });
}

function makeVillager(
  coatColor: number,
  hatColor: number,
  waypoints: THREE.Vector3[],
  speed: number,
  phase: number,
  opts?: { lantern?: boolean; helmet?: boolean; lanternColor?: number; scarfColor?: number; parcel?: boolean; role?: 'stationmaster' | 'constable' },
): VillagerRig {
  const g = new THREE.Group();
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x221b17, roughness: 0.9 });
  const coatMat = new THREE.MeshStandardMaterial({ color: coatColor, roughness: 0.84 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xebcaa6, roughness: 0.78 });
  const hatMat = new THREE.MeshStandardMaterial({ color: hatColor, roughness: 0.78 });

  const leftLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.085, 0.38, 7), darkMat);
  leftLeg.position.set(-0.09, 0.19, 0);
  const rightLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.085, 0.38, 7), darkMat);
  rightLeg.position.set(0.09, 0.19, 0);
  g.add(leftLeg, rightLeg);

  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.25, 0.62, 8), coatMat);
  torso.position.y = 0.68;
  torso.castShadow = true;
  g.add(torso);

  if (opts?.scarfColor !== undefined) {
    const scarf = new THREE.Mesh(
      new THREE.TorusGeometry(0.16, 0.045, 6, 12),
      new THREE.MeshStandardMaterial({ color: opts.scarfColor, roughness: 0.9 }),
    );
    scarf.rotation.x = Math.PI / 2;
    scarf.position.y = 0.96;
    g.add(scarf);
  }

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.165, 10, 8), skinMat);
  head.position.y = 1.12;
  head.castShadow = true;
  g.add(head);

  if (opts?.helmet) {
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.58), hatMat);
    dome.position.y = 1.17;
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.035, 10), hatMat);
    brim.position.y = 1.17;
    g.add(dome, brim);
  } else {
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.032, 10), hatMat);
    brim.position.y = 1.24;
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.15, 10), hatMat);
    crown.position.y = 1.32;
    g.add(brim, crown);
  }

  let armPivot: THREE.Group | undefined;
  let lanternMat: THREE.MeshStandardMaterial | undefined;
  if (opts?.lantern) {
    armPivot = new THREE.Group();
    armPivot.position.set(0.23, 0.9, 0);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.36, 6), coatMat);
    arm.position.set(0.06, -0.14, 0.1);
    arm.rotation.x = -0.65;
    lanternMat = new THREE.MeshStandardMaterial({
      color: opts.lanternColor ?? 0xffdf88,
      emissive: opts.lanternColor ?? 0xffb342,
      emissiveIntensity: 2.1,
      roughness: 0.25,
    });
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.19, 0.14), lanternMat);
    lamp.position.set(0.1, -0.26, 0.28);
    armPivot.add(arm, lamp);
    g.add(armPivot);
  } else if (opts?.parcel) {
    const book = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.28, 0.09),
      new THREE.MeshStandardMaterial({ color: 0x9b4e2b, roughness: 0.8 }),
    );
    book.position.set(0.24, 0.72, 0.14);
    book.rotation.z = -0.2;
    g.add(book);
  }

  g.scale.setScalar(1.08);
  return {
    group: g,
    leftLeg,
    rightLeg,
    armPivot,
    lanternMat,
    waypoints,
    speed,
    phase,
    strideFreq: 4.5 + speed * 32,
    role: opts?.role,
  };
}

function makeFox(): THREE.Group {
  const g = new THREE.Group();
  const fur = new THREE.MeshStandardMaterial({ color: 0xd9662d, roughness: 0.84 });
  const cream = new THREE.MeshStandardMaterial({ color: 0xf7e1c2, roughness: 0.9 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.3, 4, 8), fur);
  body.rotation.z = Math.PI / 2;
  body.position.y = 0.24;
  body.castShadow = true;
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.3, 6), fur);
  head.rotation.z = -Math.PI / 2;
  head.position.set(0.3, 0.35, 0);
  const earL = new THREE.Mesh(new THREE.ConeGeometry(0.048, 0.12, 5), fur);
  earL.position.set(0.2, 0.47, -0.065);
  const earR = earL.clone();
  earR.position.z = 0.065;
  const tail = new THREE.Mesh(new THREE.CapsuleGeometry(0.065, 0.26, 4, 6), fur);
  tail.rotation.z = 0.9;
  tail.position.set(-0.3, 0.3, 0);
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 6), cream);
  tip.position.set(-0.42, 0.4, 0);
  g.add(body, head, earL, earR, tail, tip);
  return g;
}

function makeCat(): THREE.Group {
  const g = new THREE.Group();
  const fur = new THREE.MeshStandardMaterial({ color: 0x1e2026, roughness: 0.78 });
  const eye = new THREE.MeshStandardMaterial({ color: 0xf6d884, emissive: 0xffc852, emissiveIntensity: 1.6 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 0.32, 8), fur);
  body.position.y = 0.16;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), fur);
  head.position.set(0, 0.4, 0.03);
  const earL = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.095, 4), fur);
  earL.position.set(-0.065, 0.51, 0.03);
  const earR = earL.clone();
  earR.position.x = 0.065;
  const eL = new THREE.Mesh(new THREE.SphereGeometry(0.019, 5, 5), eye);
  eL.position.set(-0.044, 0.42, 0.15);
  const eR = eL.clone();
  eR.position.x = 0.044;
  const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.032, 0.3, 6), fur);
  tail.position.set(0.11, 0.25, -0.1);
  tail.rotation.z = -0.5;
  g.add(body, head, earL, earR, eL, eR, tail);
  return g;
}

function makePine(scale = 1): THREE.Group {
  const g = new THREE.Group();
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4b2f1e, roughness: 0.94 });
  const foliageA = new THREE.MeshStandardMaterial({ color: 0x2a5042, roughness: 0.88 });
  const foliageB = new THREE.MeshStandardMaterial({ color: 0x214036, roughness: 0.9 });
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.19, 1.0, 6), trunkMat);
  trunk.position.y = 0.5;
  trunk.castShadow = true;
  const c1 = new THREE.Mesh(new THREE.ConeGeometry(1.05, 1.6, 7), foliageB);
  c1.position.y = 1.5;
  c1.castShadow = true;
  const c2 = new THREE.Mesh(new THREE.ConeGeometry(0.82, 1.45, 7), foliageA);
  c2.position.y = 2.3;
  c2.castShadow = true;
  const c3 = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.18, 7), foliageA);
  c3.position.y = 3.05;
  c3.castShadow = true;
  g.add(trunk, c1, c2, c3);
  g.scale.setScalar(scale);
  return g;
}

function makeStreetlamp(withLight = false): THREE.Group {
  const g = new THREE.Group();
  const iron = new THREE.MeshStandardMaterial({ color: 0x2c2622, metalness: 0.55, roughness: 0.5 });
  const glow = new THREE.MeshStandardMaterial({ color: 0xfff0be, emissive: 0xffb347, emissiveIntensity: 2.5, roughness: 0.2 });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.085, 2.35, 6), iron);
  pole.position.y = 1.17;
  pole.castShadow = true;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.22, 0.18, 6), iron);
  base.position.y = 0.09;
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.22, 6), iron);
  cap.position.y = 2.65;
  const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.12, 0.36, 6), glow);
  glass.position.y = 2.4;
  g.add(pole, base, glass, cap);
  if (withLight) {
    const pt = new THREE.PointLight(0xffb454, 10.5, 10, 1.65);
    pt.position.y = 2.35;
    g.add(pt);
  }
  return g;
}

function makeCrossingSign(): THREE.Group {
  const g = new THREE.Group();
  const postMat = new THREE.MeshStandardMaterial({ color: 0xdfd3bc, roughness: 0.8 });
  const crossMat = new THREE.MeshStandardMaterial({ color: 0xc23e2c, roughness: 0.65 });
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 1.45, 6), postMat);
  post.position.y = 0.72;
  const b1 = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.1, 0.06), crossMat);
  b1.position.y = 1.25;
  b1.rotation.z = Math.PI / 4;
  const b2 = b1.clone();
  b2.rotation.z = -Math.PI / 4;
  g.add(post, b1, b2);
  return g;
}

function addWindow(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  lit: boolean,
  color = 0xffcb6d,
  ry = 0,
): THREE.MeshStandardMaterial {
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x3b2619, roughness: 0.82 });
  const paneMat = new THREE.MeshStandardMaterial({
    color: lit ? color : 0x2a2f35,
    emissive: lit ? color : 0x000000,
    emissiveIntensity: lit ? 1.25 : 0,
    roughness: lit ? 0.35 : 0.72,
  });
  const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.14, h + 0.14, 0.1), frameMat);
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), paneMat);
  pane.position.z = 0.056;
  const vBar = new THREE.Mesh(new THREE.BoxGeometry(0.05, h + 0.04, 0.04), frameMat);
  vBar.position.z = 0.068;
  const hBar = new THREE.Mesh(new THREE.BoxGeometry(w + 0.04, 0.05, 0.04), frameMat);
  hBar.position.z = 0.068;
  const sill = new THREE.Mesh(new THREE.BoxGeometry(w + 0.24, 0.08, 0.18), new THREE.MeshStandardMaterial({ color: 0x6b472e, roughness: 0.8 }));
  sill.position.set(0, -h / 2 - 0.06, 0.05);
  const holder = new THREE.Group();
  holder.position.set(x, y, z);
  holder.rotation.y = ry;
  holder.add(frame, pane, vBar, hBar, sill);
  parent.add(holder);
  return paneMat;
}

function makeWire(points: THREE.Vector3[], color = 0x9c6638, radius = 0.04): THREE.Mesh {
  const curve = new THREE.CatmullRomCurve3(points);
  const geo = new THREE.TubeGeometry(curve, 24, radius, 5, false);
  const mat = new THREE.MeshStandardMaterial({ color, metalness: 0.45, roughness: 0.58 });
  return new THREE.Mesh(geo, mat);
}

function buildHouse3D(
  h: VillageHouseData,
  stoneTex: THREE.CanvasTexture,
  woodTex: THREE.CanvasTexture,
  shingleTex: THREE.CanvasTexture,
  smokePuffs: SmokePuff[],
  originPos: THREE.Vector3,
): { group: THREE.Group; wireTop: THREE.Vector3 } {
  const group = new THREE.Group();
  const stoneMat = new THREE.MeshStandardMaterial({ map: stoneTex, color: 0xcab8a3, roughness: 0.88 });
  const timberMat = new THREE.MeshStandardMaterial({ map: woodTex, color: 0xbe8960, roughness: 0.85 });
  const darkWood = new THREE.MeshStandardMaterial({ color: 0x563724, roughness: 0.88 });
  const copperRoof = new THREE.MeshStandardMaterial({ map: shingleTex, color: 0x629e8d, roughness: 0.66, metalness: 0.16 });
  const warmRoof = new THREE.MeshStandardMaterial({ map: shingleTex, color: 0xa35a40, roughness: 0.8 });
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x3f7564, roughness: 0.78 });
  const brassMat = new THREE.MeshStandardMaterial({ color: 0xe6b668, metalness: 0.72, roughness: 0.3 });
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x4b3f37, metalness: 0.5, roughness: 0.56 });
  const litMain = h.online && h.litRatio > 0;
  const litExtra = h.online && h.litRatio >= 0.6;
  const smokeMat = new THREE.MeshStandardMaterial({ color: 0xe4dcc8, transparent: true, opacity: 0.44, roughness: 1 });

  let chimneyLocal: THREE.Vector3;
  let wireLocal: THREE.Vector3;

  if (h.archetype === 'watchtower') {
    const base = new THREE.Mesh(new THREE.BoxGeometry(3.4, 4.0, 3.0), stoneMat);
    base.position.y = 2.0;
    base.castShadow = true;
    base.receiveShadow = true;
    group.add(base);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(2.9, 2.1, 4), copperRoof);
    roof.rotation.y = Math.PI / 4;
    roof.position.y = 5.0;
    roof.castShadow = true;
    group.add(roof);

    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.95, 6), brassMat);
    spire.position.y = 6.3;
    const vane = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.065, 0.065), brassMat);
    vane.position.y = 6.62;
    group.add(spire, vane);

    const door = new THREE.Mesh(new THREE.BoxGeometry(0.88, 1.4, 0.14), darkWood);
    door.position.set(0, 0.7, 1.52);
    group.add(door);

    addWindow(group, -0.82, 2.55, 1.52, 0.72, 0.85, litMain);
    addWindow(group, 0.82, 2.55, 1.52, 0.72, 0.85, litExtra);
    addWindow(group, 0, 3.45, 1.52, 0.58, 0.64, litMain);

    const tankFrame = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.95, 0.92), ironMat);
    tankFrame.position.set(2.18, 0.98, 0);
    const tubeBg = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 1.7, 8), new THREE.MeshStandardMaterial({ color: 0x162224, roughness: 0.4 }));
    tubeBg.position.set(2.18, 0.98, 0.46);
    const diskFill = Math.max(0.08, (h.disk ?? 0) / 100);
    const water = new THREE.Mesh(
      new THREE.CylinderGeometry(0.21, 0.21, 1.58 * diskFill, 8),
      new THREE.MeshStandardMaterial({ color: 0x73b3aa, emissive: 0x2f6861, emissiveIntensity: 0.55 }),
    );
    water.position.set(2.18, 0.2 + (1.58 * diskFill) / 2, 0.46);
    group.add(tankFrame, tubeBg, water);

    const pantry = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.55, 1.15), new THREE.MeshStandardMaterial({ color: 0xd3bc94, roughness: 0.62 }));
    pantry.position.set(-2.18, 0.78, 0.1);
    const ramFill = Math.max(0.08, (h.ram ?? 0) / 100);
    const frost = new THREE.Mesh(
      new THREE.BoxGeometry(0.58, 1.08 * ramFill, 0.08),
      new THREE.MeshStandardMaterial({ color: 0x78bbb0, emissive: 0x2d695e, emissiveIntensity: 0.65 }),
    );
    frost.position.set(-2.18, 0.26 + (1.08 * ramFill) / 2, 0.68);
    group.add(pantry, frost);

    const cat = makeCat();
    cat.position.set(-1.4, 0.02, 1.72);
    cat.rotation.y = 0.45;
    group.add(cat);

    chimneyLocal = new THREE.Vector3(1.0, 4.9, -0.5);
    wireLocal = new THREE.Vector3(0.0, 3.8, 1.45);
  } else if (h.archetype === 'homestead') {
    const body = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.9, 3.35), timberMat);
    body.position.y = 1.45;
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(3.6, 1.95, 4), warmRoof);
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(1.18, 1, 0.92);
    roof.position.y = 3.85;
    roof.castShadow = true;
    group.add(roof);

    const door = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.5, 0.14), doorMat);
    door.position.set(-0.15, 0.75, 1.7);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.065, 6, 6), brassMat);
    knob.position.set(0.14, 0.72, 1.8);
    group.add(door, knob);

    addWindow(group, -1.42, 1.7, 1.7, 0.9, 0.82, litMain);
    addWindow(group, 1.32, 1.7, 1.7, 0.9, 0.82, litExtra);

    const tankGroup = new THREE.Group();
    tankGroup.position.set(2.55, 0, -0.1);
    for (const [lx, lz] of [[-0.46, -0.46], [0.46, -0.46], [-0.46, 0.46], [0.46, 0.46]]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 1.85, 6), darkWood);
      leg.position.set(lx, 0.92, lz);
      leg.castShadow = true;
      tankGroup.add(leg);
    }
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.86, 0.86, 1.6, 14),
      new THREE.MeshStandardMaterial({ map: woodTex, color: 0x86502f, roughness: 0.88 }),
    );
    barrel.position.y = 2.65;
    barrel.castShadow = true;
    tankGroup.add(barrel);
    for (const hy of [2.05, 2.65, 3.25]) {
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.88, 0.036, 6, 18), ironMat);
      hoop.rotation.x = Math.PI / 2;
      hoop.position.y = hy;
      tankGroup.add(hoop);
    }
    const tankRoof = new THREE.Mesh(new THREE.ConeGeometry(1.0, 0.68, 14), ironMat);
    tankRoof.position.y = 3.78;
    const sightBg = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 1.4, 8), new THREE.MeshStandardMaterial({ color: 0x161f22 }));
    sightBg.position.set(0.0, 2.65, 0.92);
    const diskFill = Math.max(0.08, (h.disk ?? 0) / 100);
    const sightWater = new THREE.Mesh(
      new THREE.CylinderGeometry(0.088, 0.088, 1.3 * diskFill, 8),
      new THREE.MeshStandardMaterial({ color: 0x73b3aa, emissive: 0x2f6961, emissiveIntensity: 0.65 }),
    );
    sightWater.position.set(0.0, 1.98 + (1.3 * diskFill) / 2, 0.92);
    tankGroup.add(tankRoof, sightBg, sightWater);
    group.add(tankGroup);

    const icebox = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.78, 1.08), new THREE.MeshStandardMaterial({ color: 0xd6c098, roughness: 0.54 }));
    icebox.position.set(-2.95, 0.89, 0.35);
    icebox.castShadow = true;
    const ramFill = Math.max(0.08, (h.ram ?? 0) / 100);
    const frostPane = new THREE.Mesh(
      new THREE.BoxGeometry(0.74, 1.18 * ramFill, 0.08),
      new THREE.MeshStandardMaterial({ color: 0x78bbb0, emissive: 0x2f6d63, emissiveIntensity: 0.7 }),
    );
    frostPane.position.set(-2.95, 0.32 + (1.18 * ramFill) / 2, 0.91);
    group.add(icebox, frostPane);

    const fox = makeFox();
    fox.position.set(1.5, 0.02, 2.4);
    fox.rotation.y = -0.65;
    group.add(fox);

    chimneyLocal = new THREE.Vector3(-1.45, 4.1, -0.5);
    wireLocal = new THREE.Vector3(0.0, 3.45, 1.55);
  } else {
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(3.6, 2.25, 2.75), timberMat);
    cabin.position.y = 1.12;
    cabin.castShadow = true;
    cabin.receiveShadow = true;
    group.add(cabin);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(2.85, 1.65, 4), warmRoof);
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(1.1, 1, 0.94);
    roof.position.y = 3.05;
    roof.castShadow = true;
    group.add(roof);

    const door = new THREE.Mesh(new THREE.BoxGeometry(0.82, 1.38, 0.14), doorMat);
    door.position.set(0.58, 0.69, 1.4);
    group.add(door);

    addWindow(group, -0.78, 1.28, 1.4, 0.92, 0.8, litMain);

    const thermoBoard = new THREE.Mesh(new THREE.BoxGeometry(0.46, 1.52, 0.14), new THREE.MeshStandardMaterial({ color: 0xe3cfab, roughness: 0.58 }));
    thermoBoard.position.set(2.04, 1.12, 0.55);
    const tFill = Math.max(0.08, Math.min(1, (h.tempC ?? 0) / 100));
    const mercury = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.055, 1.1 * tFill, 6),
      new THREE.MeshStandardMaterial({ color: 0xd0402f, emissive: 0xa1261a, emissiveIntensity: 0.78 }),
    );
    mercury.position.set(2.04, 0.58 + (1.1 * tFill) / 2, 0.64);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), new THREE.MeshStandardMaterial({ color: 0xd0402f, emissive: 0xa1261a, emissiveIntensity: 0.78 }));
    bulb.position.set(2.04, 0.52, 0.64);
    group.add(thermoBoard, mercury, bulb);

    const logMat = new THREE.MeshStandardMaterial({ color: 0x7c492b, roughness: 0.92 });
    for (let i = 0; i < 4; i++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.74, 6), logMat);
      log.rotation.x = Math.PI / 2;
      log.position.set(-2.16 + (i % 2) * 0.25, 0.15 + Math.floor(i / 2) * 0.24, 0.2);
      group.add(log);
    }

    chimneyLocal = new THREE.Vector3(-1.0, 3.6, -0.4);
    wireLocal = new THREE.Vector3(0.0, 2.95, 1.25);
  }

  const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.4, 0.62), new THREE.MeshStandardMaterial({ color: 0x7b412e, roughness: 0.9 }));
  chimney.position.set(chimneyLocal.x, chimneyLocal.y - 0.68, chimneyLocal.z);
  chimney.castShadow = true;
  group.add(chimney);

  if (h.online) {
    const glow = new THREE.PointLight(0xffb454, 8.5, 9, 1.7);
    glow.position.set(0, 1.9, 2.3);
    group.add(glow);
  }

  const worldSmokeOrigin = originPos.clone().add(chimneyLocal);
  if (h.online) {
    for (let i = 0; i < 3; i++) {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(0.24, 7, 6), smokeMat.clone());
      puff.position.copy(worldSmokeOrigin);
      smokePuffs.push({
        mesh: puff,
        origin: worldSmokeOrigin,
        phase: i * 0.34,
        speed: 0.22 + ((h.cpu ?? 12) / 100) * 0.34,
        driftX: 0.72 + (i % 2) * 0.28,
        baseScale: 0.76 + ((h.cpu ?? 12) / 100) * 0.68,
      });
    }
  }

  tagInteractive(group, { kind: 'house', id: h.id });
  return {
    group,
    wireTop: originPos.clone().add(wireLocal),
  };
}

export default function Village3D({
  houses,
  appsTotal,
  appsReachable,
  peersOnline,
  peersTotal,
  jobsFailed,
  jobsRunning = 0,
  unreadMail,
  auditCrit,
  auditWarn,
  activeStop,
  onSelectStop,
  onUnavailable,
  onToggle2D,
}: Village3DProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const pinRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onSelectRef = useRef(onSelectStop);
  const onUnavailableRef = useRef(onUnavailable);
  const resetRef = useRef<(() => void) | null>(null);
  const zoomRef = useRef<((factor: number) => void) | null>(null);
  const focusStopRef = useRef<((stop: VillageStop) => void) | null>(null);
  onSelectRef.current = onSelectStop;
  onUnavailableRef.current = onUnavailable;

  const activeKey = stopKey(activeStop);

  const pins: PinEntry[] = [];
  houses.slice(0, 3).forEach((h, i) => {
    const [hx, hz] = HOUSE_SPOTS[i];
    const hy = getTerrainHeight(hx, hz);
    pins.push({
      key: `house:${h.id}`,
      stop: { kind: 'house', id: h.id },
      label: h.name,
      sublabel: h.title,
      toneClass: 'house-dymo-dark',
      anchor: new THREE.Vector3(hx, hy + (h.archetype === 'watchtower' ? 7.0 : h.archetype === 'homestead' ? 5.3 : 4.4), hz),
    });
  });
  pins.push(
    {
      key: 'civic:library',
      stop: { kind: 'civic', id: 'library' },
      label: 'Library',
      sublabel: appsTotal > 0 ? `${appsReachable}/${appsTotal} open` : 'Apps',
      toneClass: 'house-dymo-amber',
      anchor: new THREE.Vector3(LIBRARY_POS[0], getTerrainHeight(...LIBRARY_POS) + 4.4, LIBRARY_POS[1]),
    },
    {
      key: 'civic:callbox',
      stop: { kind: 'civic', id: 'callbox' },
      label: 'Call Box',
      sublabel: peersTotal > 0 ? `${peersOnline}/${peersTotal} live` : 'Tailmesh',
      toneClass: 'house-dymo-crimson',
      anchor: new THREE.Vector3(CALLBOX_POS[0], getTerrainHeight(...CALLBOX_POS) + 3.6, CALLBOX_POS[1]),
    },
    {
      key: 'civic:station',
      stop: { kind: 'civic', id: 'station' },
      label: 'Station',
      sublabel: jobsRunning > 0 ? `${jobsRunning} running` : jobsFailed > 0 ? `${jobsFailed} delayed` : 'Parked · Idle',
      toneClass: jobsRunning > 0 ? 'house-dymo-amber' : jobsFailed > 0 ? 'house-dymo-crimson' : 'house-dymo-olive',
      anchor: new THREE.Vector3(STATION_POS[0], getTerrainHeight(...STATION_POS) + 4.4, STATION_POS[1]),
    },
    {
      key: 'civic:postoffice',
      stop: { kind: 'civic', id: 'postoffice' },
      label: 'Post Office',
      sublabel: unreadMail > 0 ? `${unreadMail} unread` : 'All sorted',
      toneClass: 'house-dymo-dark',
      anchor: new THREE.Vector3(POSTOFFICE_POS[0], getTerrainHeight(...POSTOFFICE_POS) + 4.0, POSTOFFICE_POS[1]),
    },
    {
      key: 'civic:police',
      stop: { kind: 'civic', id: 'police' },
      label: 'Police Box',
      sublabel: auditCrit > 0 ? `${auditCrit} crit` : auditWarn > 0 ? `${auditWarn} warn` : 'Watch clear',
      toneClass: auditCrit > 0 ? 'house-dymo-crimson' : auditWarn > 0 ? 'house-dymo-amber' : 'house-dymo-olive',
      anchor: new THREE.Vector3(POLICE_POS[0], getTerrainHeight(...POLICE_POS) + 4.2, POLICE_POS[1]),
    },
  );

  const triggerStop = (stop: VillageStop) => {
    playHouseSound(stop.kind === 'civic'
      ? stop.id === 'library' ? 'page' : stop.id === 'callbox' ? 'dial' : stop.id === 'station' ? 'clack' : stop.id === 'postoffice' ? 'bell' : 'switch'
      : 'door');
    focusStopRef.current?.(stop);
    onSelectStop(stop);
  };

  const topologyKey = houses.slice(0, 3).map((h) => `${h.id}:${h.archetype}`).join('|');
  const liveRef = useRef({ auditCrit, auditWarn, jobsFailed, jobsRunning, unreadMail, appsReachable });
  liveRef.current = { auditCrit, auditWarn, jobsFailed, jobsRunning, unreadMail, appsReachable };
  const liveHandlesRef = useRef<{
    flagGroup: THREE.Group | null;
    flagMat: THREE.MeshStandardMaterial | null;
    policeMats: THREE.MeshStandardMaterial[];
    policeGlow: THREE.PointLight | null;
    stationWinMats: THREE.MeshStandardMaterial[];
    stationSignalMat: THREE.MeshStandardMaterial | null;
    headlampMat: THREE.MeshStandardMaterial | null;
    libWinMats: THREE.MeshStandardMaterial[];
    stationLanternMat: THREE.MeshStandardMaterial | null;
    constableLanternMat: THREE.MeshStandardMaterial | null;
  }>({
    flagGroup: null,
    flagMat: null,
    policeMats: [],
    policeGlow: null,
    stationWinMats: [],
    stationSignalMat: null,
    headlampMat: null,
    libWinMats: [],
    stationLanternMat: null,
    constableLanternMat: null,
  });

  useEffect(() => {
    const h = liveHandlesRef.current;
    if (h.flagGroup && h.flagMat) {
      h.flagGroup.rotation.z = unreadMail > 0 ? 0 : Math.PI / 2;
      h.flagMat.emissive.setHex(unreadMail > 0 ? 0xffa62b : 0x000000);
      h.flagMat.emissiveIntensity = unreadMail > 0 ? 0.9 : 0;
    }
    const lanternHex = auditCrit > 0 ? 0xf05c4c : auditWarn > 0 ? 0xf2b950 : 0x62bfa6;
    for (const m of h.policeMats) {
      m.color.setHex(lanternHex);
      m.emissive.setHex(lanternHex);
    }
    if (h.policeGlow) {
      h.policeGlow.color.setHex(lanternHex);
      h.policeGlow.intensity = auditCrit > 0 || auditWarn > 0 ? 12 : 7;
    }
    if (h.constableLanternMat) {
      h.constableLanternMat.color.setHex(lanternHex);
      h.constableLanternMat.emissive.setHex(lanternHex);
    }
    const stHex = jobsRunning > 0 ? 0x6dd6a7 : jobsFailed > 0 ? 0xf26d5c : 0xffcf72;
    if (h.stationSignalMat) {
      h.stationSignalMat.color.setHex(stHex);
      h.stationSignalMat.emissive.setHex(stHex);
    }
    const winHex = jobsFailed > 0 && jobsRunning === 0 ? 0xf26d5c : 0xffcf72;
    for (const m of h.stationWinMats) {
      m.color.setHex(winHex);
      m.emissive.setHex(winHex);
    }
    if (h.stationLanternMat) {
      h.stationLanternMat.color.setHex(stHex);
      h.stationLanternMat.emissive.setHex(stHex);
    }
    if (h.headlampMat) {
      h.headlampMat.emissiveIntensity = jobsRunning > 0 ? 2.8 : 0.7;
    }
    for (const m of h.libWinMats) {
      m.color.setHex(appsReachable > 0 ? 0xffcb6d : 0x2a2f35);
      m.emissive.setHex(appsReachable > 0 ? 0xffcb6d : 0x000000);
      m.emissiveIntensity = appsReachable > 0 ? 1.25 : 0;
    }
  }, [auditCrit, auditWarn, jobsFailed, jobsRunning, unreadMail, appsReachable]);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    if (!canCreateWebGLContext()) {
      onUnavailableRef.current();
      return;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'default' });
    } catch {
      onUnavailableRef.current();
      return;
    }

    // Detect software WebGL (SwiftShader / llvmpipe / VMs) once before creating renderer sizing & shadows.
    const tmpGl = renderer.getContext();
    let isSoftwareGl: boolean;
    try {
      const dbg = tmpGl.getExtension('WEBGL_debug_renderer_info');
      const unmasked = dbg ? String(tmpGl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
      isSoftwareGl = /swiftshader|llvmpipe|software|mesa offscreen/i.test(unmasked);
    } catch {
      isSoftwareGl = false;
    }

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.28;
    renderer.domElement.className = 'village-3d-canvas';
    renderer.domElement.setAttribute('aria-hidden', 'true');
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      onUnavailableRef.current();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#112234');
    scene.fog = new THREE.FogExp2('#15293c', 0.0085);

    const width = Math.max(container.clientWidth, 300);
    const height = Math.max(container.clientHeight, 260);
    renderer.setSize(width, height);

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.2, 200);
    camera.position.copy(getFittedCamPos(width / height));

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(DEFAULT_TARGET);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    // Keep normal wheel scrolling free to scroll the page; zoom with Ctrl/Cmd/pinch or +/- buttons.
    controls.enableZoom = false;
    controls.enablePan = false;
    controls.minDistance = 10;
    controls.maxDistance = 82;
    controls.minPolarAngle = 0.26;
    controls.maxPolarAngle = Math.PI / 2.26;
    controls.update();
    // Override OrbitControls' default touch-action: none so vertical phone swipes scroll the page.
    renderer.domElement.style.touchAction = 'pan-y';

    let desiredCam: THREE.Vector3 | null = null;
    let desiredTarget: THREE.Vector3 | null = null;

    const applyZoomFactor = (factor: number) => {
      desiredCam = null;
      desiredTarget = null;
      const offset = camera.position.clone().sub(controls.target);
      const nextLen = Math.max(controls.minDistance, Math.min(controls.maxDistance, offset.length() * factor));
      offset.setLength(nextLen);
      camera.position.copy(controls.target).add(offset);
      controls.update();
      renderOnce();
    };
    zoomRef.current = applyZoomFactor;

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();
      const factor = e.deltaY > 0 ? 1.12 : 0.89;
      applyZoomFactor(factor);
    };
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

    // Twilight lighting rig
    scene.add(new THREE.HemisphereLight(0x8bb9dc, 0x5d432e, 1.55));
    const moonKey = new THREE.DirectionalLight(0xeef5ff, 2.05);
    moonKey.position.set(-18, 30, 18);
    moonKey.castShadow = true;
    moonKey.shadow.mapSize.set(1024, 1024);
    moonKey.shadow.camera.near = 2;
    moonKey.shadow.camera.far = 92;
    moonKey.shadow.camera.left = -32;
    moonKey.shadow.camera.right = 32;
    moonKey.shadow.camera.top = 24;
    moonKey.shadow.camera.bottom = -24;
    moonKey.shadow.bias = -0.0005;
    scene.add(moonKey);

    const warmFront = new THREE.DirectionalLight(0xffd09b, 0.92);
    warmFront.position.set(16, 15, 30);
    scene.add(warmFront);

    const warmRim = new THREE.DirectionalLight(0xffb463, 0.72);
    warmRim.position.set(22, 14, -18);
    scene.add(warmRim);

    // Moon floating above the valley ridge
    const moonMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1.9, 20, 16),
      new THREE.MeshBasicMaterial({ color: 0xfff3c8 }),
    );
    moonMesh.position.set(-4.5, 13.8, -32);
    scene.add(moonMesh);

    const starPos = new Float32Array(260 * 3);
    for (let i = 0; i < 260; i++) {
      starPos[i * 3] = (Math.random() - 0.5) * 120;
      starPos[i * 3 + 1] = 8 + Math.random() * 28;
      starPos[i * 3 + 2] = -46 + Math.random() * 24;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xfff4cf, size: 0.34, sizeAttenuation: true })));

    // Painterly procedural textures
    const grassTex = makeCanvasTexture(256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#384e36';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 1600; i++) {
        ctx.fillStyle = i % 3 === 0 ? '#455f3d' : i % 3 === 1 ? '#2f422d' : '#534e36';
        ctx.globalAlpha = 0.42 + Math.random() * 0.38;
        ctx.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2.2, 2 + Math.random() * 4.5);
      }
      ctx.globalAlpha = 1;
    }, 8, 5);

    const stoneTex = makeCanvasTexture(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#8e8072';
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 16) {
        ctx.strokeStyle = '#4e4238';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
        const off = (y / 16) % 2 === 0 ? 0 : 16;
        for (let x = off; x < w; x += 32) {
          ctx.fillStyle = (x + y) % 48 === 0 ? '#a19280' : '#7d7063';
          ctx.fillRect(x + 2, y + 2, 28, 12);
        }
      }
    }, 2, 2);

    const woodTex = makeCanvasTexture(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#9a6642';
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 12) {
        ctx.fillStyle = y % 24 === 0 ? '#ad734c' : '#855637';
        ctx.fillRect(0, y, w, 10);
        ctx.fillStyle = '#3f2616';
        ctx.fillRect(0, y + 10, w, 2);
      }
    }, 2, 2);

    const shingleTex = makeCanvasTexture(64, 64, (ctx, w, h) => {
      ctx.fillStyle = '#724e3c';
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 8) {
        ctx.fillStyle = y % 16 === 0 ? '#875d48' : '#5e3e2f';
        ctx.fillRect(0, y, w, 6);
        ctx.fillStyle = '#2d1c14';
        ctx.fillRect(0, y + 6, w, 2);
      }
    }, 3, 2);

    // Wide spread-out rolling terrain (58 x 36)
    const terrainGeo = new THREE.PlaneGeometry(58, 36, isSoftwareGl ? 40 : 60, isSoftwareGl ? 28 : 44);
    terrainGeo.rotateX(-Math.PI / 2);
    const pos = terrainGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, getTerrainHeight(pos.getX(i), pos.getZ(i)));
    }
    terrainGeo.computeVertexNormals();
    const terrain = new THREE.Mesh(terrainGeo, new THREE.MeshStandardMaterial({ map: grassTex, roughness: 0.96 }));
    terrain.receiveShadow = true;
    scene.add(terrain);

    // Mahogany diorama plinth + brass inlay trim
    const skirt = new THREE.Mesh(
      new THREE.BoxGeometry(58.4, 2.5, 36.4),
      new THREE.MeshStandardMaterial({ color: 0x432f20, roughness: 0.88 }),
    );
    skirt.position.y = -1.65;
    scene.add(skirt);
    const plinthTrim = new THREE.Mesh(
      new THREE.BoxGeometry(58.6, 0.18, 36.6),
      new THREE.MeshStandardMaterial({ color: 0xb88648, metalness: 0.65, roughness: 0.38 }),
    );
    plinthTrim.position.y = -0.4;
    scene.add(plinthTrim);

    // Winding moonlit brook from upper meadow down to south edge
    const brookSamples = 30;
    const waterShape = new THREE.Shape();
    for (let i = 0; i <= brookSamples; i++) {
      const z = -6.0 + (i / brookSamples) * 23.6;
      const hw = 1.2 + Math.sin(z * 0.35) * 0.22;
      const wx = getBrookCenterX(z) + hw;
      if (i === 0) waterShape.moveTo(wx, -z);
      else waterShape.lineTo(wx, -z);
    }
    for (let i = brookSamples; i >= 0; i--) {
      const z = -6.0 + (i / brookSamples) * 23.6;
      const hw = 1.2 + Math.sin(z * 0.35) * 0.22;
      waterShape.lineTo(getBrookCenterX(z) - hw, -z);
    }
    waterShape.closePath();
    const waterMesh = new THREE.Mesh(
      new THREE.ShapeGeometry(waterShape),
      new THREE.MeshStandardMaterial({ color: 0x2a697a, emissive: 0x11313d, roughness: 0.16, metalness: 0.42 }),
    );
    waterMesh.rotation.x = -Math.PI / 2;
    waterMesh.position.y = -0.05;
    waterMesh.receiveShadow = true;
    scene.add(waterMesh);

    const pebbleMat = new THREE.MeshStandardMaterial({ color: 0x7e7469, roughness: 0.88 });
    for (let i = 0; i < 26; i++) {
      const pz = -5.2 + i * 0.88;
      const side = i % 2 === 0 ? -1 : 1;
      const px = getBrookCenterX(pz) + side * (1.28 + ((i * 7) % 5) * 0.08);
      const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.18 + (i % 3) * 0.09, 0), pebbleMat);
      stone.scale.set(1.25, 0.55, 0.9);
      stone.position.set(px, getTerrainHeight(px, pz) + 0.08, pz);
      stone.castShadow = true;
      scene.add(stone);
    }

    // Cobblestone High Street along the civic village green
    const roadMat = new THREE.MeshStandardMaterial({ color: 0x78624b, roughness: 0.9 });
    const road = new THREE.Mesh(new THREE.BoxGeometry(38.5, 0.14, 2.05), roadMat);
    road.position.set(0, 0.24, 6.9);
    road.receiveShadow = true;
    scene.add(road);

    // Three North-South cobblestone village lanes crossing the middle railway track
    const laneConfigs: ReadonlyArray<[number, number, number, number]> = [
      [-15.5, -1.8, 1.35, 16.0],
      [-2.5, -1.4, 1.35, 16.6],
      [14.8, -1.6, 1.35, 16.0],
    ];
    for (const [lx, lz, lw, ll] of laneConfigs) {
      const lane = new THREE.Mesh(new THREE.BoxGeometry(lw, 0.11, ll), roadMat);
      lane.position.set(lx, 0.2, lz);
      lane.receiveShadow = true;
      scene.add(lane);
      // Crossing sign beside the mid-village railway track
      const sign = makeCrossingSign();
      sign.position.set(lx + 1.05, getTerrainHeight(lx + 1.05, -0.8), -0.8);
      scene.add(sign);
    }

    // Stone arch bridge on High Street over the brook
    const bridgeX = getBrookCenterX(6.9);
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.44, 2.65), new THREE.MeshStandardMaterial({ map: stoneTex, color: 0xb09d89, roughness: 0.86 }));
    bridge.position.set(bridgeX, 0.34, 6.9);
    bridge.castShadow = true;
    bridge.receiveShadow = true;
    scene.add(bridge);
    for (const side of [-1.18, 1.18]) {
      const parapet = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.48, 0.24), new THREE.MeshStandardMaterial({ map: stoneTex, color: 0x9b8976 }));
      parapet.position.set(bridgeX, 0.74, 6.9 + side);
      parapet.castShadow = true;
      scene.add(parapet);
    }

    // Dual-rail railway loop weaving RIGHT BETWEEN the upper houses & lower civic street!
    const rawLoop: ReadonlyArray<[number, number]> = [
      [-22.5, -1.8],
      [-15.5, -2.5],
      [-8.0, -3.0],
      [0.2, -2.6],
      [9.2, -2.2],
      [17.5, -1.6],
      [23.8, 1.8],
      [23.6, 9.8],
      [16.0, 12.6],
      [0.2, 12.4],
      [-16.0, 12.6],
      [-23.6, 9.4],
      [-24.0, 2.0],
    ];
    const trackCurve = new THREE.CatmullRomCurve3(
      rawLoop.map(([x, z]) => new THREE.Vector3(x, 0.16, z)),
      true,
    );

    // Build parallel offset rails mathematically from the spline normals.
    const railSamples = 140;
    const innerPts: THREE.Vector3[] = [];
    const outerPts: THREE.Vector3[] = [];
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < railSamples; i++) {
      const u = i / railSamples;
      const p = trackCurve.getPointAt(u);
      const t = trackCurve.getTangentAt(u).normalize();
      const side = new THREE.Vector3().crossVectors(t, up).normalize();
      innerPts.push(p.clone().addScaledVector(side, -0.3));
      outerPts.push(p.clone().addScaledVector(side, 0.3));
    }
    const innerCurve = new THREE.CatmullRomCurve3(innerPts, true);
    const outerCurve = new THREE.CatmullRomCurve3(outerPts, true);
    const railMat = new THREE.MeshStandardMaterial({ color: 0xa69888, metalness: 0.72, roughness: 0.35 });
    const tubeSegs = isSoftwareGl ? 84 : 132;
    scene.add(new THREE.Mesh(new THREE.TubeGeometry(innerCurve, tubeSegs, 0.06, 5, true), railMat));
    scene.add(new THREE.Mesh(new THREE.TubeGeometry(outerCurve, tubeSegs, 0.06, 5, true), railMat));

    const sleeperMat = new THREE.MeshStandardMaterial({ color: 0x452b1b, roughness: 0.94 });
    const tieCount = isSoftwareGl ? 72 : 104;
    for (let i = 0; i < tieCount; i++) {
      const pt = trackCurve.getPointAt(i / tieCount);
      const tan = trackCurve.getTangentAt(i / tieCount);
      const tie = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.08, 0.98), sleeperMat);
      tie.position.set(pt.x, 0.09, pt.z);
      tie.rotation.y = Math.atan2(-tan.z, tan.x);
      scene.add(tie);
    }

    // Two timber railway trestles where the mid-track & south-track cross the brook
    const trestleMat = new THREE.MeshStandardMaterial({ color: 0x523421, roughness: 0.9 });
    for (const tz of [-2.6, 12.4]) {
      const deck = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.16, 1.45), trestleMat);
      deck.position.set(getBrookCenterX(tz), 0.08, tz);
      deck.castShadow = true;
      scene.add(deck);
    }

    // Locate the exact curve parameter u squarely in front of the Station platform
    let stationU = 0.25;
    let bestDist = Infinity;
    for (let i = 0; i < 200; i++) {
      const u = i / 200;
      const p = trackCurve.getPointAt(u);
      const d = Math.hypot(p.x - STATION_POS[0], p.z - (STATION_POS[1] + 2.5));
      if (d < bestDist) {
        bestDist = d;
        stationU = u;
      }
    }

    // Smoke puffs list
    const smokePuffs: SmokePuff[] = [];

    // 3 Upper-Ridge Homesteads
    const wireTops: THREE.Vector3[] = [];
    const buildingTargets = new Map<string, { cam: THREE.Vector3; target: THREE.Vector3 }>();
    houses.slice(0, 3).forEach((h, i) => {
      const [hx, hz] = HOUSE_SPOTS[i];
      const hy = getTerrainHeight(hx, hz);
      const originPos = new THREE.Vector3(hx, hy, hz);
      const built = buildHouse3D(h, stoneTex, woodTex, shingleTex, smokePuffs, originPos);
      built.group.position.copy(originPos);
      scene.add(built.group);
      wireTops.push(built.wireTop);
      buildingTargets.set(`house:${h.id}`, {
        cam: new THREE.Vector3(hx * 0.9, hy + 7.2, hz + 14.5),
        target: new THREE.Vector3(hx, hy + 1.9, hz),
      });
    });

    // 1. Village Library (Apps)
    const lib = new THREE.Group();
    const libPos = new THREE.Vector3(LIBRARY_POS[0], getTerrainHeight(...LIBRARY_POS), LIBRARY_POS[1]);
    const libBody = new THREE.Mesh(new THREE.BoxGeometry(4.1, 2.7, 3.0), new THREE.MeshStandardMaterial({ map: stoneTex, color: 0xa86b4e, roughness: 0.88 }));
    libBody.position.y = 1.35;
    libBody.castShadow = true;
    libBody.receiveShadow = true;
    const libRoof = new THREE.Mesh(new THREE.ConeGeometry(3.4, 1.75, 4), new THREE.MeshStandardMaterial({ map: shingleTex, color: 0x7c4a35, roughness: 0.82 }));
    libRoof.rotation.y = Math.PI / 4;
    libRoof.scale.set(1.12, 1, 0.95);
    libRoof.position.y = 3.52;
    libRoof.castShadow = true;
    const libTrim = new THREE.Mesh(new THREE.BoxGeometry(4.35, 0.22, 3.25), new THREE.MeshStandardMaterial({ color: 0xd0b084, roughness: 0.7 }));
    libTrim.position.y = 2.7;
    const libDoor = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.58, 0.16), new THREE.MeshStandardMaterial({ color: 0x366457 }));
    libDoor.position.set(0, 0.79, 1.53);
    const colMat = new THREE.MeshStandardMaterial({ color: 0xd8c3a0, roughness: 0.65 });
    for (const cx of [-0.72, 0.72]) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 1.95, 8), colMat);
      col.position.set(cx, 0.98, 1.72);
      col.castShadow = true;
      lib.add(col);
    }
    const libStep = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.16, 0.6), colMat);
    libStep.position.set(0, 0.08, 1.76);
    const libWinMats = [
      addWindow(lib, -1.35, 1.5, 1.53, 0.82, 1.22, liveRef.current.appsReachable > 0),
      addWindow(lib, 1.35, 1.5, 1.53, 0.82, 1.22, liveRef.current.appsReachable > 0),
    ];
    lib.add(libBody, libRoof, libTrim, libDoor, libStep);
    lib.position.copy(libPos);
    tagInteractive(lib, { kind: 'civic', id: 'library' });
    scene.add(lib);
    buildingTargets.set('civic:library', {
      cam: new THREE.Vector3(libPos.x + 1.2, libPos.y + 6.4, libPos.z + 13.8),
      target: new THREE.Vector3(libPos.x, libPos.y + 1.6, libPos.z),
    });

    // 2. Red Telephone Call Box (Tailmesh)
    const callbox = new THREE.Group();
    const cbPos = new THREE.Vector3(CALLBOX_POS[0], getTerrainHeight(...CALLBOX_POS), CALLBOX_POS[1]);
    const cbMat = new THREE.MeshStandardMaterial({ color: 0xb63628, roughness: 0.5, metalness: 0.18 });
    const cbBody = new THREE.Mesh(new THREE.BoxGeometry(1.3, 2.55, 1.3), cbMat);
    cbBody.position.y = 1.28;
    cbBody.castShadow = true;
    const cbDome = new THREE.Mesh(new THREE.SphereGeometry(0.68, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), cbMat);
    cbDome.position.y = 2.5;
    const cbGlass = new THREE.Mesh(
      new THREE.BoxGeometry(0.92, 1.54, 1.34),
      new THREE.MeshStandardMaterial({ color: 0xffd880, emissive: 0xffb342, emissiveIntensity: 1.35, roughness: 0.3 }),
    );
    cbGlass.position.y = 1.5;
    for (const gy of [1.04, 1.5, 1.96]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.06, 1.38), cbMat);
      bar.position.y = gy;
      callbox.add(bar);
    }
    const vCenter = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.6, 1.38), cbMat);
    vCenter.position.y = 1.5;
    const cbLight = new THREE.PointLight(0xffb454, 9, 8.5, 1.75);
    cbLight.position.y = 2.2;
    callbox.add(cbBody, cbDome, cbGlass, vCenter, cbLight);
    callbox.position.copy(cbPos);
    tagInteractive(callbox, { kind: 'civic', id: 'callbox' });
    scene.add(callbox);
    buildingTargets.set('civic:callbox', {
      cam: new THREE.Vector3(cbPos.x + 0.6, cbPos.y + 5.2, cbPos.z + 12.2),
      target: new THREE.Vector3(cbPos.x, cbPos.y + 1.5, cbPos.z),
    });

    // Telegraph poles & curved 3D copper wires arching across the railway down to Call Box
    const callboxRoof = new THREE.Vector3(cbPos.x, cbPos.y + 3.05, cbPos.z);
    const wireCurves: THREE.CatmullRomCurve3[] = [];
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x452b1b, roughness: 0.92 });
    const poles: THREE.Vector3[] = [];
    for (const [px, pz] of [[-8.6, -5.8], [8.2, -6.2]]) {
      const py = getTerrainHeight(px, pz);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 4.6, 7), poleMat);
      pole.position.set(px, py + 2.3, pz);
      pole.castShadow = true;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.13, 0.13), poleMat);
      arm.position.set(px, py + 4.1, pz);
      scene.add(pole, arm);
      poles.push(new THREE.Vector3(px, py + 4.1, pz));
    }
    if (wireTops[0]) {
      const mid = wireTops[0].clone().lerp(poles[0], 0.5).add(new THREE.Vector3(0, -0.85, 0));
      scene.add(makeWire([wireTops[0], mid, poles[0]]));
      wireCurves.push(new THREE.CatmullRomCurve3([wireTops[0], mid, poles[0]]));
    }
    if (wireTops[1]) {
      const midL = wireTops[1].clone().lerp(poles[0], 0.5).add(new THREE.Vector3(0, -0.85, 0));
      const midR = wireTops[1].clone().lerp(poles[1], 0.5).add(new THREE.Vector3(0, -0.85, 0));
      scene.add(makeWire([wireTops[1], midL, poles[0]]));
      scene.add(makeWire([wireTops[1], midR, poles[1]]));
      wireCurves.push(new THREE.CatmullRomCurve3([wireTops[1], midL, poles[0]]));
    }
    if (wireTops[2]) {
      const mid = wireTops[2].clone().lerp(poles[1], 0.5).add(new THREE.Vector3(0, -0.85, 0));
      scene.add(makeWire([wireTops[2], mid, poles[1]]));
    }
    const cbMid = poles[0].clone().lerp(callboxRoof, 0.5).add(new THREE.Vector3(0, -0.75, 0));
    scene.add(makeWire([poles[0], cbMid, callboxRoof], 0xd49552, 0.048));
    wireCurves.push(new THREE.CatmullRomCurve3([poles[0], cbMid, callboxRoof]));

    const signalOrbs = wireCurves.map((curve, idx) => {
      const orb = new THREE.Mesh(
        new THREE.SphereGeometry(0.13, 8, 8),
        new THREE.MeshBasicMaterial({ color: 0xfff0b0 }),
      );
      scene.add(orb);
      return { curve, orb, phase: idx * 0.31 };
    });

    // 3. Railway Station (Jobs) right alongside the mid-village main line
    const station = new THREE.Group();
    const stPos = new THREE.Vector3(STATION_POS[0], getTerrainHeight(...STATION_POS), STATION_POS[1]);
    const stBody = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.35, 2.2), new THREE.MeshStandardMaterial({ map: woodTex, color: 0x8d674a }));
    stBody.position.y = 1.18;
    stBody.castShadow = true;
    const stCanopy = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.24, 3.3), new THREE.MeshStandardMaterial({ color: 0x3b6e5e, roughness: 0.7 }));
    stCanopy.position.set(0, 2.22, 0.58);
    stCanopy.castShadow = true;
    for (const px of [-2.35, 2.35]) {
      const postCol = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 2.2, 6), new THREE.MeshStandardMaterial({ color: 0x422d20 }));
      postCol.position.set(px, 1.1, 1.9);
      station.add(postCol);
    }
    const stClockFace = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.14, 16), new THREE.MeshStandardMaterial({ color: 0xf4e1b8, emissive: 0x856632, emissiveIntensity: 0.45 }));
    stClockFace.rotation.x = Math.PI / 2;
    stClockFace.position.set(0, 2.9, 1.12);
    const handMat = new THREE.MeshBasicMaterial({ color: 0x2a1a0e });
    const hHand = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.24, 0.05), handMat);
    hHand.position.set(0, 2.96, 1.21);
    const mHand = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.04, 0.05), handMat);
    mHand.position.set(0.12, 2.9, 1.21);

    // Trackside semaphore signal lamp driven by live jobs status
    const sigPost = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 2.75, 6), new THREE.MeshStandardMaterial({ color: 0x2b2622 }));
    sigPost.position.set(-3.1, 1.38, 1.9);
    const stInitHex = liveRef.current.jobsRunning > 0 ? 0x6dd6a7 : liveRef.current.jobsFailed > 0 ? 0xf26d5c : 0xffcf72;
    const stationSignalMat = new THREE.MeshStandardMaterial({ color: stInitHex, emissive: stInitHex, emissiveIntensity: 2.3 });
    const sigLamp = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 10), stationSignalMat);
    sigLamp.position.set(-3.1, 2.75, 1.9);

    const winHex = liveRef.current.jobsFailed > 0 && liveRef.current.jobsRunning === 0 ? 0xf26d5c : 0xffcf72;
    const stationWinMats = [
      addWindow(station, -1.35, 1.15, 1.12, 0.9, 0.78, true, winHex),
      addWindow(station, 1.35, 1.15, 1.12, 0.9, 0.78, true, winHex),
    ];
    station.add(stBody, stCanopy, stClockFace, hHand, mHand, sigPost, sigLamp);
    station.position.copy(stPos);
    tagInteractive(station, { kind: 'civic', id: 'station' });
    scene.add(station);
    buildingTargets.set('civic:station', {
      cam: new THREE.Vector3(stPos.x - 0.6, stPos.y + 6.4, stPos.z + 13.5),
      target: new THREE.Vector3(stPos.x, stPos.y + 1.5, stPos.z + 1.0),
    });

    // 4. Post Office (Notifications) + Pillar Letterbox
    const post = new THREE.Group();
    const poPos = new THREE.Vector3(POSTOFFICE_POS[0], getTerrainHeight(...POSTOFFICE_POS), POSTOFFICE_POS[1]);
    const poBody = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.35, 2.55), new THREE.MeshStandardMaterial({ map: woodTex, color: 0xa1694b, roughness: 0.85 }));
    poBody.position.y = 1.18;
    poBody.castShadow = true;
    const poRoof = new THREE.Mesh(new THREE.ConeGeometry(2.75, 1.55, 4), new THREE.MeshStandardMaterial({ map: shingleTex, color: 0x8e4430 }));
    poRoof.rotation.y = Math.PI / 4;
    poRoof.scale.set(1.12, 1, 0.92);
    poRoof.position.y = 3.12;
    poRoof.castShadow = true;
    addWindow(post, -0.78, 1.32, 1.3, 0.96, 0.82, true);
    const poDoor = new THREE.Mesh(new THREE.BoxGeometry(0.82, 1.48, 0.14), new THREE.MeshStandardMaterial({ color: 0x356254 }));
    poDoor.position.set(0.84, 0.74, 1.3);
    const mailbox = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 1.2, 10), new THREE.MeshStandardMaterial({ color: 0xbf372a, roughness: 0.48 }));
    mailbox.position.set(2.15, 0.6, 1.05);
    mailbox.castShadow = true;
    const flagGroup = new THREE.Group();
    flagGroup.position.set(2.43, 0.94, 1.05);
    const flagPole = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.58, 0.055), new THREE.MeshStandardMaterial({ color: 0xe6b45a }));
    flagPole.position.y = 0.26;
    const flagMat = new THREE.MeshStandardMaterial({
      color: 0xffc857,
      emissive: liveRef.current.unreadMail > 0 ? 0xffa62b : 0x000000,
      emissiveIntensity: liveRef.current.unreadMail > 0 ? 0.9 : 0,
    });
    const flag = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.2, 0.04), flagMat);
    flag.position.set(0.18, 0.48, 0);
    flagGroup.add(flagPole, flag);
    flagGroup.rotation.z = liveRef.current.unreadMail > 0 ? 0 : Math.PI / 2;
    post.add(poBody, poRoof, poDoor, mailbox, flagGroup);
    post.position.copy(poPos);
    tagInteractive(post, { kind: 'civic', id: 'postoffice' });
    scene.add(post);
    buildingTargets.set('civic:postoffice', {
      cam: new THREE.Vector3(poPos.x + 0.6, poPos.y + 5.8, poPos.z + 12.6),
      target: new THREE.Vector3(poPos.x, poPos.y + 1.4, poPos.z),
    });

    // 5. Police Watch-House (Security Audit)
    const police = new THREE.Group();
    const plPos = new THREE.Vector3(POLICE_POS[0], getTerrainHeight(...POLICE_POS), POLICE_POS[1]);
    const plBody = new THREE.Mesh(new THREE.BoxGeometry(3.45, 2.75, 2.55), new THREE.MeshStandardMaterial({ map: stoneTex, color: 0x877e73, roughness: 0.9 }));
    plBody.position.y = 1.38;
    plBody.castShadow = true;
    const plParapet = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.38, 2.9), new THREE.MeshStandardMaterial({ map: stoneTex, color: 0x9e9384 }));
    plParapet.position.y = 2.88;
    const plDoor = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.58, 0.16), new THREE.MeshStandardMaterial({ color: 0x2b4952 }));
    plDoor.position.set(0, 0.79, 1.3);
    const lanternHex = liveRef.current.auditCrit > 0 ? 0xf05c4c : liveRef.current.auditWarn > 0 ? 0xf2b950 : 0x62bfa6;
    const policeMats: THREE.MeshStandardMaterial[] = [];
    const policeLanterns: THREE.Mesh[] = [];
    for (const lx of [-1.02, 1.02]) {
      const lm = new THREE.MeshStandardMaterial({ color: lanternHex, emissive: lanternHex, emissiveIntensity: 2.2 });
      const lan = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.4, 0.3), lm);
      lan.position.set(lx, 1.8, 1.44);
      police.add(lan);
      policeLanterns.push(lan);
      policeMats.push(lm);
    }
    const policeGlow = new THREE.PointLight(lanternHex, liveRef.current.auditCrit > 0 || liveRef.current.auditWarn > 0 ? 12 : 7, 8, 1.7);
    policeGlow.position.set(0, 1.85, 2.1);
    police.add(plBody, plParapet, plDoor, policeGlow);
    police.position.copy(plPos);
    tagInteractive(police, { kind: 'civic', id: 'police' });
    scene.add(police);
    buildingTargets.set('civic:police', {
      cam: new THREE.Vector3(plPos.x - 0.5, plPos.y + 5.8, plPos.z + 12.6),
      target: new THREE.Vector3(plPos.x, plPos.y + 1.5, plPos.z),
    });

    // Articulated 3D Steam Locomotive + Lit Coach (driven by live running jobs!)
    const train = new THREE.Group();
    const locoIron = new THREE.MeshStandardMaterial({ color: 0x23201e, metalness: 0.55, roughness: 0.48 });
    const locoRed = new THREE.MeshStandardMaterial({ color: 0x9b3324, roughness: 0.62 });
    const brass = new THREE.MeshStandardMaterial({ color: 0xe3ab58, metalness: 0.78, roughness: 0.28 });
    const boiler = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 1.7, 12), locoIron);
    boiler.rotation.z = Math.PI / 2;
    boiler.position.set(0.38, 0.74, 0);
    boiler.castShadow = true;
    const cab = new THREE.Mesh(new THREE.BoxGeometry(1.04, 1.24, 0.98), locoRed);
    cab.position.set(-0.74, 0.95, 0);
    cab.castShadow = true;
    const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.12, 0.7, 8), locoIron);
    stack.position.set(0.95, 1.34, 0);
    const headlampMat = new THREE.MeshStandardMaterial({
      color: 0xfff3be,
      emissive: 0xffc65c,
      emissiveIntensity: liveRef.current.jobsRunning > 0 ? 2.8 : 0.7,
    });
    const headlamp = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), headlampMat);
    headlamp.position.set(1.28, 0.78, 0);
    const coach = new THREE.Mesh(new THREE.BoxGeometry(1.85, 1.06, 0.94), new THREE.MeshStandardMaterial({ color: 0x355c4e, roughness: 0.74 }));
    coach.position.set(-2.42, 0.82, 0);
    coach.castShadow = true;
    const coachWin = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.34, 0.98), new THREE.MeshStandardMaterial({ color: 0xffd77e, emissive: 0xffb342, emissiveIntensity: 1.5 }));
    coachWin.position.set(-2.42, 0.96, 0);
    train.add(boiler, cab, stack, headlamp, coach, coachWin);
    for (const wx of [-3.0, -1.85, -0.8, 0.25, 0.98]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 1.04, 10), brass);
      wheel.rotation.x = Math.PI / 2;
      wheel.position.set(wx, 0.26, 0);
      train.add(wheel);
    }
    const trainSteamMat = new THREE.MeshStandardMaterial({ color: 0xe6decb, transparent: true, opacity: 0.56, roughness: 1 });
    const trainPuffs = [0, 1, 2, 3].map((i) => {
      const p = new THREE.Mesh(new THREE.SphereGeometry(0.2, 7, 6), trainSteamMat.clone());
      p.position.set(0.95 - i * 0.38, 1.85 + i * 0.28, 0);
      train.add(p);
      return { mesh: p, phase: i * 0.25 };
    });
    tagInteractive(train, { kind: 'civic', id: 'station' });
    scene.add(train);

    // 6 Lively 3D Villagers walking between homes, bridge, railway crossings, and civic buildings!
    const villagers: VillagerRig[] = [
      makeVillager(0x6e3a25, 0x261d17, [
        new THREE.Vector3(-6.2, 0.3, 6.85),
        new THREE.Vector3(bridgeX, 0.56, 6.85),
        new THREE.Vector3(4.6, 0.3, 6.85),
        new THREE.Vector3(bridgeX, 0.56, 6.85),
      ], 0.055, 0.1, { lantern: true, lanternColor: 0xffda82 }),
      makeVillager(0x21314a, 0x172030, [
        new THREE.Vector3(12.2, 0.3, 6.9),
        new THREE.Vector3(6.8, 0.3, 6.9),
        new THREE.Vector3(14.8, 0.3, 6.1),
        new THREE.Vector3(14.8, 0.3, 0.8),
        new THREE.Vector3(14.8, 0.3, 6.1),
      ], 0.048, 0.35, { helmet: true, lantern: true, lanternColor: lanternHex, role: 'constable' }),
      makeVillager(0x9b392b, 0x241d19, [
        new THREE.Vector3(STATION_POS[0] - 2.3, getTerrainHeight(STATION_POS[0] - 2.3, STATION_POS[1] + 1.85), STATION_POS[1] + 1.85),
        new THREE.Vector3(STATION_POS[0] + 2.3, getTerrainHeight(STATION_POS[0] + 2.3, STATION_POS[1] + 1.85), STATION_POS[1] + 1.85),
      ], 0.072, 0.0, { lantern: true, lanternColor: stInitHex, role: 'stationmaster' }),
      makeVillager(0x2c5c4a, 0x3b2619, [
        new THREE.Vector3(-15.5, 0.3, 6.9),
        new THREE.Vector3(-15.5, 0.3, -0.4),
        new THREE.Vector3(-15.5, 0.3, 6.9),
        new THREE.Vector3(-7.4, 0.3, 6.9),
      ], 0.046, 0.62, { scarfColor: 0xe9cfa0, parcel: true }),
      makeVillager(0xb07c36, 0x2d2219, [
        new THREE.Vector3(-2.5, getTerrainHeight(-2.5, -7.2), -7.2),
        new THREE.Vector3(-2.5, 0.3, -0.4),
        new THREE.Vector3(-2.5, 0.3, 6.9),
        new THREE.Vector3(-2.5, 0.3, -0.4),
      ], 0.044, 0.22, { lantern: true, lanternColor: 0xffe49c }),
      makeVillager(0x4b425c, 0x221b26, [
        new THREE.Vector3(14.8, getTerrainHeight(14.8, -6.5), -6.5),
        new THREE.Vector3(14.8, 0.3, -0.2),
        new THREE.Vector3(14.8, 0.3, 6.9),
        new THREE.Vector3(14.8, 0.3, -0.2),
      ], 0.049, 0.78, { lantern: true, lanternColor: 0xffd27a }),
    ];

    let stationLanternMat: THREE.MeshStandardMaterial | null = null;
    let constableLanternMat: THREE.MeshStandardMaterial | null = null;
    for (const v of villagers) {
      scene.add(v.group);
      if (v.role === 'stationmaster' && v.lanternMat) stationLanternMat = v.lanternMat;
      if (v.role === 'constable' && v.lanternMat) constableLanternMat = v.lanternMat;
    }

    liveHandlesRef.current = {
      flagGroup,
      flagMat,
      policeMats,
      policeGlow,
      stationWinMats,
      stationSignalMat,
      headlampMat,
      libWinMats,
      stationLanternMat,
      constableLanternMat,
    };

    // Streetlamps framing High Street and crossings
    const lampSpots: ReadonlyArray<[number, number, boolean]> = [
      [-12.0, 7.65, true],
      [-4.2, 7.65, true],
      [3.0, 7.65, true],
      [10.2, 7.65, true],
      [-18.2, 6.0, false],
      [17.6, 6.0, false],
      [-3.5, 0.0, false],
      [13.6, 0.0, false],
    ];
    for (const [lx, lz, lit] of lampSpots) {
      const lamp = makeStreetlamp(lit);
      lamp.position.set(lx, getTerrainHeight(lx, lz), lz);
      scene.add(lamp);
    }

    // Pine forest framing the spacious valley
    const treeCoords: ReadonlyArray<[number, number, number]> = [
      [-24.2, -13.5, 1.55], [-21.5, -9.2, 1.25], [-24.6, -5.2, 1.35],
      [-9.2, -13.2, 1.4], [-6.8, -10.8, 1.15], [7.2, -13.4, 1.45],
      [9.4, -10.8, 1.18], [22.2, -13.2, 1.5], [21.6, -8.8, 1.25],
      [25.2, -5.0, 1.3], [-21.2, 5.2, 1.28], [20.4, 5.6, 1.25],
      [-11.8, 2.2, 0.95], [9.6, 2.2, 0.98], [-25.5, 12.8, 1.15],
      [25.4, 13.0, 1.22], [-10.2, 14.8, 1.1], [10.4, 14.8, 1.15],
      [-6.8, -7.8, 1.05], [6.4, -8.2, 1.08],
    ];
    for (const [tx, tz, ts] of treeCoords) {
      const tree = makePine(ts);
      tree.position.set(tx, getTerrainHeight(tx, tz), tz);
      scene.add(tree);
    }

    for (const s of smokePuffs) scene.add(s.mesh);

    // Raycaster clicking & hover
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const hitStop = (clientX: number, clientY: number): VillageStop | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(scene.children, true);
      for (const hit of hits) {
        const stop = hit.object.userData.villageStop as VillageStop | undefined;
        if (stop) return stop;
      }
      return null;
    };

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };
    const onPointerMove = (e: PointerEvent) => {
      renderer.domElement.style.cursor = hitStop(e.clientX, e.clientY) ? 'pointer' : 'grab';
    };
    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
      const stop = hitStop(e.clientX, e.clientY);
      if (!stop) return;
      playHouseSound(stop.kind === 'civic'
        ? stop.id === 'library' ? 'page' : stop.id === 'callbox' ? 'dial' : stop.id === 'station' ? 'clack' : stop.id === 'postoffice' ? 'bell' : 'switch'
        : 'door');
      focusStopRef.current?.(stop);
      onSelectRef.current(stop);
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    controls.addEventListener('start', () => {
      desiredCam = null;
      desiredTarget = null;
    });

    resetRef.current = () => {
      const fitted = getFittedCamPos(Math.max(container.clientWidth, 300) / Math.max(container.clientHeight, 260));
      desiredCam = fitted;
      desiredTarget = DEFAULT_TARGET.clone();
      if (reducedMotion) {
        camera.position.copy(fitted);
        controls.target.copy(DEFAULT_TARGET);
        controls.update();
        renderOnce();
      }
    };
    focusStopRef.current = (stop: VillageStop) => {
      const goal = buildingTargets.get(stopKey(stop));
      if (!goal) return;
      desiredCam = goal.cam.clone();
      desiredTarget = goal.target.clone();
      if (reducedMotion) {
        camera.position.copy(goal.cam);
        controls.target.copy(goal.target);
        controls.update();
        renderOnce();
      }
    };

    const projVec = new THREE.Vector3();
    const updatePins = () => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      for (const pin of pins) {
        const el = pinRefs.current[pin.key];
        if (!el) continue;
        projVec.copy(pin.anchor).project(camera);
        const visible = projVec.z >= -1 && projVec.z <= 1;
        const px = (projVec.x * 0.5 + 0.5) * w;
        const py = (-projVec.y * 0.5 + 0.5) * h;
        el.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -100%)`;
        el.style.opacity = visible && px > -40 && px < w + 40 && py > -20 && py < h + 40 ? '1' : '0';
        el.style.pointerEvents = visible ? 'auto' : 'none';
      }
    };

    // Place train & villagers at a clean initial frame (running between homes & civic street when jobs are running, parked at Station when idle).
    let trainU = liveRef.current.jobsRunning > 0 ? (stationU + 0.84) % 1 : stationU;
    let trainSpeed = liveRef.current.jobsRunning > 0 ? 0.042 : 0;

    const placeTrain = (u: number) => {
      const safeU = ((u % 1) + 1) % 1;
      const tp = trackCurve.getPointAt(safeU);
      const tt = trackCurve.getTangentAt(safeU);
      train.position.set(tp.x, tp.y + 0.08, tp.z);
      train.rotation.y = Math.atan2(-tt.z, tt.x);
    };

    const placeVillager = (v: VillagerRig, t: number) => {
      const pts = v.waypoints;
      const n = pts.length;
      if (n < 2) return;
      const prog = ((t * v.speed + v.phase) % 1 + 1) % 1;
      const segFloat = prog * n;
      const i0 = Math.floor(segFloat) % n;
      const i1 = (i0 + 1) % n;
      const localT = segFloat - Math.floor(segFloat);
      const a = pts[i0];
      const b = pts[i1];
      const x = a.x + (b.x - a.x) * localT;
      const z = a.z + (b.z - a.z) * localT;
      const y = a.y + (b.y - a.y) * localT;
      v.group.position.set(x, y, z);
      if (Math.hypot(b.x - a.x, b.z - a.z) > 0.01) {
        v.group.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
      }
      const swing = Math.sin(t * v.strideFreq + v.phase * 10);
      v.leftLeg.rotation.x = swing * 0.42;
      v.rightLeg.rotation.x = -swing * 0.42;
      if (v.armPivot) v.armPivot.rotation.z = swing * 0.16;
    };

    let rafId = 0;
    let timerId = 0;
    const startMs = performance.now();
    let lastMs = startMs;
    let inView = true;
    let pageVisible = typeof document === 'undefined' ? true : !document.hidden;
    const minFrameGapMs = isSoftwareGl ? 250 : 0;

    const renderOnce = () => {
      renderer.render(scene, camera);
      updatePins();
    };

    const stopLoop = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (timerId) {
        window.clearTimeout(timerId);
        timerId = 0;
      }
    };

    const scheduleNext = () => {
      if (reducedMotion || !inView || !pageVisible || rafId || timerId) return;
      if (minFrameGapMs > 0) {
        timerId = window.setTimeout(() => {
          timerId = 0;
          if (!inView || !pageVisible) return;
          rafId = window.requestAnimationFrame(animate);
        }, minFrameGapMs);
      } else {
        rafId = window.requestAnimationFrame(animate);
      }
    };

    const animate = (nowMs: number) => {
      rafId = 0;
      if (!inView || !pageVisible) return;
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastMs) * 0.001));
      lastMs = nowMs;
      const t = Math.max(0, (nowMs - startMs) * 0.001);

      // Train runs around the central village loop when jobs are running, otherwise gently parks at the Station platform.
      const jobsActive = liveRef.current.jobsRunning > 0;
      if (jobsActive) {
        trainSpeed += (0.042 - trainSpeed) * Math.min(1, dt * 1.8);
        trainU = (trainU + dt * trainSpeed) % 1;
      } else {
        const deltaU = ((stationU - trainU + 1.5) % 1) - 0.5;
        if (Math.abs(deltaU) > 0.0025) {
          trainSpeed = Math.sign(deltaU) * Math.min(0.042, Math.max(0.008, Math.abs(deltaU) * 0.5));
          trainU = (trainU + trainSpeed * dt + 1) % 1;
        } else {
          trainSpeed = 0;
          trainU = stationU;
        }
      }
      placeTrain(trainU);

      const steamingHard = jobsActive || Math.abs(trainSpeed) > 0.005;
      for (const tp of trainPuffs) {
        const pp = (t * (steamingHard ? 0.78 : 0.25) + tp.phase) % 1;
        tp.mesh.position.set(0.95 - pp * (steamingHard ? 1.85 : 0.45), 1.68 + pp * (steamingHard ? 1.28 : 0.85), 0);
        tp.mesh.scale.setScalar((steamingHard ? 0.62 : 0.34) + pp * (steamingHard ? 1.15 : 0.55));
        (tp.mesh.material as THREE.MeshStandardMaterial).opacity = (1 - pp) * (steamingHard ? 0.56 : 0.26);
      }

      for (const v of villagers) placeVillager(v, t);

      for (const s of smokePuffs) {
        const p = (t * s.speed + s.phase) % 1;
        s.mesh.position.set(s.origin.x + p * s.driftX, s.origin.y + p * 2.4, s.origin.z);
        s.mesh.scale.setScalar(s.baseScale * (0.45 + p * 1.15));
        (s.mesh.material as THREE.MeshStandardMaterial).opacity = (1 - p) * 0.45;
      }

      for (const orb of signalOrbs) {
        const op = (((t * 0.28 + orb.phase) % 1) + 1) % 1;
        orb.orb.position.copy(orb.curve.getPointAt(op));
      }

      if (liveRef.current.auditCrit > 0) {
        const pulse = 1.6 + Math.sin(t * 4.5) * 1.1;
        for (const lan of policeLanterns) {
          (lan.material as THREE.MeshStandardMaterial).emissiveIntensity = pulse;
        }
      }

      if (desiredCam && desiredTarget) {
        camera.position.lerp(desiredCam, Math.min(1, dt * 4.2));
        controls.target.lerp(desiredTarget, Math.min(1, dt * 4.2));
        if (camera.position.distanceTo(desiredCam) < 0.08) {
          desiredCam = null;
          desiredTarget = null;
        }
      }

      controls.update();
      renderOnce();
      scheduleNext();
    };

    placeTrain(trainU);
    for (const v of villagers) placeVillager(v, 0);
    for (const s of smokePuffs) {
      s.mesh.position.set(s.origin.x + s.phase * 0.5, s.origin.y + s.phase * 1.6, s.origin.z);
      s.mesh.scale.setScalar(s.baseScale * 0.85);
    }
    for (const orb of signalOrbs) orb.orb.position.copy(orb.curve.getPointAt(orb.phase));

    renderOnce();
    if (!reducedMotion) {
      scheduleNext();
    } else {
      controls.addEventListener('change', renderOnce);
    }

    const onVisibility = () => {
      pageVisible = !document.hidden;
      if (!pageVisible) {
        stopLoop();
      } else if (inView && !reducedMotion) {
        lastMs = performance.now();
        scheduleNext();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const io = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver((entries) => {
          inView = entries.some((e) => e.isIntersecting);
          if (!inView) {
            stopLoop();
          } else if (pageVisible && !reducedMotion) {
            lastMs = performance.now();
            scheduleNext();
          }
        }, { threshold: 0.02 })
      : null;
    io?.observe(container);

    const ro = new ResizeObserver(() => {
      const nw = Math.max(container.clientWidth, 300);
      const nh = Math.max(container.clientHeight, 260);
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
      renderOnce();
    });
    ro.observe(container);

    return () => {
      stopLoop();
      io?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      ro.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
        const mat = (obj as THREE.Mesh).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
      grassTex.dispose();
      stoneTex.dispose();
      woodTex.dispose();
      shingleTex.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [topologyKey]);

  return (
    <div className="village-3d-shell" data-swipe-ignore="true">
      <div ref={hostRef} className="village-3d-stage" />
      <div className="village-3d-pins" role="group" aria-label="Village buildings">
        {pins.map((pin) => {
          const isSelected = activeKey === pin.key;
          return (
            <button
              key={pin.key}
              ref={(el) => {
                pinRefs.current[pin.key] = el;
              }}
              type="button"
              aria-pressed={isSelected}
              className={`village-3d-pin${isSelected ? ' village-3d-pin-active' : ''}`}
              onClick={() => triggerStop(pin.stop)}
            >
              <span className={`house-dymo ${pin.toneClass}`}>{pin.label}</span>
              <span className="map-pin-sub">{pin.sublabel}</span>
            </button>
          );
        })}
      </div>
      <div className="village-3d-hud">
        <span className="house-dymo house-dymo-dark">Porchlight Village · 3D</span>
        <div className="village-3d-hud-actions">
          {onToggle2D && (
            <button
              type="button"
              className="volume-tag"
              onClick={() => {
                playHouseSound('switch');
                onToggle2D();
              }}
            >
              2D Map
            </button>
          )}
          <button
            type="button"
            className="volume-tag"
            aria-label="Zoom out"
            title="Zoom out"
            onClick={() => {
              playHouseSound('switch');
              zoomRef.current?.(1.18);
            }}
          >
            <Minus className="w-3 h-3" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="volume-tag"
            aria-label="Zoom in"
            title="Zoom in"
            onClick={() => {
              playHouseSound('switch');
              zoomRef.current?.(0.84);
            }}
          >
            <Plus className="w-3 h-3" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="volume-tag"
            onClick={() => {
              playHouseSound('switch');
              resetRef.current?.();
            }}
            title="Reset camera view"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            Reset view
          </button>
        </div>
      </div>
      <p className="village-3d-hint">Drag to orbit · Ctrl/⌘ + scroll or +/− to zoom · Click a building to enter</p>
      <div className="village-3d-strip" role="group" aria-label="Village landmark directory">
        {pins.map((pin) => {
          const isSelected = activeKey === pin.key;
          return (
            <button
              key={pin.key}
              type="button"
              aria-pressed={isSelected}
              className={`village-3d-chip${isSelected ? ' village-3d-chip-active' : ''}`}
              onClick={() => triggerStop(pin.stop)}
            >
              <span className={`house-dymo ${pin.toneClass}`}>{pin.label}</span>
              <span className="map-pin-sub">{pin.sublabel}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
