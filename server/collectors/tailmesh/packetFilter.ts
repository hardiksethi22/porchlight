import net from 'node:net';
import type { TailmeshReachabilityCell } from '../../../shared/types.js';

export interface CompiledPortRange {
  first: number;
  last: number;
}

export interface CompiledDstPort {
  net: string;
  ports: CompiledPortRange;
}

export interface CompiledFilterRule {
  srcIps: string[];
  dstPorts: CompiledDstPort[];
  /** Numeric IP protocol numbers (6=TCP, 17=UDP, 1=ICMP, 58=ICMPv6). Empty means TCP+UDP+ICMP. */
  ipProto: number[];
  hasCapGrant: boolean;
}

export interface CompiledNodePacketFilter {
  nodeId?: string;
  selfIps: string[];
  primaryRoutes: string[];
  rules: CompiledFilterRule[];
  collectedAt: string;
}

export interface CompiledAccessEvaluation {
  allowed: boolean;
  fullAccess: boolean;
  ports: string[];
}

export interface AclPreviewMatch {
  users: string[];
  ports: string[];
  lineNumber: number;
}

export interface AclPreviewResult {
  type: string;
  previewFor: string;
  matches: AclPreviewMatch[];
  postures?: Record<string, string[]>;
}

const IP_PROTO_NAMES = new Map<number, string>([
  [1, 'icmp'],
  [6, 'tcp'],
  [17, 'udp'],
  [58, 'icmp'],
]);

function ipToBigInt(rawIp: string): { value: bigint; bits: 32 | 128 } | null {
  const clean = rawIp.trim().replace(/^\[|\]$/g, '');
  const family = net.isIP(clean);
  if (family === 4) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return null;
    }
    let val = 0n;
    for (const p of parts) val = (val << 8n) | BigInt(p);
    return { value: val, bits: 32 };
  }
  if (family === 6) {
    const halves = clean.split('::');
    if (halves.length > 2) return null;
    const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
    const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
    const expandedRight: string[] = [];
    for (const item of right) {
      if (item.includes('.')) {
        const v4 = ipToBigInt(item);
        if (!v4 || v4.bits !== 32) return null;
        expandedRight.push(((v4.value >> 16n) & 0xffffn).toString(16));
        expandedRight.push((v4.value & 0xffffn).toString(16));
      } else {
        expandedRight.push(item);
      }
    }
    const expandedLeft: string[] = [];
    for (const item of left) {
      if (item.includes('.')) {
        const v4 = ipToBigInt(item);
        if (!v4 || v4.bits !== 32) return null;
        expandedLeft.push(((v4.value >> 16n) & 0xffffn).toString(16));
        expandedLeft.push((v4.value & 0xffffn).toString(16));
      } else {
        expandedLeft.push(item);
      }
    }
    const missing = 8 - (expandedLeft.length + expandedRight.length);
    if ((halves.length === 1 && missing !== 0) || missing < 0) return null;
    const full = [...expandedLeft, ...(halves.length === 2 ? Array<string>(missing).fill('0') : []), ...expandedRight];
    if (full.length !== 8) return null;
    let val = 0n;
    for (const h of full) {
      if (!/^[0-9a-f]{1,4}$/i.test(h)) return null;
      val = (val << 16n) | BigInt(parseInt(h, 16));
    }
    return { value: val, bits: 128 };
  }
  return null;
}

function parseCidrRange(raw: string): { start: bigint; end: bigint; bits: 32 | 128 } | null {
  const trimmed = raw.trim();
  const slash = trimmed.lastIndexOf('/');
  if (slash === -1) {
    const single = ipToBigInt(trimmed);
    if (!single) return null;
    return { start: single.value, end: single.value, bits: single.bits };
  }
  const ip = ipToBigInt(trimmed.slice(0, slash));
  const prefixStr = trimmed.slice(slash + 1);
  if (!ip || !/^\d+$/.test(prefixStr)) return null;
  const prefix = Number(prefixStr);
  if (prefix < 0 || prefix > ip.bits) return null;
  const shift = BigInt(ip.bits - prefix);
  const maxVal = (1n << BigInt(ip.bits)) - 1n;
  const hostMask = shift === 0n ? 0n : (1n << shift) - 1n;
  const netMask = maxVal ^ hostMask;
  const start = ip.value & netMask;
  return { start, end: start | hostMask, bits: ip.bits };
}

