import React, { useId, useState } from 'react';
import { playHouseSound } from '../utils/oldHouseAudio';

export type HouseMeterVariant = 'furnace' | 'icebox' | 'tank' | 'thermometer' | 'lanterns' | 'bar';

function usePulse(ms = 650): [boolean, () => void] {
  const [active, setActive] = useState(false);
  const trigger = () => {
    setActive(true);
    window.setTimeout(() => setActive(false), ms);
  };
  return [active, trigger];
}

function clampReading(percent: number | null | undefined): number | null {
  if (percent === null || percent === undefined || !Number.isFinite(percent)) return null;
  return Math.max(0, Math.min(100, percent));
}

function meterProps(name: string, reading: number | null) {
  return {
    role: reading === null ? 'img' : 'meter',
    'aria-label': reading === null ? `${name} unavailable` : name,
    'aria-valuemin': reading === null ? undefined : 0,
    'aria-valuemax': reading === null ? undefined : 100,
    'aria-valuenow': reading ?? undefined,
  } as const;
}

/** Cast-iron coal boiler / furnace representing Compute / CPU load. */
function FurnaceMeter({ name, percent }: { name: string; percent: number | null }) {
  const uid = useId().replace(/:/g, '');
  const [stoked, stoke] = usePulse(700);
  const reading = clampReading(percent);
  const level = reading ?? 0;
  const coalH = 5 + (level / 100) * 35;
  const coalY = 74 - coalH;
  const glowColor = level >= 80 ? '#f05a2b' : level >= 45 ? '#e88b2e' : '#b85b2a';
  const emberCore = level >= 70 ? '#ffe092' : level >= 30 ? '#f6b352' : '#7b3e24';
  const glowOpacity = reading === null ? 0 : 0.22 + (level / 100) * 0.72;

  return (
    <svg
      className={`house-obj house-furnace${stoked ? ' house-stoked' : ''}`}
      viewBox="0 0 132 88"
      onClick={() => {
        playHouseSound('steam');
        stoke();
      }}
      {...meterProps(name, reading)}
    >
      <defs>
        <clipPath id={`fh-${uid}`}>
          <path d="M40 74V46a26 26 0 0 1 52 0v28Z" />
        </clipPath>
        <linearGradient id={`fg-${uid}`} x1="0" y1="1" x2="0" y2="0">
          <stop stopColor={emberCore} />
          <stop offset="0.58" stopColor={glowColor} />
          <stop offset="1" stopColor="#6a2010" stopOpacity="0.1" />
        </linearGradient>
      </defs>
      {/* Flue pipe & wall damper collar */}
      <rect x="54" y="2" width="24" height="16" fill="#2f241f" stroke="#160f0b" strokeWidth="2.5" />
      <rect x="50" y="13" width="32" height="5" rx="1" fill="#6b4128" stroke="#180f0b" strokeWidth="1.5" />
      <line x1="59" y1="4" x2="59" y2="12" stroke="#854a2b" strokeWidth="1.5" opacity="0.5" />
      {/* Cast-iron boiler body */}
      <rect x="20" y="18" width="92" height="63" rx="6" fill="#322823" stroke="#17100c" strokeWidth="3" />
      <rect x="25" y="23" width="82" height="53" rx="3" fill="#261e1a" stroke="#6d482d" strokeWidth="1.5" />
      {/* Rust patina streaks */}
      <path d="M27 25v14M104 25v19M31 66h10M92 68h11" stroke="#8d4425" strokeWidth="2" opacity="0.55" />
      {/* Corner iron rivets */}
      {[29, 103].flatMap((x) => [27, 72].map((y) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r="2.2" fill="#a87542" stroke="#180f0b" strokeWidth="1" />
      )))}
      {/* Cast-iron firebox arch */}
      <path d="M36 76V45a30 30 0 0 1 60 0v31Z" fill="#17100c" stroke="#7d4f2e" strokeWidth="2.5" />
      <g clipPath={`url(#fh-${uid})`}>
        <rect x="38" y="20" width="56" height="56" fill="#1a110d" />
        {reading !== null && (
          <>
            <rect
              className="house-fill"
              x="38"
              y={coalY}
              width="56"
              height={coalH + 4}
              fill={`url(#fg-${uid})`}
              opacity={glowOpacity}
            />
            <path
              className="house-flame-soft"
              d={`M42 74q8-${(coalH * 0.65).toFixed(1)} 14-${(coalH * 0.35).toFixed(1)}t16-${(coalH * 0.45).toFixed(1)}t18 ${(coalH * 0.3).toFixed(1)}V76H42Z`}
              fill={glowColor}
              opacity={Math.min(0.95, glowOpacity + 0.15)}
            />
            <path
              d="M42 73h11l4-4 8 3 9-4 8 4 8-2v6H42Z"
              fill="#352019"
              stroke="#5c2d1b"
              strokeWidth="1"
            />
          </>
        )}
      </g>
      {/* Heavy vertical grate bars */}
      {[48, 57, 66, 75, 84].map((x) => (
        <line key={x} x1={x} y1="24" x2={x} y2="75" stroke="#2c211b" strokeWidth="2.6" />
      ))}
      <line x1="38" y1="54" x2="94" y2="54" stroke="#3c2d24" strokeWidth="2.5" />
      {/* Brass nameplate latch on side */}
      <rect x="97" y="45" width="7" height="12" rx="1.5" fill="#c38e48" stroke="#261409" strokeWidth="1.2" />
      {/* Base ash lip */}
      <path d="M12 80h108v6H12Z" fill="#462d1e" stroke="#160f0b" strokeWidth="2.5" />
      <line x1="15" y1="82" x2="117" y2="82" stroke="#b57d47" strokeWidth="1" opacity="0.55" />
    </svg>
  );
}

