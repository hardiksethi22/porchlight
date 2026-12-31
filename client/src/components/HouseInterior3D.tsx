import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { ArrowLeft, Minus, Plus, RotateCcw } from 'lucide-react';
import type {
  AppConfig,
  AppHealthStatus,
  ContainerInfo,
  HostTelemetry,
  ManagedJob,
  SanitizedServerConfig,
  TailscaleLivePeer,
} from '../../../shared/types';
import { playHouseSound } from '../utils/oldHouseAudio';

export type HouseRoomId = 'boiler' | 'parlor' | 'study' | 'attic';

export interface HouseInterior3DProps {
  server: SanitizedServerConfig;
  displayName: string;
  archetypeLabel: string;
  telemetry: HostTelemetry | undefined;
  containers: ContainerInfo[];
  apps: AppConfig[];
  appHealth: Record<string, AppHealthStatus>;
  jobs: ManagedJob[];
  peers: TailscaleLivePeer[];
  activeRoom: HouseRoomId | null;
  onSelectRoom: (room: HouseRoomId) => void;
  onBackToVillage: () => void;
  onUnavailable: () => void;
}

interface RoomPin {
  id: HouseRoomId;
  label: string;
  sublabel: string;
  toneClass: string;
  anchor: THREE.Vector3;
  cam: THREE.Vector3;
  target: THREE.Vector3;
}

// Elevated architectural 3/4 cutaway view looking straight into the full house floor plan.
const OVERVIEW_CAM = new THREE.Vector3(0, 17.5, 21.5);
const OVERVIEW_TARGET = new THREE.Vector3(0, 0.8, 0.2);

function getFittedCam(aspect: number): THREE.Vector3 {
  if (aspect >= 1.2) return OVERVIEW_CAM.clone();
  const s = Math.min(1.85, Math.max(1.0, 1.2 / Math.max(aspect, 0.45)));
  return new THREE.Vector3(0, 16.5 * s, 21.0 * s);
}

function makeWoodFloorTexture(baseHex: string, plankHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 128; y += 16) {
      ctx.fillStyle = y % 32 === 0 ? baseHex : plankHex;
      ctx.fillRect(0, y, 128, 14);
      ctx.fillStyle = '#20130b';
      ctx.fillRect(0, y + 14, 128, 2);
      const off = (y / 16) % 2 === 0 ? 32 : 84;
      ctx.fillRect(off, y, 2, 16);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

function makeTileFloorTexture(aHex: string, bHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx) {
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? aHex : bHex;
        ctx.fillRect(x * 32, y * 32, 32, 32);
        ctx.strokeStyle = '#25211e';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x * 32, y * 32, 32, 32);
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  return tex;
}

function makePlasterTexture(baseHex: string, stripeHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = stripeHex;
    for (let x = 0; x < 128; x += 16) ctx.fillRect(x, 0, 3, 128);
    // Warm timber wainscoting along the lower third
    ctx.fillStyle = '#533521';
    ctx.fillRect(0, 88, 128, 40);
    ctx.fillStyle = '#c89b62';
    ctx.fillRect(0, 86, 128, 3);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(2, 1);
  return tex;
}

function addWallSegment(
  parent: THREE.Group,
  x: number,
  z: number,
  length: number,
  height: number,
  thick: number,
  mat: THREE.Material,
  capMat: THREE.Material,
  horizontal: boolean,
  roomTag?: HouseRoomId,
): void {
  const geo = horizontal
    ? new THREE.BoxGeometry(length, height, thick)
    : new THREE.BoxGeometry(thick, height, length);
  const wall = new THREE.Mesh(geo, mat);
  wall.position.set(x, height / 2 + 0.14, z);
  wall.castShadow = true;
  wall.receiveShadow = true;

  // Clean architectural cut-top cap so the floor-plan walls read crisply like an architectural model.
  const capGeo = horizontal
    ? new THREE.BoxGeometry(length + 0.04, 0.12, thick + 0.04)
    : new THREE.BoxGeometry(thick + 0.04, 0.12, length + 0.04);
  const cap = new THREE.Mesh(capGeo, capMat);
  cap.position.set(x, height + 0.16, z);

  if (roomTag) {
    wall.userData.houseRoom = roomTag;
    cap.userData.houseRoom = roomTag;
  }
  parent.add(wall, cap);
}

function addDoorLintel(
  parent: THREE.Group,
  x: number,
  z: number,
  gap: number,
  wallHeight: number,
  thick: number,
  frameMat: THREE.Material,
  horizontal: boolean,
): void {
  const lintelH = 0.72;
  const geo = horizontal
    ? new THREE.BoxGeometry(gap + 0.24, lintelH, thick + 0.08)
    : new THREE.BoxGeometry(thick + 0.08, lintelH, gap + 0.24);
  const lintel = new THREE.Mesh(geo, frameMat);
  lintel.position.set(x, wallHeight - lintelH / 2 + 0.14, z);
  parent.add(lintel);

  for (const side of [-gap / 2, gap / 2]) {
    const jamb = new THREE.Mesh(
      new THREE.BoxGeometry(horizontal ? 0.16 : thick + 0.08, wallHeight, horizontal ? thick + 0.08 : 0.16),
      frameMat,
    );
    jamb.position.set(horizontal ? x + side : x, wallHeight / 2 + 0.14, horizontal ? z : z + side);
    parent.add(jamb);
  }
}

