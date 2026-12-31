import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, ExternalLink, FileText, Folder, Volume2, VolumeX } from 'lucide-react';
import type {
  AppCategory,
  AppConfig,
  AppHealthStatus,
  ContainerInfo,
  FileListResponse,
  HostTelemetry,
  ManagedJob,
  SanitizedServerConfig,
  TailscaleLivePeer,
} from '../../../shared/types';
import valley from '../assets/old-house/valley.svg';
import { usePrivacy } from '../utils/privacy';
import { playHouseSound, useHouseSound } from '../utils/oldHouseAudio';
import { canCreateWebGLContext } from '../utils/webgl';
import { ExchangeTelephone, HouseInstrument } from './OldHouseInstruments';
import { buildPinHeaders } from './PinPromptModal';
import type { HouseRoomId } from './HouseInterior3D';

const Village3D = React.lazy(() => import('./Village3D'));
const HouseInterior3D = React.lazy(() => import('./HouseInterior3D'));
const Library3D = React.lazy(() => import('./Library3D'));

class Village3DBoundary extends React.Component<
  { onError: () => void; children: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.hasError ? null : this.props.children;
  }
}

export interface OldHouseProps {
  servers?: SanitizedServerConfig[];
  hosts?: Record<string, HostTelemetry>;
  containers?: ContainerInfo[];
  apps?: AppConfig[];
  appHealth?: Record<string, AppHealthStatus>;
  tailscalePeers?: TailscaleLivePeer[];
  jobs?: ManagedJob[];
  demoMode?: boolean;
  staticMode?: boolean;
  unreadNotifications?: number;
  jobsFailedCount?: number;
  jobsRunningCount?: number;
  auditCriticalCount?: number;
  auditWarningCount?: number;
  onCall: () => void;
  onBrowse: () => void;
  onOpenFiles?: (serverId: string) => void;
  onOpenJobs?: (serverId?: string) => void;
  onOpenNotifications?: () => void;
  onOpenAudit?: () => void;
  onInspectHost?: (serverId: string) => void;
}

type HouseArchetype = 'watchtower' | 'homestead' | 'cabin';
type CivicId = 'library' | 'callbox' | 'station' | 'postoffice' | 'police';
type ActiveStop = { kind: 'house'; id: string } | { kind: 'civic'; id: CivicId };

const ARCHETYPE_TITLES: Record<HouseArchetype, string> = {
  watchtower: 'Watchtower Lodge',
  homestead: 'Homestead Manor',
  cabin: 'Outpost Cottage',
};

const ARCHETYPE_TINTS: Record<HouseArchetype, string> = {
  watchtower: '#2a221d',
  homestead: '#321d12',
  cabin: '#23241d',
};

const HOUSE_MAP_SPOTS: ReadonlyArray<{ x: number; y: number }> = [
  { x: 16, y: 29 },
  { x: 50, y: 24 },
  { x: 83, y: 31 },
];

function pickArchetype(server: SanitizedServerConfig, index: number): HouseArchetype {
  const hint = `${server.id} ${server.name} ${server.role}`.toLowerCase();
  if (hint.includes('cloud') || hint.includes('control') || hint.includes('vps') || hint.includes('tower')) {
    return 'watchtower';
  }
  if (hint.includes('edge') || hint.includes('backup') || hint.includes('cabin') || hint.includes('client')) {
    return 'cabin';
  }
  if (hint.includes('home') || hint.includes('media') || hint.includes('nas') || hint.includes('vault')) {
    return 'homestead';
  }
  return (['watchtower', 'homestead', 'cabin'] as const)[index % 3];
}

function clampPct(v: number | undefined): number | null {
  if (v === undefined || !Number.isFinite(v)) return null;
  return Math.max(0, Math.min(100, Math.round(v)));
}

function describeWarmth(cpu: number | null): string {
  if (cpu === null) return 'boiler is awaiting a reading';
  if (cpu < 20) return `boiler is banking softly at ${cpu}%`;
  if (cpu < 55) return `hearth is burning steady at ${cpu}%`;
  if (cpu < 80) return `firebox is running brisk at ${cpu}%`;
  return `chimney is roaring hard at ${cpu}%`;
}

function formatUptimeLabel(uptime: string | undefined): string {
  if (!uptime) return 'Awake on the ridge';
  const cleaned = uptime.replace(/^up\s+/i, '').trim();
  return `Up ${cleaned}`;
}

function buildHouseStory(
  archetype: HouseArchetype,
  server: SanitizedServerConfig,
  telemetry: HostTelemetry | undefined,
  runningContainers: number,
  totalContainers: number,
  redactedName: string,
): string {
  if (!telemetry) {
    return `${ARCHETYPE_TITLES[archetype]} (${redactedName}) has not sent a letter yet — lanterns stay shuttered until telemetry arrives.`;
  }
  if (!telemetry.online) {
    return `${ARCHETYPE_TITLES[archetype]} (${redactedName}) is resting in the dark right now${telemetry.lastSeen ? ' — waiting for the next signal over the wire' : ''}.`;
  }
  const cpu = clampPct(telemetry.cpuPercent);
  const ram = clampPct(telemetry.memoryPercent);
  const disk = clampPct(telemetry.diskPercent);
  const temp = telemetry.temperatureC !== undefined ? `${telemetry.temperatureC.toFixed(1)}°C` : null;
  const rooms = totalContainers > 0
    ? `${runningContainers} of ${totalContainers} rooms lit`
    : server.dockerEnabled
      ? 'no rooms reported'
      : 'bare-timber cabin';
  const parts: string[] = [
    `${formatUptimeLabel(telemetry.uptime)} with ${rooms}.`,
    `The ${describeWarmth(cpu)}${temp ? ` (${temp})` : ''}.`,
  ];
  if (ram !== null && telemetry.memoryUsedGb !== undefined && telemetry.memoryTotalGb !== undefined) {
    parts.push(`Pantry icebox sits ${ram}% full (${telemetry.memoryUsedGb.toFixed(1)}/${Math.round(telemetry.memoryTotalGb)}G).`);
  }
  if (disk !== null && telemetry.diskUsedGb !== undefined && telemetry.diskTotalGb !== undefined) {
    parts.push(`Rainwater tank holds ${Math.round(telemetry.diskUsedGb)}/${Math.round(telemetry.diskTotalGb)}G (${disk}%).`);
  }
  if (telemetry.batteryPercent !== undefined) {
    parts.push(`Cellar battery reads ${Math.round(telemetry.batteryPercent)}%${telemetry.batteryStatus ? ` (${telemetry.batteryStatus.toLowerCase()})` : ''}.`);
  }
  const stagedCount = telemetry.android?.storage?.stagedFilesCount;
  if (stagedCount && stagedCount > 0) {
    parts.push(`${stagedCount} parcels stacked on the porch waiting for pickup.`);
  }
  return parts.join(' ');
}

function HouseSilhouette({
  archetype,
  online,
  cpu,
  ram,
  disk,
  litRatio,
  tempC,
}: {
  archetype: HouseArchetype;
  online: boolean;
  cpu: number | null;
  ram: number | null;
  disk: number | null;
  litRatio: number;
  tempC: number | null;
}) {
  const glow = !online ? '#222120' : litRatio >= 0.8 ? '#ffcf70' : litRatio > 0 ? '#e3a654' : '#6c5a44';
  const secondGlow = !online ? '#1e1d1c' : litRatio >= 0.5 ? '#ffca68' : '#3a332a';
  const smokeOpacity = online && (cpu ?? 0) > 4 ? Math.min(0.88, 0.28 + ((cpu ?? 0) / 100) * 0.62) : 0;
  const tankLevel = disk === null ? 0 : Math.max(4, Math.min(26, (disk / 100) * 26));
  const ramLevel = ram === null ? 0 : Math.max(3, Math.min(18, (ram / 100) * 18));
  const mercuryH = tempC === null ? 0 : Math.max(3, Math.min(22, (tempC / 100) * 22));

  if (archetype === 'watchtower') {
    return (
      <svg className="map-building-svg map-house-svg" viewBox="0 0 120 96" aria-hidden="true">
        <rect x="74" y="14" width="11" height="24" fill="#3a2d26" stroke="#140d09" strokeWidth="2" />
        {smokeOpacity > 0 && (
          <g className="village-smoke" opacity={smokeOpacity} fill="#dfd3bc">
            <circle cx="80" cy="11" r="4" />
            <circle cx="86" cy="5" r="5" />
          </g>
        )}
        <rect x="34" y="28" width="52" height="60" fill="#463a33" stroke="#140d09" strokeWidth="2.5" />
        <rect x="20" y="54" width="14" height="34" fill="#312722" stroke="#140d09" strokeWidth="2" />
        <rect x="23" y="64" width="8" height="20" fill="#182223" stroke="#855c37" strokeWidth="1.2" />
        {ram !== null && <rect x="23" y={84 - ramLevel} width="8" height={ramLevel} fill="#74b3a6" />}
        <rect x="86" y="56" width="18" height="32" fill="#382c25" stroke="#140d09" strokeWidth="2" />
        <rect x="91" y="60" width="8" height="24" fill="#161f22" stroke="#9e6d39" strokeWidth="1.3" />
        {disk !== null && <rect x="91" y={84 - tankLevel * 0.9} width="8" height={tankLevel * 0.9} fill="#6ba6a0" />}
        <path d="M26 30L60 6l34 24Z" fill="#3d6157" stroke="#140d09" strokeWidth="2.5" strokeLinejoin="round" />
        <path d="M60 6V0M55 2h10" stroke="#c8924d" strokeWidth="1.8" strokeLinecap="round" />
        <path d="M51 44V34a9 9 0 0 1 18 0v10Z" fill={glow} stroke="#1a110c" strokeWidth="2" />
        <rect x="42" y="52" width="13" height="14" fill={secondGlow} stroke="#1a110c" strokeWidth="1.8" />
        <rect x="65" y="52" width="13" height="14" fill={glow} stroke="#1a110c" strokeWidth="1.8" />
        <path d="M52 88V74a8 8 0 0 1 16 0v14Z" fill="#633820" stroke="#140d09" strokeWidth="2" />
        <circle cx="64" cy="80" r="1.4" fill="#e5b363" />
      </svg>
    );
  }

  if (archetype === 'cabin') {
    return (
      <svg className="map-building-svg map-house-svg" viewBox="0 0 120 96" aria-hidden="true">
        <rect x="28" y="22" width="10" height="22" fill="#3c3029" stroke="#140d09" strokeWidth="2" />
        {smokeOpacity > 0 && (
          <g className="village-smoke" opacity={smokeOpacity} fill="#dfd3bc">
            <circle cx="33" cy="18" r="3.8" />
            <circle cx="38" cy="12" r="4.8" />
          </g>
        )}
        <rect x="18" y="42" width="72" height="46" fill="#593a25" stroke="#140d09" strokeWidth="2.5" />
        {[52, 62, 72, 81].map((y) => (
          <line key={y} x1="18" y1={y} x2="90" y2={y} stroke="#2a1910" strokeWidth="1.3" opacity="0.55" />
        ))}
        <path d="M10 44L54 18l44 26Z" fill="#523d2f" stroke="#140d09" strokeWidth="2.5" strokeLinejoin="round" />
        <path d="M54 18L28 44h16Z" fill="#7c573f" opacity="0.45" />
        <rect x="28" y="54" width="18" height="16" fill={glow} stroke="#1a110c" strokeWidth="2" />
        <path d="M37 54v16M28 62h18" stroke="#2c1b12" strokeWidth="1.6" />
        <circle cx="66" cy="54" r="3.8" fill={online ? '#ffd67a' : '#2d2622'} stroke="#1a110c" strokeWidth="1.2" />
        <rect x="60" y="60" width="18" height="28" fill="#37574c" stroke="#140d09" strokeWidth="2" />
        <circle cx="74" cy="75" r="1.4" fill="#e5b363" />
        <rect x="94" y="49" width="10" height="33" rx="4" fill="#dfc99f" stroke="#7d512e" strokeWidth="1.8" />
        <rect x="97.5" y="54" width="3" height="22" rx="1.5" fill="#2c211b" />
        {tempC !== null && (
          <rect x="97.5" y={76 - mercuryH} width="3" height={mercuryH} rx="1.5" fill={tempC >= 75 ? '#e45242' : '#b83c2b'} />
        )}
        <circle cx="99" cy="77" r="3.2" fill={tempC === null ? '#4a3d34' : '#b83c2b'} />
      </svg>
    );
  }

  return (
    <svg className="map-building-svg map-house-svg" viewBox="0 0 120 96" aria-hidden="true">
      <rect x="22" y="16" width="12" height="26" fill="#6b3828" stroke="#140d09" strokeWidth="2" />
      {smokeOpacity > 0 && (
        <g className="village-smoke" opacity={smokeOpacity} fill="#dfd3bc">
          <circle cx="28" cy="12" r="4" />
          <circle cx="35" cy="6" r="5" />
        </g>
      )}
      <g transform="translate(80 18)">
        <path d="M2 30v12M26 30v12" stroke="#3c2618" strokeWidth="2.5" />
        <path d="M-2 10L14 0l16 10Z" fill="#593c2e" stroke="#140d09" strokeWidth="1.8" />
        <rect x="1" y="10" width="26" height="22" fill="#694228" stroke="#140d09" strokeWidth="2" />
        <line x1="1" y1="17" x2="27" y2="17" stroke="#2d231e" strokeWidth="2" />
        <line x1="1" y1="25" x2="27" y2="25" stroke="#2d231e" strokeWidth="2" />
        <rect x="28" y="8" width="7" height="26" rx="2" fill="#161f22" stroke="#a6723b" strokeWidth="1.3" />
        {disk !== null && (
          <rect
            x="29.5"
            y={33 - tankLevel}
            width="4"
            height={tankLevel}
            fill={disk >= 88 ? '#d66654' : disk >= 75 ? '#e2a34f' : '#6ea8a1'}
          />
        )}
      </g>
      <rect x="12" y="38" width="66" height="50" fill="#4b3a30" stroke="#140d09" strokeWidth="2.5" />
      <path d="M6 40L45 14l39 26Z" fill="#603224" stroke="#140d09" strokeWidth="2.5" strokeLinejoin="round" />
      <rect x="19" y="48" width="16" height="14" fill={glow} stroke="#1a110c" strokeWidth="1.8" />
      <rect x="55" y="48" width="16" height="14" fill={secondGlow} stroke="#1a110c" strokeWidth="1.8" />
      <rect x="19" y="68" width="16" height="12" fill={secondGlow} stroke="#1a110c" strokeWidth="1.8" />
      <rect x="40" y="62" width="12" height="26" fill="#2f5247" stroke="#140d09" strokeWidth="2" />
      <circle cx="49" cy="76" r="1.2" fill="#e5b363" />
      <rect x="78" y="60" width="24" height="28" fill="#d1ba91" stroke="#140d09" strokeWidth="2" />
      <rect x="82" y="66" width="16" height="18" fill="#162123" stroke="#6c4d31" strokeWidth="1.2" />
      {ram !== null && <rect x="82" y={84 - ramLevel} width="16" height={ramLevel} fill="#74b3a6" opacity="0.82" />}
    </svg>
  );
}