/** Vintage 1940s cream-and-rust enamel icebox fridge representing Memory / RAM. */
function IceboxMeter({ name, percent }: { name: string; percent: number | null }) {
  const uid = useId().replace(/:/g, '');
  const [ajar, setAjar] = useState(false);
  const reading = clampReading(percent);
  const level = reading ?? 0;
  const shelfTop = 27;
  const shelfBottom = 73;
  const shelfH = shelfBottom - shelfTop;
  const fillH = (level / 100) * shelfH;
  const fillY = shelfBottom - fillH;
  const frostFill = level >= 88 ? '#d66d5c' : level >= 72 ? '#e0a458' : '#73b3a6';

  return (
    <svg
      className={`house-obj house-icebox${ajar ? ' house-ajar' : ''}`}
      viewBox="0 0 112 88"
      onClick={() => {
        playHouseSound('fridge');
        setAjar((v) => !v);
      }}
      {...meterProps(name, reading)}
    >
      <defs>
        <clipPath id={`ib-${uid}`}>
          <rect x="33" y={shelfTop} width="46" height={shelfH} rx="2" />
        </clipPath>
      </defs>
      {/* Heavy iron stub feet */}
      <rect x="29" y="79" width="11" height="7" rx="1.5" fill="#2b211c" stroke="#150e0a" strokeWidth="1.8" />
      <rect x="72" y="79" width="11" height="7" rx="1.5" fill="#2b211c" stroke="#150e0a" strokeWidth="1.8" />
      {/* Enamel refrigerator shell */}
      <rect x="24" y="6" width="64" height="74" rx="11" fill="#cab38b" stroke="#22160f" strokeWidth="3" />
      {/* Subtle rounded highlight & aged patina */}
      <path d="M35 10h42" stroke="#f4e6c7" strokeWidth="2.5" strokeLinecap="round" opacity="0.6" />
      <path d="M27 65h58v10a6 6 0 0 1-6 3H33a6 6 0 0 1-6-3Z" fill="#a7865e" opacity="0.45" />
      <path d="M30 76h14M68 74h13M26 49v12" stroke="#854428" strokeWidth="2" opacity="0.55" />
      {/* Top chrome badge */}
      <rect x="46" y="13" width="20" height="4.5" rx="2" fill="#8f5d32" stroke="#361e0e" strokeWidth="1" />
      {/* Recessed glass cutaway window showing chilled shelves */}
      <rect x="31" y="25" width="50" height="50" rx="3.5" fill="#182426" stroke="#5b432f" strokeWidth="2.5" />
      <g clipPath={`url(#ib-${uid})`}>
        <rect x="33" y={shelfTop} width="46" height={shelfH} fill="#142022" />
        {/* Chilled frost fill proportional to RAM used */}
        {reading !== null && (
          <>
            <rect
              className="house-fill"
              x="33"
              y={fillY}
              width="46"
              height={fillH + 2}
              fill={frostFill}
              opacity="0.72"
            />
            <line x1="33" y1={fillY} x2="79" y2={fillY} stroke="#f3ebd2" strokeWidth="2" opacity="0.85" />
          </>
        )}
        {/* Pantry / icebox wire shelves */}
        {[38, 50, 62].map((y) => (
          <line key={y} x1="33" y1={y} x2="79" y2={y} stroke="#231914" strokeWidth="2" opacity="0.85" />
        ))}
        {/* Diagonal glass sheen */}
        <path d="M37 27h12L35 73h-4Zm24 0h7L50 73h-6Z" fill="#e9f4ee" opacity="0.09" />
      </g>
      {/* Riveted brass latch handle */}
      <rect x="81" y="38" width="5" height="17" rx="2" fill="#c9954c" stroke="#241409" strokeWidth="1.4" />
      <circle cx="83.5" cy="40.5" r="1.4" fill="#ffe1a3" />
      {/* Door seam ticks */}
      <line x1="25" y1="22" x2="87" y2="22" stroke="#6f5339" strokeWidth="1.2" opacity="0.65" />
      {/* Side rust bracket hinges */}
      <rect x="21" y="29" width="5" height="7" rx="1" fill="#5e3d28" stroke="#180f0b" strokeWidth="1.2" />
      <rect x="21" y="59" width="5" height="7" rx="1" fill="#5e3d28" stroke="#180f0b" strokeWidth="1.2" />
    </svg>
  );
}