function addRecessedWindow(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  rotY: number,
): void {
  const g = new THREE.Group();
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x3f2718, roughness: 0.8 });
  const paneMat = new THREE.MeshStandardMaterial({ color: 0x99bdd6, emissive: 0x325a7a, emissiveIntensity: 0.72, roughness: 0.28 });
  const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.22, h + 0.22, 0.38), frameMat);
  const pane = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.4), paneMat);
  const mullionV = new THREE.Mesh(new THREE.BoxGeometry(0.06, h, 0.44), frameMat);
  const mullionH = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, 0.44), frameMat);
  g.add(frame, pane, mullionV, mullionH);
  g.position.set(x, y, z);
  g.rotation.y = rotY;
  parent.add(g);
}

function tagRoom(obj: THREE.Object3D, room: HouseRoomId): void {
  obj.userData.houseRoom = room;
  obj.traverse((ch) => {
    ch.userData.houseRoom = room;
  });
}

const ROOM_SOUNDS: Record<HouseRoomId, 'steam' | 'hearth' | 'page' | 'clack'> = {
  boiler: 'steam',
  parlor: 'hearth',
  study: 'page',
  attic: 'clack',
};

const SPINE_COLORS = [0xa65029, 0x2f6050, 0x733228, 0xc28a42, 0x38586b, 0x7e4833, 0x62502f];

