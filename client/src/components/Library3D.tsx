import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { ArrowLeft, Minus, Plus, RotateCcw } from 'lucide-react';
import type { AppCategory, AppConfig, AppHealthStatus } from '../../../shared/types';
import { playHouseSound } from '../utils/oldHouseAudio';
import { canCreateWebGLContext } from '../utils/webgl';

export interface Library3DProps {
  apps: AppConfig[];
  appHealth: Record<string, AppHealthStatus>;
  activeShelf: AppCategory | 'all';
  onSelectShelf: (shelf: AppCategory | 'all') => void;
  onBackToVillage: () => void;
  onUnavailable: () => void;
}

const SHELF_LABELS: Record<AppCategory, string> = {
  media: 'Media Wing',
  photos: 'Photo Archive',
  observability: 'Observatory',
  productivity: 'Study & Ledger',
  network: 'Telegraph Atlas',
};

const SHELF_ORDER: AppCategory[] = ['media', 'photos', 'observability', 'productivity', 'network'];
const SPINE_COLORS = [0x9e4b28, 0x2e5e4e, 0x6f3026, 0xc2893e, 0x36576a, 0x7c4731, 0x5f4e2c];

const OVERVIEW_CAM = new THREE.Vector3(0, 13.8, 26.5);
const OVERVIEW_TARGET = new THREE.Vector3(0, 1.5, -0.4);

function getFittedCam(aspect: number): THREE.Vector3 {
  if (aspect >= 1.2) return OVERVIEW_CAM.clone();
  const s = Math.min(1.85, Math.max(1.0, 1.28 / Math.max(aspect, 0.45)));
  return new THREE.Vector3(0, 13.2 * s, 25.5 * s);
}

function makeFloorTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#6c4327';
    ctx.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 128; y += 16) {
      ctx.fillStyle = y % 32 === 0 ? '#794b2d' : '#5e3920';
      ctx.fillRect(0, y, 128, 14);
      ctx.fillStyle = '#24140b';
      ctx.fillRect(0, y + 14, 128, 2);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 3);
  return tex;
}