function VillageTerrainSvg({ activeWire }: { activeWire: string }) {
  return (
    <svg className="village-terrain-svg" viewBox="0 0 1200 460" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="vmap-sky" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#091523" />
          <stop offset="0.34" stopColor="#1b3a4a" />
          <stop offset="0.54" stopColor="#354242" />
          <stop offset="0.72" stopColor="#26251f" />
          <stop offset="1" stopColor="#191612" />
        </linearGradient>
        <radialGradient id="vmap-moon-glow">
          <stop stopColor="#fff2c2" stopOpacity="0.6" />
          <stop offset="0.35" stopColor="#9cdad4" stopOpacity="0.16" />
          <stop offset="1" stopColor="#9cdad4" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="vmap-lamp">
          <stop stopColor="#ffd77d" stopOpacity="0.5" />
          <stop offset="1" stopColor="#ff9a2e" stopOpacity="0" />
        </radialGradient>
        <path id="vmap-pine" d="M0-32L-10-12h5L-14 4h8v10h12V4h8L5-12h5Z" />
      </defs>

      {/* Night sky, stars, and moon */}
      <rect width="1200" height="460" fill="url(#vmap-sky)" />
      {[
        [68, 34, 1.4], [148, 62, 1.1], [292, 28, 1.3], [412, 48, 1], [546, 22, 1.2],
        [708, 36, 1.1], [824, 54, 1.4], [932, 26, 1], [1072, 44, 1.2], [1142, 72, 1.1],
      ].map(([cx, cy, r], i) => (
        <circle key={i} cx={cx} cy={cy} r={r} fill="#fff3c7" opacity="0.82" />
      ))}
      <circle cx="352" cy="64" r="78" fill="url(#vmap-moon-glow)" />
      <circle cx="352" cy="64" r="22" fill="#fff0bd" />

      {/* Distant mountain ridge */}
      <path d="M0 156L138 92L254 134L396 86L534 130L694 82L842 132L992 90L1200 144V460H0Z" fill="#172731" />
      {/* Upper village hill */}
      <path d="M0 176Q220 122 440 160T910 144L1200 164V460H0Z" fill="#212d28" />
      {/* Mid-valley meadow */}
      <path d="M0 246Q300 206 600 236T1200 218V460H0Z" fill="#2a2820" />
      {/* Southern yard grass */}
      <path d="M0 320Q280 284 610 318T1200 296V460H0Z" fill="#221d17" />

      {/* Moonlit brook winding under a stone arch bridge */}
      <path d="M490 226Q560 264 522 308T585 384Q612 418 594 460L634 460Q654 410 620 374T564 306Q602 258 518 220Z" fill="#1e3c47" stroke="#0f1e24" strokeWidth="2" />
      <path d="M538 256q14 6 6 20m16 60q16 14 2 28m26 42q8 16 2 28" fill="none" stroke="#9cd0cc" strokeWidth="1.5" opacity="0.38" />

      {/* Pine groves framing the village */}
      <g fill="#121e1b" opacity="0.9">
        <use href="#vmap-pine" transform="translate(52 178) scale(1.2)" />
        <use href="#vmap-pine" transform="translate(76 190) scale(0.95)" />
        <use href="#vmap-pine" transform="translate(362 162) scale(0.9)" />
        <use href="#vmap-pine" transform="translate(388 172) scale(1.1)" />
        <use href="#vmap-pine" transform="translate(788 156) scale(1.0)" />
        <use href="#vmap-pine" transform="translate(814 170) scale(1.22)" />
        <use href="#vmap-pine" transform="translate(1148 192) scale(1.18)" />
        <use href="#vmap-pine" transform="translate(1124 206) scale(0.92)" />
        <use href="#vmap-pine" transform="translate(32 346) scale(1.1)" />
        <use href="#vmap-pine" transform="translate(1168 352) scale(1.05)" />
      </g>

      {/* Winding cobblestone High Street connecting every house & landmark */}
      <path
        d="M0 302Q160 278 360 296T730 286T1200 326"
        fill="none"
        stroke="#4f3d2d"
        strokeWidth="36"
        strokeLinecap="round"
      />
      <path
        d="M0 302Q160 278 360 296T730 286T1200 326"
        fill="none"
        stroke="#7d6246"
        strokeWidth="26"
        strokeDasharray="10 14"
        opacity="0.22"
      />
      {/* Paths leading down from the three ridge homesteads */}
      <path d="M192 174Q216 232 238 288" fill="none" stroke="#4f3d2d" strokeWidth="18" strokeLinecap="round" />
      <path d="M600 156Q590 218 552 284" fill="none" stroke="#4f3d2d" strokeWidth="18" strokeLinecap="round" />
      <path d="M994 182Q930 240 850 296" fill="none" stroke="#4f3d2d" strokeWidth="18" strokeLinecap="round" />

      {/* Stone arch bridge where High Street crosses the brook */}
      <g transform="translate(528 272)">
        <rect x="0" y="6" width="66" height="32" rx="6" fill="#5e4f42" stroke="#18120d" strokeWidth="2.5" />
        <path d="M14 38a19 15 0 0 1 38 0Z" fill="#172d35" stroke="#221912" strokeWidth="2" />
        <line x1="2" y1="10" x2="64" y2="10" stroke="#9e8260" strokeWidth="2" />
      </g>

      {/* Wooden telegraph poles + sagging copper wires linking all 3 houses down to the Call Box */}
      <g stroke="#1b120c" strokeWidth="3.5" fill="none">
        <line x1="295" y1="112" x2="295" y2="188" />
        <line x1="283" y1="120" x2="307" y2="120" strokeWidth="2.5" />
        <line x1="785" y1="112" x2="785" y2="186" />
        <line x1="773" y1="120" x2="797" y2="120" strokeWidth="2.5" />
      </g>
      <path d={activeWire} fill="none" stroke="#0d0805" strokeWidth="4.4" />
      <path d={activeWire} fill="none" stroke="#a66e3b" strokeWidth="2" />
      <path d="M295 120Q318 188 370 250" fill="none" stroke="#0d0805" strokeWidth="3.6" />
      <path d="M295 120Q318 188 370 250" fill="none" stroke="#a66e3b" strokeWidth="1.7" />
      <path
        className="house-signal"
        d={activeWire}
        pathLength={100}
        fill="none"
        stroke="#ffeba8"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeDasharray="4 96"
      />

      {/* Iron railway line sweeping along the southern valley to the Station */}
      <path d="M0 398Q310 388 640 396T1200 388" fill="none" stroke="#2c221b" strokeWidth="16" />
      <path d="M0 398Q310 388 640 396T1200 388" fill="none" stroke="#5e432b" strokeWidth="12" strokeDasharray="4 14" />
      <path d="M0 393Q310 383 640 391T1200 383" fill="none" stroke="#8a7a69" strokeWidth="2.6" />
      <path d="M0 403Q310 393 640 401T1200 393" fill="none" stroke="#8a7a69" strokeWidth="2.6" />

      {/* Warm village streetlamps casting pools onto the cobblestone road */}
      {[276, 466, 704, 922].map((x) => (
        <g key={x}>
          <circle cx={x} cy="272" r="34" fill="url(#vmap-lamp)" />
          <line x1={x} y1="298" x2={x} y2="262" stroke="#1c140e" strokeWidth="2.5" />
          <circle cx={x} cy="260" r="3.2" fill="#ffe196" />
        </g>
      ))}

      {/* Subtle brass compass rose in the upper-right sky */}
      <g transform="translate(1134 54)" opacity="0.72">
        <circle r="22" fill="#130f0c88" stroke="#b9874c" strokeWidth="1.4" />
        <path d="M0-16L4 0L0 16L-4 0Z" fill="#d9a45b" />
        <path d="M-16 0L0-4L16 0L0 4Z" fill="#7c5634" />
        <text y="-25" textAnchor="middle" fontSize="9" fontFamily="Georgia, serif" fill="#e8cba0">N</text>
      </g>
    </svg>
  );
}

