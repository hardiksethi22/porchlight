import type { AccentTone, FlowGroupConfig } from './types.js';

export type TailscalePolicySource = 'none' | 'local-file' | 'tailscale-api';

export interface TailscalePeerConfig {
  id: string;
  name: string;
  tailscaleIp: string;
  os: string;
  role: string;
  lanIp?: string;
  exposedPorts?: string[];
  accent?: AccentTone;
}

export interface TailscaleRouteConfig {
  id: string;
  from: string;
  to: string;
  protocol: string;
  purpose: string;
  accent?: AccentTone;
}

export interface TailscaleExpectedIsolationRule {
  id: string;
  name: string;
  fromNodeId: string;
  targetHost: string;
  port: number;
  protocol?: 'tcp';
  expect: 'allowed' | 'blocked';
  description?: string;
}

export interface TailscaleConfig {
  tailnetName?: string;
  sourceNodeId?: string;
  tailnet?: string;
  policySource?: TailscalePolicySource;
  policyPath?: string;
  peers: TailscalePeerConfig[];
  routes: TailscaleRouteConfig[];
  topology?: FlowGroupConfig;
  expectedIsolation?: TailscaleExpectedIsolationRule[];
}

export interface SanitizedTailscaleConfig extends Omit<TailscaleConfig, 'policyPath'> {
  policyConfigured?: boolean;
}

export type TailmeshConnectionType = 'self' | 'direct' | 'derp' | 'offline';
export type TailmeshZone = 'admin' | 'cloud-edge' | 'homeserver';

export interface TailmeshPeer {
  id: string;
  nodeId?: string;
  hostName: string;
  dnsName: string;
  tailscaleIp: string;
  tailscaleIps?: string[];
  os: string;
  role?: string;
  connectionType: TailmeshConnectionType;
  relay?: string;
  curAddr?: string;
  tags: string[];
  userLogin?: string;
  expiryDisabled?: boolean;
  keyExpiry?: string;
  advertisedRoutes: string[];
  approvedRoutes: string[];
  exitNode?: boolean;
  exitNodeOption?: boolean;
  txBytes?: number;
  rxBytes?: number;
  online: boolean;
  active?: boolean;
  lastSeen?: string;
  latencyMs?: number;
  zone: TailmeshZone;
  exposedPorts?: string[];
}

export interface TailmeshSubnetZone {
  id: string;
  cidr: string;
  routerPeerId: string;
  routerNodeId?: string;
  routerName: string;
  approved: boolean;
  reachableFromPeers?: string[];
  /** Per-source-peer allowed ports for this routed CIDR (evaluated separately from the router host IP). */
  accessByPeer?: Record<string, string[]>;
}

export interface TailmeshEdge {
  id: string;
  sourcePeerId: string;
  targetPeerId: string;
  kind: 'transport' | 'policy' | 'isolation-blocked' | 'isolation-allowed' | 'subnet';
  connectionType?: TailmeshConnectionType;
  ports: string[];
  ruleType?: 'acl' | 'grant' | 'isolation';
  fullAccess?: boolean;
  allowed: boolean;
  /** Policy edge whose every matching rule depends on runtime conditions (e.g. device posture). */
  conditional?: boolean;
  /** True when reconciled against the destination node's compiled `tailscale debug netmap` PacketFilter. */
  verifiedByPacketFilter?: boolean;
  /** Non-empty when HuJSON estimate disagrees with the enforced PacketFilter. */
  drift?: string;
  latencyMs?: number;
  relay?: string;
  label: string;
  isolationRuleId?: string;
  isolationStatus?: 'pass' | 'fail' | 'unverified';
  description?: string;
}

export interface TailmeshPolicyRuleSummary {
  index: number;
  ruleType: 'acl' | 'grant';
  action: 'accept';
  src: string[];
  dst: string[];
  ports: string[];
  ipProto?: string[];
  grantApps?: Record<string, unknown>;
  srcPosture?: string[];
  description?: string;
}

export interface TailmeshSshRuleSummary {
  index: number;
  action: 'accept' | 'check';
  src: string[];
  dst: string[];
  users: string[];
  checkPeriod?: string;
  recorder?: string[];
}

export interface TailmeshPolicyTestCase {
  index: number;
  src: string;
  accept?: string[];
  deny?: string[];
  srcPosture?: string[];
}