/** Weathered cedar rooftop water tank with side sight glass representing Storage / Disk. */
function WaterTankMeter({ name, percent }: { name: string; percent: number | null }) {
  const uid = useId().replace(/:/g, '');
  const [ripple, triggerRipple] = usePulse(650);
  const reading = clampReading(percent);
  const level = reading ?? 0;
  const glassTop = 27;
  const glassBottom = 73;
  const glassH = glassBottom - glassTop;
  const waterH = (level / 100) * glassH;
  const waterY = glassBottom - waterH;
  const waterColor = level >= 88 ? '#d66654' : level >= 75 ? '#e2a34f' : '#6ea8a1';

  return (
    <svg
      className={`house-obj house-tank${ripple ? ' house-ripple' : ''}`}
      viewBox="0 0 124 88"
      onClick={() => {
        playHouseSound('tank');
        triggerRipple();
      }}
      {...meterProps(name, reading)}
    >
      <defs>
        <clipPath id={`wt-${uid}`}>
          <rect x="89" y={glassTop} width="12" height={glassH} rx="3" />
        </clipPath>
        <clipPath id={`wb-${uid}`}>
          <rect x="25" y="25" width="60" height="50" rx="2" />
        </clipPath>
      </defs>
      {/* Iron trestle legs */}
      <path d="M31 75l-5 11M48 75v11M72 75v11M81 75l5 11M28 82h56" stroke="#472d1f" strokeWidth="3.5" strokeLinecap="round" />
      {/* Conical rusted tin roof */}
      <path d="M18 25L55 5l37 20Z" fill="#4f362a" stroke="#1a110c" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M55 5L34 25h12L55 5Z" fill="#7c4e36" opacity="0.55" />
      <circle cx="55" cy="4.5" r="2.6" fill="#be8946" stroke="#1a110c" strokeWidth="1.2" />
      {/* Cedar stave barrel body */}
      <rect x="25" y="25" width="60" height="50" rx="2" fill="#5e3a24" stroke="#1a110c" strokeWidth="2.6" />
      <g clipPath={`url(#wb-${uid})`}>
        {[35, 45, 55, 65, 75].map((x) => (
          <line key={x} x1={x} y1="25" x2={x} y2="75" stroke="#2c170d" strokeWidth="1.6" />
        ))}
        {/* Subtle waterline staining & rust drips */}
        <path d="M25 63h60v12H25Z" fill="#2c1b12" opacity="0.38" />
        <path d="M40 37v15M68 52v14" stroke="#8f4022" strokeWidth="2.2" opacity="0.65" />
      </g>
      {/* Riveted rusted iron tension hoops */}
      {[36, 51, 66].map((y) => (
        <g key={y}>
          <rect x="23.5" y={y} width="63" height="4" rx="1" fill="#3a2e28" stroke="#160f0b" strokeWidth="1.2" />
          <circle cx="30" cy={y + 2} r="1.2" fill="#a86d3e" />
          <circle cx="80" cy={y + 2} r="1.2" fill="#a86d3e" />
        </g>
      ))}
      {/* Brass supply pipes into side sight-glass tube */}
      <path d="M85 31h10M85 69h10" stroke="#a6723b" strokeWidth="3.5" strokeLinecap="round" />
      {/* Sight glass frame */}
      <rect x="87" y="25" width="16" height="50" rx="4" fill="#182022" stroke="#9e6d39" strokeWidth="2.2" />
      <g clipPath={`url(#wt-${uid})`}>
        <rect x="89" y={glassTop} width="12" height={glassH} fill="#161f21" />
        {reading !== null && (
          <>
            <rect className="house-fill" x="89" y={waterY} width="12" height={waterH + 2} fill={waterColor} />
            <line x1="89" y1={waterY} x2="101" y2={waterY} stroke="#e7f2ee" strokeWidth="1.8" opacity="0.9" />
          </>
        )}
      </g>
      {/* Graduation notches */}
      {[29, 39.5, 50, 60.5, 71].map((y, i) => (
        <line key={y} x1="104" y1={y} x2={i % 2 === 0 ? 111 : 108} y2={y} stroke="#b98a55" strokeWidth="1.4" />
      ))}
    </svg>
  );
}