export function ipInRange(ip: string, rangeExpr: string): boolean {
  const trimmed = rangeExpr.trim();
  const dash = trimmed.indexOf('-');
  if (dash <= 0) return false;
  const target = ipToBigInt(ip);
  const start = ipToBigInt(trimmed.slice(0, dash));
  const end = ipToBigInt(trimmed.slice(dash + 1));
  if (!target || !start || !end || target.bits !== start.bits || start.bits !== end.bits) {
    return false;
  }
  return target.value >= start.value && target.value <= end.value;
}

export function filterExprMatchesTarget(expr: string, target: string): boolean {
  const e = expr.trim();
  const t = target.trim();
  if (!e || !t || e.startsWith('cap:')) return false;
  if (e === '*' || t === '*') return true;
  if (e.includes('-')) {
    const dash = e.indexOf('-');
    const eStart = ipToBigInt(e.slice(0, dash));
    const eEnd = ipToBigInt(e.slice(dash + 1));
    const tRange = parseCidrRange(t);
    if (!eStart || !eEnd || !tRange || eStart.bits !== tRange.bits || eEnd.bits !== tRange.bits) {
      return false;
    }
    return eStart.value <= tRange.end && tRange.start <= eEnd.value;
  }
  const eRange = parseCidrRange(e);
  const tRange = parseCidrRange(t);
  if (!eRange || !tRange || eRange.bits !== tRange.bits) return false;
  return eRange.start <= tRange.end && tRange.start <= eRange.end;
}

/**
 * Extracts strictly the compiled PacketFilter and SelfNode address/route metadata
 * from `tailscale debug netmap`. Cryptographic keys, auth tokens, peer maps, and
 * raw endpoints are discarded immediately and never returned or logged.
 */