function Lamplight({ dimmed }: { dimmed: boolean }) {
  return (
    <svg className={`house-lights${dimmed ? ' house-lights-dim' : ''}`} viewBox="0 0 1000 110" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <radialGradient id="house-glow">
          <stop stopColor="#fff3a9" stopOpacity=".92" />
          <stop offset=".24" stopColor="#ffb32e" stopOpacity=".58" />
          <stop offset="1" stopColor="#ff740b" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="house-brass" x2=".2" y2="1">
          <stop stopColor="#ffe5a2" /><stop offset=".35" stopColor="#c48c44" />
          <stop offset=".65" stopColor="#865027" /><stop offset="1" stopColor="#e4b764" />
        </linearGradient>
        <linearGradient id="house-iron" x2=".15" y2="1">
          <stop stopColor="#604735" /><stop offset=".35" stopColor="#302d28" />
          <stop offset=".7" stopColor="#100f0f" /><stop offset="1" stopColor="#39261c" />
        </linearGradient>
      </defs>
      {[0, 1, 2, 3, 4, 5].map((span) => (
        <g key={span} transform={`translate(${span * 166.67} 0)`}>
          <path d="M0 0Q83.33 38 166.67 0" fill="none" stroke="#170f09" strokeWidth="3" />
          {[27, 83, 139].map((x, i) => (
            <g key={x} transform={`translate(${x} ${i === 1 ? 19 : 10})`}>
              <path d="M-2 0h4v6h-4z" fill="#21190c" />
              <circle r="19" cy="9" fill="url(#house-glow)" />
              <ellipse cy="9" rx="2.8" ry="4" fill="#fff1b7" />
            </g>
          ))}
        </g>
      ))}
      {[333, 667].map((x) => (
        <g key={x} transform={`translate(${x} 0)`}>
          <g className="house-lamp">
            <path d="M0 0V44" stroke="#100d0b" strokeWidth="3" />
            <circle cy="64" r="46" fill="url(#house-glow)" />
            <path d="M-9 64q0 18 9 18t9-18Z" fill="#fff1ac" />
            <path d="M-28 64Q-9 57-8 46h3v-7H5v7h3q1 11 20 18Z" fill="url(#house-iron)" stroke="#291714" strokeWidth="2" />
            <path d="M-29 65H29M-10 48h20M-5 41H5" stroke="url(#house-brass)" strokeWidth="3" />
            <path d="m-22 63 10-5-1 4 8-2-3 3m13-12 3 1 3 4-7-1m13 4 8 4h-8" fill="#9d512c" />
            <path d="M-15 66q2 21 15 21t15-21M0 66v21m-12-10h24" stroke="#573824" fill="none" strokeWidth="1.5" />
          </g>
        </g>
      ))}
    </svg>
  );
}

function MoonWindow({ petted }: { petted: boolean }) {
  return (
    <svg className={`house-window${petted ? ' house-cat-happy' : ''}`} viewBox="0 0 240 210" aria-hidden="true">
      <defs>
        <clipPath id="house-arch"><path d="M30 168V61C45 4 195 4 210 61V168Z" /></clipPath>
        <linearGradient id="house-velvet">
          <stop stopColor="#361918" /><stop offset=".29" stopColor="#873824" />
          <stop offset=".49" stopColor="#52211a" /><stop offset=".8" stopColor="#a94827" /><stop offset="1" stopColor="#341912" />
        </linearGradient>
      </defs>
      <path d="M20 174V59C41-10 199-10 220 59V174Z" stroke="#1e110d" strokeWidth="7" fill="#96532c" />
      <g clipPath="url(#house-arch)">
        <image href={valley} x="-53" y="18" width="375" height="156" />
        <path d="M24 19h59L30 154H0zm73 0h14L52 173H37zm68 0h26l-58 158h-27z" fill="#fffee5" opacity=".09" />
        <path d="M28 70H211M28 121H211M120 11V168M61 70V168M179 70V168M120 70 51 29m69 41 69-41" fill="none" stroke="#2e1c15" strokeWidth="5" />
        <path d="M28 73H211M28 124H211M123 19V168M64 70V168M182 70V168" stroke="#cf9160" opacity=".7" />
      </g>
      {[false, true].map((mirror) => (
        <g key={String(mirror)} transform={mirror ? 'translate(240 0) scale(-1 1)' : undefined}>
          <path d="M9 26 61 24Q58 80 24 112q16 29 16 77l-36-6Z" fill="url(#house-velvet)" stroke="#2a120f" strokeWidth="2" />
          <path d="M14 109Q51 69 51 24M24 26 13 110 9 183m17-58 6 59" stroke="#df8553" strokeWidth="2" fill="none" opacity=".48" />
          <path d="m6 108 23 4-1 6-22-4Z" fill="url(#house-brass)" />
        </g>
      ))}
      <path d="M4 24H236" stroke="url(#house-brass)" strokeWidth="5" strokeLinecap="round" />
      <path d="M27 166H213l-5 11H32Z" stroke="#321a0d" strokeWidth="3" fill="#a26036" />
      <g className="house-cat" fill="#12161a">
        <path d="M127 166q-7-9-1-21l9-12-3-22 11 8 11-1 10-10-1 22q-1 5-8 8 14 17 8 28Z" />
        <path className="house-tail" d="M153 160c18 8 32 7 28 21s-21 12-18 3" fill="none" stroke="#151416" strokeWidth="6" strokeLinecap="round" />
        <path d="M132 135q14 8 28 0" stroke="#d35929" strokeWidth="3" />
        <circle cx="145" cy="141" r="2.5" fill="#ffc75b" />
        <path className="house-eyes" d="M137 125l7 1q-4 6-7-1m15 1 7-1q-3 7-7 1" fill="#eed386" />
      </g>
    </svg>
  );
}

function Hearth({ wound }: { wound: number }) {
  const [lit, setLit] = useState(true);
  const minuteDeg = (wound * 60) % 360;
  const hourDeg = ((wound * 30) + 45) % 360;
  return (
    <button className="house-hearth" type="button" aria-label="Fireplace" aria-pressed={lit}
      title={lit ? 'Bank the fire' : 'Light the fire'} onClick={() => {
        playHouseSound('hearth');
        setLit(!lit);
      }}>
      <svg viewBox="0 0 270 210" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
        <defs>
          <pattern id="house-stones" width="106" height="53" patternUnits="userSpaceOnUse">
            <rect width="106" height="53" fill="#271e1a" />
            <path d="M2 3 33 1l5 5-2 16-32 2-3-4ZM55 28h45l4 5-2 16-46 2-5-6Z" fill="#695449" />
            <path d="m41 3 32 1 3 17-30 4-7-5ZM3 28l41-2 5 6-2 17-44 2Z" fill="#51453e" />
            <path d="m78 3 24-1 3 16-3 5-23 1Z" fill="#806354" />
            <path d="M4 5 31 3m12 2h27m9 1 21-2M5 30l36-2m15 2h42" stroke="#ad8c68" strokeWidth="2" opacity=".55" />
            <path d="M13 22l5-6-4-4M91 3l-4 7 6 1M38 47l4-7-6-6M71 32h17l-7 3" stroke="#34271e" fill="none" />
          </pattern>
          <linearGradient id="house-fire" x2="0" y2="1">
            <stop stopColor="#f04b12" /><stop offset=".54" stopColor="#ff921d" /><stop offset="1" stopColor="#fff6a0" />
          </linearGradient>
        </defs>
        <path d="M75 0h120l5 60H70Z" fill="url(#house-stones)" stroke="#281911" strokeWidth="4" />
        <path d="M25 65H245V199H25Z" fill="url(#house-stones)" stroke="#281911" strokeWidth="5" />
        <path d="M12 53H258v10H12zm8 11H250v9H20zM5 193H265v14H5Z" fill="#60341c" stroke="#2d160e" strokeWidth="3" />
        <path d="M14 55H256M8 196H262M26 65H244" stroke="#cb8950" strokeWidth="2" />
        <path d="M54 193v-61C54 63 216 63 216 132v61Z" fill="#1c1310" stroke="#947158" strokeWidth="15" />
        <path d="M46 169h17m-17-29h16m-14-30 17 7m4-33 13 16m15-26 8 16m119 79h-17m17-29h-16m14-30-17 7m-4-33-13 16m-15-26-8 16M135 74v18" stroke="#422d1c" strokeWidth="3" />
        <path d="M55 191v-56C55 66 215 66 215 135v56Z" stroke="url(#house-iron)" strokeWidth="9" fill="#180e0c" />
        <path d="M64 136H206M64 151H206M64 166H206M100 136v15m70-15v15m-37 1v14" stroke="#4c2518" strokeWidth="3" />
        <g className="house-flames">
          <ellipse className="house-radiance" cx="134" cy="159" rx="132" ry="105" fill="url(#house-glow)" />
          <path className="house-flame" fill="#df4617" d="M87 177q-21-18 1-43-7 17 15 18-6-18 12-38-5 27 15 35 32-27 17-51 33 19 23 52 16 1 14-22 22 29-2 50Z" />
          <path className="house-flame" fill="url(#house-fire)" d="M101 179q-19-9-3-29 2 12 16 12 24-30 13-51 30 19 22 50 17-2 16-24 23 24 3 42Z" />
          <path className="house-flame" fill="#fff0a6" d="M114 180q-8-15 10-27-2 11 5 12 17-11 11-26 17 14 9 31 6-4 11-10 5 13-5 20Z" />
          {[89, 116, 152, 179].map((x, i) => (
            <circle key={x} className="house-spark" cx={x} cy="155" r="2" fill="#ffdd75" style={{ animationDelay: `${-0.55 * i}s` }} />
          ))}
        </g>
        <path d="m86 179 90-9M109 172l69 11" stroke="#572815" strokeWidth="12" strokeLinecap="round" />
        <path d="m86 175 90-9M110 169l65 10" stroke="#cb6933" strokeWidth="2" />
        <path d="M61 179H209M72 165v28m23-24v24m27-24v24m26-24v24m27-24v24m23-28v28" stroke="#241e19" strokeWidth="5" />
        <path d="M68 181h12m11 1h8m34-1h19m42 0h8M95 171v4m53 9v5m50-22v7" stroke="#93502a" strokeWidth="2.5" />
        <path d="M58 178H212" stroke="#ad6b38" strokeWidth="2" />
        <path d="M102 53v-8q8 0 9-13a24 24 0 0 1 48 0q1 13 9 13v8Z" fill="#391d12" stroke="#a26532" strokeWidth="2" />
        <circle cx="135" cy="31" r="18" fill="#dfbd86" stroke="url(#house-brass)" strokeWidth="3" />
        <circle cx="135" cy="31" r="14" stroke="#603819" strokeDasharray="1.6 5.73" fill="none" strokeWidth="2.5" />
        <g style={{ transformOrigin: '135px 31px', transform: `rotate(${hourDeg}deg)` }}>
          <path d="M135 31v-9" stroke="#332016" strokeLinecap="round" strokeWidth="2.4" />
        </g>
        <g style={{ transformOrigin: '135px 31px', transform: `rotate(${minuteDeg}deg)` }}>
          <path d="M135 31v-13" stroke="#5d2c14" strokeLinecap="round" strokeWidth="1.6" />
        </g>
        <circle cx="135" cy="31" r="2" fill="#332016" />
        {[55, 209].map((x) => (
          <g key={x} transform={`translate(${x} 52)`}>
            <path d="M-10 0H10M0 0V-13m-7-1H7" stroke="url(#house-brass)" strokeWidth="4" />
            <path d="M0-15V-31" stroke="#f4d39a" strokeWidth="7" />
            <circle cy="-36" r="26" fill="url(#house-glow)" />
            <path d="M0-32q-6-4 1-14 4 14-1 14Z" fill="#fff9c0" />
          </g>
        ))}
      </svg>
    </button>
  );
}