/** Wall-mounted tarnished brass mercury thermometer representing Thermal / °C. */
function ThermometerMeter({ name, percent }: { name: string; percent: number | null }) {
  const [tapped, triggerTap] = usePulse(500);
  const reading = clampReading(percent);
  const tubeStart = 32;
  const tubeW = 104;
  const mercuryW = reading === null ? 0 : (reading / 100) * tubeW;
  const hot = (reading ?? 0) >= 80;
  const warm = (reading ?? 0) >= 65;
  const mercuryColor = hot ? '#e45242' : warm ? '#e3963c' : '#b83c2b';

  return (
    <svg
      className={`house-obj house-thermometer${tapped ? ' house-tapped' : ''}`}
      viewBox="0 0 156 54"
      onClick={() => {
        playHouseSound('glass');
        triggerTap();
      }}
      {...meterProps(name, reading)}
    >
      {/* Brass wall backplate with mounting screws */}
      <rect x="4" y="6" width="148" height="42" rx="18" fill="#3a2a1e" stroke="#a6723b" strokeWidth="2.5" />
      <rect x="9" y="11" width="138" height="32" rx="13" fill="#d8c399" stroke="#5b3e24" strokeWidth="1.5" />
      {/* Rust patina dots */}
      <circle cx="14" cy="27" r="2.2" fill="#704a2c" stroke="#24160d" strokeWidth="1" />
      <circle cx="142" cy="27" r="2.2" fill="#704a2c" stroke="#24160d" strokeWidth="1" />
      {/* Scale ticks */}
      {[0, 25, 50, 75, 100].map((v) => {
        const x = tubeStart + (v / 100) * tubeW;
        return (
          <g key={v}>
            <line x1={x} y1="15" x2={x} y2="21" stroke="#3c2614" strokeWidth="1.4" />
            <text x={x} y="41" textAnchor="middle" fontSize="8" fontFamily="Georgia, serif" fontWeight="bold" fill="#462b16">
              {v}
            </text>
          </g>
        );
      })}
      {/* Recessed glass capillary tube */}
      <rect x="30" y="23" width="108" height="8" rx="4" fill="#2b211b" stroke="#6f4d31" strokeWidth="1.2" />
      {reading !== null && (
        <rect className="house-fill" x="31" y="24.5" width={Math.max(4, mercuryW)} height="5" rx="2.5" fill={mercuryColor} />
      )}
      {/* Bulb on the left */}
      <circle cx="27" cy="27" r="7.5" fill="#2b211b" stroke="#7d5331" strokeWidth="1.5" />
      <circle cx="27" cy="27" r="5.2" fill={reading === null ? '#4a3d34' : mercuryColor} />
      <circle cx="25.2" cy="25" r="1.5" fill="#ffcfba" opacity="0.7" />
    </svg>
  );
}

