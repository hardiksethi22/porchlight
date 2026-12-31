import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { ArrowLeft, ExternalLink, FileText, Folder, Minus, Plus, RotateCcw, X } from 'lucide-react';
import type {
  AppConfig,
  AppHealthStatus,
  ContainerInfo,
  FileListResponse,
  HostTelemetry,
  ManagedJob,
  SanitizedServerConfig,
  TailscaleLivePeer,
} from '../../../shared/types';
import { usePrivacy } from '../utils/privacy';
import { playHouseSound } from '../utils/oldHouseAudio';
import { canCreateWebGLContext } from '../utils/webgl';
import { buildPinHeaders } from './PinPromptModal';

export type HouseRoomId = 'boiler' | 'parlor' | 'study' | 'attic';
export type HouseFocusTarget =
  | { kind: 'room'; room: HouseRoomId }
  | { kind: 'boiler-cpu' }
  | { kind: 'icebox-ram' }
  | { kind: 'tank-disk' }
  | { kind: 'thermometer' }
  | { kind: 'container'; id: string }
  | { kind: 'app'; id: string }
  | { kind: 'jobs' }
  | { kind: 'phone' }
  | { kind: 'files' };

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
  demoMode?: boolean;
  staticMode?: boolean;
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

const OVERVIEW_CAM = new THREE.Vector3(0, 17.5, 21.5);
const OVERVIEW_TARGET = new THREE.Vector3(0, 0.8, 0.2);

function getFittedCam(aspect: number): THREE.Vector3 {
  if (aspect >= 1.2) return OVERVIEW_CAM.clone();
  const s = Math.min(1.85, Math.max(1.0, 1.2 / Math.max(aspect, 0.45)));
  return new THREE.Vector3(0, 16.5 * s, 21.0 * s);
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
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

/** High-DPI procedural enamel/brass placard texture mounted directly on 3D furniture. */
function makePlaqueTexture(
  title: string,
  primary: string,
  secondary: string,
  accentHex: string,
  bgHex = '#19130f',
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 6;
    ctx.strokeRect(5, 5, 246, 118);
    ctx.fillStyle = accentHex;
    ctx.font = 'bold 20px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText(title.toUpperCase().slice(0, 18), 128, 33);
    ctx.fillStyle = '#faecd0';
    ctx.font = 'bold 42px monospace';
    ctx.fillText(primary.slice(0, 12), 128, 82);
    ctx.fillStyle = '#dcc7a0';
    ctx.font = 'bold 18px monospace';
    ctx.fillText(secondary.slice(0, 20), 128, 111);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Crisp 3D split-flap railway departure board painted directly onto the Dispatch Office wall. */
function makeBoardTexture(jobs: ManagedJob[], redact: (s: string) => string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#14100c';
    ctx.fillRect(0, 0, 512, 256);
    ctx.strokeStyle = '#c48f48';
    ctx.lineWidth = 8;
    ctx.strokeRect(6, 6, 500, 244);
    ctx.fillStyle = '#e8b96a';
    ctx.font = 'bold 22px Georgia, serif';
    ctx.textAlign = 'left';
    ctx.fillText('DEPARTURES · JOBS', 22, 36);
    const rows = jobs.slice(0, 5);
    if (rows.length === 0) {
      ctx.fillStyle = '#cbb898';
      ctx.font = 'italic 22px Georgia, serif';
      ctx.fillText('No scheduled trains at this node', 22, 130);
    } else {
      rows.forEach((j, idx) => {
        const y = 52 + idx * 38;
        ctx.fillStyle = '#241c16';
        ctx.fillRect(18, y, 476, 32);
        const col = j.status === 'running' ? '#f5c258' : j.status === 'failed' ? '#f06454' : j.status === 'active' ? '#66c9a8' : '#9c8f80';
        ctx.fillStyle = col;
        ctx.fillRect(408, y + 4, 80, 24);
        ctx.fillStyle = '#15100c';
        ctx.font = 'bold 16px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(j.status.slice(0, 6).toUpperCase(), 448, y + 21);
        ctx.fillStyle = '#f8ebd0';
        ctx.font = 'bold 18px monospace';
        ctx.textAlign = 'left';
        ctx.fillText(redact(j.name).slice(0, 26), 28, y + 22);
      });
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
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
  const wall = new THREE.Mesh(
    horizontal ? new THREE.BoxGeometry(length, height, thick) : new THREE.BoxGeometry(thick, height, length),
    mat,
  );
  wall.position.set(x, height / 2 + 0.14, z);
  wall.castShadow = true;
  wall.receiveShadow = true;
  const cap = new THREE.Mesh(
    horizontal ? new THREE.BoxGeometry(length + 0.04, 0.12, thick + 0.04) : new THREE.BoxGeometry(thick + 0.04, 0.12, length + 0.04),
    capMat,
  );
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
  const lintel = new THREE.Mesh(
    horizontal ? new THREE.BoxGeometry(gap + 0.24, lintelH, thick + 0.08) : new THREE.BoxGeometry(thick + 0.08, lintelH, gap + 0.24),
    frameMat,
  );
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

function addRecessedWindow(parent: THREE.Group, x: number, y: number, z: number, w: number, h: number, rotY: number): void {
  const g = new THREE.Group();
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x3f2718, roughness: 0.8 });
  const paneMat = new THREE.MeshStandardMaterial({ color: 0x99bdd6, emissive: 0x325a7a, emissiveIntensity: 0.72, roughness: 0.28 });
  g.add(
    new THREE.Mesh(new THREE.BoxGeometry(w + 0.22, h + 0.22, 0.38), frameMat),
    new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.4), paneMat),
    new THREE.Mesh(new THREE.BoxGeometry(0.06, h, 0.44), frameMat),
    new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, 0.44), frameMat),
  );
  g.position.set(x, y, z);
  g.rotation.y = rotY;
  parent.add(g);
}

