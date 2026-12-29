import React from 'react';
import { HelpCircle, Shield, ShieldAlert, ShieldCheck, ShieldOff } from 'lucide-react';
import {
  formatTailmeshPort,
  type TailmeshPeer,
  type TailmeshReachabilityCell,
  type TailmeshSnapshot,
} from '../../../../shared/types';
import { usePrivacy } from '../../utils/privacy';

interface TailmeshMatrixProps {
  snapshot: TailmeshSnapshot;
  selectedCellKey: string | null;
  onSelectCell: (cell: TailmeshReachabilityCell, srcPeer: TailmeshPeer, dstPeer: TailmeshPeer) => void;
}

export const TailmeshMatrix: React.FC<TailmeshMatrixProps> = ({
  snapshot,
  selectedCellKey,
  onSelectCell,
}) => {
  const privacy = usePrivacy();
  const [mobileFilter, setMobileFilter] = React.useState<'all' | 'allowed' | 'conditional' | 'drift'>('all');
  const peerById = new Map(snapshot.peers.map((p) => [p.id, p]));
  const { peerIds, cells } = snapshot.reachabilityMatrix;
  const flatCells = cells.flat();
  const hasPacketFilter = flatCells.some((c) => c.verifiedByPacketFilter);
  const hasDrift = flatCells.some((c) => Boolean(c.drift));

  const mobileEntries = React.useMemo(() => {
    const out: Array<{ key: string; cell: TailmeshReachabilityCell; srcPeer: TailmeshPeer; dstPeer: TailmeshPeer }> = [];
    peerIds.forEach((srcId, rIdx) => {
      const srcPeer = peerById.get(srcId);
      if (!srcPeer) return;
      peerIds.forEach((dstId, cIdx) => {
        const dstPeer = peerById.get(dstId);
        const cell = cells[rIdx]?.[cIdx];
        if (!dstPeer || !cell || cell.access === 'self') return;
        if (mobileFilter === 'allowed' && cell.access !== 'full' && cell.access !== 'scoped') return;
        if (mobileFilter === 'conditional' && !cell.conditional) return;
        if (mobileFilter === 'drift' && !cell.drift) return;
        out.push({ key: `${srcId}->${dstId}`, cell, srcPeer, dstPeer });
      });
    });
    return out;
  }, [cells, mobileFilter, peerById, peerIds]);

  if (peerIds.length === 0) {
    return (
      <div className="liquid-glass-subtle rounded-2xl p-8 text-center text-xs ink-3">
        No peers available to build reachability matrix.
      </div>
    );
  }

  return (
    <div className="liquid-glass-subtle rounded-2xl overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] px-4 py-3 sm:py-2.5 text-xs sm:text-[11px] ink-3">
        <span>
          Source (row) → Destination (column) · What your ACLs and grants permit, not observed traffic. Shield icons
          mark isolation probes that actually ran. Click a cell for matching rules and evidence.
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <span className="pill-ok shrink-0 whitespace-nowrap rounded-full border px-2.5 sm:px-2 py-0.5 text-xs sm:text-[11px]">Full *:*</span>
          <span className="badge-sky shrink-0 whitespace-nowrap rounded-full border px-2.5 sm:px-2 py-0.5 text-xs sm:text-[11px]">Scoped Ports</span>
          <span className="pill-err shrink-0 whitespace-nowrap rounded-full border px-2.5 sm:px-2 py-0.5 text-xs sm:text-[11px]">Denied by policy</span>
          <span className="surface-chip shrink-0 whitespace-nowrap rounded-full px-2.5 sm:px-2 py-0.5 text-xs sm:text-[11px]">Unverified (no policy)</span>
          <span className="surface-chip shrink-0 whitespace-nowrap rounded-full px-2.5 sm:px-2 py-0.5 text-xs sm:text-[11px]">? Conditional (posture / inferred role)</span>
          <span className="surface-chip shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-full px-2.5 sm:px-2 py-0.5 text-xs sm:text-[11px]">
            <ShieldCheck className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-emerald-300" aria-hidden="true" />
            Probe matched expectation
          </span>
          <span className="surface-chip shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded-full px-2.5 sm:px-2 py-0.5 text-xs sm:text-[11px]">
            <ShieldAlert className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-rose-300" aria-hidden="true" />
            Probe contradicts expectation
          </span>
          {hasPacketFilter && (
            <span className="pill-ok shrink-0 whitespace-nowrap rounded-full border px-2.5 sm:px-2 py-0.5 font-mono text-xs sm:text-[11px]">
              PF verified
            </span>
          )}
          {hasDrift && (
            <span className="pill-warn shrink-0 whitespace-nowrap rounded-full border px-2.5 sm:px-2 py-0.5 font-mono text-xs sm:text-[11px]">
              Drift vs PF
            </span>
          )}
        </div>
      </div>

      {/* Compact mobile Source -> Dest card list */}
      <div className="sm:hidden p-3.5 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            { id: 'all', label: 'All' },
            { id: 'allowed', label: 'Allowed' },
            { id: 'conditional', label: 'Conditional' },
            ...(hasDrift ? [{ id: 'drift' as const, label: 'Drift' }] : []),
          ] as Array<{ id: 'all' | 'allowed' | 'conditional' | 'drift'; label: string }>).map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={mobileFilter === f.id}
              onClick={() => setMobileFilter(f.id)}
              className={`rounded-full px-3.5 py-2 min-h-[40px] text-xs font-medium cursor-pointer ${
                mobileFilter === f.id ? 'liquid-pill ink-1' : 'surface-chip ink-3'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="space-y-2">
          {mobileEntries.length === 0 ? (
            <p className="py-4 text-center text-[13px] ink-3">No matching peer pairs.</p>
          ) : (
            mobileEntries.map(({ key, cell, srcPeer, dstPeer }) => {
              const selected = selectedCellKey === key;
              const style =
                cell.access === 'full'
                  ? 'pill-ok'
                  : cell.access === 'scoped'
                    ? 'badge-sky'
                    : cell.access === 'denied'
                      ? 'pill-err'
                      : 'surface-chip ink-3';
              return (
                <button
                  key={`mob-${key}`}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onSelectCell(cell, srcPeer, dstPeer)}
                  className={`w-full min-h-[52px] rounded-xl border px-3.5 py-3 text-left text-[13px] flex items-center justify-between gap-2.5 cursor-pointer ${style} ${
                    selected ? 'ring-1 ring-white/60' : ''
                  }`}
                >
                  <span className="truncate font-medium">
                    {privacy.redactHostName(srcPeer.nodeId || srcPeer.id, srcPeer.hostName)} →{' '}
                    {privacy.redactHostName(dstPeer.nodeId || dstPeer.id, dstPeer.hostName)}
                  </span>
                  <span className="rounded-full bg-black/25 px-2.5 py-0.5 font-mono text-xs shrink-0 whitespace-nowrap">
                    {cell.access === 'full'
                      ? '*:*'
                      : cell.access === 'scoped'
                        ? cell.ports.slice(0, 2).map(formatTailmeshPort).join(' ') + (cell.ports.length > 2 ? ` +${cell.ports.length - 2}` : '')
                        : cell.access === 'denied'
                          ? 'Denied'
                          : 'Unverified'}
                    {cell.conditional ? ' ?' : ''}
                    {cell.drift ? ' Drift' : cell.verifiedByPacketFilter ? ' PF' : ''}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>

      <div className="hidden sm:block overflow-x-auto scroll-pane">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--surface-border)] bg-[var(--surface-panel-header)]">
              <th className="sticky left-0 z-20 bg-[var(--surface-chrome)] backdrop-blur-md px-3.5 py-2.5 text-[11px] font-semibold uppercase tracking-wider ink-3 border-r border-[var(--surface-border)]">
                Source \ Dest
              </th>
              {peerIds.map((dstId) => {
                const p = peerById.get(dstId);
                return (
                  <th
                    key={`col-${dstId}`}
                    className="px-3 py-2.5 font-semibold ink-1 whitespace-nowrap"
                  >
                    <div>{p ? privacy.redactHostName(p.nodeId || p.id, p.hostName) : dstId}</div>
                    {p && (
                      <div className="font-mono text-[11px] font-normal ink-3">
                        {privacy.redactIp(p.tailscaleIp)}
                      </div>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--surface-border)]">
            {peerIds.map((srcId, rIdx) => {
              const srcPeer = peerById.get(srcId);
              if (!srcPeer) return null;
              return (
                <tr key={`row-${srcId}`} className="hover:bg-white/[0.015]">
                  <th className="sticky left-0 z-10 bg-[var(--surface-chrome)] backdrop-blur-md px-3.5 py-2.5 font-semibold ink-1 whitespace-nowrap border-r border-[var(--surface-border)]">
                    <div>{privacy.redactHostName(srcPeer.nodeId || srcPeer.id, srcPeer.hostName)}</div>
                    <div className="font-mono text-[11px] font-normal ink-3">
                      {srcPeer.tags.length > 0 ? srcPeer.tags.join(', ') : privacy.redactIp(srcPeer.tailscaleIp)}
                    </div>
                  </th>
                  {peerIds.map((dstId, cIdx) => {
                    const dstPeer = peerById.get(dstId);
                    const cell = cells[rIdx]?.[cIdx];
                    if (!dstPeer || !cell) return <td key={`${srcId}-${dstId}`} />;

                    const key = `${srcId}->${dstId}`;
                    const selected = selectedCellKey === key;

                    if (cell.access === 'self') {
                      return (
                        <td key={key} className="px-3 py-2.5 text-center font-mono text-[11px] ink-3">
                          —
                        </td>
                      );
                    }

                    const isoPass = cell.isolationChecks.some((c) => c.status === 'pass');
                    const isoFail = cell.isolationChecks.some((c) => c.status === 'fail');

                    const cellStyle =
                      cell.access === 'full'
                        ? 'pill-ok'
                        : cell.access === 'scoped'
                          ? 'badge-sky'
                          : cell.access === 'denied'
                            ? 'pill-err'
                            : 'surface-chip ink-3';

                    const shownPorts = cell.ports.slice(0, 4);
                    const hiddenPortCount = cell.ports.length - shownPorts.length;
                    const shownPortLabels = shownPorts.map(formatTailmeshPort);
                    const isoText = isoFail ? ', isolation check failed' : isoPass ? ', isolation probe verified' : '';
                    const srcLabel = privacy.redactHostName(srcPeer.nodeId || srcPeer.id, srcPeer.hostName);
                    const dstLabel = privacy.redactHostName(dstPeer.nodeId || dstPeer.id, dstPeer.hostName);

                    return (
                      <td key={key} className="p-2">
                        {/* Uses sr-only spans instead of aria-label so every visible token is guaranteed part of the accessible name (WCAG 2.5.3). */}
                        <button
                          type="button"
                          aria-pressed={selected}
                          onClick={() => onSelectCell(cell, srcPeer, dstPeer)}
                          className={`w-full rounded-xl border px-2.5 py-1.5 text-left transition cursor-pointer ${cellStyle} ${
                            selected ? 'ring-1 ring-white/60' : 'hover:brightness-110'
                          }`}
                        >
                          <span className="sr-only">{srcLabel} to {dstLabel}: </span>
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold">
                              {cell.access === 'full' ? (
                                <>
                                  <Shield className="w-3 h-3 shrink-0" aria-hidden="true" />
                                  <span aria-hidden="true">*:*</span>
                                  <span className="sr-only">full access</span>
                                </>
                              ) : cell.access === 'scoped' ? (
                                <>
                                  <Shield className="w-3 h-3 shrink-0" aria-hidden="true" />
                                  {cell.ports.length} port{cell.ports.length === 1 ? '' : 's'}
                                </>
                              ) : cell.access === 'denied' ? (
                                <>
                                  <ShieldOff className="w-3 h-3 shrink-0" aria-hidden="true" />
                                  Denied<span className="sr-only"> by policy</span>
                                </>
                              ) : (
                                <>
                                  <HelpCircle className="w-3 h-3 shrink-0" aria-hidden="true" />
                                  Unverified<span className="sr-only">, no policy loaded</span>
                                </>
                              )}
                              {cell.conditional && (
                                <span title={cell.conditions?.join('\n')} aria-hidden="true">
                                  ?
                                </span>
                              )}
                            </span>

                            <span className="inline-flex items-center gap-1 shrink-0">
                              {cell.drift ? (
                                <span
                                  title={cell.drift}
                                  className="pill-warn rounded border px-1 font-mono text-[11px] uppercase"
                                >
                                  {' '}Drift<span className="sr-only"> vs PacketFilter</span>
                                </span>
                              ) : cell.verifiedByPacketFilter ? (
                                <span
                                  title="Verified against compiled tailscale debug netmap PacketFilter"
                                  className="surface-chip rounded px-1 font-mono text-[11px] uppercase"
                                >
                                  {' '}PF<span className="sr-only"> verified</span>
                                </span>
                              ) : null}
                              {isoFail ? (
                                <span title="Isolation check failed" aria-hidden="true" className="shrink-0">
                                  <ShieldAlert className="w-3 h-3 text-rose-300" />
                                </span>
                              ) : isoPass ? (
                                <span title="Isolation probe verified" aria-hidden="true" className="shrink-0">
                                  <ShieldCheck className="w-3 h-3 text-emerald-300" />
                                </span>
                              ) : null}
                            </span>
                          </div>

                          {cell.access === 'scoped' && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {shownPorts.map((port, idx) => (
                                <span
                                  key={port}
                                  className="rounded bg-black/25 px-1 font-mono text-[11px]"
                                >
                                  {' '}{shownPortLabels[idx]}
                                </span>
                              ))}
                              {hiddenPortCount > 0 && (
                                <span className="font-mono text-[11px]">
                                  {' '}+{hiddenPortCount}<span className="sr-only"> more</span>
                                </span>
                              )}
                              <span className="sr-only"> allowed</span>
                            </div>
                          )}
                          {cell.conditional && <span className="sr-only">, conditional</span>}
                          {isoText && <span className="sr-only">{isoText}</span>}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