/** Cast-iron rail of 5 porch lanterns representing Services / Reachability. */
function LanternBoardMeter({ name, percent }: { name: string; percent: number | null }) {
  const uid = useId().replace(/:/g, '');
  const [rung, triggerRing] = usePulse(700);
  const reading = clampReading(percent);
  const litCount = reading === null ? 0 : Math.round((reading / 100) * 5);

  return (
    <svg
      className={`house-obj house-lanterns${rung ? ' house-rung' : ''}`}
      viewBox="0 0 144 68"
      onClick={() => {
        playHouseSound('bell');
        triggerRing();
      }}
      {...meterProps(name, reading)}
    >
      <defs>
        <radialGradient id={`lg-${uid}`}>
          <stop stopColor="#fff3b5" stopOpacity="0.95" />
          <stop offset="0.5" stopColor="#ffb342" stopOpacity="0.45" />
          <stop offset="1" stopColor="#ff7a18" stopOpacity="0" />
        </radialGradient>
      </defs>
      {/* Riveted wrought-iron beam */}
      <rect x="4" y="6" width="136" height="8" rx="2" fill="#3a2d26" stroke="#160f0b" strokeWidth="2" />
      <path d="M12 10h120" stroke="#9d6d40" strokeWidth="1" opacity="0.5" />
      {[18, 45, 72, 99, 126].map((x, idx) => {
        const lit = reading !== null && idx < litCount;
        return (
          <g key={x} transform={`translate(${x} 14)`}>
            {/* Hanging chain link */}
            <line x1="0" y1="0" x2="0" y2="9" stroke="#221712" strokeWidth="2.2" />
            {lit && <circle cx="0" cy="28" r="19" fill={`url(#lg-${uid})`} />}
            {/* Iron cap */}
            <path d="M-8 14h16l-3-5H-5Z" fill="#423026" stroke="#170f0b" strokeWidth="1.6" />
            {/* Glass chimney */}
            <path
              d="M-6 14h12v22a6 6 0 0 1-12 0Z"
              fill={lit ? '#ffd573' : '#26211e'}
              stroke="#7e5432"
              strokeWidth="1.6"
            />
            {lit ? (
              <path d="M0 32q-3-5 0-11 3 6 0 11Z" fill="#fff8cb" />
            ) : (
              <line x1="-2.5" y1="20" x2="2.5" y2="30" stroke="#534237" strokeWidth="1.2" opacity="0.55" />
            )}
            {/* Cage base */}
            <rect x="-7" y="36" width="14" height="5" rx="1" fill="#362820" stroke="#160f0b" strokeWidth="1.5" />
            <line x1="-6" y1="25" x2="6" y2="25" stroke="#423026" strokeWidth="1.2" opacity="0.65" />
          </g>
        );
      })}
    </svg>
  );
}

/** Compact riveted iron sight-glass ruler for inline rows (CPU/RAM/Disk lists). */
function IronRulerMeter({ name, percent, color }: { name: string; percent: number | null; color?: string }) {
  const reading = clampReading(percent);
  const fill = color ?? ((reading ?? 0) >= 88 ? '#cf6252' : (reading ?? 0) >= 75 ? '#d99848' : '#7ea99f');
  return (
    <div className="house-ruler" {...meterProps(name, reading)}>
      {reading !== null && (
        <span className="house-ruler-fill" style={{ width: `${reading}%`, backgroundColor: fill }} />
      )}
    </div>
  );
}

/** Aged copper-and-parchment dial reserved solely for single summary health scores. */
export function BrassGauge({ name, percent, healthyHigh = false }: { name: string; percent: number | null; healthyHigh?: boolean }) {
  const reading = clampReading(percent);
  return (
    <svg className="house-gauge" viewBox="0 0 144 85" {...meterProps(name, reading)}>
      <path d="M3 79a69 69 0 1 1 138 0l-4 4H7Z" fill="#342319" stroke="#a87039" strokeWidth="3" />
      <path d="M9 76a63 63 0 0 1 126 0Z" fill="#e1caa0" stroke="#c89a56" strokeWidth="2" />
      {/* Subtle tarnish rim */}
      <path d="M17 68a56 56 0 0 1 110 0" fill="none" stroke="#78502c" />
      {/* Right arc: verdigris green for higher-is-better health scores, rust red for load dials */}
      <path d="M112 33q13 13 15 35" fill="none" stroke={healthyHigh ? '#3f7665' : '#a13b22'} strokeWidth="4.5" />
      {Array.from({ length: 21 }, (_, i) => (
        <path key={i} d={i % 5 === 0 ? 'M72 17v12' : 'M72 18v6'} stroke="#3b2817"
          strokeWidth={i % 5 === 0 ? 2.6 : 1.4} transform={`rotate(${i * 8 - 80} 72 74)`} />
      ))}
      <g fill="#452811" fontSize="11" fontWeight="bold" textAnchor="middle" fontFamily="Georgia, serif">
        <text x="31" y="69">0</text><text x="72" y="40">50</text><text x="111" y="69">100</text>
      </g>
      {reading !== null && (
        <path className="house-needle" d="m69 74 3-55 3 55Z" fill="#8f2918"
          style={{ transform: `rotate(${reading * 1.6 - 80}deg)` }} />
      )}
      <circle cx="72" cy="74" r="6" fill="#2f2018" stroke="#b57d3e" strokeWidth="2" />
    </svg>
  );
}