function tagInteractive(obj: THREE.Object3D, room: HouseRoomId, focus: HouseFocusTarget): void {
  obj.userData.houseRoom = room;
  obj.userData.houseFocus = focus;
  obj.traverse((ch) => {
    ch.userData.houseRoom = room;
    ch.userData.houseFocus = focus;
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
  demoMode = false,
  staticMode = false,
  activeRoom,
  onSelectRoom,
  onBackToVillage,
  onUnavailable,
}: HouseInterior3DProps) {
  const privacy = usePrivacy();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const pinRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onSelectRef = useRef(onSelectRoom);
  const onUnavailableRef = useRef(onUnavailable);
  const resetRef = useRef<(() => void) | null>(null);
  const zoomRef = useRef<((factor: number) => void) | null>(null);
  const focusRef = useRef<((room: HouseRoomId) => void) | null>(null);
  onSelectRef.current = onSelectRoom;
  onUnavailableRef.current = onUnavailable;

  const [selected, setSelected] = useState<HouseFocusTarget | null>(null);
  const [roomFilter, setRoomFilter] = useState<'all' | 'lit' | 'dark'>('all');
  const [filePath, setFilePath] = useState('/');
  const [fileListing, setFileListing] = useState<FileListResponse | null>(null);
  const [fileNote, setFileNote] = useState<string | null>(null);
  const [fileLoading, setFileLoading] = useState(false);

  useEffect(() => {
    setSelected(null);
    setFilePath('/');
    setFileListing(null);
    setFileNote(null);
    setRoomFilter('all');
  }, [server.id]);

  // Load files live right inside the in-map Filing Cabinet drawer when opened.
  useEffect(() => {
    if (selected?.kind !== 'files') return;
    let cancelled = false;
    setFileLoading(true);
    setFileNote(null);
    if (staticMode) {
      void import('../utils/staticDemo').then(({ buildStaticDemoFiles }) => {
        if (cancelled) return;
        setFileListing(buildStaticDemoFiles(server.id, filePath));
        setFileLoading(false);
      });
      return () => {
        cancelled = true;
      };
    }
    const params = new URLSearchParams({ serverId: server.id, path: filePath, ...(demoMode ? { demo: '1' } : {}) });
    void fetch(`/api/files/list?${params.toString()}`, { headers: buildPinHeaders() })
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 401) {
          setFileListing(null);
          setFileNote('Drawer locked behind your Terminal PIN.');
        } else if (!res.ok) {
          setFileListing(null);
          setFileNote('Unable to pull this drawer right now.');
        } else {
          setFileListing((await res.json()) as FileListResponse);
        }
        setFileLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setFileListing(null);
        setFileNote('Unable to pull this drawer right now.');
        setFileLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selected, server.id, filePath, demoMode, staticMode]);

  const cpu = telemetry?.cpuPercent !== undefined && Number.isFinite(telemetry.cpuPercent) ? Math.max(0, Math.min(100, Math.round(telemetry.cpuPercent))) : null;
  const ram = telemetry?.memoryPercent !== undefined && Number.isFinite(telemetry.memoryPercent) ? Math.max(0, Math.min(100, Math.round(telemetry.memoryPercent))) : null;
  const disk = telemetry?.diskPercent !== undefined && Number.isFinite(telemetry.diskPercent) ? Math.max(0, Math.min(100, Math.round(telemetry.diskPercent))) : null;
  const tempC = telemetry?.temperatureC ?? null;
  const runningContainers = containers.filter((c) => c.state === 'running').length;
  const runningJobs = jobs.filter((j) => j.status === 'running').length;
  const failedJobs = jobs.filter((j) => j.status === 'failed').length;
  const onlinePeers = peers.filter((p) => p.online).length;
  const openAppsCount = apps.filter((a) => {
    const st = appHealth[a.id]?.state;
    return st === 'healthy' || st === 'basic' || st === 'degraded' || appHealth[a.id]?.reachable;
  }).length;

  const roomPins = useMemo<RoomPin[]>(() => [
    {
      id: 'boiler',
      label: 'Boiler & Pantry',
      sublabel: `${cpu === null ? '—' : `${cpu}%`} CPU · ${ram === null ? '—' : `${ram}%`} RAM · ${tempC === null ? '—' : `${tempC.toFixed(0)}°C`}`,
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
      sublabel: `${openAppsCount}/${apps.length} open`,
      toneClass: 'house-dymo-amber',
      anchor: new THREE.Vector3(-5.9, 1.85, 6.05),
      cam: new THREE.Vector3(-5.8, 9.8, 12.2),
      target: new THREE.Vector3(-5.7, 1.0, 2.8),
    },
    {
      id: 'attic',
      label: 'Dispatch Office',
      sublabel: runningJobs > 0 ? `${runningJobs} running` : failedJobs > 0 ? `${failedJobs} failed` : `${jobs.length} jobs · ${onlinePeers} wire`,
      toneClass: runningJobs > 0 ? 'house-dymo-amber' : failedJobs > 0 ? 'house-dymo-crimson' : 'house-dymo-olive',
      anchor: new THREE.Vector3(5.9, 1.85, 6.05),
      cam: new THREE.Vector3(5.8, 9.8, 12.2),
      target: new THREE.Vector3(5.7, 1.0, 2.8),
    },
  ], [cpu, ram, tempC, runningContainers, containers.length, openAppsCount, apps.length, runningJobs, failedJobs, jobs.length, onlinePeers]);

  const triggerRoom = (room: HouseRoomId) => {
    playHouseSound(ROOM_SOUNDS[room]);
    focusRef.current?.(room);
    onSelectRoom(room);
    setSelected({ kind: 'room', room });
  };

  const structKey = JSON.stringify({
    id: server.id,
    c: containers.slice(0, 12).map((x) => [x.id, x.state, x.health]),
    a: apps.slice(0, 18).map((x) => [x.id, appHealth[x.id]?.state ?? 'pending']),
    j: jobs.slice(0, 6).map((x) => [x.id, x.status, x.name]),
    p: peers.map((x) => [x.tailscaleIp, x.online, Boolean(x.curAddr)]),
    cpu,
    ram,
    disk,
    temp: tempC === null ? null : Math.round(tempC),
    memU: telemetry?.memoryUsedGb === undefined ? null : Math.round(telemetry.memoryUsedGb),
    diskU: telemetry?.diskUsedGb === undefined ? null : Math.round(telemetry.diskUsedGb),
    priv: privacy.enabled,
  });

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

    const dynamicTex: THREE.CanvasTexture[] = [];
    const trackTex = (t: THREE.CanvasTexture) => {
      dynamicTex.push(t);
      return t;
    };

    const oakFloorTex = trackTex(makeWoodFloorTexture('#7a4d2c', '#623c22'));
    const darkFloorTex = trackTex(makeWoodFloorTexture('#5c3921', '#482b18'));
    const tileTex = trackTex(makeTileFloorTexture('#68635b', '#4d4841'));
    const hallTileTex = trackTex(makeTileFloorTexture('#9e8868', '#563c27'));
    const boilerWallTex = trackTex(makePlasterTexture('#6f5e50', '#605044'));
    const parlorWallTex = trackTex(makePlasterTexture('#7f6048', '#8d6c51'));
    const studyWallTex = trackTex(makePlasterTexture('#566552', '#64755f'));
    const atticWallTex = trackTex(makePlasterTexture('#6c5c4e', '#7b6858'));

    const trimMat = new THREE.MeshStandardMaterial({ color: 0x3a2417, roughness: 0.8 });
    const cutCapMat = new THREE.MeshStandardMaterial({ color: 0xd0a972, roughness: 0.6 });
    const outerBrickMat = new THREE.MeshStandardMaterial({ color: 0x614c40, roughness: 0.9 });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xe3b165, metalness: 0.74, roughness: 0.3 });
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x2e2622, metalness: 0.55, roughness: 0.48 });

    const house = new THREE.Group();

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

    const floors: ReadonlyArray<[number, number, number, number, THREE.CanvasTexture]> = [
      [-4.9, -3.2, 9.6, 5.9, tileTex],
      [4.9, -3.2, 9.6, 5.9, oakFloorTex],
      [-5.9, 3.0, 7.6, 6.0, darkFloorTex],
      [0.0, 3.0, 4.2, 6.0, hallTileTex],
      [5.9, 3.0, 7.6, 6.0, oakFloorTex],
    ];
    for (const [fx, fz, fw, fd, tex] of floors) {
      const f = new THREE.Mesh(new THREE.BoxGeometry(fw, 0.14, fd), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.82 }));
      f.position.set(fx, 0.15, fz);
      f.receiveShadow = true;
      house.add(f);
    }

    const porch = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.24, 1.35), new THREE.MeshStandardMaterial({ color: 0x8d8070, roughness: 0.9 }));
    porch.position.set(0, 0.08, 6.72);
    house.add(porch);

    // Walls with real thickness, wainscoting, door lintels, and recessed windows
    const T = 0.34;
    addWallSegment(house, -4.9, -6.1, 10.0, 3.5, T, new THREE.MeshStandardMaterial({ map: boilerWallTex, roughness: 0.9 }), cutCapMat, true, 'boiler');
    addWallSegment(house, 4.9, -6.1, 10.0, 3.5, T, new THREE.MeshStandardMaterial({ map: parlorWallTex, roughness: 0.9 }), cutCapMat, true, 'parlor');
    addRecessedWindow(house, -5.2, 2.25, -6.1, 2.0, 1.45, 0);
    addRecessedWindow(house, 2.6, 2.25, -6.1, 2.0, 1.45, 0);
    addRecessedWindow(house, 7.0, 2.25, -6.1, 1.8, 1.45, 0);

    addWallSegment(house, -9.75, -0.05, 12.35, 2.85, T, outerBrickMat, cutCapMat, false);
    addWallSegment(house, 9.75, -0.05, 12.35, 2.85, T, outerBrickMat, cutCapMat, false);
    addRecessedWindow(house, -9.75, 1.8, 3.0, 1.9, 1.35, Math.PI / 2);
    addRecessedWindow(house, 9.75, 1.8, 3.0, 1.9, 1.35, Math.PI / 2);

    addWallSegment(house, -5.9, 6.05, 7.9, 1.15, T, new THREE.MeshStandardMaterial({ map: studyWallTex, roughness: 0.88 }), cutCapMat, true, 'study');
    addWallSegment(house, 5.9, 6.05, 7.9, 1.15, T, new THREE.MeshStandardMaterial({ map: atticWallTex, roughness: 0.88 }), cutCapMat, true, 'attic');
    addDoorLintel(house, 0, 6.05, 2.2, 2.1, T, trimMat, true);
    const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.95, 0.14), new THREE.MeshStandardMaterial({ color: 0x346455, roughness: 0.78 }));
    doorLeaf.position.set(-1.35, 1.12, 6.5);
    doorLeaf.rotation.y = 0.65;
    house.add(doorLeaf);

    const partMat = new THREE.MeshStandardMaterial({ color: 0x8d7964, roughness: 0.9 });
    addWallSegment(house, 0, -4.75, 2.7, 2.9, 0.28, partMat, cutCapMat, false);
    addWallSegment(house, 0, -0.9, 1.2, 2.9, 0.28, partMat, cutCapMat, false);
    addDoorLintel(house, 0, -2.45, 2.0, 2.9, 0.28, trimMat, false);

    addWallSegment(house, -5.95, -0.15, 7.45, 2.6, 0.28, partMat, cutCapMat, true);
    addWallSegment(house, 5.95, -0.15, 7.45, 2.6, 0.28, partMat, cutCapMat, true);
    addDoorLintel(house, -1.25, -0.15, 1.85, 2.6, 0.28, trimMat, true);
    addDoorLintel(house, 1.25, -0.15, 1.85, 2.6, 0.28, trimMat, true);

    addWallSegment(house, -2.15, 1.25, 2.4, 2.35, 0.26, partMat, cutCapMat, false);
    addWallSegment(house, -2.15, 5.05, 1.8, 2.35, 0.26, partMat, cutCapMat, false);
    addDoorLintel(house, -2.15, 3.3, 1.7, 2.35, 0.26, trimMat, false);

    addWallSegment(house, 2.15, 1.25, 2.4, 2.35, 0.26, partMat, cutCapMat, false);
    addWallSegment(house, 2.15, 5.05, 1.8, 2.35, 0.26, partMat, cutCapMat, false);
    addDoorLintel(house, 2.15, 3.3, 1.7, 2.35, 0.26, trimMat, false);

    const foyerRug = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.04, 4.9), new THREE.MeshStandardMaterial({ color: 0x7c3026, roughness: 0.95 }));
    foyerRug.position.set(0, 0.24, 3.1);
    house.add(foyerRug);
    const hallLamp = new THREE.PointLight(0xffcb78, 8, 9, 1.6);
    hallLamp.position.set(0, 3.2, 2.6);
    house.add(hallLamp);

    // =====================================================
    // NW — BOILER & PANTRY (Live stats printed directly ON every 3D appliance!)
    // =====================================================
    const boiler = new THREE.Group();
    const boilerPt = new THREE.PointLight(0xffb45c, 12, 12, 1.6);
    boilerPt.position.set(-4.9, 3.0, -3.2);
    boiler.add(boilerPt);

    const cpuGroup = new THREE.Group();
    const furnace = new THREE.Mesh(new THREE.BoxGeometry(1.9, 2.15, 1.55), ironMat);
    furnace.position.set(-7.65, 1.28, -4.35);
    const flue = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 1.55, 8), ironMat);
    flue.position.set(-7.65, 2.9, -4.35);
    const fireboxLvl = Math.max(0.08, (cpu ?? 0) / 100);
    const firebox = new THREE.Mesh(
      new THREE.BoxGeometry(1.12, 0.72 * fireboxLvl + 0.14, 0.12),
      new THREE.MeshStandardMaterial({
        color: fireboxLvl > 0.75 ? 0xf5622e : 0xf0a33b,
        emissive: fireboxLvl > 0.75 ? 0xe03d14 : 0xd97518,
        emissiveIntensity: 0.75 + fireboxLvl * 1.9,
      }),
    );
    firebox.position.set(-7.65, 0.65 + (0.72 * fireboxLvl) / 2, -3.54);
    const cpuPlateTex = trackTex(makePlaqueTexture(
      'CPU Boiler',
      cpu === null ? '—' : `${cpu}%`,
      `${server.specs?.cores ?? '?'}c · load ${telemetry?.loadAvg?.[0]?.toFixed(2) ?? '—'}`,
      '#e8a852',
    ));
    const cpuPlate = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 0.88), new THREE.MeshBasicMaterial({ map: cpuPlateTex }));
    cpuPlate.position.set(-7.65, 1.88, -3.55);
    cpuGroup.add(furnace, flue, firebox, cpuPlate);
    tagInteractive(cpuGroup, 'boiler', { kind: 'boiler-cpu' });
    boiler.add(cpuGroup);

    const ramGroup = new THREE.Group();
    const icebox = new THREE.Mesh(new THREE.BoxGeometry(1.65, 2.4, 1.35), new THREE.MeshStandardMaterial({ color: 0xdccaa4, roughness: 0.45 }));
    icebox.position.set(-5.1, 1.4, -4.45);
    const ramFill = Math.max(0.08, (ram ?? 0) / 100);
    const frostPane = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 0.9 * ramFill, 0.08),
      new THREE.MeshStandardMaterial({ color: 0x7ac3b8, emissive: 0x2f7d72, emissiveIntensity: 0.85 }),
    );
    frostPane.position.set(-5.1, 0.68 + (0.9 * ramFill) / 2, -3.74);
    const ramPlateTex = trackTex(makePlaqueTexture(
      'RAM Icebox',
      ram === null ? '—' : `${ram}%`,
      telemetry?.memoryUsedGb !== undefined && telemetry?.memoryTotalGb !== undefined
        ? `${telemetry.memoryUsedGb.toFixed(1)}/${Math.round(telemetry.memoryTotalGb)} GB`
        : 'awaiting data',
      '#74c2b5',
    ));
    const ramPlate = new THREE.Mesh(new THREE.PlaneGeometry(1.55, 0.78), new THREE.MeshBasicMaterial({ map: ramPlateTex }));
    ramPlate.position.set(-5.1, 2.02, -3.75);
    ramGroup.add(icebox, frostPane, ramPlate);
    tagInteractive(ramGroup, 'boiler', { kind: 'icebox-ram' });
    boiler.add(ramGroup);

    const diskGroup = new THREE.Group();
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.92, 2.05, 14), new THREE.MeshStandardMaterial({ color: 0x86512e, roughness: 0.86 }));
    tank.position.set(-2.45, 1.24, -4.25);
    for (const hy of [0.62, 1.24, 1.86]) {
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.94, 0.038, 6, 18), ironMat);
      hoop.rotation.x = Math.PI / 2;
      hoop.position.set(-2.45, hy, -4.25);
      diskGroup.add(hoop);
    }
    const diskPlateTex = trackTex(makePlaqueTexture(
      'Disk Tank',
      disk === null ? '—' : `${disk}%`,
      telemetry?.diskUsedGb !== undefined && telemetry?.diskTotalGb !== undefined
        ? `${Math.round(telemetry.diskUsedGb)}/${Math.round(telemetry.diskTotalGb)} GB`
        : 'no reading',
      '#6db8ae',
    ));
    const diskPlate = new THREE.Mesh(new THREE.PlaneGeometry(1.58, 0.79), new THREE.MeshBasicMaterial({ map: diskPlateTex }));
    diskPlate.position.set(-2.45, 1.48, -3.28);
    diskGroup.add(tank, diskPlate);
    // Individual mounted disk barrels right on the stone floor!
    (telemetry?.disks ?? []).slice(0, 4).forEach((d, idx) => {
      const barrel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.38, 0.4, 0.82, 10),
        new THREE.MeshStandardMaterial({ color: d.health === 'critical' ? 0x9b3324 : 0x6f4427, roughness: 0.85 }),
      );
      barrel.position.set(-7.6 + idx * 1.45, 0.62, -1.65);
      const bTex = trackTex(makePlaqueTexture(
        d.mountpoint.length > 8 ? d.mountpoint.slice(-8) : d.mountpoint,
        `${Math.round(d.usedPercent)}%`,
        `${Math.round(d.usedGb)}/${Math.round(d.totalGb)}G`,
        d.usedPercent > 85 ? '#f06858' : '#74c2b5',
      ));
      const bSign = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.46), new THREE.MeshBasicMaterial({ map: bTex }));
      bSign.position.set(-7.6 + idx * 1.45, 1.25, -1.65);
      bSign.rotation.x = -0.35;
      diskGroup.add(barrel, bSign);
    });
    tagInteractive(diskGroup, 'boiler', { kind: 'tank-disk' });
    boiler.add(diskGroup);

    const tempGroup = new THREE.Group();
    const thermo = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.85, 0.12), new THREE.MeshStandardMaterial({ color: 0xe8d6b2, roughness: 0.55 }));
    thermo.position.set(-0.95, 2.05, -5.82);
    const tFill = Math.max(0.08, Math.min(1, (tempC ?? 0) / 100));
    const mercury = new THREE.Mesh(
      new THREE.CylinderGeometry(0.065, 0.065, 1.28 * tFill, 6),
      new THREE.MeshStandardMaterial({ color: 0xd93e2b, emissive: 0xb02719, emissiveIntensity: 0.9 }),
    );
    mercury.position.set(-0.95, 1.38 + (1.28 * tFill) / 2, -5.72);
    const tempTex = trackTex(makePlaqueTexture('Thermal', tempC === null ? '—' : `${tempC.toFixed(1)}°C`, 'sensor', '#eb6452'));
    const tempSign = new THREE.Mesh(new THREE.PlaneGeometry(1.18, 0.58), new THREE.MeshBasicMaterial({ map: tempTex }));
    tempSign.position.set(-0.95, 3.25, -5.65);
    tempGroup.add(thermo, mercury, tempSign);
    tagInteractive(tempGroup, 'boiler', { kind: 'thermometer' });
    boiler.add(tempGroup);

    house.add(boiler);

    // =====================================================
    // NE — PARLOR & HEARTH (Each clickable lantern = 1 real container!)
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
    tagInteractive(rug, 'parlor', { kind: 'room', room: 'parlor' });
    parlor.add(rug);

    const credenza = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.88, 1.3), new THREE.MeshStandardMaterial({ color: 0x5c3720, roughness: 0.82 }));
    credenza.position.set(4.5, 0.65, -4.85);
    tagInteractive(credenza, 'parlor', { kind: 'room', room: 'parlor' });
    parlor.add(credenza);

    const parlorSignTex = trackTex(makePlaqueTexture('Containers', `${runningContainers}/${containers.length}`, 'click a lantern', '#e8b96a'));
    const parlorSign = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 1.05), new THREE.MeshBasicMaterial({ map: parlorSignTex }));
    parlorSign.position.set(4.5, 1.98, -5.6);
    tagInteractive(parlorSign, 'parlor', { kind: 'room', room: 'parlor' });
    parlor.add(parlorSign);

    containers.slice(0, 12).forEach((c, i) => {
      const col = i % 6;
      const row = Math.floor(i / 6);
      const isUp = c.state === 'running';
      const bad = c.health === 'unhealthy' || c.state === 'restarting';
      const hex = bad ? 0xf05c4c : isUp ? 0xffcb62 : 0x333233;
      const lx = 2.2 + col * 0.9;
      const lz = row === 0 ? -5.08 : -4.46;
      const lg = new THREE.Group();
      const jar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.21, 0.23, 0.48, 8),
        new THREE.MeshStandardMaterial({ color: hex, emissive: bad || isUp ? hex : 0x000000, emissiveIntensity: bad ? 2.1 : isUp ? 1.65 : 0, roughness: 0.26 }),
      );
      jar.position.set(lx, 1.34, lz);
      const lid = new THREE.Mesh(new THREE.ConeGeometry(0.27, 0.18, 8), brassMat);
      lid.position.set(lx, 1.65, lz);
      lg.add(jar, lid);
      tagInteractive(lg, 'parlor', { kind: 'container', id: c.id });
      parlor.add(lg);
    });

    const chairMat = new THREE.MeshStandardMaterial({ color: 0x2f5a4d, roughness: 0.88 });
    for (const cz of [-1.75, -3.55]) {
      const seat = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.56, 1.1), chairMat);
      seat.position.set(5.9, 0.52, cz);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.05, 1.1), chairMat);
      back.position.set(5.4, 0.98, cz);
      parlor.add(seat, back);
    }

    house.add(parlor);

    // =====================================================
    // SW — STUDY & LIBRARY (Each clickable 3D book = 1 real app!)
    // =====================================================
    const study = new THREE.Group();
    const studyPt = new THREE.PointLight(0xffe09c, 12, 11, 1.6);
    studyPt.position.set(-5.9, 3.0, 2.8);
    study.add(studyPt);

    const caseBack = new THREE.Mesh(new THREE.BoxGeometry(5.6, 2.35, 0.2), trimMat);
    caseBack.position.set(-5.9, 1.4, 0.3);
    tagInteractive(caseBack, 'study', { kind: 'room', room: 'study' });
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
    const appsSignTex = trackTex(makePlaqueTexture('Node Apps', `${openAppsCount}/${apps.length}`, 'click a book', '#e8b96a'));
    const appsSign = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.95), new THREE.MeshBasicMaterial({ map: appsSignTex }));
    appsSign.position.set(-5.9, 2.8, 0.35);
    tagInteractive(appsSign, 'study', { kind: 'room', room: 'study' });
    study.add(appsSign);

    apps.slice(0, 18).forEach((app, i) => {
      const shelfIdx = Math.floor(i / 6);
      const posIdx = i % 6;
      const shelfY = 0.63 + shelfIdx * 0.74;
      const h = appHealth[app.id];
      const bad = h?.state === 'offline';
      const bookH = 0.48 + (i % 3) * 0.08;
      const bx = -7.85 + posIdx * 0.78;
      const bg = new THREE.Group();
      const book = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, bookH, 0.56),
        new THREE.MeshStandardMaterial({ color: bad ? 0x3b3533 : SPINE_COLORS[i % SPINE_COLORS.length], roughness: 0.66 }),
      );
      book.position.set(bx, shelfY + bookH / 2, 0.68);
      if (bad) book.rotation.z = 0.18;
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.43, 0.06, 0.05), brassMat);
      band.position.set(bx, shelfY + bookH * 0.72, 0.97);
      bg.add(book, band);
      tagInteractive(bg, 'study', { kind: 'app', id: app.id });
      study.add(bg);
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
    tagInteractive(desk, 'study', { kind: 'room', room: 'study' });
    study.add(desk, banker, ledger);

    house.add(study);

    // =====================================================
    // SE — DISPATCH OFFICE (Readable live 3D Departure Board, Phone, Filing Cabinet)
    // =====================================================
    const attic = new THREE.Group();
    const atticPt = new THREE.PointLight(0xffd28a, 12, 11, 1.6);
    atticPt.position.set(5.9, 3.0, 2.8);
    attic.add(atticPt);

    const boardGroup = new THREE.Group();
    const boardTex = trackTex(makeBoardTexture(jobs, (s) => privacy.redactText(s)));
    const board = new THREE.Mesh(new THREE.BoxGeometry(4.0, 2.0, 0.18), ironMat);
    board.position.set(4.65, 1.9, 0.28);
    const boardFace = new THREE.Mesh(new THREE.PlaneGeometry(3.84, 1.92), new THREE.MeshBasicMaterial({ map: boardTex }));
    boardFace.position.set(4.65, 1.9, 0.39);
    boardGroup.add(board, boardFace);
    tagInteractive(boardGroup, 'attic', { kind: 'jobs' });
    attic.add(boardGroup);

    const cabGroup = new THREE.Group();
    const cabinet = new THREE.Mesh(new THREE.BoxGeometry(1.9, 2.25, 1.35), new THREE.MeshStandardMaterial({ color: 0x704326, roughness: 0.82 }));
    cabinet.position.set(8.2, 1.34, 1.05);
    cabGroup.add(cabinet);
    for (let d = 0; d < 4; d++) {
      const dz = d === 1 ? 1.88 : 1.72;
      const drawer = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.44, 0.1), new THREE.MeshStandardMaterial({ color: 0x855230 }));
      drawer.position.set(8.2, 0.56 + d * 0.52, dz);
      const pull = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.08, 0.1), brassMat);
      pull.position.set(8.2, 0.56 + d * 0.52, dz + 0.08);
      cabGroup.add(drawer, pull);
    }
    const cabTex = trackTex(makePlaqueTexture('Files', 'OPEN', 'click drawer', '#e3b165'));
    const cabSign = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.75), new THREE.MeshBasicMaterial({ map: cabTex }));
    cabSign.position.set(8.2, 2.86, 1.05);
    cabGroup.add(cabSign);
    tagInteractive(cabGroup, 'attic', { kind: 'files' });
    attic.add(cabGroup);

    const phoneGroup = new THREE.Group();
    const phoneTable = new THREE.Mesh(new THREE.BoxGeometry(1.95, 1.05, 1.3), new THREE.MeshStandardMaterial({ color: 0x5e371f }));
    phoneTable.position.set(4.8, 0.72, 3.65);
    const phoneBase = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.38, 0.56), ironMat);
    phoneBase.position.set(4.8, 1.42, 3.65);
    const handset = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.68, 4, 6), ironMat);
    handset.rotation.z = Math.PI / 2;
    handset.position.set(4.8, 1.68, 3.65);
    const phoneLed = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 8, 8),
      new THREE.MeshStandardMaterial({ color: onlinePeers > 0 ? 0x6dd6a7 : 0xeb5e4d, emissive: onlinePeers > 0 ? 0x3ec28a : 0xd94534, emissiveIntensity: 1.9 }),
    );
    phoneLed.position.set(4.8, 1.5, 3.96);
    const phoneTex = trackTex(makePlaqueTexture(
      'Tailmesh',
      onlinePeers > 0 ? 'LIVE' : 'DARK',
      privacy.redactIp(server.tailscaleIp),
      onlinePeers > 0 ? '#68cca8' : '#f06454',
    ));
    const phoneSign = new THREE.Mesh(new THREE.PlaneGeometry(1.65, 0.82), new THREE.MeshBasicMaterial({ map: phoneTex }));
    phoneSign.position.set(4.8, 1.28, 4.35);
    phoneSign.rotation.x = -0.35;
    phoneGroup.add(phoneTable, phoneBase, handset, phoneLed, phoneSign);
    tagInteractive(phoneGroup, 'attic', { kind: 'phone' });
    attic.add(phoneGroup);

    house.add(attic);
    scene.add(house);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const hitTarget = (clientX: number, clientY: number): { room: HouseRoomId; focus: HouseFocusTarget } | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(house.children, true);
      for (const hit of hits) {
        const focus = hit.object.userData.houseFocus as HouseFocusTarget | undefined;
        const room = hit.object.userData.houseRoom as HouseRoomId | undefined;
        if (focus && room) return { room, focus };
        if (room) return { room, focus: { kind: 'room', room } };
      }
      return null;
    };

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };
    const onPointerMove = (e: PointerEvent) => {
      renderer.domElement.style.cursor = hitTarget(e.clientX, e.clientY) ? 'pointer' : 'grab';
    };
    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
      const hit = hitTarget(e.clientX, e.clientY);
      if (!hit) return;
      const sound = hit.focus.kind === 'files' ? 'drawer' : hit.focus.kind === 'phone' ? 'dial' : ROOM_SOUNDS[hit.room];
      playHouseSound(sound);
      focusRef.current?.(hit.room);
      onSelectRef.current(hit.room);
      setSelected(hit.focus);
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
    let timerId = 0;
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
      dynamicTex.forEach((t) => t.dispose());
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [structKey]);

  // Render contextual in-map inspector drawer right inside the 3D viewport!
  const renderInspector = () => {
    if (!selected) return null;

    let title = 'Room Inspector';
    let badgeClass = 'house-dymo-dark';
    let body: React.ReactNode = null;

    if (selected.kind === 'boiler-cpu' || selected.kind === 'icebox-ram' || selected.kind === 'tank-disk' || selected.kind === 'thermometer' || (selected.kind === 'room' && selected.room === 'boiler')) {
      title = 'Boiler & Pantry';
      badgeClass = 'house-dymo-crimson';
      body = (
        <div className="space-y-2.5 text-xs">
          <div className="grid grid-cols-2 gap-1.5 font-mono">
            <div className="house-stat-tile"><span>CPU Boiler</span><strong>{cpu === null ? '—' : `${cpu}%`}</strong></div>
            <div className="house-stat-tile"><span>RAM Icebox</span><strong>{ram === null ? '—' : `${ram}%`}</strong></div>
            <div className="house-stat-tile"><span>Disk Tank</span><strong>{disk === null ? '—' : `${disk}%`}</strong></div>
            <div className="house-stat-tile"><span>Thermal</span><strong>{tempC === null ? '—' : `${tempC.toFixed(1)}°C`}</strong></div>
          </div>
          <div className="flex flex-wrap gap-1">
            {server.os && <span className="house-dymo house-dymo-dark">{privacy.redactText(server.os)}</span>}
            {server.specs?.cores && <span className="house-dymo house-dymo-dark">{server.specs.cores} cores</span>}
            {telemetry?.uptime && <span className="house-dymo house-dymo-olive">{privacy.redactText(telemetry.uptime)}</span>}
            {telemetry?.loadAvg?.[0] !== undefined && <span className="house-dymo house-dymo-dark">Load {telemetry.loadAvg[0].toFixed(2)}</span>}
            {telemetry?.batteryPercent !== undefined && <span className="house-dymo house-dymo-amber">Battery {Math.round(telemetry.batteryPercent)}%</span>}
          </div>
          {telemetry?.disks && telemetry.disks.length > 0 && (
            <div className="space-y-1">
              <div className="text-[11px] font-bold opacity-80">Mounted Barrels</div>
              {telemetry.disks.map((d) => (
                <div key={d.mountpoint} className="house-stat-row">
                  <span className="font-mono truncate">{privacy.redactText(d.mountpoint)}</span>
                  <span className="font-mono shrink-0">{Math.round(d.usedGb)}/{Math.round(d.totalGb)}G ({Math.round(d.usedPercent)}%)</span>
                </div>
              ))}
            </div>
          )}
        </div>
      );
    } else if (selected.kind === 'container' || (selected.kind === 'room' && selected.room === 'parlor')) {
      title = 'Parlor Lanterns (Containers)';
      badgeClass = 'house-dymo-amber';
      const focusedId = selected.kind === 'container' ? selected.id : null;
      const list = containers.filter((c) => (roomFilter === 'lit' ? c.state === 'running' : roomFilter === 'dark' ? c.state !== 'running' : true));
      body = (
        <div className="space-y-2 text-xs">
          <div className="house-inline-filters" role="group" aria-label="Filter parlor lanterns">
            {(['all', 'lit', 'dark'] as const).map((f) => (
              <button key={f} type="button" aria-pressed={roomFilter === f} className={`house-filter-key${roomFilter === f ? ' house-filter-key-active' : ''}`} onClick={() => setRoomFilter(f)}>
                {f === 'all' ? 'All' : f === 'lit' ? 'Lit' : 'Dark'}
              </button>
            ))}
          </div>
          {list.length === 0 ? (
            <p className="opacity-75 italic">No matching container lanterns.</p>
          ) : (
            <div className="space-y-1">
              {list.map((c) => {
                const isLit = c.state === 'running';
                const bad = c.health === 'unhealthy' || c.state === 'restarting';
                return (
                  <div key={c.id} className={`house-plaque${focusedId === c.id ? ' house-plaque-focused' : ''}`}>
                    <span aria-hidden="true" className={`house-lantern-dot${bad ? ' house-lantern-dot-bad' : isLit ? ' house-lantern-dot-lit' : ''}`} />
                    <div className="house-plaque-body">
                      <div className="house-plaque-title">{privacy.redactText(c.name)}</div>
                      <div className="house-plaque-sub">{privacy.redactText(c.image)}</div>
                    </div>
                    <span className={`house-dymo ${bad ? 'house-dymo-crimson' : isLit ? 'house-dymo-olive' : 'house-dymo-dark'}`}>{c.state}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
    } else if (selected.kind === 'app' || (selected.kind === 'room' && selected.room === 'study')) {
      title = 'Study Bookshelf (Apps)';
      badgeClass = 'house-dymo-amber';
      const focusedId = selected.kind === 'app' ? selected.id : null;
      body = apps.length === 0 ? (
        <p className="text-xs italic opacity-75">No apps cataloged inside this house.</p>
      ) : (
        <div className="space-y-1.5 text-xs">
          {apps.map((app) => {
            const h = appHealth[app.id];
            const st = h?.state ?? (h?.reachable ? 'healthy' : 'pending');
            const tone = st === 'healthy' || st === 'basic' ? 'house-dymo-olive' : st === 'degraded' ? 'house-dymo-amber' : st === 'offline' ? 'house-dymo-crimson' : 'house-dymo-dark';
            return (
              <div key={app.id} className={`house-plaque${focusedId === app.id ? ' house-plaque-focused' : ''}`}>
                <div className="house-plaque-body">
                  <div className="house-plaque-title">{privacy.redactText(app.name)}</div>
                  <div className="house-plaque-sub">{privacy.redactText(app.description || safeHost(app.url))}</div>
                </div>
                <span className={`house-dymo ${tone}`}>{st === 'healthy' || st === 'basic' ? 'Open' : st}</span>
                <a href={app.url} target="_blank" rel="noreferrer" className="house-volume-link" onClick={() => playHouseSound('page')}>
                  Visit <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              </div>
            );
          })}
        </div>
      );
    } else if (selected.kind === 'jobs' || (selected.kind === 'room' && selected.room === 'attic')) {
      title = 'Dispatch Office';
      badgeClass = 'house-dymo-olive';
      body = (
        <div className="space-y-2 text-xs">
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className="house-filter-key" onClick={() => { playHouseSound('dial'); setSelected({ kind: 'phone' }); }}>Tailmesh line</button>
            <button type="button" className="house-filter-key" onClick={() => { playHouseSound('drawer'); setSelected({ kind: 'files' }); }}>Open filing cabinet</button>
          </div>
          {jobs.length === 0 ? (
            <p className="italic opacity-75">No scheduled jobs at this node.</p>
          ) : (
            <div className="space-y-1.5">
              {jobs.map((j) => (
                <div key={j.id} className="house-flap-row">
                  <div className="house-flap-head">
                    <span className="house-flap-name">{privacy.redactText(j.name)}</span>
                    <span className={`house-dymo ${j.status === 'running' ? 'house-dymo-amber' : j.status === 'failed' ? 'house-dymo-crimson' : j.status === 'active' ? 'house-dymo-olive' : 'house-dymo-dark'}`}>{j.status}</span>
                  </div>
                  <div className="house-flap-meta font-mono">{privacy.redactText(j.schedule)}{j.nextRunRelative ? ` · Next ${j.nextRunRelative}` : ''}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      );
    } else if (selected.kind === 'phone') {
      title = 'Tailmesh Wire';
      badgeClass = 'house-dymo-olive';
      body = (
        <div className="space-y-2 text-xs">
          <div className="flex gap-1.5">
            <button type="button" className="house-filter-key" onClick={() => setSelected({ kind: 'jobs' })}>Jobs board</button>
            <button type="button" className="house-filter-key" onClick={() => setSelected({ kind: 'files' })}>Filing cabinet</button>
          </div>
          {peers.length === 0 ? (
            <p className="italic opacity-75">No matching Tailscale peer found for {privacy.redactIp(server.tailscaleIp)}.</p>
          ) : (
            peers.map((p) => (
              <div key={p.tailscaleIp || p.hostName} className="house-plaque">
                <div className="house-plaque-body">
                  <div className="house-plaque-title">{privacy.redactHostName(p.tailscaleIp, p.hostName)}</div>
                  <div className="house-plaque-sub">{privacy.redactIp(p.tailscaleIp)} · {p.online ? (p.curAddr ? 'direct copper' : p.relay ? `relay ${p.relay}` : 'connected') : 'offline'}</div>
                </div>
                <span className={`house-dymo ${p.online ? 'house-dymo-olive' : 'house-dymo-crimson'}`}>{p.online ? 'Live' : 'Dark'}</span>
              </div>
            ))
          )}
        </div>
      );
    } else if (selected.kind === 'files') {
      title = 'Filing Cabinet';
      badgeClass = 'house-dymo-dark';
      body = (
        <div className="space-y-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" className="house-filter-key" onClick={() => setSelected({ kind: 'jobs' })}>Jobs board</button>
            <button type="button" disabled={!fileListing?.parentPath} className="house-filter-key" onClick={() => { if (fileListing?.parentPath) { playHouseSound('drawer'); setFilePath(fileListing.parentPath); } }}>
              ← Up
            </button>
            <span className="font-mono text-[11px] opacity-80 truncate">{privacy.redactText(fileListing?.path ?? filePath)}</span>
          </div>
          {fileLoading ? (
            <p className="italic opacity-75">Pulling open the oak drawer…</p>
          ) : fileNote ? (
            <p className="house-sticky house-sticky-inline">{fileNote}</p>
          ) : !fileListing || fileListing.entries.length === 0 ? (
            <p className="italic opacity-75">Empty folder.</p>
          ) : (
            <div className="space-y-1">
              {fileListing.entries.slice(0, 20).map((entry) => {
                const isDir = entry.kind === 'dir' || entry.isDir;
                return isDir ? (
                  <button key={entry.path} type="button" className="house-drawer-item house-drawer-dir w-full" onClick={() => { playHouseSound('drawer'); setFilePath(entry.path); }}>
                    <Folder className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{privacy.redactText(entry.name)}</span>
                  </button>
                ) : (
                  <div key={entry.path} className="house-drawer-item house-drawer-file">
                    <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate flex-1">{privacy.redactText(entry.name)}</span>
                    <span className="font-mono text-[11px] opacity-75">{formatFileSize(entry.size)}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    return (
      <aside className="house-map-drawer" role="region" aria-label={title} tabIndex={0}>
        <div className="house-map-drawer-head">
          <span className={`house-dymo ${badgeClass}`}>{title}</span>
          <button type="button" className="house-map-drawer-close" aria-label="Close room inspector" onClick={() => { playHouseSound('switch'); setSelected(null); }}>
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
        <div className="house-map-drawer-body">{body}</div>
      </aside>
    );
  };

  return (
    <div className="village-3d-shell" data-swipe-ignore="true">
      <div className="village-3d-stage">
        <div ref={hostRef} className="w-full h-full" />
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
        {renderInspector()}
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
          <button type="button" className="volume-tag" aria-label="Zoom out" title="Zoom out" onClick={() => { playHouseSound('switch'); zoomRef.current?.(1.18); }}>
            <Minus className="w-3 h-3" aria-hidden="true" />
          </button>
          <button type="button" className="volume-tag" aria-label="Zoom in" title="Zoom in" onClick={() => { playHouseSound('switch'); zoomRef.current?.(0.84); }}>
            <Plus className="w-3 h-3" aria-hidden="true" />
          </button>
          <button type="button" className="volume-tag" title="Reset camera view" onClick={() => { playHouseSound('switch'); setSelected(null); resetRef.current?.(); }}>
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            Reset view
          </button>
        </div>
      </div>
      <p className="village-3d-hint">Drag to orbit · Ctrl/⌘ + scroll or +/− to zoom · Click any furnace, icebox, tank, lantern, book, board, phone, or cabinet</p>
      <div className="village-3d-strip" role="group" aria-label="House rooms directory">
        {roomPins.map((pin) => {
          const isSelected = activeRoom === pin.id;
          return (
            <button key={pin.id} type="button" aria-pressed={isSelected} className={`village-3d-chip${isSelected ? ' village-3d-chip-active' : ''}`} onClick={() => triggerRoom(pin.id)}>
              <span className={`house-dymo ${pin.toneClass}`}>{pin.label}</span>
              <span className="map-pin-sub">{pin.sublabel}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