export default function HouseInterior3D({
  server,
  displayName,
  archetypeLabel,
  telemetry,
  containers,
  apps,
  appHealth,
  jobs,
  peers,
  activeRoom,
  onSelectRoom,
  onBackToVillage,
  onUnavailable,
}: HouseInterior3DProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const pinRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onSelectRef = useRef(onSelectRoom);
  const onUnavailableRef = useRef(onUnavailable);
  const resetRef = useRef<(() => void) | null>(null);
  const zoomRef = useRef<((factor: number) => void) | null>(null);
  const focusRef = useRef<((room: HouseRoomId) => void) | null>(null);
  onSelectRef.current = onSelectRoom;
  onUnavailableRef.current = onUnavailable;

  const cpu = telemetry?.cpuPercent !== undefined && Number.isFinite(telemetry.cpuPercent) ? Math.max(0, Math.min(100, Math.round(telemetry.cpuPercent))) : null;
  const ram = telemetry?.memoryPercent !== undefined && Number.isFinite(telemetry.memoryPercent) ? Math.max(0, Math.min(100, Math.round(telemetry.memoryPercent))) : null;
  const disk = telemetry?.diskPercent !== undefined && Number.isFinite(telemetry.diskPercent) ? Math.max(0, Math.min(100, Math.round(telemetry.diskPercent))) : null;
  const tempC = telemetry?.temperatureC ?? null;
  const runningContainers = containers.filter((c) => c.state === 'running').length;
  const runningJobs = jobs.filter((j) => j.status === 'running').length;
  const failedJobs = jobs.filter((j) => j.status === 'failed').length;
  const onlinePeers = peers.filter((p) => p.online).length;

  const roomPins: RoomPin[] = [
    {
      id: 'boiler',
      label: 'Boiler & Pantry',
      sublabel: `${cpu === null ? '—' : `${cpu}%`} CPU · ${ram === null ? '—' : `${ram}%`} RAM`,
      toneClass: 'house-dymo-crimson',
      anchor: new THREE.Vector3(-4.9, 4.15, -3.4),
      cam: new THREE.Vector3(-5.0, 10.2, 8.2),
      target: new THREE.Vector3(-4.9, 1.0, -3.0),
    },
    {
      id: 'parlor',
      label: 'Parlor & Hearth',
      sublabel: `${runningContainers}/${containers.length} lit`,
      toneClass: 'house-dymo-amber',
      anchor: new THREE.Vector3(4.9, 4.15, -3.4),
      cam: new THREE.Vector3(5.0, 10.2, 8.2),
      target: new THREE.Vector3(4.9, 1.0, -3.0),
    },
    {
      id: 'study',
      label: 'Study & Library',
      sublabel: `${apps.length} volume${apps.length === 1 ? '' : 's'}`,
      toneClass: 'house-dymo-amber',
      anchor: new THREE.Vector3(-5.7, 3.65, 2.8),
      cam: new THREE.Vector3(-5.8, 9.8, 12.2),
      target: new THREE.Vector3(-5.7, 1.0, 2.8),
    },
    {
      id: 'attic',
      label: 'Dispatch Office',
      sublabel: runningJobs > 0 ? `${runningJobs} running` : failedJobs > 0 ? `${failedJobs} failed` : `${jobs.length} jobs · ${onlinePeers} wire`,
      toneClass: runningJobs > 0 ? 'house-dymo-amber' : failedJobs > 0 ? 'house-dymo-crimson' : 'house-dymo-olive',
      anchor: new THREE.Vector3(5.7, 3.65, 2.8),
      cam: new THREE.Vector3(5.8, 9.8, 12.2),
      target: new THREE.Vector3(5.7, 1.0, 2.8),
    },
  ];

  const triggerRoom = (room: HouseRoomId) => {
    playHouseSound(ROOM_SOUNDS[room]);
    focusRef.current?.(room);
    onSelectRoom(room);
  };

  const structKey = JSON.stringify({
    id: server.id,
    c: containers.slice(0, 12).map((x) => [x.id, x.state, x.health]),
    a: apps.slice(0, 18).map((x) => [x.id, appHealth[x.id]?.state ?? 'pending']),
    j: jobs.slice(0, 10).map((x) => [x.id, x.status]),
    p: peers.map((x) => [x.tailscaleIp, x.online]),
    cpu,
    ram,
    disk,
    temp: tempC === null ? null : Math.round(tempC),
  });

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'default' });
    } catch {
      onUnavailableRef.current();
      return;
    }

    let isSoftwareGl: boolean;
    try {
      const gl = renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const unmasked = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
      isSoftwareGl = /swiftshader|llvmpipe|software|mesa offscreen/i.test(unmasked);
    } catch {
      isSoftwareGl = false;
    }

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.24;
    renderer.domElement.className = 'village-3d-canvas';
    renderer.domElement.setAttribute('aria-hidden', 'true');
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      onUnavailableRef.current();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#121c29');
    scene.fog = new THREE.FogExp2('#14202e', 0.009);

    const width = Math.max(container.clientWidth, 300);
    const height = Math.max(container.clientHeight, 260);
    renderer.setSize(width, height);

    const camera = new THREE.PerspectiveCamera(38, width / height, 0.2, 130);
    camera.position.copy(getFittedCam(width / height));

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(OVERVIEW_TARGET);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enableZoom = false;
    controls.enablePan = false;
    controls.minDistance = 8.5;
    controls.maxDistance = 48;
    controls.minPolarAngle = 0.22;
    controls.maxPolarAngle = Math.PI / 2.25;
    controls.update();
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
      applyZoomFactor(e.deltaY > 0 ? 1.12 : 0.89);
    };
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

    // Lighting: warm architectural lighting rig + moon rim
    scene.add(new THREE.HemisphereLight(0xb2d4ec, 0x624328, 1.45));
    const keyLight = new THREE.DirectionalLight(0xffe8c4, 1.6);
    keyLight.position.set(12, 24, 18);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -14;
    keyLight.shadow.camera.right = 14;
    keyLight.shadow.camera.top = 12;
    keyLight.shadow.camera.bottom = -12;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const oakFloorTex = makeWoodFloorTexture('#7a4d2c', '#623c22');
    const darkFloorTex = makeWoodFloorTexture('#5c3921', '#482b18');
    const tileTex = makeTileFloorTexture('#68635b', '#4d4841');
    const hallTileTex = makeTileFloorTexture('#9e8868', '#563c27');
    const boilerWallTex = makePlasterTexture('#6f5e50', '#605044');
    const parlorWallTex = makePlasterTexture('#7f6048', '#8d6c51');
    const studyWallTex = makePlasterTexture('#566552', '#64755f');
    const atticWallTex = makePlasterTexture('#6c5c4e', '#7b6858');

    const trimMat = new THREE.MeshStandardMaterial({ color: 0x3a2417, roughness: 0.8 });
    const cutCapMat = new THREE.MeshStandardMaterial({ color: 0xd0a972, roughness: 0.6 });
    const outerBrickMat = new THREE.MeshStandardMaterial({ color: 0x614c40, roughness: 0.9 });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xe3b165, metalness: 0.74, roughness: 0.3 });
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x2e2622, metalness: 0.55, roughness: 0.48 });

    const house = new THREE.Group();

    // Base mahogany architectural floor-plan plinth (20 x 13)
    const plinth = new THREE.Mesh(
      new THREE.BoxGeometry(20.6, 0.95, 13.6),
      new THREE.MeshStandardMaterial({ color: 0x3a271a, roughness: 0.88 }),
    );
    plinth.position.y = -0.35;
    plinth.receiveShadow = true;
    const brassBorder = new THREE.Mesh(
      new THREE.BoxGeometry(20.8, 0.14, 13.8),
      new THREE.MeshStandardMaterial({ color: 0xb88648, metalness: 0.65, roughness: 0.38 }),
    );
    brassBorder.position.y = 0.08;
    house.add(plinth, brassBorder);

    // Distinct floor finishes for each room + central hallway!
    const floors: ReadonlyArray<[number, number, number, number, THREE.CanvasTexture]> = [
      [-4.9, -3.2, 9.6, 5.9, tileTex],        // Boiler & Pantry (stone tile)
      [4.9, -3.2, 9.6, 5.9, oakFloorTex],     // Parlor & Hearth (warm oak)
      [-5.9, 3.0, 7.6, 6.0, darkFloorTex],    // Study & Library (walnut planks)
      [0.0, 3.0, 4.2, 6.0, hallTileTex],      // Central Entry Foyer (diamond hall tile)
      [5.9, 3.0, 7.6, 6.0, oakFloorTex],      // Dispatch Office (warm oak)
    ];
    for (const [fx, fz, fw, fd, tex] of floors) {
      const f = new THREE.Mesh(new THREE.BoxGeometry(fw, 0.14, fd), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.82 }));
      f.position.set(fx, 0.15, fz);
      f.receiveShadow = true;
      house.add(f);
    }

    // Front stone porch stoop & threshold steps
    const porch = new THREE.Mesh(
      new THREE.BoxGeometry(4.4, 0.24, 1.35),
      new THREE.MeshStandardMaterial({ color: 0x8d8070, roughness: 0.9 }),
    );
    porch.position.set(0, 0.08, 6.72);
    porch.receiveShadow = true;
    house.add(porch);

    // PROPER ARCHITECTURAL PERIMETER WALLS (tall north wall + stepped side walls + low front cutaway wall!)
    const BACK_H = 3.5;
    const SIDE_H = 2.85;
    const FRONT_H = 1.15;
    const T = 0.34;

    // North exterior back wall (full height with recessed mullioned windows)
    addWallSegment(house, -4.9, -6.1, 10.0, BACK_H, T, new THREE.MeshStandardMaterial({ map: boilerWallTex, roughness: 0.9 }), cutCapMat, true, 'boiler');
    addWallSegment(house, 4.9, -6.1, 10.0, BACK_H, T, new THREE.MeshStandardMaterial({ map: parlorWallTex, roughness: 0.9 }), cutCapMat, true, 'parlor');
    addRecessedWindow(house, -5.2, 2.25, -6.1, 2.0, 1.45, 0);
    addRecessedWindow(house, 2.6, 2.25, -6.1, 2.0, 1.45, 0);
    addRecessedWindow(house, 7.0, 2.25, -6.1, 1.8, 1.45, 0);

    // West & East exterior masonry walls with mullioned windows
    addWallSegment(house, -9.75, -0.05, 12.35, SIDE_H, T, outerBrickMat, cutCapMat, false);
    addWallSegment(house, 9.75, -0.05, 12.35, SIDE_H, T, outerBrickMat, cutCapMat, false);
    addRecessedWindow(house, -9.75, 1.8, 3.0, 1.9, 1.35, Math.PI / 2);
    addRecessedWindow(house, 9.75, 1.8, 3.0, 1.9, 1.35, Math.PI / 2);

    // Low cutaway south front wall with central open front doorway & timber door leaf!
    addWallSegment(house, -5.9, 6.05, 7.9, FRONT_H, T, new THREE.MeshStandardMaterial({ map: studyWallTex, roughness: 0.88 }), cutCapMat, true, 'study');
    addWallSegment(house, 5.9, 6.05, 7.9, FRONT_H, T, new THREE.MeshStandardMaterial({ map: atticWallTex, roughness: 0.88 }), cutCapMat, true, 'attic');
    addDoorLintel(house, 0, 6.05, 2.2, 2.1, T, trimMat, true);
    const doorLeaf = new THREE.Mesh(
      new THREE.BoxGeometry(1.15, 1.95, 0.14),
      new THREE.MeshStandardMaterial({ color: 0x346455, roughness: 0.78 }),
    );
    doorLeaf.position.set(-1.35, 1.12, 6.5);
    doorLeaf.rotation.y = 0.65; // Open welcoming inward/outward ajar door!
    house.add(doorLeaf);

    // PROPER INTERIOR PARTITION WALLS WITH REAL OPEN FRAMED DOORWAYS BETWEEN EVERY ROOM!
    const partMat = new THREE.MeshStandardMaterial({ color: 0x8d7964, roughness: 0.9 });
    // Center wall between Boiler (NW) and Parlor (NE) with wide archway
    addWallSegment(house, 0, -4.75, 2.7, 2.9, 0.28, partMat, cutCapMat, false);
    addWallSegment(house, 0, -0.9, 1.2, 2.9, 0.28, partMat, cutCapMat, false);
    addDoorLintel(house, 0, -2.45, 2.0, 2.9, 0.28, trimMat, false);

    // East-West partition separating North wing from South wing with TWO doorways into Central Hall!
    addWallSegment(house, -5.95, -0.15, 7.45, 2.6, 0.28, partMat, cutCapMat, true);
    addWallSegment(house, 5.95, -0.15, 7.45, 2.6, 0.28, partMat, cutCapMat, true);
    addDoorLintel(house, -1.25, -0.15, 1.85, 2.6, 0.28, trimMat, true);
    addDoorLintel(house, 1.25, -0.15, 1.85, 2.6, 0.28, trimMat, true);

    // Hallway walls framing Study (SW) & Dispatch Office (SE) with open framed doorways
    addWallSegment(house, -2.15, 1.25, 2.4, 2.35, 0.26, partMat, cutCapMat, false);
    addWallSegment(house, -2.15, 5.05, 1.8, 2.35, 0.26, partMat, cutCapMat, false);
    addDoorLintel(house, -2.15, 3.3, 1.7, 2.35, 0.26, trimMat, false);

    addWallSegment(house, 2.15, 1.25, 2.4, 2.35, 0.26, partMat, cutCapMat, false);
    addWallSegment(house, 2.15, 5.05, 1.8, 2.35, 0.26, partMat, cutCapMat, false);
    addDoorLintel(house, 2.15, 3.3, 1.7, 2.35, 0.26, trimMat, false);

    // Central Foyer runner rug, coat rack & grandfather clock
    const foyerRug = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.04, 4.9), new THREE.MeshStandardMaterial({ color: 0x7c3026, roughness: 0.95 }));
    foyerRug.position.set(0, 0.24, 3.1);
    house.add(foyerRug);
    const hallLamp = new THREE.PointLight(0xffcb78, 8, 9, 1.6);
    hallLamp.position.set(0, 3.2, 2.6);
    house.add(hallLamp);

    // =====================================================
    // NW ROOM — BOILER & PANTRY (CPU, RAM, Disk, Temp, Mounts)
    // =====================================================
    const boiler = new THREE.Group();
    const boilerPt = new THREE.PointLight(0xffb45c, 12, 12, 1.6);
    boilerPt.position.set(-4.9, 3.0, -3.2);
    boiler.add(boilerPt);

    const furnace = new THREE.Mesh(new THREE.BoxGeometry(1.85, 2.15, 1.55), ironMat);
    furnace.position.set(-7.65, 1.28, -4.35);
    furnace.castShadow = true;
    const flue = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 1.6, 8), ironMat);
    flue.position.set(-7.65, 2.95, -4.35);
    const fireboxLvl = Math.max(0.08, (cpu ?? 0) / 100);
    const firebox = new THREE.Mesh(
      new THREE.BoxGeometry(1.12, 0.95 * fireboxLvl + 0.16, 0.12),
      new THREE.MeshStandardMaterial({
        color: fireboxLvl > 0.75 ? 0xf5622e : 0xf0a33b,
        emissive: fireboxLvl > 0.75 ? 0xe03d14 : 0xd97518,
        emissiveIntensity: 0.75 + fireboxLvl * 1.9,
      }),
    );
    firebox.position.set(-7.65, 0.75 + (0.95 * fireboxLvl) / 2, -3.54);
    boiler.add(furnace, flue, firebox);

    const icebox = new THREE.Mesh(new THREE.BoxGeometry(1.55, 2.4, 1.35), new THREE.MeshStandardMaterial({ color: 0xdccaa4, roughness: 0.45 }));
    icebox.position.set(-5.2, 1.4, -4.45);
    icebox.castShadow = true;
    const ramFill = Math.max(0.08, (ram ?? 0) / 100);
    const frostPane = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 1.38 * ramFill, 0.08),
      new THREE.MeshStandardMaterial({ color: 0x7ac3b8, emissive: 0x2f7d72, emissiveIntensity: 0.85 }),
    );
    frostPane.position.set(-5.2, 0.82 + (1.38 * ramFill) / 2, -3.74);
    const latch = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.36, 0.14), brassMat);
    latch.position.set(-4.6, 1.5, -3.72);
    boiler.add(icebox, frostPane, latch);

    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.92, 2.05, 14), new THREE.MeshStandardMaterial({ color: 0x86512e, roughness: 0.86 }));
    tank.position.set(-2.45, 1.24, -4.25);
    tank.castShadow = true;
    const tankGlass = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 1.72, 8), new THREE.MeshStandardMaterial({ color: 0x162224 }));
    tankGlass.position.set(-2.45, 1.24, -3.3);
    const diskFill = Math.max(0.08, (disk ?? 0) / 100);
    const waterCol = new THREE.Mesh(
      new THREE.CylinderGeometry(0.13, 0.13, 1.62 * diskFill, 8),
      new THREE.MeshStandardMaterial({ color: 0x6cb8b0, emissive: 0x2b6e67, emissiveIntensity: 0.78 }),
    );
    waterCol.position.set(-2.45, 0.45 + (1.62 * diskFill) / 2, -3.3);
    for (const hy of [0.62, 1.24, 1.86]) {
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.94, 0.038, 6, 18), ironMat);
      hoop.rotation.x = Math.PI / 2;
      hoop.position.set(-2.45, hy, -4.25);
      boiler.add(hoop);
    }
    boiler.add(tank, tankGlass, waterCol);

    // Wall mercury thermometer mounted cleanly on the boiler partition wall
    const thermo = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.85, 0.12), new THREE.MeshStandardMaterial({ color: 0xe8d6b2, roughness: 0.55 }));
    thermo.position.set(-0.95, 2.05, -5.82);
    const tFill = Math.max(0.08, Math.min(1, (tempC ?? 0) / 100));
    const mercury = new THREE.Mesh(
      new THREE.CylinderGeometry(0.065, 0.065, 1.28 * tFill, 6),
      new THREE.MeshStandardMaterial({ color: 0xd93e2b, emissive: 0xb02719, emissiveIntensity: 0.9 }),
    );
    mercury.position.set(-0.95, 1.38 + (1.28 * tFill) / 2, -5.72);
    const bulbRed = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), new THREE.MeshStandardMaterial({ color: 0xd93e2b, emissive: 0xb02719, emissiveIntensity: 0.9 }));
    bulbRed.position.set(-0.95, 1.32, -5.72);
    boiler.add(thermo, mercury, bulbRed);

    // Extra disk barrels for each mount
    (telemetry?.disks ?? []).slice(0, 4).forEach((d, idx) => {
      const barrel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.36, 0.38, 0.82, 10),
        new THREE.MeshStandardMaterial({ color: d.health === 'critical' ? 0x9b3324 : 0x6f4427, roughness: 0.85 }),
      );
      barrel.position.set(-7.6 + idx * 1.35, 0.62, -1.65);
      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.28, 0.28, 0.08, 10),
        new THREE.MeshStandardMaterial({ color: d.usedPercent > 85 ? 0xe05d44 : 0x6db5aa, emissive: d.usedPercent > 85 ? 0x8f2918 : 0x265c55, emissiveIntensity: 0.65 }),
      );
      cap.position.set(-7.6 + idx * 1.35, 1.05, -1.65);
      boiler.add(barrel, cap);
    });

    tagRoom(boiler, 'boiler');
    house.add(boiler);

    // =====================================================
    // NE ROOM — PARLOR & HEARTH (Containers as Glowing Lanterns)
    // =====================================================
    const parlor = new THREE.Group();
    const parlorPt = new THREE.PointLight(0xffc97a, 14, 13, 1.6);
    parlorPt.position.set(4.9, 3.0, -3.0);
    parlor.add(parlorPt);

    const hearthStone = new THREE.Mesh(new THREE.BoxGeometry(1.15, 2.25, 2.35), new THREE.MeshStandardMaterial({ color: 0x84766a, roughness: 0.9 }));
    hearthStone.position.set(8.98, 1.32, -3.1);
    const hearthHole = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.25, 1.45), new THREE.MeshStandardMaterial({ color: 0x160e0a }));
    hearthHole.position.set(8.62, 0.88, -3.1);
    const flameMesh = new THREE.Mesh(
      new THREE.ConeGeometry(0.42, 0.96, 6),
      new THREE.MeshStandardMaterial({ color: 0xffb342, emissive: 0xff6b14, emissiveIntensity: 2.35 }),
    );
    flameMesh.position.set(8.5, 0.86, -3.1);
    parlor.add(hearthStone, hearthHole, flameMesh);

    const rug = new THREE.Mesh(new THREE.BoxGeometry(6.0, 0.05, 3.6), new THREE.MeshStandardMaterial({ color: 0x7a2f26, roughness: 0.95 }));
    rug.position.set(4.65, 0.24, -2.5);
    parlor.add(rug);

    // Long oak lantern credenza holding ONE glowing 3D brass lantern per container!
    const credenza = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.88, 1.2), new THREE.MeshStandardMaterial({ color: 0x5c3720, roughness: 0.82 }));
    credenza.position.set(4.5, 0.65, -4.85);
    credenza.castShadow = true;
    parlor.add(credenza);

    containers.slice(0, 12).forEach((c, i) => {
      const col = i % 6;
      const row = Math.floor(i / 6);
      const isUp = c.state === 'running';
      const bad = c.health === 'unhealthy' || c.state === 'restarting';
      const hex = bad ? 0xf05c4c : isUp ? 0xffcb62 : 0x333233;
      const lx = 2.3 + col * 0.88;
      const lz = row === 0 ? -5.08 : -4.52;
      const jar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.19, 0.21, 0.46, 8),
        new THREE.MeshStandardMaterial({
          color: hex,
          emissive: bad || isUp ? hex : 0x000000,
          emissiveIntensity: bad ? 2.1 : isUp ? 1.65 : 0,
          roughness: 0.26,
        }),
      );
      jar.position.set(lx, 1.32, lz);
      const lid = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.18, 8), brassMat);
      lid.position.set(lx, 1.62, lz);
      parlor.add(jar, lid);
    });

    // Two cozy green velvet parlor armchairs facing the hearth
    const chairMat = new THREE.MeshStandardMaterial({ color: 0x2f5a4d, roughness: 0.88 });
    for (const cz of [-1.75, -3.55]) {
      const seat = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.56, 1.1), chairMat);
      seat.position.set(5.9, 0.52, cz);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.05, 1.1), chairMat);
      back.position.set(5.4, 0.98, cz);
      parlor.add(seat, back);
    }

    tagRoom(parlor, 'parlor');
    house.add(parlor);

    // =====================================================
    // SW ROOM — STUDY & LIBRARY (Apps as Bound 3D Volumes!)
    // =====================================================
    const study = new THREE.Group();
    const studyPt = new THREE.PointLight(0xffe09c, 12, 11, 1.6);
    studyPt.position.set(-5.9, 3.0, 2.8);
    study.add(studyPt);

    const caseBack = new THREE.Mesh(new THREE.BoxGeometry(5.6, 2.35, 0.2), trimMat);
    caseBack.position.set(-5.9, 1.4, 0.3);
    study.add(caseBack);
    for (const sx of [-8.62, -3.18]) {
      const sidePanel = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.35, 0.82), trimMat);
      sidePanel.position.set(sx, 1.4, 0.65);
      study.add(sidePanel);
    }
    for (const sy of [0.58, 1.32, 2.06]) {
      const shelf = new THREE.Mesh(new THREE.BoxGeometry(5.38, 0.1, 0.82), new THREE.MeshStandardMaterial({ color: 0x7a4a2a }));
      shelf.position.set(-5.9, sy, 0.65);
      study.add(shelf);
    }

    apps.slice(0, 18).forEach((app, i) => {
      const shelfIdx = Math.floor(i / 6);
      const posIdx = i % 6;
      const shelfY = 0.63 + shelfIdx * 0.74;
      const h = appHealth[app.id];
      const bad = h?.state === 'offline';
      const bookH = 0.48 + (i % 3) * 0.08;
      const bx = -7.85 + posIdx * 0.78;
      const book = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, bookH, 0.56),
        new THREE.MeshStandardMaterial({
          color: bad ? 0x3b3533 : SPINE_COLORS[i % SPINE_COLORS.length],
          roughness: 0.66,
        }),
      );
      book.position.set(bx, shelfY + bookH / 2, 0.68);
      if (bad) book.rotation.z = 0.18;
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.43, 0.06, 0.05), brassMat);
      band.position.set(bx, shelfY + bookH * 0.72, 0.97);
      study.add(book, band);
    });

    const desk = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.16, 1.55), new THREE.MeshStandardMaterial({ color: 0x744425 }));
    desk.position.set(-5.8, 1.05, 3.65);
    for (const [lx, lz] of [[-1.35, -0.58], [1.35, -0.58], [-1.35, 0.58], [1.35, 0.58]]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.92, 0.15), trimMat);
      leg.position.set(-5.8 + lx, 0.59, 3.65 + lz);
      study.add(leg);
    }
    const banker = new THREE.Mesh(
      new THREE.BoxGeometry(0.62, 0.24, 0.36),
      new THREE.MeshStandardMaterial({ color: 0x32916a, emissive: 0x1d6b4b, emissiveIntensity: 0.95 }),
    );
    banker.position.set(-4.85, 1.48, 3.5);
    const ledger = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.08, 0.65), new THREE.MeshStandardMaterial({ color: 0xf4e4c2, roughness: 0.9 }));
    ledger.position.set(-6.2, 1.18, 3.7);
    study.add(desk, banker, ledger);

    tagRoom(study, 'study');
    house.add(study);

    // =====================================================
    // SE ROOM — DISPATCH OFFICE (Jobs Board, Phone, Filing Cabinet)
    // =====================================================
    const attic = new THREE.Group();
    const atticPt = new THREE.PointLight(0xffd28a, 12, 11, 1.6);
    atticPt.position.set(5.9, 3.0, 2.8);
    attic.add(atticPt);

    const board = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.6, 0.18), ironMat);
    board.position.set(4.5, 1.75, 0.28);
    attic.add(board);
    jobs.slice(0, 6).forEach((j, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const hex = j.status === 'running' ? 0xf5be50 : j.status === 'failed' ? 0xeb5e4d : j.status === 'active' ? 0x5fb89c : 0x3b3532;
      const flap = new THREE.Mesh(
        new THREE.BoxGeometry(1.4, 0.36, 0.09),
        new THREE.MeshStandardMaterial({ color: hex, emissive: j.status === 'running' || j.status === 'failed' ? hex : 0x000000, emissiveIntensity: 0.95 }),
      );
      flap.position.set(3.7 + col * 1.6, 2.18 - row * 0.45, 0.4);
      attic.add(flap);
    });

    const cabinet = new THREE.Mesh(new THREE.BoxGeometry(1.85, 2.25, 1.35), new THREE.MeshStandardMaterial({ color: 0x704326, roughness: 0.82 }));
    cabinet.position.set(8.2, 1.34, 1.05);
    cabinet.castShadow = true;
    attic.add(cabinet);
    for (let d = 0; d < 4; d++) {
      const dz = d === 1 ? 1.88 : 1.72;
      const drawer = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.44, 0.1), new THREE.MeshStandardMaterial({ color: 0x855230 }));
      drawer.position.set(8.2, 0.56 + d * 0.52, dz);
      const pull = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.08, 0.1), brassMat);
      pull.position.set(8.2, 0.56 + d * 0.52, dz + 0.08);
      attic.add(drawer, pull);
    }

    const phoneTable = new THREE.Mesh(new THREE.BoxGeometry(1.75, 1.05, 1.2), new THREE.MeshStandardMaterial({ color: 0x5e371f }));
    phoneTable.position.set(4.8, 0.72, 3.65);
    const phoneBase = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.38, 0.56), ironMat);
    phoneBase.position.set(4.8, 1.42, 3.65);
    const handset = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.68, 4, 6), ironMat);
    handset.rotation.z = Math.PI / 2;
    handset.position.set(4.8, 1.68, 3.65);
    const phoneLed = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 8, 8),
      new THREE.MeshStandardMaterial({
        color: onlinePeers > 0 ? 0x6dd6a7 : 0xeb5e4d,
        emissive: onlinePeers > 0 ? 0x3ec28a : 0xd94534,
        emissiveIntensity: 1.9,
      }),
    );
    phoneLed.position.set(4.8, 1.5, 3.96);
    attic.add(phoneTable, phoneBase, handset, phoneLed);

    tagRoom(attic, 'attic');
    house.add(attic);

    scene.add(house);

    // Raycaster clicking on any 3D room
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const hitRoom = (clientX: number, clientY: number): HouseRoomId | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(house.children, true);
      for (const hit of hits) {
        const rid = hit.object.userData.houseRoom as HouseRoomId | undefined;
        if (rid) return rid;
      }
      return null;
    };

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };
    const onPointerMove = (e: PointerEvent) => {
      renderer.domElement.style.cursor = hitRoom(e.clientX, e.clientY) ? 'pointer' : 'grab';
    };
    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
      const rid = hitRoom(e.clientX, e.clientY);
      if (!rid) return;
      playHouseSound(ROOM_SOUNDS[rid]);
      focusRef.current?.(rid);
      onSelectRef.current(rid);
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    controls.addEventListener('start', () => {
      desiredCam = null;
      desiredTarget = null;
    });

    resetRef.current = () => {
      const fitted = getFittedCam(Math.max(container.clientWidth, 300) / Math.max(container.clientHeight, 260));
      desiredCam = fitted;
      desiredTarget = OVERVIEW_TARGET.clone();
      if (reducedMotion) {
        camera.position.copy(fitted);
        controls.target.copy(OVERVIEW_TARGET);
        controls.update();
        renderOnce();
      }
    };
    focusRef.current = (room: HouseRoomId) => {
      const p = roomPins.find((r) => r.id === room);
      if (!p) return;
      desiredCam = p.cam.clone();
      desiredTarget = p.target.clone();
      if (reducedMotion) {
        camera.position.copy(p.cam);
        controls.target.copy(p.target);
        controls.update();
        renderOnce();
      }
    };

    const projVec = new THREE.Vector3();
    const updatePins = () => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      for (const pin of roomPins) {
        const el = pinRefs.current[pin.id];
        if (!el) continue;
        projVec.copy(pin.anchor).project(camera);
        const visible = projVec.z >= -1 && projVec.z <= 1;
        const px = (projVec.x * 0.5 + 0.5) * w;
        const py = (-projVec.y * 0.5 + 0.5) * h;
        el.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -100%)`;
        el.style.opacity = visible ? '1' : '0';
        el.style.pointerEvents = visible ? 'auto' : 'none';
      }
    };

    let rafId = 0;
    const startMs = performance.now();
    let lastMs = startMs;
    let lastRenderMs = 0;
    let inView = true;
    let pageVisible = typeof document === 'undefined' ? true : !document.hidden;
    const minFrameGapMs = isSoftwareGl ? 250 : 0;

    const renderOnce = () => {
      renderer.render(scene, camera);
      updatePins();
    };

    const scheduleNext = () => {
      if (reducedMotion || !inView || !pageVisible) return;
      rafId = window.requestAnimationFrame(animate);
    };

    const animate = (nowMs: number) => {
      rafId = 0;
      if (!inView || !pageVisible) return;
      if (minFrameGapMs > 0 && nowMs - lastRenderMs < minFrameGapMs) {
        scheduleNext();
        return;
      }
      lastRenderMs = nowMs;
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastMs) * 0.001));
      lastMs = nowMs;
      const t = Math.max(0, (nowMs - startMs) * 0.001);

      flameMesh.scale.set(1 + Math.sin(t * 7.5) * 0.1, 0.92 + Math.sin(t * 11.2) * 0.14, 1);

      if (desiredCam && desiredTarget) {
        camera.position.lerp(desiredCam, Math.min(1, dt * 4.5));
        controls.target.lerp(desiredTarget, Math.min(1, dt * 4.5));
        if (camera.position.distanceTo(desiredCam) < 0.08) {
          desiredCam = null;
          desiredTarget = null;
        }
      }

      controls.update();
      renderOnce();
      scheduleNext();
    };

    renderOnce();
    if (!reducedMotion) scheduleNext();
    else controls.addEventListener('change', renderOnce);

    const onVisibility = () => {
      pageVisible = !document.hidden;
      if (!pageVisible && rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      } else if (pageVisible && inView && !reducedMotion && !rafId) {
        lastMs = performance.now();
        scheduleNext();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const io = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver((entries) => {
          inView = entries.some((e) => e.isIntersecting);
          if (!inView && rafId) {
            window.cancelAnimationFrame(rafId);
            rafId = 0;
          } else if (inView && pageVisible && !reducedMotion && !rafId) {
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
      window.cancelAnimationFrame(rafId);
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
      oakFloorTex.dispose();
      darkFloorTex.dispose();
      tileTex.dispose();
      hallTileTex.dispose();
      boilerWallTex.dispose();
      parlorWallTex.dispose();
      studyWallTex.dispose();
      atticWallTex.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [structKey]);

  return (
    <div className="village-3d-shell" data-swipe-ignore="true">
      <div ref={hostRef} className="village-3d-stage" />
      <div className="village-3d-pins" role="group" aria-label="House rooms">
        {roomPins.map((pin) => {
          const isSelected = activeRoom === pin.id;
          return (
            <button
              key={pin.id}
              ref={(el) => {
                pinRefs.current[pin.id] = el;
              }}
              type="button"
              aria-pressed={isSelected}
              className={`village-3d-pin${isSelected ? ' village-3d-pin-active' : ''}`}
              onClick={() => triggerRoom(pin.id)}
            >
              <span className={`house-dymo ${pin.toneClass}`}>{pin.label}</span>
              <span className="map-pin-sub">{pin.sublabel}</span>
            </button>
          );
        })}
      </div>
      <div className="village-3d-hud">
        <div className="village-3d-hud-actions">
          <button
            type="button"
            className="volume-tag"
            onClick={() => {
              playHouseSound('door');
              onBackToVillage();
            }}
          >
            <ArrowLeft className="w-3 h-3" aria-hidden="true" />
            Village map
          </button>
          <span className="house-dymo house-dymo-crimson">{displayName} · {archetypeLabel}</span>
        </div>
        <div className="village-3d-hud-actions">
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
            title="Reset camera view"
            onClick={() => {
              playHouseSound('switch');
              resetRef.current?.();
            }}
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            Reset view
          </button>
        </div>
      </div>
      <p className="village-3d-hint">Drag to orbit · Ctrl/⌘ + scroll or +/− to zoom · Click any room inside the house plan</p>
      <div className="village-3d-strip" role="group" aria-label="House rooms directory">
        {roomPins.map((pin) => {
          const isSelected = activeRoom === pin.id;
          return (
            <button
              key={pin.id}
              type="button"
              aria-pressed={isSelected}
              className={`village-3d-chip${isSelected ? ' village-3d-chip-active' : ''}`}
              onClick={() => triggerRoom(pin.id)}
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