export function extractCompiledPacketFilter(
  rawNetmapJson: string,
  nodeId?: string,
): CompiledNodePacketFilter | null {
  let parsed: Record<string, unknown>;
  try {
    const value = JSON.parse(rawNetmapJson) as unknown;
    if (!value || typeof value !== 'object') return null;
    parsed = value as Record<string, unknown>;
  } catch {
    return null;
  }

  const rawRules = Array.isArray(parsed.PacketFilter)
    ? parsed.PacketFilter
    : Array.isArray(parsed.PacketFilterRules)
      ? parsed.PacketFilterRules
      : null;
  if (!rawRules) return null;

  const selfNode =
    parsed.SelfNode && typeof parsed.SelfNode === 'object'
      ? (parsed.SelfNode as { Addresses?: unknown; PrimaryRoutes?: unknown })
      : undefined;

  const stripPrefix = (entry: string): string => {
    const slash = entry.indexOf('/');
    return (slash === -1 ? entry : entry.slice(0, slash)).trim();
  };

  const selfIps = Array.isArray(selfNode?.Addresses)
    ? selfNode.Addresses.filter((v): v is string => typeof v === 'string')
        .map(stripPrefix)
        .filter((ip) => net.isIP(ip) !== 0)
    : [];

  const primaryRoutes = Array.isArray(selfNode?.PrimaryRoutes)
    ? selfNode.PrimaryRoutes.filter((v): v is string => typeof v === 'string' && v.includes('/'))
    : [];

  const rules: CompiledFilterRule[] = [];
  for (const item of rawRules) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as {
      SrcIPs?: unknown;
      Srcs?: unknown;
      DstPorts?: unknown;
      Dsts?: unknown;
      IPProto?: unknown;
      CapGrant?: unknown;
    };

    const rawSrcs = Array.isArray(raw.SrcIPs) ? raw.SrcIPs : Array.isArray(raw.Srcs) ? raw.Srcs : [];
    const srcIps = rawSrcs.filter((s): s is string => typeof s === 'string' && s.trim().length > 0);

    const rawDsts = Array.isArray(raw.DstPorts) ? raw.DstPorts : Array.isArray(raw.Dsts) ? raw.Dsts : [];
    const dstPorts: CompiledDstPort[] = [];
    for (const d of rawDsts) {
      if (!d || typeof d !== 'object') continue;
      const dst = d as { IP?: unknown; Net?: unknown; Ports?: { First?: unknown; Last?: unknown } };
      const dstNet = typeof dst.IP === 'string' ? dst.IP : typeof dst.Net === 'string' ? dst.Net : '';
      const first = typeof dst.Ports?.First === 'number' && Number.isFinite(dst.Ports.First) ? dst.Ports.First : 0;
      const last = typeof dst.Ports?.Last === 'number' && Number.isFinite(dst.Ports.Last) ? dst.Ports.Last : 65535;
      if (dstNet) {
        dstPorts.push({
          net: dstNet.trim(),
          ports: {
            first: Math.max(0, Math.min(65535, Math.floor(first))),
            last: Math.max(0, Math.min(65535, Math.floor(last))),
          },
        });
      }
    }

    const ipProto = Array.isArray(raw.IPProto)
      ? raw.IPProto.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 255)
      : [];

    const hasCapGrant = Array.isArray(raw.CapGrant) && raw.CapGrant.length > 0;
    rules.push({ srcIps, dstPorts, ipProto, hasCapGrant });
  }

  return {
    ...(nodeId ? { nodeId } : {}),
    selfIps,
    primaryRoutes,
    rules,
    collectedAt: new Date().toISOString(),
  };
}

function formatPortSpan(first: number, last: number): string {
  if (first <= 0 && last >= 65535) return '*';
  return first === last ? String(first) : `${first}-${last}`;
}

export function evaluateCompiledFilter(
  rules: ReadonlyArray<CompiledFilterRule>,
  srcIps: ReadonlyArray<string>,
  dstTargets: ReadonlyArray<string>,
): CompiledAccessEvaluation {
  const ports = new Set<string>();
  let fullAccess = false;
  let matchedAny = false;

  for (const rule of rules) {
    // CapGrant-only rules carry application capabilities, never L3/L4 network access.
    if (rule.dstPorts.length === 0) continue;

    const srcMatched = srcIps.some((srcIp) =>
      rule.srcIps.some((expr) => filterExprMatchesTarget(expr, srcIp)),
    );
    if (!srcMatched) continue;

    for (const dst of rule.dstPorts) {
      const dstMatched = dstTargets.some((target) => filterExprMatchesTarget(dst.net, target));
      if (!dstMatched) continue;

      matchedAny = true;
      const isAllPorts = dst.ports.first <= 0 && dst.ports.last >= 65535;
      const isDefaultProtos = rule.ipProto.length === 0;
      if (isDefaultProtos) {
        if (isAllPorts) {
          fullAccess = true;
          ports.add('*');
        } else {
          ports.add(formatPortSpan(dst.ports.first, dst.ports.last));
        }
        continue;
      }

      const span = formatPortSpan(dst.ports.first, dst.ports.last);
      for (const proto of rule.ipProto) {
        if (proto === 1 || proto === 58) {
          ports.add('icmp');
        } else {
          const name = IP_PROTO_NAMES.get(proto) ?? `proto:${proto}`;
          ports.add(span === '*' ? `${name}:*` : `${name}:${span}`);
        }
      }
    }
  }

  if (!matchedAny) {
    return { allowed: false, fullAccess: false, ports: [] };
  }
  return {
    allowed: true,
    fullAccess,
    ports: fullAccess ? ['*'] : Array.from(ports),
  };
}