function FrontDoor() {
  const [open, setOpen] = useState(false);
  return (
    <button className="house-door" type="button" aria-label="Front door" aria-pressed={open}
      title={open ? 'Close the front door' : 'Open the front door'} onClick={() => {
        playHouseSound('door');
        setOpen(!open);
      }}>
      <svg viewBox="0 0 150 210" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
        <path d="M9 203V38Q75-6 141 38V203Z" stroke="#27170e" strokeWidth="6" fill="#7d4727" />
        <path d="M15 202V41Q75 2 135 41V202Z" stroke="#cd8a44" strokeWidth="2" fill="#26160f" />
        <clipPath id="house-threshold"><path d="M19 201V44Q75 8 131 44V201Z" /></clipPath>
        <g clipPath="url(#house-threshold)">
          <image href={valley} x="-53" y="26" width="397" height="166" />
          <path d="M0 204v-37q59 20 150-4v41Z" fill="#152734" />
          <path d="M25 206q-2-17 44-24t4-21q45 8 9 21t18 24Z" fill="#a2b8ac" opacity=".65" />
          <g className="house-fox">
            <path d="M90 202q-7-26 10-31 12 0 13 23 4-14 19-15-9 26-22 23Z" fill="#c45b25" />
            <path d="M86 171l-1-18 14 11 13-12-1 21-13 11Z" fill="#e17a30" />
            <path d="M86 171q8 0 12 7 4-8 13-5l-13 11zm8 12 12-3-5 20zm28 2 10-6-6 12Z" fill="#ffe1b4" />
            <path d="m91 169 4 2m6 0 4-2m-9 10h4" stroke="#231612" strokeWidth="2.5" />
          </g>
          <g className="house-leaf">
            <path d="M18 19H132V201H18Z" fill="#405149" />
            <path d="M35 20V202M54 20V202M75 20V202M96 20V202M115 20V202" stroke="#1c2a27" strokeWidth="2" />
            <path d="M37 20V202M56 20V202M77 20V202M98 20V202M117 20V202" stroke="#b29363" opacity=".45" />
            <path d="M18 46H131M18 192H131" stroke="#273831" strokeWidth="9" />
            <path d="M19 57h36l9 5-9 5H19Zm0 108h36l9 5-9 5H19Z" fill="url(#house-iron)" stroke="#99532f" />
            {[62, 170].map((y) => <path key={y} d={`M26 ${y}h28`} stroke="#d8a663" strokeWidth="3" strokeDasharray="3 10" />)}
            <circle cx="75" cy="88" r="23" fill="#12262e" stroke="url(#house-brass)" strokeWidth="5" />
            <circle cx="75" cy="88" r="19" fill="#ffb044" />
            <path d="M56 88H94M75 69v38" stroke="#473021" strokeWidth="4" />
            <path d="M56 123h38v10H56Z" fill="url(#house-brass)" stroke="#4b2c12" strokeWidth="2" />
            <path d="M60 128H90" stroke="#381e15" strokeWidth="3" />
            <path d="M105 119h15v31h-15Z" fill="url(#house-iron)" stroke="#b27134" />
            <circle cx="112" cy="130" r="7" fill="url(#house-brass)" />
            <path d="M112 140v6" stroke="#db9c4a" strokeWidth="3" />
          </g>
        </g>
        <path d="M4 202H146" stroke="url(#house-brass)" strokeWidth="5" />
      </svg>
    </button>
  );
}

function Telephone({ onCall }: { onCall: () => void }) {
  return (
    <button className="house-phone" type="button" aria-label="Rotary telephone: open Tailmesh" title="Call the exchange · Open Tailmesh" onClick={() => {
      playHouseSound('dial');
      onCall();
    }}>
      <svg viewBox="0 0 150 210" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
        <path d="M26 132H126v75h-8v-44H34v44h-8Z" fill="#4c2819" stroke="#23150e" strokeWidth="4" />
        <path d="M34 136H118v21H34Z" fill="#754121" stroke="#a46638" strokeWidth="2" />
        <path d="M16 128H135v8H16Z" fill="#af6f3d" stroke="#321a10" strokeWidth="3" />
        <text x="76" y="151" textAnchor="middle" fontSize="13" fontWeight="bold" fontFamily="Georgia, serif" letterSpacing="1" fill="#ffe0a5">TAILMESH</text>
        <path d="M52 71H98l8 29 14 14v11H29v-11l14-14Z" fill="url(#house-iron)" stroke="#100c0a" strokeWidth="4" />
        <path d="M33 119H116M56 76H95" stroke="#b48248" strokeWidth="2" />
        <circle cx="75" cy="99" r="22" fill="url(#house-brass)" stroke="#211a14" strokeWidth="3" />
        <circle className="house-dial" cx="75" cy="99" r="16" stroke="#271c18" strokeWidth="6" strokeDasharray="6 4.05" fill="none" />
        <circle cx="75" cy="99" r="9" fill="#f5db9d" stroke="#543a25" strokeWidth="2" />
        <path d="M31 65q-31 56-17 103t16-7" fill="none" stroke="#130e0d" strokeWidth="5" strokeDasharray="3 1" />
        <g className="house-receiver">
          <path d="M21 67q1-18 25-19 26-5 58 0 23 1 25 19l-20 7q-7-16-34-14T41 74Z" fill="url(#house-iron)" stroke="#12100f" strokeWidth="4" />
          <path d="M22 66l22 7m62 0 22-7" stroke="url(#house-brass)" strokeWidth="7" strokeLinecap="round" />
          <path d="M32 55q45-14 86 0" stroke="#a47a51" strokeWidth="2" fill="none" />
        </g>
      </svg>
    </button>
  );
}

