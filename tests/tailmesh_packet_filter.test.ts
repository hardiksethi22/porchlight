import { describe, expect, it } from 'vitest';
import { formatTailmeshPort, type TailmeshPeer, type TailmeshSubnetZone } from '../shared/types.js';
import {
  diffAccessAgainstPacketFilter,
  evaluateCompiledFilter,
  extractCompiledPacketFilter,
  ipInRange,
  parseAclPreviewResponse,
} from '../server/collectors/tailmesh/packetFilter.js';
import {
  cidrsOverlap,
  evaluateTailscalePolicy,
  parseTailscalePolicyHujson,
} from '../server/collectors/tailmesh/policyParser.js';

function makePeer(overrides: Partial<TailmeshPeer> & Pick<TailmeshPeer, 'id'>): TailmeshPeer {
  return {
    hostName: overrides.id,
    dnsName: `${overrides.id}.example.ts.net`,
    tailscaleIp: '100.64.0.1',
    tailscaleIps: [overrides.tailscaleIp ?? '100.64.0.1'],
    os: 'linux',
    connectionType: 'direct',
    tags: [],
    advertisedRoutes: [],
    approvedRoutes: [],
    online: true,
    zone: 'homeserver',
    ...overrides,
  };
}

describe('compiled PacketFilter extraction and evaluation (tailscale debug netmap)', () => {
  it('extracts only PacketFilter and SelfNode addresses/routes, discarding keys and raw netmap data', () => {
    const rawNetmap = JSON.stringify({
      SelfNode: {
        Key: 'nodekey:SECRET_DO_NOT_RETAIN',
        DiscoKey: 'discokey:SECRET_DO_NOT_RETAIN',
        Addresses: ['100.64.0.20/32', 'fd7a:115c:a1e0::20/128'],
        PrimaryRoutes: ['192.168.1.0/24'],
      },
      Peers: [{ Key: 'nodekey:OTHER_SECRET' }],
      PacketFilter: [
        {
          SrcIPs: ['100.64.0.10'],
          DstPorts: [{ IP: '100.64.0.20', Ports: { First: 443, Last: 443 } }],
          IPProto: [6],
        },
        {
          SrcIPs: ['100.64.0.10'],
          DstPorts: [{ IP: '192.168.1.0/24', Ports: { First: 80, Last: 82 } }],
          IPProto: [6],
        },
        {
          SrcIPs: ['100.64.0.10'],
          CapGrant: [{ Dsts: ['100.64.0.20/32'], Caps: ['tailscale.com/cap/drive'] }],
        },
      ],
    });

    const compiled = extractCompiledPacketFilter(rawNetmap, 'home-vault');
    expect(compiled).not.toBeNull();
    expect(compiled?.nodeId).toBe('home-vault');
    expect(compiled?.selfIps).toEqual(['100.64.0.20', 'fd7a:115c:a1e0::20']);
    expect(compiled?.primaryRoutes).toEqual(['192.168.1.0/24']);
    expect(compiled?.rules).toHaveLength(3);
    expect(JSON.stringify(compiled)).not.toContain('SECRET_DO_NOT_RETAIN');
    expect(JSON.stringify(compiled)).not.toContain('OTHER_SECRET');
  });

  it('supports newer Srcs/Dsts/Net PacketFilter field names, IP ranges, IPProto, and skips CapGrant-only rules', () => {
    const rawNetmap = JSON.stringify({
      SelfNode: { Addresses: ['100.64.0.20/32'] },
      PacketFilterRules: [
        {
          Srcs: ['100.64.0.1-100.64.0.10'],
          Dsts: [{ Net: '100.64.0.20/32', Ports: { First: 22, Last: 22 } }],
          IPProto: [6],
        },
        {
          Srcs: ['100.64.0.50'],
          Dsts: [{ Net: '100.64.0.20/32', Ports: { First: 0, Last: 65535 } }],
          IPProto: [1], // ICMP only — NOT full TCP/UDP access
        },
        {
          Srcs: ['100.64.0.60'],
          CapGrant: [{ Dsts: ['100.64.0.20/32'], Caps: ['example.com/cap/foo'] }],
        },
        {
          Srcs: ['cap:example.com/cap/bar'],
          Dsts: [{ Net: '100.64.0.20/32', Ports: { First: 8080, Last: 8080 } }],
        },
      ],
    });

    const compiled = extractCompiledPacketFilter(rawNetmap, 'home-vault')!;
    expect(ipInRange('100.64.0.5', '100.64.0.1-100.64.0.10')).toBe(true);
    expect(ipInRange('100.64.0.11', '100.64.0.1-100.64.0.10')).toBe(false);

    const tcp22 = evaluateCompiledFilter(compiled.rules, ['100.64.0.5'], ['100.64.0.20']);
    expect(tcp22).toEqual({ allowed: true, fullAccess: false, ports: ['tcp:22'] });

    const icmpOnly = evaluateCompiledFilter(compiled.rules, ['100.64.0.50'], ['100.64.0.20']);
    expect(icmpOnly).toEqual({ allowed: true, fullAccess: false, ports: ['icmp'] });

    const capOnly = evaluateCompiledFilter(compiled.rules, ['100.64.0.60'], ['100.64.0.20']);
    expect(capOnly).toEqual({ allowed: false, fullAccess: false, ports: [] });

    const capSrc = evaluateCompiledFilter(compiled.rules, ['100.64.0.99'], ['100.64.0.20']);
    expect(capSrc).toEqual({ allowed: false, fullAccess: false, ports: [] });
  });

  it('keeps router host IP and routed subnet CIDR evaluations strictly separate and detects drift', () => {
    const rawNetmap = JSON.stringify({
      SelfNode: { Addresses: ['100.64.0.20/32'], PrimaryRoutes: ['192.168.1.0/24'] },
      PacketFilter: [
        {
          SrcIPs: ['100.64.0.10'],
          DstPorts: [{ IP: '192.168.1.0/24', Ports: { First: 443, Last: 443 } }],
          IPProto: [6],
        },
      ],
    });
    const compiled = extractCompiledPacketFilter(rawNetmap, 'home-vault')!;

    // Host IP itself has NO rule allowing 100.64.0.10 -> 100.64.0.20
    expect(evaluateCompiledFilter(compiled.rules, ['100.64.0.10'], ['100.64.0.20'])).toEqual({
      allowed: false,
      fullAccess: false,
      ports: [],
    });

    // Subnet CIDR rule allows 100.64.0.10 -> 192.168.1.0/24 tcp:443
    expect(evaluateCompiledFilter(compiled.rules, ['100.64.0.10'], ['192.168.1.0/24'])).toEqual({
      allowed: true,
      fullAccess: false,
      ports: ['tcp:443'],
    });

    const drift = diffAccessAgainstPacketFilter(
      { access: 'scoped', ports: ['22'] },
      { allowed: false, fullAccess: false, ports: [] },
    );
    expect(drift).toMatch(/drift|denied/i);
  });

  it('parses /acl/preview responses safely', () => {
    const preview = parseAclPreviewResponse(
      JSON.stringify({
        type: 'ipport',
        previewFor: '100.64.0.20:443',
        matches: [{ users: ['tag:cloud'], ports: ['443'], lineNumber: 12 }],
      }),
    );
    expect(preview).toEqual({
      type: 'ipport',
      previewFor: '100.64.0.20:443',
      matches: [{ users: ['tag:cloud'], ports: ['443'], lineNumber: 12 }],
    });
  });
});