function normalizePortSet(ports: ReadonlyArray<string>): Set<string> {
  const out = new Set<string>();
  for (const p of ports) {
    const clean = p.trim().toLowerCase();
    if (!clean) continue;
    // Treat bare "443" and "tcp:443"/"udp:443" consistently when comparing against PacketFilter
    out.add(clean);
  }
  return out;
}

function equivalentPortToken(hujsonToken: string, pfToken: string): boolean {
  if (hujsonToken === pfToken) return true;
  if (hujsonToken === '*' && pfToken === '*') return true;
  if (/^\d+(?:-\d+)?$/.test(hujsonToken)) {
    return pfToken === `tcp:${hujsonToken}` || pfToken === `udp:${hujsonToken}`;
  }
  if (/^\d+(?:-\d+)?$/.test(pfToken)) {
    return hujsonToken === `tcp:${pfToken}` || hujsonToken === `udp:${pfToken}`;
  }
  return false;
}

export function diffAccessAgainstPacketFilter(
  hujson: Pick<TailmeshReachabilityCell, 'access' | 'ports'>,
  pf: CompiledAccessEvaluation,
): string | null {
  const hAllowed = hujson.access === 'full' || hujson.access === 'scoped';
  if (hAllowed !== pf.allowed) {
    return hAllowed
      ? `Drift: HuJSON allows ${hujson.ports.join(', ') || '*'}, but enforced PacketFilter denies access.`
      : `Drift: HuJSON denies access, but enforced PacketFilter allows ${pf.ports.join(', ') || '*'}.`;
  }
  if (!hAllowed && !pf.allowed) return null;

  const hFull = hujson.access === 'full';
  if (hFull !== pf.fullAccess) {
    return hFull
      ? `Drift: HuJSON predicts *:* full access, but enforced PacketFilter scopes to ${pf.ports.join(', ')}.`
      : `Drift: HuJSON scopes to ${hujson.ports.join(', ')}, but enforced PacketFilter allows *:* full access.`;
  }
  if (hFull && pf.fullAccess) return null;

  const hSet = Array.from(normalizePortSet(hujson.ports));
  const pSet = Array.from(normalizePortSet(pf.ports));
  const missingInPf = hSet.filter((h) => !pSet.some((p) => equivalentPortToken(h, p)));
  const extraInPf = pSet.filter((p) => !hSet.some((h) => equivalentPortToken(h, p)));
  if (missingInPf.length === 0 && extraInPf.length === 0) return null;

  const parts: string[] = [];
  if (extraInPf.length > 0) parts.push(`enforced adds ${extraInPf.join(', ')}`);
  if (missingInPf.length > 0) parts.push(`enforced omits ${missingInPf.join(', ')}`);
  return `Drift vs PacketFilter: ${parts.join('; ')}.`;
}

export function parseAclPreviewResponse(rawJson: string): AclPreviewResult | null {
  try {
    const parsed = JSON.parse(rawJson) as {
      type?: unknown;
      previewFor?: unknown;
      matches?: unknown;
      postures?: unknown;
    };
    if (typeof parsed.type !== 'string' || typeof parsed.previewFor !== 'string') return null;
    const matches: AclPreviewMatch[] = Array.isArray(parsed.matches)
      ? parsed.matches
          .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
          .map((m) => ({
            users: Array.isArray(m.users) ? m.users.filter((u): u is string => typeof u === 'string') : [],
            ports: Array.isArray(m.ports) ? m.ports.filter((p): p is string => typeof p === 'string') : [],
            lineNumber: typeof m.lineNumber === 'number' ? m.lineNumber : 0,
          }))
      : [];
    const postures =
      parsed.postures && typeof parsed.postures === 'object'
        ? (parsed.postures as Record<string, string[]>)
        : undefined;
    return {
      type: parsed.type,
      previewFor: parsed.previewFor,
      matches,
      ...(postures ? { postures } : {}),
    };
  } catch {
    return null;
  }
}