export interface TailmeshNodeAttrSummary {
  target: string[];
  attr: string[];
  app?: Record<string, unknown>;
}

export interface TailmeshAutoApproversSummary {
  routes?: Record<string, string[]>;
  exitNode?: string[];
}

export interface TailmeshPolicyWarning {
  id: string;
  severity: 'warn' | 'info';
  title: string;
  detail: string;
}

export interface TailmeshPolicySummary {
  loaded: boolean;
  source: 'none' | 'local-file' | 'tailscale-api' | 'demo';
  groupsCount: number;
  hostsCount: number;
  tagOwnersCount: number;
  aclsCount: number;
  grantsCount: number;
  sshCount?: number;
  testsCount?: number;
  tags: string[];
  tagOwners: Record<string, string[]>;
  groups?: Record<string, string[]>;
  hosts?: Record<string, string>;
  rules: TailmeshPolicyRuleSummary[];
  sshRules?: TailmeshSshRuleSummary[];
  autoApprovers?: TailmeshAutoApproversSummary;
  nodeAttrs?: TailmeshNodeAttrSummary[];
  postures?: Record<string, string[]>;
  policyTests?: TailmeshPolicyTestCase[];
  /** Nodes whose compiled `tailscale debug netmap` PacketFilter was loaded and reconciled. */
  packetFilterNodes?: string[];
  warnings: TailmeshPolicyWarning[];
  error?: string;
}

export interface TailmeshIsolationSummary {
  id: string;
  name: string;
  fromNodeId: string;
  targetHost: string;
  port: number;
  expect: 'allowed' | 'blocked';
  status: 'pass' | 'fail' | 'unverified';
  detail?: string;
  checkedAt?: string;
  description?: string;
}

export interface TailmeshReachabilityCell {
  srcPeerId: string;
  dstPeerId: string;
  access: 'full' | 'scoped' | 'denied' | 'unknown' | 'self';
  ports: string[];
  ruleTypes: Array<'acl' | 'grant'>;
  matchingRules: TailmeshPolicyRuleSummary[];
  isolationChecks: TailmeshIsolationSummary[];
  /** True when access exists only through rules with runtime conditions the policy file cannot resolve. */
  conditional?: boolean;
  /** Human-readable reasons the access may not apply (posture checks, inferred roles). */
  conditions?: string[];
  /** True when evaluated or verified against the destination node's compiled PacketFilter. */
  verifiedByPacketFilter?: boolean;
  /** Explanation when HuJSON policy evaluation drifted from the node's enforced PacketFilter. */
  drift?: string;
}

export interface TailmeshSnapshot {
  self?: TailmeshPeer;
  peers: TailmeshPeer[];
  subnetZones: TailmeshSubnetZone[];
  edges: TailmeshEdge[];
  policySummary: TailmeshPolicySummary;
  reachabilityMatrix: {
    peerIds: string[];
    cells: TailmeshReachabilityCell[][];
  };
  isolationChecks: TailmeshIsolationSummary[];
  collectedAt: string;
  source: 'local-cli' | 'ssh-cli' | 'tailscale-api' | 'config-fallback' | 'demo';
  tailnetName?: string;
  warnings: string[];
}

export interface TailmeshPingRequest {
  targetIp: string;
  fromNodeId?: string;
}

export interface TailmeshPingResult {
  targetIp: string;
  fromNodeId?: string;
  reachable: boolean;
  connectionType: 'direct' | 'derp' | 'local' | 'unreachable';
  latencyMs?: number;
  endpoint?: string;
  relay?: string;
  samples: Array<{ latencyMs: number; via: string }>;
  rawOutput?: string;
  error?: string;
  checkedAt: string;
}

/** Formats a Tailmesh port token cleanly without double colons (e.g. "22" -> ":22", "tcp:22" -> "tcp:22", "*" -> "*:*"). */
export function formatTailmeshPort(port: string): string {
  const clean = port.trim();
  if (!clean) return '';
  if (clean === '*' || clean === '*:*') return '*:*';
  if (clean.startsWith(':')) return clean;
  if (clean.toLowerCase() === 'icmp' || /^[a-z]+:/i.test(clean)) return clean;
  return `:${clean}`;
}