export default function Library3D({
  apps,
  appHealth,
  activeShelf,
  onSelectShelf,
  onBackToVillage,
  onUnavailable,
}: Library3DProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const pinRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onSelectRef = useRef(onSelectShelf);
  const onUnavailableRef = useRef(onUnavailable);
  const resetRef = useRef<(() => void) | null>(null);
  const zoomRef = useRef<((factor: number) => void) | null>(null);
  const focusRef = useRef<((cat: AppCategory) => void) | null>(null);
  onSelectRef.current = onSelectShelf;
  onUnavailableRef.current = onUnavailable;

  const shelves = useMemo(() => {
    const groups = SHELF_ORDER.map((cat) => ({
      cat,
      label: SHELF_LABELS[cat],
      apps: apps.filter((a) => a.category === cat),
    })).filter((g) => g.apps.length > 0);
    return groups.length > 0
      ? groups
      : [{ cat: 'productivity' as AppCategory, label: SHELF_LABELS.productivity, apps: [] as AppConfig[] }];
  }, [apps]);

  const shelfCoords = useMemo(() => {
    const positions: Record<string, { x: number; z: number; ry: number }> = {};
    const count = shelves.length;
    const xSpacing = 5.65;
    shelves.forEach((s, i) => {
      const x = (i - (count - 1) / 2) * xSpacing;
      // Gentle amphitheater arc so every bookshelf & pin stands clearly visible with zero overlap.
      const z = -3.4 + Math.pow(Math.abs(x) / 11, 1.6) * 2.2;
      const ry = -x * 0.032;
      positions[s.cat] = { x, z, ry };
    });
    return positions;
  }, [shelves]);

  const triggerShelf = (cat: AppCategory) => {
    playHouseSound('page');
    focusRef.current?.(cat);
    onSelectShelf(cat);
  };

  const structKey = JSON.stringify(
    shelves.map((s) => [s.cat, s.apps.map((a) => [a.id, appHealth[a.id]?.state ?? 'pending'])]),
  );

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
    renderer.toneMappingExposure = 1.25;
    renderer.domElement.className = 'village-3d-canvas';
    renderer.domElement.setAttribute('aria-hidden', 'true');
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      onUnavailableRef.current();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#131922');
    scene.fog = new THREE.FogExp2('#151d28', 0.01);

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
    controls.maxDistance = 46;
    controls.minPolarAngle = 0.24;
    controls.maxPolarAngle = Math.PI / 2.22;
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

    // Warm reading-hall lighting
    scene.add(new THREE.HemisphereLight(0xb2cde6, 0x624328, 1.4));
    const keyLight = new THREE.DirectionalLight(0xffe5b8, 1.5);
    keyLight.position.set(10, 22, 16);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const floorTex = makeFloorTexture();
    const oakMat = new THREE.MeshStandardMaterial({ color: 0x4f2e19, roughness: 0.82 });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xe3b165, metalness: 0.75, roughness: 0.3 });
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x5c4738, roughness: 0.9 });
    const capMat = new THREE.MeshStandardMaterial({ color: 0xcfa76e, roughness: 0.58 });

    const hall = new THREE.Group();

    // Library plinth + herringbone oak floor + emerald reading runner
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(30.4, 0.9, 14.0), new THREE.MeshStandardMaterial({ color: 0x352317, roughness: 0.9 }));
    plinth.position.y = -0.35;
    const floor = new THREE.Mesh(new THREE.BoxGeometry(29.6, 0.16, 13.2), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.8 }));
    floor.position.y = 0.12;
    floor.receiveShadow = true;
    const runner = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.05, 11.4), new THREE.MeshStandardMaterial({ color: 0x265246, roughness: 0.94 }));
    runner.position.set(0, 0.23, 0.4);
    hall.add(plinth, floor, runner);

    // Architectural reading hall perimeter walls + tall glowing arched windows on the north wall
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(29.8, 4.6, 0.36), wallMat);
    backWall.position.set(0, 2.45, -6.5);
    backWall.receiveShadow = true;
    const backCap = new THREE.Mesh(new THREE.BoxGeometry(30.0, 0.14, 0.44), capMat);
    backCap.position.set(0, 4.78, -6.5);
    hall.add(backWall, backCap);

    for (const wx of [-9.6, 0, 9.6]) {
      const glass = new THREE.Mesh(
        new THREE.BoxGeometry(2.8, 2.8, 0.4),
        new THREE.MeshStandardMaterial({ color: 0x9fc4de, emissive: 0x355c7c, emissiveIntensity: 0.8, roughness: 0.28 }),
      );
      glass.position.set(wx, 2.7, -6.5);
      const frameV = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.85, 0.44), oakMat);
      frameV.position.set(wx, 2.7, -6.5);
      const frameH = new THREE.Mesh(new THREE.BoxGeometry(2.85, 0.08, 0.44), oakMat);
      frameH.position.set(wx, 2.7, -6.5);
      hall.add(glass, frameV, frameH);
    }

    for (const sx of [-14.8, 14.8]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.36, 3.2, 13.2), wallMat);
      side.position.set(sx, 1.75, 0);
      side.receiveShadow = true;
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.14, 13.4), capMat);
      cap.position.set(sx, 3.38, 0);
      hall.add(side, cap);
    }

    // Build ONE carved freestanding 3D oak bookshelf per AppCategory!
    const shelfTargets = new Map<AppCategory, { cam: THREE.Vector3; target: THREE.Vector3 }>();
    for (const s of shelves) {
      const { x, z, ry } = shelfCoords[s.cat];
      const rack = new THREE.Group();

      const backBoard = new THREE.Mesh(new THREE.BoxGeometry(4.4, 3.45, 0.22), oakMat);
      backBoard.position.set(0, 1.9, -0.35);
      backBoard.castShadow = true;
      rack.add(backBoard);

      for (const px of [-2.12, 2.12]) {
        const panel = new THREE.Mesh(new THREE.BoxGeometry(0.18, 3.55, 0.92), oakMat);
        panel.position.set(px, 1.95, 0);
        rack.add(panel);
      }
      const crown = new THREE.Mesh(new THREE.BoxGeometry(4.65, 0.24, 1.08), capMat);
      crown.position.set(0, 3.74, 0.02);
      rack.add(crown);

      for (const sy of [0.55, 1.35, 2.15, 2.95]) {
        const plank = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.1, 0.88), new THREE.MeshStandardMaterial({ color: 0x774728 }));
        plank.position.set(0, sy, 0);
        rack.add(plank);
      }

      // Real colorful 3D bound leather volumes with golden spine bands
      s.apps.slice(0, 16).forEach((app, i) => {
        const shelfRow = Math.floor(i / 5);
        const colIdx = i % 5;
        const shelfY = 0.6 + shelfRow * 0.8;
        const h = appHealth[app.id];
        const bad = h?.state === 'offline';
        const bh = 0.52 + (i % 3) * 0.08;
        const bx = -1.55 + colIdx * 0.72;
        const book = new THREE.Mesh(
          new THREE.BoxGeometry(0.42, bh, 0.58),
          new THREE.MeshStandardMaterial({
            color: bad ? 0x3b3533 : SPINE_COLORS[(i + s.cat.length) % SPINE_COLORS.length],
            roughness: 0.64,
          }),
        );
        book.position.set(bx, shelfY + bh / 2, 0.05);
        if (bad) book.rotation.z = 0.18;
        const band = new THREE.Mesh(new THREE.BoxGeometry(0.43, 0.06, 0.05), brassMat);
        band.position.set(bx, shelfY + bh * 0.72, 0.35);
        rack.add(book, band);
      });

      // Warm aisle pendant light right in front of each bookshelf
      const lamp = new THREE.PointLight(0xffcb78, 9.5, 9.5, 1.65);
      lamp.position.set(0, 4.1, 1.0);
      rack.add(lamp);

      rack.position.set(x, 0, z);
      rack.rotation.y = ry;
      rack.userData.shelfCat = s.cat;
      rack.traverse((ch) => {
        ch.userData.shelfCat = s.cat;
      });
      hall.add(rack);
      shelfTargets.set(s.cat, {
        cam: new THREE.Vector3(x, 3.8, z + 7.6),
        target: new THREE.Vector3(x, 1.9, z),
      });
    }

    // Cozy oak reading table with green banker's lamps in the foreground
    const table = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.18, 1.85), new THREE.MeshStandardMaterial({ color: 0x734325 }));
    table.position.set(0, 1.15, 4.85);
    table.castShadow = true;
    hall.add(table);
    for (const [lx, lz] of [[-2.7, -0.7], [2.7, -0.7], [-2.7, 0.7], [2.7, 0.7]]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.0, 0.16), oakMat);
      leg.position.set(lx, 0.65, 4.85 + lz);
      hall.add(leg);
    }
    for (const lx of [-1.8, 1.8]) {
      const shade = new THREE.Mesh(
        new THREE.BoxGeometry(0.65, 0.24, 0.38),
        new THREE.MeshStandardMaterial({ color: 0x32916a, emissive: 0x1d6b4b, emissiveIntensity: 0.95 }),
      );
      shade.position.set(lx, 1.62, 4.85);
      const bookOpen = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.08, 0.62), new THREE.MeshStandardMaterial({ color: 0xf4e4c2 }));
      bookOpen.position.set(lx * 0.45, 1.28, 4.9);
      hall.add(shade, bookOpen);
    }

    scene.add(hall);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const hitShelf = (clientX: number, clientY: number): AppCategory | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(hall.children, true);
      for (const hit of hits) {
        const cat = hit.object.userData.shelfCat as AppCategory | undefined;
        if (cat) return cat;
      }
      return null;
    };

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };
    const onPointerMove = (e: PointerEvent) => {
      renderer.domElement.style.cursor = hitShelf(e.clientX, e.clientY) ? 'pointer' : 'grab';
    };
    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
      const cat = hitShelf(e.clientX, e.clientY);
      if (!cat) return;
      playHouseSound('page');
      focusRef.current?.(cat);
      onSelectRef.current(cat);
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
    focusRef.current = (cat: AppCategory) => {
      const goal = shelfTargets.get(cat);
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
      for (const s of shelves) {
        const el = pinRefs.current[s.cat];
        const pos = shelfCoords[s.cat];
        if (!el || !pos) continue;
        projVec.set(pos.x, 4.15, pos.z).project(camera);
        const visible = projVec.z >= -1 && projVec.z <= 1;
        const px = (projVec.x * 0.5 + 0.5) * w;
        const py = (-projVec.y * 0.5 + 0.5) * h;
        el.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -100%)`;
        el.style.opacity = visible ? '1' : '0';
        el.style.pointerEvents = visible ? 'auto' : 'none';
      }
    };

    let rafId = 0;
    let timerId = 0;
    let lastMs = performance.now();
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
      floorTex.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [structKey]);

  return (
    <div className="village-3d-shell" data-swipe-ignore="true">
      <div ref={hostRef} className="village-3d-stage" />
      <div className="village-3d-pins" role="group" aria-label="Library bookshelves">
        {shelves.map((s) => {
          const isSelected = activeShelf === s.cat;
          return (
            <button
              key={s.cat}
              ref={(el) => {
                pinRefs.current[s.cat] = el;
              }}
              type="button"
              aria-pressed={isSelected}
              className={`village-3d-pin${isSelected ? ' village-3d-pin-active' : ''}`}
              onClick={() => triggerShelf(s.cat)}
            >
              <span className="house-dymo house-dymo-amber">{s.label}</span>
              <span className="map-pin-sub">{s.apps.length} volume{s.apps.length === 1 ? '' : 's'}</span>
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
          <span className="house-dymo house-dymo-amber">Village Library · {shelves.length} bookshelves</span>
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
              onSelectShelf('all');
              resetRef.current?.();
            }}
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            Reset view
          </button>
        </div>
      </div>
      <p className="village-3d-hint">Drag to orbit · Ctrl/⌘ + scroll or +/− to zoom · Click any bookshelf to browse its volumes</p>
      <div className="village-3d-strip" role="group" aria-label="Library bookshelves directory">
        {shelves.map((s) => {
          const isSelected = activeShelf === s.cat;
          return (
            <button
              key={s.cat}
              type="button"
              aria-pressed={isSelected}
              className={`village-3d-chip${isSelected ? ' village-3d-chip-active' : ''}`}
              onClick={() => triggerShelf(s.cat)}
            >
              <span className="house-dymo house-dymo-amber">{s.label}</span>
              <span className="map-pin-sub">{s.apps.length} volume{s.apps.length === 1 ? '' : 's'}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