describe('Tailscale HuJSON policy edge cases and drift fixes', () => {
  it('does NOT turn app-only capability grants into full *:* network access', () => {
    const policy = parseTailscalePolicyHujson(
      JSON.stringify({
        grants: [
          {
            src: ['tag:client'],
            dst: ['tag:nas'],
            app: { 'tailscale.com/cap/drive': [{ shares: ['*'], access: 'ro' }] },
          },
        ],
      }),
    );
    const client = makePeer({ id: 'client', tags: ['tag:client'], tailscaleIp: '100.64.0.1' });
    const nas = makePeer({ id: 'nas', tags: ['tag:nas'], tailscaleIp: '100.64.0.2' });
    const res = evaluateTailscalePolicy(policy, 'local-file', [client, nas], []);
    expect(res.reachabilityMatrix.cells[0][1].access).toBe('denied');
    expect(res.reachabilityMatrix.cells[0][1].ports).toEqual([]);
  });

  it('honors acl.proto and grant protocol-only entries instead of reporting full *:* TCP/UDP access', () => {
    const policy = parseTailscalePolicyHujson(
      JSON.stringify({
        acls: [{ action: 'accept', proto: 'icmp', src: ['tag:a'], dst: ['tag:b:*'] }],
        grants: [{ src: ['tag:c'], dst: ['tag:b'], ip: ['udp:53', 'tcp:8000-8010'] }],
      }),
    );
    const a = makePeer({ id: 'a', tags: ['tag:a'], tailscaleIp: '100.64.0.1' });
    const b = makePeer({ id: 'b', tags: ['tag:b'], tailscaleIp: '100.64.0.2' });
    const c = makePeer({ id: 'c', tags: ['tag:c'], tailscaleIp: '100.64.0.3' });
    const res = evaluateTailscalePolicy(policy, 'local-file', [a, b, c], []);
    expect(res.reachabilityMatrix.cells[0][1].access).toBe('scoped');
    expect(res.reachabilityMatrix.cells[0][1].ports).toEqual(['icmp']);
    expect(res.reachabilityMatrix.cells[2][1].access).toBe('scoped');
    expect(res.reachabilityMatrix.cells[2][1].ports).toEqual(['udp:53', 'tcp:8000-8010']);
  });

  it('prevents tagged peers from matching autogroup:admin and detects autogroup:self in src + cyclic tagOwners', () => {
    const policy = parseTailscalePolicyHujson(
      JSON.stringify({
        groups: { 'group:admin': ['alice@example.com'] },
        tagOwners: {
          'tag:a': ['tag:b'],
          'tag:b': ['tag:a'],
          'tag:ssh-only': ['alice@example.com'],
        },
        acls: [
          { action: 'accept', src: ['autogroup:admin'], dst: ['tag:target:22'] },
          { action: 'accept', src: ['autogroup:self'], dst: ['tag:target:443'] },
        ],
        ssh: [{ action: 'accept', src: ['tag:ssh-only'], dst: ['tag:target'], users: ['root'] }],
      }),
    );
    expect(policy.warnings.some((w) => w.id.startsWith('tag-cycle:'))).toBe(true);
    expect(policy.warnings.some((w) => w.id === 'autogroup-self-src')).toBe(true);
    expect(policy.warnings.some((w) => w.id === 'unused-tag:tag:ssh-only')).toBe(false);

    const taggedWithAdminOwner = makePeer({
      id: 'bot',
      tags: ['tag:bot'],
      userLogin: 'alice@example.com',
      tailscaleIp: '100.64.0.5',
    });
    const target = makePeer({ id: 'target', tags: ['tag:target'], tailscaleIp: '100.64.0.6' });
    const res = evaluateTailscalePolicy(policy, 'local-file', [taggedWithAdminOwner, target], []);
    expect(res.reachabilityMatrix.cells[0][1].access).toBe('denied');
  });

  it('separates subnet router CIDRs from host access and matches overlapping/contained CIDRs only when approved', () => {
    expect(cidrsOverlap('192.168.1.50/32', '192.168.1.0/24')).toBe(true);
    expect(cidrsOverlap('192.168.1.128/25', '192.168.1.0/24')).toBe(true);
    expect(cidrsOverlap('192.168.0.0/16', '192.168.1.0/24')).toBe(true);
    expect(cidrsOverlap('10.0.0.0/8', '192.168.1.0/24')).toBe(false);

    const policy = parseTailscalePolicyHujson(
      JSON.stringify({
        acls: [
          { action: 'accept', src: ['tag:client'], dst: ['192.168.1.50:443'] },
          { action: 'accept', src: ['tag:client'], dst: ['10.20.0.0/16:22'] },
        ],
      }),
    );

    const client = makePeer({ id: 'client', tags: ['tag:client'], tailscaleIp: '100.64.0.10' });
    const router = makePeer({
      id: 'router',
      tags: ['tag:router'],
      tailscaleIp: '100.64.0.20',
      approvedRoutes: ['192.168.1.0/24'],
      advertisedRoutes: ['192.168.1.0/24', '10.20.0.0/16'], // 10.20.0.0/16 is NOT approved
    });
    const subnetZones: TailmeshSubnetZone[] = [
      { id: 'subnet:router:192.168.1.0/24', cidr: '192.168.1.0/24', routerPeerId: 'router', routerName: 'router', approved: true },
      { id: 'subnet:router:10.20.0.0/16', cidr: '10.20.0.0/16', routerPeerId: 'router', routerName: 'router', approved: false },
    ];

    const res = evaluateTailscalePolicy(policy, 'local-file', [client, router], [], { subnetZones });

    // Router's own Tailscale IP must NOT gain access from subnet CIDR rules!
    expect(res.reachabilityMatrix.cells[0][1].access).toBe('denied');
    // Approved subnet matches host IP 192.168.1.50:443
    expect(subnetZones[0].reachableFromPeers).toEqual(['client']);
    // Unapproved advertised subnet must NOT match
    expect(subnetZones[1].reachableFromPeers).toEqual([]);
  });

  it('reconciles HuJSON matrix against compiled PacketFilter and emits drift warning', () => {
    const policy = parseTailscalePolicyHujson(
      JSON.stringify({
        acls: [{ action: 'accept', src: ['tag:a'], dst: ['tag:b:443'] }],
      }),
    );
    const a = makePeer({ id: 'a', tags: ['tag:a'], tailscaleIp: '100.64.0.1' });
    const b = makePeer({ id: 'b', nodeId: 'b', tags: ['tag:b'], tailscaleIp: '100.64.0.2' });

    const compiled = extractCompiledPacketFilter(
      JSON.stringify({
        SelfNode: { Addresses: ['100.64.0.2/32'] },
        PacketFilter: [
          {
            SrcIPs: ['100.64.0.1'],
            DstPorts: [{ IP: '100.64.0.2', Ports: { First: 22, Last: 22 } }],
            IPProto: [6],
          },
        ],
      }),
      'b',
    )!;

    const compiledMap = new Map([['100.64.0.2', compiled]]);
    const res = evaluateTailscalePolicy(policy, 'local-file', [a, b], [], { compiledFilters: compiledMap });
    const cell = res.reachabilityMatrix.cells[0][1];
    expect(cell.verifiedByPacketFilter).toBe(true);
    expect(cell.ports).toEqual(['tcp:22']);
    expect(cell.drift).toMatch(/drift/i);
    expect(res.policySummary.warnings.some((w) => w.id.startsWith('packet-filter-drift:'))).toBe(true);
  });

  it('collapses subsumed protocol-prefixed ports when bare or wildcard ports already cover them', () => {
    const policy = parseTailscalePolicyHujson(
      JSON.stringify({
        acls: [{ action: 'accept', src: ['tag:a'], dst: ['tag:b:443'] }],
        grants: [
          { src: ['tag:a'], dst: ['tag:b'], ip: ['tcp:443', 'udp:53', 'tcp:8080'] },
          { src: ['tag:c'], dst: ['tag:b'], ip: ['tcp:*', 'tcp:22', 'udp:53'] },
        ],
      }),
    );
    const a = makePeer({ id: 'a', tags: ['tag:a'], tailscaleIp: '100.64.0.1' });
    const b = makePeer({ id: 'b', tags: ['tag:b'], tailscaleIp: '100.64.0.2' });
    const c = makePeer({ id: 'c', tags: ['tag:c'], tailscaleIp: '100.64.0.3' });
    const res = evaluateTailscalePolicy(policy, 'local-file', [a, b, c], []);
    expect(res.reachabilityMatrix.cells[0][1].ports).toEqual(['443', 'udp:53', 'tcp:8080']);
    expect(res.reachabilityMatrix.cells[2][1].ports).toEqual(['tcp:*', 'udp:53']);
  });

  it('formats protocol-prefixed and wildcard ports without double colons', () => {
    expect(formatTailmeshPort('*')).toBe('*:*');
    expect(formatTailmeshPort('*:*')).toBe('*:*');
    expect(formatTailmeshPort('22')).toBe(':22');
    expect(formatTailmeshPort('8000-8010')).toBe(':8000-8010');
    expect(formatTailmeshPort(':443')).toBe(':443');
    expect(formatTailmeshPort('tcp:22')).toBe('tcp:22');
    expect(formatTailmeshPort('udp:53')).toBe('udp:53');
    expect(formatTailmeshPort('icmp')).toBe('icmp');
    expect(formatTailmeshPort('tcp:*')).toBe('tcp:*');
  });
});