/** Dispatches to the matching antique household instrument for Old House mode. */
export function HouseInstrument({
  name,
  percent,
  variant = 'bar',
  color,
}: {
  name: string;
  percent: number | null | undefined;
  variant?: HouseMeterVariant;
  color?: string;
}) {
  const reading = clampReading(percent);
  switch (variant) {
    case 'furnace':
      return <FurnaceMeter name={name} percent={reading} />;
    case 'icebox':
      return <IceboxMeter name={name} percent={reading} />;
    case 'tank':
      return <WaterTankMeter name={name} percent={reading} />;
    case 'thermometer':
      return <ThermometerMeter name={name} percent={reading} />;
    case 'lanterns':
      return <LanternBoardMeter name={name} percent={reading} />;
    default:
      return <IronRulerMeter name={name} percent={reading} color={color} />;
  }
}

/** Compact illustrated antique telephones for Tailmesh exchange stations. */
export function ExchangeTelephone({
  kind,
  online,
}: {
  kind: 'candlestick' | 'desk' | 'field';
  online: boolean;
}) {
  const iron = online ? '#1c1816' : '#352e29';
  const brass = online ? '#d49d52' : '#7b644a';
  const cord = online ? '#2b1e16' : '#433830';
  if (kind === 'candlestick') {
    return (
      <svg className="mesh-telephone" viewBox="0 0 36 36" aria-hidden="true">
        <path d="M9 31h18l-2-5H11Z" fill={iron} stroke="#0f0b08" strokeWidth="1.6" />
        <rect x="15.5" y="13" width="5" height="14" rx="1" fill={brass} stroke="#1a110a" strokeWidth="1.2" />
        <circle cx="18" cy="12" r="4.5" fill={iron} stroke={brass} strokeWidth="1.4" />
        <path d="M10 17h6" stroke={brass} strokeWidth="2" />
        <path d={online ? 'M8 10v14' : 'M5 24l4-10'} stroke={iron} strokeWidth="3.5" strokeLinecap="round" />
        <circle cx={online ? 8 : 5} cy={online ? 10 : 24} r="2.2" fill={brass} />
        <path d="M10 25q-4 4 4 5" fill="none" stroke={cord} strokeWidth="1.2" strokeDasharray="2 1" />
      </svg>
    );
  }
  if (kind === 'field') {
    return (
      <svg className="mesh-telephone" viewBox="0 0 36 36" aria-hidden="true">
        <rect x="8" y="11" width="20" height="20" rx="2.5" fill="#463325" stroke="#160f0b" strokeWidth="1.8" />
        <rect x="11" y="14" width="14" height="14" rx="1" fill="#2e231c" stroke={brass} strokeWidth="1.1" />
        <circle cx="18" cy="21" r="4.5" fill={brass} stroke="#1f150e" strokeWidth="1.2" />
        <circle cx="18" cy="21" r="1.8" fill="#2b1e16" />
        <path d={online ? 'M7 9q11-5 22 0' : 'M6 12q10-2 22-8'} fill="none" stroke={iron} strokeWidth="3.6" strokeLinecap="round" />
        <circle cx="7" cy={online ? 9 : 12} r="2.5" fill={brass} />
        <circle cx="29" cy={online ? 9 : 4} r="2.5" fill={brass} />
      </svg>
    );
  }
  return (
    <svg className="mesh-telephone" viewBox="0 0 36 36" aria-hidden="true">
      <path d="M8 29l4-10h12l4 10v3H8Z" fill={iron} stroke="#0f0b08" strokeWidth="1.6" />
      <circle cx="18" cy="24" r="5" fill={brass} stroke="#1a110a" strokeWidth="1.2" />
      <circle cx="18" cy="24" r="3" fill="none" stroke="#231710" strokeWidth="1.8" strokeDasharray="1.8 1.5" />
      <path d={online ? 'M6 14q12-7 24 0' : 'M4 17q12-4 24-10'} fill="none" stroke={iron} strokeWidth="4.2" strokeLinecap="round" />
      <path d={online ? 'M6 14l4 1.5m16 0L30 14' : 'M4 17l3-1m18-8 3-1'} stroke={brass} strokeWidth="2.8" strokeLinecap="round" />
      <path d="M8 20q-5 6 1 11" fill="none" stroke={cord} strokeWidth="1.3" strokeDasharray="2 1" />
    </svg>
  );
}