function Bookshelf() {
  const spines = ['#a55328', '#315043', '#5c2b22', '#b77d42', '#35515c', '#764331', '#624f27'];
  return (
    <svg viewBox="0 0 144 210" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
      <path d="M8 39H136v168H8Z" fill="#22140f" stroke="#693c22" strokeWidth="11" />
      {[88, 143, 198].map((y, row) => (
        <g key={y} transform={`translate(0 ${y})`}>
          {Array.from({ length: 9 }, (_, i) => {
            const h = 26 + (i * 26 + row * 9) % 19;
            return (
              <g key={i} transform={`translate(${15 + i * 12} 0) skewX(${i === 8 ? -12 : 0})`}>
                <rect width="11" height={h} y={-h} rx="2" fill={spines[(i + row * 4) % spines.length]} />
                <path d={`M1 -5h9M1 ${5 - h}h9M1 ${8 - h}h9`} stroke="#dfaf65" opacity=".75" />
              </g>
            );
          })}
          <path d="M5 3H139" stroke="#7c4527" strokeWidth="7" />
          <path d="M5 0H139" stroke="#c58a4b" />
        </g>
      ))}
    </svg>
  );
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function safeHostLabel(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

type DossierTab = 'all' | 'stats' | 'rooms' | 'apps' | 'jobs' | 'files';

const BOOK_SPINES = ['#8e4725', '#2f5348', '#5e2c23', '#a67438', '#334e5a', '#6d412d'];

function HouseDossier({
  server,
  telemetry,
  containers,
  apps,
  appHealth,
  jobs,
  peers,
  demoMode,
  staticMode,
  activeTab,
  onTabChange,
}: {
  server: SanitizedServerConfig;
  telemetry: HostTelemetry | undefined;
  containers: ContainerInfo[];
  apps: AppConfig[];
  appHealth: Record<string, AppHealthStatus>;
  jobs: ManagedJob[];
  peers: TailscaleLivePeer[];
  demoMode: boolean;
  staticMode: boolean;
  activeTab?: DossierTab;
  onTabChange?: (next: DossierTab) => void;
}) {
  const privacy = usePrivacy();
  const [internalTab, setInternalTab] = useState<DossierTab>('all');
  const tab = activeTab ?? internalTab;
  const setTab = (next: DossierTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };
  const [roomFilter, setRoomFilter] = useState<'all' | 'lit' | 'dark'>('all');
  const [filePath, setFilePath] = useState<string>('/');
  const [fileListing, setFileListing] = useState<FileListResponse | null>(null);
  const [fileNote, setFileNote] = useState<string | null>(null);
  const [fileLoading, setFileLoading] = useState(false);

  // Reset folder path & filter whenever the user enters a different house.
  useEffect(() => {
    setFilePath('/');
    setFileListing(null);
    setFileNote(null);
    setRoomFilter('all');
  }, [server.id]);

  // Fetch read-only directory entries right inside the house filing drawer.
  useEffect(() => {
    let cancelled = false;
    setFileLoading(true);
    setFileNote(null);
    if (staticMode) {
      void import('../utils/staticDemo').then(({ buildStaticDemoFiles }) => {
        if (cancelled) return;
        const res = buildStaticDemoFiles(server.id, filePath);
        setFileListing(res);
        setFileLoading(false);
      });
      return () => {
        cancelled = true;
      };
    }
    const params = new URLSearchParams({
      serverId: server.id,
      path: filePath,
      ...(demoMode ? { demo: '1' } : {}),
    });
    void fetch(`/api/files/list?${params.toString()}`, { headers: buildPinHeaders() })
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 401) {
          setFileListing(null);
          setFileNote('Filing drawer is locked behind your Terminal PIN.');
          setFileLoading(false);
          return;
        }
        if (!res.ok) {
          setFileListing(null);
          setFileNote('Could not pull this drawer right now.');
          setFileLoading(false);
          return;
        }
        const data = (await res.json()) as FileListResponse;
        setFileListing(data);
        setFileLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setFileListing(null);
        setFileNote('Could not pull this drawer right now.');
        setFileLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [server.id, filePath, demoMode, staticMode]);

  const cpu = clampPct(telemetry?.cpuPercent);
  const ram = clampPct(telemetry?.memoryPercent);
  const disk = clampPct(telemetry?.diskPercent);
  const tempPct = telemetry?.temperatureC !== undefined ? clampPct(telemetry.temperatureC) : null;

  const filteredRooms = containers.filter((c) => {
    if (roomFilter === 'lit') return c.state === 'running';
    if (roomFilter === 'dark') return c.state !== 'running';
    return true;
  });

  const matchingPeers = peers.filter((p) =>
    p.tailscaleIp === server.tailscaleIp ||
    p.hostName.toLowerCase() === server.name.toLowerCase() ||
    p.hostName.toLowerCase() === server.id.toLowerCase(),
  );

  const tabs: ReadonlyArray<{ id: DossierTab; label: string; sound: 'page' | 'steam' | 'lamp' | 'clack' | 'drawer' }> = [
    { id: 'all', label: 'All Rooms', sound: 'page' },
    { id: 'stats', label: 'Boiler & Stats', sound: 'steam' },
    { id: 'rooms', label: `Rooms (${containers.length})`, sound: 'lamp' },
    { id: 'apps', label: `Bookshelf (${apps.length})`, sound: 'page' },
    { id: 'jobs', label: `Timetable (${jobs.length})`, sound: 'clack' },
    { id: 'files', label: 'Wire & Files', sound: 'drawer' },
  ];

  const show = (section: Exclude<DossierTab, 'all'>) => tab === 'all' || tab === section;

  return (
    <div className="house-dossier" role="region" aria-label={`Inside ${privacy.redactHostName(server.id, server.name)}`}>
      <div className="house-dossier-tabs" role="tablist" aria-label="House rooms">
        {tabs.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`house-dossier-tab${active ? ' house-dossier-tab-active' : ''}`}
              onClick={() => {
                playHouseSound(t.sound);
                setTab(t.id);
              }}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      <div className="house-dossier-grid">
        {show('stats') && (
          <section className="house-wing">
            <div className="house-wing-head">
              <span className="house-dymo house-dymo-crimson">Boiler &amp; Pantry</span>
              <span className="house-wing-meta">{privacy.redactIp(server.tailscaleIp)}</span>
            </div>
            <div className="house-wing-instruments">
              <div className="house-mini-meter">
                <HouseInstrument variant="furnace" name={`${server.name} CPU`} percent={cpu} />
                <span className="house-mini-val">{cpu === null ? '—' : `${cpu}%`}</span>
                <span className="house-mini-lbl">Boiler (CPU)</span>
              </div>
              <div className="house-mini-meter">
                <HouseInstrument variant="icebox" name={`${server.name} Memory`} percent={ram} />
                <span className="house-mini-val">
                  {ram === null ? '—' : `${ram}%`}
                  {telemetry?.memoryUsedGb !== undefined && telemetry?.memoryTotalGb !== undefined
                    ? ` · ${telemetry.memoryUsedGb.toFixed(1)}/${Math.round(telemetry.memoryTotalGb)}G`
                    : ''}
                </span>
                <span className="house-mini-lbl">Icebox (RAM)</span>
              </div>
              <div className="house-mini-meter">
                <HouseInstrument variant="tank" name={`${server.name} Disk`} percent={disk} />
                <span className="house-mini-val">
                  {disk === null ? '—' : `${disk}%`}
                  {telemetry?.diskUsedGb !== undefined && telemetry?.diskTotalGb !== undefined
                    ? ` · ${Math.round(telemetry.diskUsedGb)}/${Math.round(telemetry.diskTotalGb)}G`
                    : ''}
                </span>
                <span className="house-mini-lbl">Water Tank (Disk)</span>
              </div>
              <div className="house-mini-meter">
                <HouseInstrument variant="thermometer" name={`${server.name} Temperature`} percent={tempPct} />
                <span className="house-mini-val">
                  {telemetry?.temperatureC !== undefined ? `${telemetry.temperatureC.toFixed(1)}°C` : '—'}
                </span>
                <span className="house-mini-lbl">Thermometer</span>
              </div>
            </div>
            <div className="house-spec-strip">
              {server.os && <span className="house-dymo house-dymo-dark">{privacy.redactText(server.os)}</span>}
              {server.specs?.cores && <span className="house-dymo house-dymo-dark">{server.specs.cores} cores</span>}
              {telemetry?.uptime && <span className="house-dymo house-dymo-olive">{formatUptimeLabel(telemetry.uptime)}</span>}
              {telemetry?.loadAvg?.[0] !== undefined && (
                <span className="house-dymo house-dymo-dark">Load {telemetry.loadAvg[0].toFixed(2)}</span>
              )}
              {telemetry?.batteryPercent !== undefined && (
                <span className="house-dymo house-dymo-amber">Battery {Math.round(telemetry.batteryPercent)}%</span>
              )}
            </div>
            {telemetry?.disks && telemetry.disks.length > 0 && (
              <div className="house-mounts">
                {telemetry.disks.slice(0, 4).map((m) => (
                  <div key={m.mountpoint} className="house-mount-row">
                    <div className="house-mount-labels">
                      <span className="font-mono text-xs">{privacy.redactText(m.mountpoint)}</span>
                      <span className="font-mono text-xs opacity-80">
                        {Math.round(m.usedGb)}/{Math.round(m.totalGb)}G ({Math.round(m.usedPercent)}%)
                      </span>
                    </div>
                    <HouseInstrument variant="bar" name={`${m.mountpoint} usage`} percent={clampPct(m.usedPercent)} />
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {show('rooms') && (
          <section className="house-wing">
            <div className="house-wing-head">
              <span className="house-dymo house-dymo-amber">Parlor Rooms</span>
              <div className="house-inline-filters" role="group" aria-label="Filter rooms">
                {(['all', 'lit', 'dark'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    aria-pressed={roomFilter === f}
                    className={`house-filter-key${roomFilter === f ? ' house-filter-key-active' : ''}`}
                    onClick={() => {
                      playHouseSound('switch');
                      setRoomFilter(f);
                    }}
                  >
                    {f === 'all' ? 'All' : f === 'lit' ? 'Lit' : 'Dark'}
                  </button>
                ))}
              </div>
            </div>
            {filteredRooms.length === 0 ? (
              <p className="house-sticky house-sticky-inline text-xs">
                {containers.length === 0
                  ? 'No containers reported inside this house.'
                  : `No ${roomFilter === 'lit' ? 'lit' : 'dark'} rooms right now.`}
              </p>
            ) : (
              <div className="house-room-list" role="region" aria-label="Container rooms" tabIndex={0}>
                {filteredRooms.map((c) => {
                  const isRunning = c.state === 'running';
                  const bad = c.health === 'unhealthy' || c.state === 'restarting';
                  return (
                    <div key={c.id} className="house-plaque">
                      <span
                        aria-hidden="true"
                        className={`house-lantern-dot${bad ? ' house-lantern-dot-bad' : isRunning ? ' house-lantern-dot-lit' : ''}`}
                      />
                      <div className="house-plaque-body">
                        <div className="house-plaque-title">{privacy.redactText(c.name)}</div>
                        <div className="house-plaque-sub">{privacy.redactText(c.image)}</div>
                      </div>
                      <span className={`house-dymo ${bad ? 'house-dymo-crimson' : isRunning ? 'house-dymo-olive' : 'house-dymo-dark'}`}>
                        {c.health === 'unhealthy' ? 'Unhealthy' : c.state}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {show('apps') && (
          <section className="house-wing">
            <div className="house-wing-head">
              <span className="house-dymo house-dymo-amber">House Bookshelf</span>
              <span className="house-wing-meta">{apps.length} volume{apps.length === 1 ? '' : 's'}</span>
            </div>
            {apps.length === 0 ? (
              <p className="house-sticky house-sticky-inline text-xs">No bound apps cataloged in this house yet.</p>
            ) : (
              <div className="house-books-grid">
                {apps.map((app, i) => {
                  const health = appHealth[app.id];
                  const state = health?.state ?? (health?.reachable ? 'healthy' : 'pending');
                  const tone = state === 'healthy' || state === 'basic'
                    ? 'house-dymo-olive'
                    : state === 'degraded'
                      ? 'house-dymo-amber'
                      : state === 'offline'
                        ? 'house-dymo-crimson'
                        : 'house-dymo-dark';
                  const statusLabel = state === 'healthy' || state === 'basic'
                    ? 'Open'
                    : state === 'degraded'
                      ? 'Degraded'
                      : state === 'offline'
                        ? 'Dark'
                        : 'Pending';
                  return (
                    <div key={app.id} className="house-volume-card" style={{ backgroundColor: BOOK_SPINES[i % BOOK_SPINES.length] }}>
                      <div className="house-volume-top">
                        <span className="house-volume-title">{privacy.redactText(app.name)}</span>
                        <span className={`house-dymo ${tone}`}>{statusLabel}</span>
                      </div>
                      <p className="house-volume-note">{privacy.redactText(app.description || safeHostLabel(app.url))}</p>
                      <div className="house-volume-foot">
                        <span className="font-mono text-[11px] opacity-85 truncate">{privacy.redactText(safeHostLabel(app.url))}</span>
                        <a
                          href={app.url}
                          target="_blank"
                          rel="noreferrer"
                          className="house-volume-link"
                          onClick={() => playHouseSound('page')}
                        >
                          Visit <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {show('jobs') && (
          <section className="house-wing">
            <div className="house-wing-head">
              <span className="house-dymo house-dymo-olive">Railway Timetable</span>
              <span className="house-wing-meta">{jobs.length} run{jobs.length === 1 ? '' : 's'}</span>
            </div>
            {jobs.length === 0 ? (
              <p className="house-sticky house-sticky-inline text-xs">No scheduled trains stop at this house.</p>
            ) : (
              <div className="house-timetable" role="region" aria-label="Node job timetable" tabIndex={0}>
                {jobs.map((job) => {
                  const statusTone = job.status === 'running'
                    ? 'house-dymo-amber'
                    : job.status === 'failed'
                      ? 'house-dymo-crimson'
                      : job.status === 'active'
                        ? 'house-dymo-olive'
                        : 'house-dymo-dark';
                  return (
                    <div key={job.id} className="house-flap-row">
                      <div className="house-flap-head">
                        <span className="house-flap-name">{privacy.redactText(job.name)}</span>
                        <span className={`house-dymo ${statusTone}`}>{job.status}</span>
                      </div>
                      <div className="house-flap-meta">
                        <span className="font-mono">{privacy.redactText(job.schedule)}</span>
                        {job.nextRunRelative && <span>Next: {job.nextRunRelative}</span>}
                        {job.lastRunRelative && <span>Last: {job.lastRunRelative}</span>}
                      </div>
                      {job.description && (
                        <p className="house-sticky house-sticky-inline text-xs">{privacy.redactText(job.description)}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {show('files') && (
          <section className="house-wing house-wing-wide">
            <div className="house-wing-head">
              <span className="house-dymo house-dymo-dark">Wire &amp; Filing Cabinet</span>
              <span className="house-wing-meta font-mono">{privacy.redactText(fileListing?.path ?? filePath)}</span>
            </div>
            {matchingPeers.length > 0 && (
              <div className="house-wire-row">
                {matchingPeers.map((p) => {
                  const key = p.tailscaleIp || p.dnsName || p.hostName;
                  const mode = !p.online ? 'off-hook' : p.curAddr ? 'direct copper' : p.relay && !p.isSelf ? `relay ${p.relay}` : 'exchange live';
                  return (
                    <div key={key} className="house-wire-card">
                      <ExchangeTelephone kind={p.os.toLowerCase().includes('android') ? 'field' : 'desk'} online={p.online} />
                      <div className="house-plaque-body">
                        <div className="house-plaque-title">{privacy.redactHostName(key, p.hostName)}</div>
                        <div className="house-plaque-sub">{privacy.redactIp(p.tailscaleIp)} · {mode}</div>
                      </div>
                      <span className={`house-dymo ${p.online ? 'house-dymo-olive' : 'house-dymo-crimson'}`}>
                        {p.online ? 'Live' : 'Dark'}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="house-cabinet-inline">
              <div className="house-cabinet-bar">
                <button
                  type="button"
                  disabled={!fileListing?.parentPath}
                  className="volume-tag"
                  onClick={() => {
                    if (!fileListing?.parentPath) return;
                    playHouseSound('drawer');
                    setFilePath(fileListing.parentPath);
                  }}
                >
                  <ArrowLeft className="w-3 h-3" aria-hidden="true" /> Up
                </button>
                <span className="font-mono text-xs opacity-80 truncate">{privacy.redactText(fileListing?.path ?? filePath)}</span>
              </div>
              {fileLoading ? (
                <p className="text-xs italic opacity-75">Pulling open the oak drawer…</p>
              ) : fileNote ? (
                <p className="house-sticky house-sticky-inline text-xs">{fileNote}</p>
              ) : !fileListing || fileListing.entries.length === 0 ? (
                <p className="house-sticky house-sticky-inline text-xs">This drawer holds no folders or papers.</p>
              ) : (
                <div className="house-drawer-list">
                  {fileListing.entries.slice(0, 18).map((entry) => {
                    const isDir = entry.kind === 'dir' || entry.isDir;
                    return isDir ? (
                      <button
                        key={entry.path}
                        type="button"
                        className="house-drawer-item house-drawer-dir"
                        onClick={() => {
                          playHouseSound('drawer');
                          setFilePath(entry.path);
                        }}
                      >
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
          </section>
        )}
      </div>
    </div>
  );
}

export default function OldHouse({
  servers = [],
  hosts = {},
  containers = [],
  apps = [],
  appHealth = {},
  tailscalePeers = [],
  jobs = [],
  demoMode = false,
  staticMode = false,
  unreadNotifications = 0,
  jobsFailedCount = 0,
  jobsRunningCount = 0,
  auditCriticalCount = 0,
  auditWarningCount = 0,
  onCall,
  onBrowse,
  onOpenJobs,
  onOpenNotifications,
  onOpenAudit,
}: OldHouseProps) {
  const privacy = usePrivacy();
  const [soundOn, setSoundOn] = useHouseSound();
  const [lampsDim, setLampsDim] = useState(false);
  const [petted, setPetted] = useState(false);
  const [wound, setWound] = useState(0);
  const [activeStop, setActiveStop] = useState<ActiveStop | null>(null);
  const [webglOk, setWebglOk] = useState(() => canCreateWebGLContext());
  const [viewMode, setViewMode] = useState<'3d' | '2d'>(() => (canCreateWebGLContext() ? '3d' : '2d'));
  const [enteredHouseId, setEnteredHouseId] = useState<string | null>(null);
  const [enteredLibrary, setEnteredLibrary] = useState(false);
  const [activeShelf, setActiveShelf] = useState<AppCategory | 'all'>('all');
  const [activeRoom3D, setActiveRoom3D] = useState<HouseRoomId | null>(null);
  const [dossierTab, setDossierTab] = useState<DossierTab>('all');

  const handleSelectRoom3D = useCallback((room: HouseRoomId) => {
    setActiveRoom3D(room);
    if (room === 'boiler') setDossierTab('stats');
    else if (room === 'parlor') setDossierTab('rooms');
    else if (room === 'study') setDossierTab('apps');
    else setDossierTab('jobs');
  }, []);

  const handleSelectVillageStop = useCallback((stop: ActiveStop) => {
    setActiveStop(stop);
    if (stop.kind === 'house') {
      setEnteredHouseId(stop.id);
      setEnteredLibrary(false);
      setActiveRoom3D(null);
      setDossierTab('all');
    } else if (stop.id === 'library') {
      setEnteredLibrary(true);
      setEnteredHouseId(null);
      setActiveShelf('all');
    } else {
      setEnteredHouseId(null);
      setEnteredLibrary(false);
    }
  }, []);

  const handleWebglUnavailable = useCallback(() => {
    setWebglOk(false);
    setViewMode('2d');
  }, []);

  const dwellings = useMemo(() => servers.map((server, idx) => {
    const archetype = pickArchetype(server, idx);
    const telemetry = hosts[server.id];
    const srvContainers = containers.filter((c) => c.serverId === server.id);
    const running = srvContainers.filter((c) => c.state === 'running').length;
    const total = srvContainers.length;
    const name = privacy.redactHostName(server.id, server.name);
    return {
      server,
      archetype,
      telemetry,
      running,
      total,
      name,
      cpu: clampPct(telemetry?.cpuPercent),
      ram: clampPct(telemetry?.memoryPercent),
      disk: clampPct(telemetry?.diskPercent),
      tempC: telemetry?.temperatureC ?? null,
      litRatio: total > 0 ? running / total : telemetry?.online ? 1 : 0,
      story: buildHouseStory(archetype, server, telemetry, running, total, name),
    };
  }), [servers, hosts, containers, privacy]);

  const defaultHouseId = dwellings[0]?.server.id ?? null;
  const effectiveStop = useMemo<ActiveStop | null>(() => (
    activeStop ?? (defaultHouseId ? { kind: 'house', id: defaultHouseId } : null)
  ), [activeStop, defaultHouseId]);

  const activeHouse = effectiveStop?.kind === 'house'
    ? dwellings.find((d) => d.server.id === effectiveStop.id) ?? dwellings[0] ?? null
    : null;

  const appsReachable = apps.filter((a) => {
    const h = appHealth[a.id];
    return Boolean(h && (h.reachable === true || h.state === 'healthy' || h.state === 'basic' || h.state === 'degraded'));
  }).length;
  const peersOnline = tailscalePeers.filter((p) => p.online).length;
  const directPeers = tailscalePeers.filter((p) => p.online && Boolean(p.curAddr)).length;
  const derpPeers = tailscalePeers.filter((p) => p.online && !p.curAddr && !p.isSelf && Boolean(p.relay)).length;
  const policeTone = auditCriticalCount > 0 ? 'crit' : auditWarningCount > 0 ? 'warn' : 'ok';
  const policeLabel = auditCriticalCount > 0 ? `${auditCriticalCount} crit` : auditWarningCount > 0 ? `${auditWarningCount} warn` : 'Watch clear';
  const policeLantern = policeTone === 'crit' ? '#f06458' : policeTone === 'warn' ? '#f4bd58' : '#73cbb3';
  const ridgeWire = 'M192 104Q244 134 295 120Q446 154 600 96Q694 140 785 120Q892 140 996 112';

  const handlePet = () => {
    playHouseSound('purr');
    setPetted(true);
    window.setTimeout(() => setPetted(false), 900);
  };

  const renderCivicInterior = (civic: CivicId) => {
    if (civic === 'library') {
      const shelfLabels: Record<AppCategory, string> = {
        media: 'Media Wing',
        photos: 'Photo Archive',
        observability: 'Observatory',
        productivity: 'Study & Ledger',
        network: 'Telegraph Atlas',
      };
      const visibleApps = activeShelf === 'all' ? apps : apps.filter((a) => a.category === activeShelf);
      return (
        <div className="civic-interior civic-library">
          <div className="civic-story w-full">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="house-dymo house-dymo-amber">Village Library</span>
                <span className="house-dymo house-dymo-dark">{appsReachable}/{apps.length} volumes lit</span>
              </div>
              <div className="house-inline-filters" role="group" aria-label="Filter library shelf">
                <button
                  type="button"
                  aria-pressed={activeShelf === 'all'}
                  className={`house-filter-key${activeShelf === 'all' ? ' house-filter-key-active' : ''}`}
                  onClick={() => {
                    playHouseSound('page');
                    setActiveShelf('all');
                  }}
                >
                  All Shelves
                </button>
                {(Object.keys(shelfLabels) as AppCategory[]).filter((cat) => apps.some((a) => a.category === cat)).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    aria-pressed={activeShelf === cat}
                    className={`house-filter-key${activeShelf === cat ? ' house-filter-key-active' : ''}`}
                    onClick={() => {
                      playHouseSound('page');
                      setActiveShelf(cat);
                    }}
                  >
                    {shelfLabels[cat]}
                  </button>
                ))}
              </div>
            </div>
            <p className="house-story-text">
              {visibleApps.length === 0
                ? 'This shelf stands ready for your first cataloged volume.'
                : activeShelf === 'all'
                  ? `Showing all ${visibleApps.length} cataloged volumes across separate carved oak bookshelves — click any shelf above or open a book directly below.`
                  : `${shelfLabels[activeShelf]} holds ${visibleApps.length} volume${visibleApps.length === 1 ? '' : 's'} on this shelf.`}
            </p>
            {visibleApps.length > 0 && (
              <div className="house-books-grid pt-1">
                {visibleApps.map((app, i) => {
                  const health = appHealth[app.id];
                  const state = health?.state ?? (health?.reachable ? 'healthy' : 'pending');
                  const tone = state === 'healthy' || state === 'basic'
                    ? 'house-dymo-olive'
                    : state === 'degraded'
                      ? 'house-dymo-amber'
                      : state === 'offline'
                        ? 'house-dymo-crimson'
                        : 'house-dymo-dark';
                  const statusLabel = state === 'healthy' || state === 'basic' ? 'Open' : state === 'degraded' ? 'Degraded' : state === 'offline' ? 'Dark' : 'Pending';
                  const hostSrv = servers.find((s) => s.id === app.serverId);
                  return (
                    <div key={app.id} className="house-volume-card" style={{ backgroundColor: BOOK_SPINES[i % BOOK_SPINES.length] }}>
                      <div className="house-volume-top">
                        <span className="house-volume-title">{privacy.redactText(app.name)}</span>
                        <span className={`house-dymo ${tone}`}>{statusLabel}</span>
                      </div>
                      <p className="house-volume-note">{privacy.redactText(app.description || safeHostLabel(app.url))}</p>
                      <div className="house-volume-foot">
                        <span className="font-mono text-[11px] opacity-85 truncate">
                          {hostSrv ? privacy.redactHostName(hostSrv.id, hostSrv.name) : privacy.redactText(safeHostLabel(app.url))}
                        </span>
                        <a
                          href={app.url}
                          target="_blank"
                          rel="noreferrer"
                          className="house-volume-link"
                          onClick={() => playHouseSound('page')}
                        >
                          Visit <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      );
    }

    if (civic === 'callbox') {
      return (
        <div className="civic-interior civic-callbox">
          <div className="civic-story">
            <div className="flex flex-wrap items-center gap-2">
              <span className="house-dymo house-dymo-crimson">Telephone Call Box</span>
              <span className="house-dymo house-dymo-dark">{peersOnline}/{tailscalePeers.length} lines live</span>
            </div>
            <p className="house-story-text">
              {tailscalePeers.length === 0
                ? 'The brass switchboard waits for the first telephone line across the valley.'
                : `${peersOnline} of ${tailscalePeers.length} telephones answer on the wire tonight — ${directPeers} connected by direct copper${derpPeers > 0 ? ` and ${derpPeers} routed via relay` : ''}.`}
            </p>
            {tailscalePeers.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {tailscalePeers.slice(0, 8).map((p) => {
                  const key = p.tailscaleIp || p.dnsName || p.hostName;
                  const state = !p.online ? 'dark' : p.curAddr ? 'direct' : p.relay && !p.isSelf ? 'relay' : 'live';
                  return (
                    <span key={key} className={`house-dymo ${p.online ? 'house-dymo-olive' : 'house-dymo-dark'}`}>
                      {privacy.redactHostName(key, p.hostName)} · {state}
                    </span>
                  );
                })}
              </div>
            )}
          </div>
          <div className="civic-actions">
            <button
              type="button"
              className="workspace-primary inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs cursor-pointer"
              onClick={() => {
                playHouseSound('dial');
                onCall();
              }}
            >
              Open telephone exchange <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      );
    }

    if (civic === 'station') {
      return (
        <div className="civic-interior civic-station">
          <div className="civic-story">
            <div className="flex flex-wrap items-center gap-2">
              <span className="house-dymo house-dymo-olive">Railway Station</span>
              <span className={`house-dymo ${jobsFailedCount > 0 ? 'house-dymo-crimson' : jobsRunningCount > 0 ? 'house-dymo-amber' : 'house-dymo-dark'}`}>
                {jobsRunningCount > 0 ? `${jobsRunningCount} running` : jobsFailedCount > 0 ? `${jobsFailedCount} delayed` : 'Parked · Idle'}
              </span>
            </div>
            <p className="house-story-text">
              {jobsRunningCount > 0
                ? `The steam locomotive is out on the village line right now pulling ${jobsRunningCount} active job${jobsRunningCount === 1 ? '' : 's'}${jobsFailedCount > 0 ? `, while ${jobsFailedCount} failed run${jobsFailedCount === 1 ? ' waits' : 's wait'} at the siding` : ''}.`
                : jobsFailedCount > 0
                  ? `The locomotive waits parked at the platform — ${jobsFailedCount} scheduled run${jobsFailedCount === 1 ? ' is' : 's are'} delayed and need inspection on the departure board.`
                  : `The locomotive rests quietly beside the platform with no jobs running right now across ${dwellings.length} village platform${dwellings.length === 1 ? '' : 's'}.`}
            </p>
          </div>
          {onOpenJobs && (
            <div className="civic-actions">
              <button
                type="button"
                className="workspace-primary inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs cursor-pointer"
                onClick={() => {
                  playHouseSound('clack');
                  onOpenJobs(undefined);
                }}
              >
                Open departure board <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      );
    }

    if (civic === 'postoffice') {
      return (
        <div className="civic-interior civic-postoffice">
          <div className="civic-story">
            <div className="flex flex-wrap items-center gap-2">
              <span className="house-dymo house-dymo-dark">Village Post Office</span>
              <span className={`house-dymo ${unreadNotifications > 0 ? 'house-dymo-amber' : 'house-dymo-olive'}`}>
                {unreadNotifications > 0 ? `${unreadNotifications} unread` : 'All sorted'}
              </span>
            </div>
            <p className="house-story-text">
              {unreadNotifications > 0
                ? `The red flag is raised outside — ${unreadNotifications} unread dispatch${unreadNotifications === 1 ? '' : 'es'} sit in the front pigeonhole waiting for your stamp.`
                : 'Every pigeonhole is sorted and stamped; the Porchlight Gazette reports a quiet night.'}
            </p>
          </div>
          {onOpenNotifications && (
            <div className="civic-actions">
              <button
                type="button"
                className="workspace-primary inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs cursor-pointer"
                onClick={() => {
                  playHouseSound('bell');
                  onOpenNotifications();
                }}
              >
                Read the Gazette <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      );
    }

    return (
      <div className="civic-interior civic-police">
        <div className="civic-story">
          <div className="flex flex-wrap items-center gap-2">
            <span className="house-dymo house-dymo-dark">Police Watch-House</span>
            <span className={`house-dymo ${policeTone === 'crit' ? 'house-dymo-crimson' : policeTone === 'warn' ? 'house-dymo-amber' : 'house-dymo-olive'}`}>
              {policeLabel}
            </span>
          </div>
          <p className="house-story-text">
            {auditCriticalCount > 0
              ? `The red watch lantern glows tonight — ${auditCriticalCount} critical finding${auditCriticalCount === 1 ? '' : 's'} and ${auditWarningCount} warning${auditWarningCount === 1 ? '' : 's'} need attention inside the Constable's ledger.`
              : auditWarningCount > 0
                ? `The amber lamp warns of ${auditWarningCount} advisory note${auditWarningCount === 1 ? '' : 's'} logged during the latest strictly read-only patrol.`
                : 'Both watch lanterns burn calm green tonight — no open warnings or critical findings on the latest patrol.'}
          </p>
        </div>
        {onOpenAudit && (
          <div className="civic-actions">
            <button
              type="button"
              className="workspace-primary inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs cursor-pointer"
              onClick={() => {
                playHouseSound('switch');
                onOpenAudit();
              }}
            >
              Open watch ledger <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    );
  };

  const enteredHouse = enteredHouseId
    ? dwellings.find((d) => d.server.id === enteredHouseId) ?? null
    : null;

  return (
    <div className="house-compound">
      {webglOk && viewMode === '3d' ? (
        <Village3DBoundary onError={handleWebglUnavailable}>
          <React.Suspense
            fallback={(
              <div className="village-3d-shell village-3d-loading">
                <span className="house-dymo house-dymo-dark">Raising the twilight village…</span>
              </div>
            )}
          >
            {enteredHouse ? (
              <HouseInterior3D
                server={enteredHouse.server}
                displayName={enteredHouse.name}
                archetypeLabel={ARCHETYPE_TITLES[enteredHouse.archetype]}
                telemetry={enteredHouse.telemetry}
                containers={containers.filter((c) => c.serverId === enteredHouse.server.id)}
                apps={apps.filter((a) => a.serverId === enteredHouse.server.id)}
                appHealth={appHealth}
                jobs={jobs.filter((j) => j.serverId === enteredHouse.server.id)}
                peers={tailscalePeers.filter((p) =>
                  p.tailscaleIp === enteredHouse.server.tailscaleIp ||
                  p.hostName.toLowerCase() === enteredHouse.server.name.toLowerCase() ||
                  p.hostName.toLowerCase() === enteredHouse.server.id.toLowerCase(),
                )}
                demoMode={demoMode}
                staticMode={staticMode}
                activeRoom={activeRoom3D}
                onSelectRoom={handleSelectRoom3D}
                onBackToVillage={() => {
                  setEnteredHouseId(null);
                  setActiveRoom3D(null);
                }}
                onUnavailable={handleWebglUnavailable}
              />
            ) : enteredLibrary ? (
              <Library3D
                apps={apps}
                appHealth={appHealth}
                activeShelf={activeShelf}
                onSelectShelf={setActiveShelf}
                onBackToVillage={() => {
                  setEnteredLibrary(false);
                  setActiveShelf('all');
                }}
                onUnavailable={handleWebglUnavailable}
              />
            ) : (
              <Village3D
                houses={dwellings.slice(0, 3).map((d) => ({
                  id: d.server.id,
                  name: d.name,
                  title: ARCHETYPE_TITLES[d.archetype],
                  archetype: d.archetype,
                  online: Boolean(d.telemetry?.online),
                  cpu: d.cpu,
                  ram: d.ram,
                  disk: d.disk,
                  tempC: d.tempC,
                  litRatio: d.litRatio,
                }))}
                appsTotal={apps.length}
                appsReachable={appsReachable}
                peersOnline={peersOnline}
                peersTotal={tailscalePeers.length}
                jobsFailed={jobsFailedCount}
                jobsRunning={jobsRunningCount}
                unreadMail={unreadNotifications}
                auditCrit={auditCriticalCount}
                auditWarn={auditWarningCount}
                activeStop={effectiveStop}
                onSelectStop={handleSelectVillageStop}
                onUnavailable={handleWebglUnavailable}
                onToggle2D={() => setViewMode('2d')}
              />
            )}
          </React.Suspense>
        </Village3DBoundary>
      ) : (
        <div className="village-map-frame" role="region" aria-label="Village map">
          {webglOk && (
            <div className="village-2d-bar">
              <span className="house-dymo house-dymo-dark">Porchlight Village · 2D Map</span>
              <button
                type="button"
                className="volume-tag"
                onClick={() => {
                  playHouseSound('switch');
                  setViewMode('3d');
                }}
              >
                3D Map
              </button>
            </div>
          )}
          <div className="village-map-scroll" data-swipe-ignore="true">
          <div className="village-map-canvas">
            <VillageTerrainSvg activeWire={ridgeWire} />

            {/* Upper Ridge: up to 3 Homesteads sitting directly on the hillside */}
            {dwellings.slice(0, 3).map((d, idx) => {
              const spot = HOUSE_MAP_SPOTS[idx];
              const isSelected = activeHouse?.server.id === d.server.id;
              return (
                <button
                  key={d.server.id}
                  type="button"
                  aria-pressed={isSelected}
                  style={{ left: `${spot.x}%`, top: `${spot.y}%` }}
                  onClick={() => {
                    playHouseSound(d.archetype === 'cabin' ? 'lamp' : d.archetype === 'watchtower' ? 'bell' : 'door');
                    setActiveStop({ kind: 'house', id: d.server.id });
                  }}
                  className={`map-hotspot${isSelected ? ' map-hotspot-active' : ''}`}
                >
                  <HouseSilhouette
                    archetype={d.archetype}
                    online={Boolean(d.telemetry?.online)}
                    cpu={d.cpu}
                    ram={d.ram}
                    disk={d.disk}
                    litRatio={d.litRatio}
                    tempC={d.tempC}
                  />
                  <span className="house-dymo house-dymo-dark map-pin-title">{d.name}</span>
                  <span className="map-pin-sub">{ARCHETYPE_TITLES[d.archetype]}</span>
                </button>
              );
            })}

            {/* Village Street: 5 frameless civic buildings placed along the road & rails */}
            <button
              type="button"
              style={{ left: '12%', top: '65%' }}
              aria-pressed={effectiveStop?.kind === 'civic' && effectiveStop.id === 'library'}
              className={`map-hotspot${effectiveStop?.kind === 'civic' && effectiveStop.id === 'library' ? ' map-hotspot-active' : ''}`}
              onClick={() => {
                playHouseSound('page');
                setActiveStop({ kind: 'civic', id: 'library' });
              }}
            >
              <svg className="map-building-svg" viewBox="0 0 96 76" aria-hidden="true">
                <path d="M8 32L48 10l40 22Z" fill="#6b3b26" stroke="#150e09" strokeWidth="2.2" strokeLinejoin="round" />
                <path d="M18 32h60v36H18Z" fill="#4f3525" stroke="#150e09" strokeWidth="2.2" />
                <rect x="26" y="40" width="12" height="18" rx="6" fill={appsReachable > 0 ? '#ffd278' : '#26211e'} stroke="#1a110b" strokeWidth="1.5" />
                <rect x="58" y="40" width="12" height="18" rx="6" fill={appsReachable > 0 ? '#ffca66' : '#26211e'} stroke="#1a110b" strokeWidth="1.5" />
                <path d="M41 68V50a7 7 0 0 1 14 0v18Z" fill="#2c4e44" stroke="#140d09" strokeWidth="1.8" />
                <line x1="20" y1="36" x2="76" y2="36" stroke="#c8924d" strokeWidth="2" />
                <path d="M29 56v-6M32 56v-7M35 56v-5M61 56v-6M64 56v-7M67 56v-5" stroke="#5c2b22" strokeWidth="1.8" />
              </svg>
              <span className="house-dymo house-dymo-amber map-pin-title">Library</span>
              <span className="map-pin-sub">{apps.length > 0 ? `${appsReachable}/${apps.length} open` : 'Apps'}</span>
            </button>

            <button
              type="button"
              style={{ left: '31%', top: '57%' }}
              aria-pressed={effectiveStop?.kind === 'civic' && effectiveStop.id === 'callbox'}
              className={`map-hotspot${effectiveStop?.kind === 'civic' && effectiveStop.id === 'callbox' ? ' map-hotspot-active' : ''}`}
              onClick={() => {
                playHouseSound('dial');
                setActiveStop({ kind: 'civic', id: 'callbox' });
              }}
            >
              <svg className="map-building-svg map-callbox-svg" viewBox="0 0 72 80" aria-hidden="true">
                <path d="M20 22a16 10 0 0 1 32 0Z" fill="#82291e" stroke="#140d09" strokeWidth="2" />
                <rect x="19" y="22" width="34" height="50" rx="2" fill="#953024" stroke="#140d09" strokeWidth="2.2" />
                <rect x="24" y="16" width="24" height="5" rx="1" fill="#ffe194" stroke="#1a110b" strokeWidth="1" />
                {[24, 37].map((x) => [27, 41, 55].map((y) => (
                  <rect key={`${x}-${y}`} x={x} y={y} width="10" height="10" fill="#ffcf75" opacity="0.78" stroke="#2f1410" strokeWidth="1.3" />
                )))}
                <circle cx="48" cy="49" r="1.9" fill="#f0bc68" />
              </svg>
              <span className="house-dymo house-dymo-crimson map-pin-title">Call Box</span>
              <span className="map-pin-sub">{tailscalePeers.length > 0 ? `${peersOnline}/${tailscalePeers.length} live` : 'Tailmesh'}</span>
            </button>

            <button
              type="button"
              style={{ left: '53%', top: '66%' }}
              aria-pressed={effectiveStop?.kind === 'civic' && effectiveStop.id === 'postoffice'}
              className={`map-hotspot${effectiveStop?.kind === 'civic' && effectiveStop.id === 'postoffice' ? ' map-hotspot-active' : ''}`}
              onClick={() => {
                playHouseSound('bell');
                setActiveStop({ kind: 'civic', id: 'postoffice' });
              }}
            >
              <svg className="map-building-svg" viewBox="0 0 96 76" aria-hidden="true">
                <path d="M14 30L48 12l34 18Z" fill="#6b3525" stroke="#140d09" strokeWidth="2.2" />
                <rect x="20" y="30" width="52" height="38" fill="#573a29" stroke="#140d09" strokeWidth="2.2" />
                <rect x="28" y="39" width="16" height="14" fill="#ffcf75" stroke="#1a110b" strokeWidth="1.6" />
                <rect x="50" y="42" width="14" height="26" fill="#2b4e43" stroke="#140d09" strokeWidth="1.8" />
                <rect x="54" y="54" width="6" height="2.2" fill="#e5b363" />
                <rect x="76" y="44" width="10" height="24" rx="4" fill="#a23226" stroke="#140d09" strokeWidth="1.8" />
                <rect x="78" y="51" width="6" height="2" fill="#170f0a" />
                {unreadNotifications > 0 && (
                  <g>
                    <line x1="86" y1="48" x2="86" y2="33" stroke="#e5b363" strokeWidth="1.8" />
                    <path d="M86 33l8 3.5-8 3.5Z" fill="#f0b958" stroke="#2c1709" strokeWidth="1" />
                  </g>
                )}
              </svg>
              <span className="house-dymo house-dymo-dark map-pin-title">Post Office</span>
              <span className="map-pin-sub">{unreadNotifications > 0 ? `${unreadNotifications} unread` : 'All sorted'}</span>
            </button>

            <button
              type="button"
              style={{ left: '71%', top: '59%' }}
              aria-pressed={effectiveStop?.kind === 'civic' && effectiveStop.id === 'police'}
              className={`map-hotspot${effectiveStop?.kind === 'civic' && effectiveStop.id === 'police' ? ' map-hotspot-active' : ''}`}
              onClick={() => {
                playHouseSound('switch');
                setActiveStop({ kind: 'civic', id: 'police' });
              }}
            >
              <svg className="map-building-svg" viewBox="0 0 96 76" aria-hidden="true">
                <rect x="20" y="20" width="56" height="48" fill="#43403b" stroke="#141210" strokeWidth="2.2" />
                <path d="M14 20h68v6H14Z" fill="#595047" stroke="#141210" strokeWidth="2" />
                <circle cx="48" cy="33" r="6" fill="#cf9c50" stroke="#1e150c" strokeWidth="1.4" />
                {[29, 67].map((cx) => (
                  <g key={cx}>
                    <circle cx={cx} cy="52" r="9" fill={policeLantern} opacity={policeTone === 'ok' ? 0.25 : 0.45} />
                    <rect x={cx - 3.5} y="47" width="7" height="10" rx="2" fill={policeLantern} stroke="#1a1614" strokeWidth="1.4" />
                  </g>
                ))}
                <path d="M39 68V48a9 9 0 0 1 18 0v20Z" fill="#23373d" stroke="#141210" strokeWidth="2" />
              </svg>
              <span className={`house-dymo map-pin-title ${policeTone === 'crit' ? 'house-dymo-crimson' : policeTone === 'warn' ? 'house-dymo-amber' : 'house-dymo-olive'}`}>
                Police Box
              </span>
              <span className="map-pin-sub">{policeLabel}</span>
            </button>

            <button
              type="button"
              style={{ left: '87%', top: '76%' }}
              aria-pressed={effectiveStop?.kind === 'civic' && effectiveStop.id === 'station'}
              className={`map-hotspot${effectiveStop?.kind === 'civic' && effectiveStop.id === 'station' ? ' map-hotspot-active' : ''}`}
              onClick={() => {
                playHouseSound('clack');
                setActiveStop({ kind: 'civic', id: 'station' });
              }}
            >
              <svg className="map-building-svg map-station-svg" viewBox="0 0 118 76" aria-hidden="true">
                <path d="M22 24L59 8l37 16Z" fill="#4f3b2e" stroke="#140d09" strokeWidth="2.2" />
                <circle cx="59" cy="20" r="6" fill="#ebd6aa" stroke="#b98344" strokeWidth="1.6" />
                <path d="M59 20v-3.5M59 20l2.5 1.5" stroke="#2b190d" strokeWidth="1.3" strokeLinecap="round" />
                <rect x="26" y="26" width="66" height="28" fill="#433227" stroke="#140d09" strokeWidth="2" />
                <rect x="16" y="34" width="86" height="5" fill="#325247" stroke="#140d09" strokeWidth="1.6" />
                {[34, 53, 72].map((x) => (
                  <rect key={x} x={x} y="41" width="12" height="10" fill={jobsFailedCount > 0 ? '#e57762' : '#ffcf72'} stroke="#1a110b" strokeWidth="1.4" />
                ))}
                {/* Locomotive + tender resting on the station track */}
                <rect x="6" y="54" width="24" height="10" rx="2" fill="#25201d" stroke="#0d0907" strokeWidth="1.6" />
                <rect x="6" y="48" width="10" height="8" fill="#7d2f22" stroke="#0d0907" strokeWidth="1.3" />
                <rect x="24" y="49" width="4" height="6" fill="#2b2420" stroke="#0d0907" strokeWidth="1.1" />
                <circle className="village-train-steam" cx="26" cy="44" r="3.4" fill="#e5dac2" opacity="0.72" />
                <rect x="34" y="56" width="18" height="8" rx="1.5" fill="#3e2c21" stroke="#0d0907" strokeWidth="1.4" />
                {[10, 18, 26, 39, 47].map((cx) => (
                  <circle key={cx} cx={cx} cy="65" r="2.7" fill="#a87039" stroke="#140d09" strokeWidth="1" />
                ))}
              </svg>
              <span className="house-dymo house-dymo-olive map-pin-title">Station</span>
              <span className="map-pin-sub">{jobsRunningCount > 0 ? `${jobsRunningCount} running` : jobsFailedCount > 0 ? `${jobsFailedCount} delayed` : 'Parked'}</span>
            </button>
          </div>
        </div>
        <p className="village-map-hint">Click any house or landmark on the map to step inside its story · drag sideways on small screens</p>
        </div>
      )}

      {/* Entered building view: when inside the 3D house, all stats/objects live directly inside the 3D map */}
      {!enteredHouse && (
      <div className="house-interior-anchor">
      {effectiveStop?.kind === 'civic' ? (
        renderCivicInterior(effectiveStop.id)
      ) : (
        <>
          <div
            className="house-interior-frame"
            style={activeHouse ? { backgroundColor: ARCHETYPE_TINTS[activeHouse.archetype] } : undefined}
          >
            <div className={`house-interior${lampsDim ? ' house-interior-dim' : ''}`}>
              <Lamplight dimmed={lampsDim} />
              <button
                type="button"
                className="house-books"
                onClick={() => {
                  playHouseSound('page');
                  onBrowse();
                }}
                aria-label="Bookcase: open Apps"
                title="Open the app diary"
              >
                <Bookshelf />
              </button>
              <div className="house-window-slot">
                <MoonWindow petted={petted} />
                <button
                  type="button"
                  className="house-cat-btn"
                  onClick={handlePet}
                  aria-label="Window cat"
                  title="Pet the cat"
                />
              </div>
              <div className="house-hearth-slot">
                <Hearth wound={wound} />
                <button
                  type="button"
                  className="house-clock-btn"
                  onClick={() => {
                    playHouseSound('chime');
                    setWound((n) => n + 1);
                  }}
                  aria-label="Mantel clock"
                  title="Chime and wind the mantel clock"
                />
              </div>
              <Telephone onCall={onCall} />
              <FrontDoor />
            </div>
          </div>

          <div className="house-room-bar" role="group" aria-label="Room controls">
            <button
              type="button"
              aria-pressed={lampsDim}
              title={lampsDim ? 'Brighten the lamps' : 'Dim the lamps'}
              onClick={() => {
                playHouseSound('lamp');
                setLampsDim((v) => !v);
              }}
            >
              {lampsDim ? 'Lamps dim' : 'Lamps lit'}
            </button>
            <button
              type="button"
              aria-pressed={soundOn}
              title={soundOn ? 'Mute Old House sounds' : 'Enable Old House sounds'}
              onClick={() => {
                const next = !soundOn;
                setSoundOn(next);
                if (next) playHouseSound('bell');
              }}
            >
              {soundOn ? <Volume2 className="w-3.5 h-3.5" aria-hidden="true" /> : <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />}
              <span>{soundOn ? 'Sound on' : 'Muted'}</span>
            </button>
          </div>

          {activeHouse && (
            <>
              <div className="house-story-card">
                <div className="house-story-copy">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="house-dymo house-dymo-crimson">{ARCHETYPE_TITLES[activeHouse.archetype]}</span>
                    <span className="house-dymo house-dymo-olive">{activeHouse.name}</span>
                    <span className="text-xs font-mono opacity-80">{privacy.redactText(activeHouse.server.role)}</span>
                  </div>
                  <p className="house-story-text">{activeHouse.story}</p>
                </div>
                {webglOk && viewMode === '3d' && !enteredHouse && (
                  <div className="house-story-actions">
                    <button
                      type="button"
                      className="volume-tag"
                      onClick={() => {
                        playHouseSound('door');
                        setEnteredHouseId(activeHouse.server.id);
                        setActiveRoom3D(null);
                        setDossierTab('all');
                      }}
                    >
                      Enter 3D rooms <ArrowRight className="w-3 h-3" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>

              <HouseDossier
                server={activeHouse.server}
                telemetry={activeHouse.telemetry}
                containers={containers.filter((c) => c.serverId === activeHouse.server.id)}
                apps={apps.filter((a) => a.serverId === activeHouse.server.id)}
                appHealth={appHealth}
                jobs={jobs.filter((j) => j.serverId === activeHouse.server.id)}
                peers={tailscalePeers}
                demoMode={demoMode}
                staticMode={staticMode}
                activeTab={dossierTab}
                onTabChange={setDossierTab}
              />
            </>
          )}
        </>
      )}
      </div>
      )}
    </div>
  );
}
