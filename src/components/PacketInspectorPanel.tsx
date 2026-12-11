import React, { useState } from 'react';
import { Binary, ShieldCheck, Layers, Trash2, Terminal } from 'lucide-react';
import { formatHexDump } from '../crypto/meshCrypto';
import { DeduplicationEntry, MeshPacket, TelemetryEvent } from '../types/mesh';

interface PacketInspectorPanelProps {
  selectedPacket: MeshPacket | null;
  dedupEntries: DeduplicationEntry[];
  telemetry: TelemetryEvent[];
  onClearTelemetry: () => void;
}

export const PacketInspectorPanel: React.FC<PacketInspectorPanelProps> = ({
  selectedPacket,
  dedupEntries,
  telemetry,
  onClearTelemetry,
}) => {
  const [tab, setTab] = useState<'frame' | 'dedup' | 'logs'>('frame');

  return (
    <div className="flex flex-col h-full bg-[#0C0F14] border border-[#1E242E] rounded-xl overflow-hidden">
      {/* Sub-tabs */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-[#1E242E] bg-[#10141B]">
        <div className="flex items-center gap-1">
          <button
            onClick={() => setTab('frame')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-mono transition-colors cursor-pointer ${
              tab === 'frame'
                ? 'bg-[#19222E] text-[#38BDF8] border border-[#28384D]'
                : 'text-[#8B949E] hover:text-[#E6EDF3]'
            }`}
          >
            <Binary className="w-3.5 h-3.5" />
            Wire Frame
          </button>
          <button
            onClick={() => setTab('dedup')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-mono transition-colors cursor-pointer ${
              tab === 'dedup'
                ? 'bg-[#19222E] text-[#10B981] border border-[#233E35]'
                : 'text-[#8B949E] hover:text-[#E6EDF3]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Dedup LRU ({dedupEntries.length})
          </button>
          <button
            onClick={() => setTab('logs')}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-mono transition-colors cursor-pointer ${
              tab === 'logs'
                ? 'bg-[#19222E] text-[#F59E0B] border border-[#42321B]'
                : 'text-[#8B949E] hover:text-[#E6EDF3]'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            Radio Log ({telemetry.length})
          </button>
        </div>

        {tab === 'logs' && telemetry.length > 0 && (
          <button
            onClick={onClearTelemetry}
            className="p-1 text-[#7D8590] hover:text-[#E6EDF3] cursor-pointer"
            title="Clear radio logs"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-auto p-3 font-mono text-xs">
        {tab === 'frame' && (
          selectedPacket ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <div className="p-2 rounded bg-[#11161E] border border-[#1E2633]">
                  <div className="text-[10px] text-[#7D8590]">PACKET UUID</div>
                  <div className="text-[11px] text-[#E6EDF3] truncate">{selectedPacket.packetUuid}</div>
                </div>
                <div className="p-2 rounded bg-[#11161E] border border-[#1E2633]">
                  <div className="text-[10px] text-[#7D8590]">TYPE / TRANSPORT</div>
                  <div className="text-[11px] text-[#38BDF8]">
                    {selectedPacket.type} · {selectedPacket.transport}
                  </div>
                </div>
                <div className="p-2 rounded bg-[#11161E] border border-[#1E2633]">
                  <div className="text-[10px] text-[#7D8590]">TTL / HOPS</div>
                  <div className="text-[11px] text-[#10B981]">
                    TTL {selectedPacket.ttl}/{selectedPacket.maxTtl} ({selectedPacket.hops} hops)
                  </div>
                </div>
                <div className="p-2 rounded bg-[#11161E] border border-[#1E2633]">
                  <div className="text-[10px] text-[#7D8590]">SIZE / SIGNATURE</div>
                  <div className="text-[11px] text-[#6EE7B7] flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {selectedPacket.byteSize}B · ECDSA OK
                  </div>
                </div>
              </div>

              <div>
                <div className="text-[10px] text-[#7D8590] mb-1">
                  BINARY FRAME HEADER + PAYLOAD + ECDSA-P256 SIGNATURE
                </div>
                <pre className="p-2.5 rounded-lg bg-[#07090C] border border-[#1B222C] text-[10.5px] leading-relaxed text-[#A5D6FF] overflow-x-auto">
                  {formatHexDump(selectedPacket.rawFrameHex, 12)}
                </pre>
              </div>
            </div>
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-center text-[#6E7681] py-8">
              <Binary className="w-7 h-7 mb-2 opacity-50" />
              <p className="text-xs">Send a message or click any packet badge in chat to inspect its binary BLE frame.</p>
            </div>
          )
        )}

        {tab === 'dedup' && (
          dedupEntries.length === 0 ? (
            <div className="h-full flex items-center justify-center text-[#6E7681] py-8">
              Deduplication cache is empty. Transmit packets to observe loop prevention.
            </div>
          ) : (
            <div className="space-y-1.5">
              {dedupEntries.map((entry) => (
                <div
                  key={entry.packetUuid}
                  className="flex items-center justify-between gap-2 p-2 rounded bg-[#11161E] border border-[#1D2430]"
                >
                  <div className="min-w-0">
                    <div className="text-[11px] text-[#E6EDF3] truncate">
                      {entry.packetUuid.slice(0, 18)}…
                    </div>
                    <div className="text-[10px] text-[#7D8590]">
                      src {entry.senderId} · {entry.channel}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] shrink-0 ${
                      entry.dropCount > 0
                        ? 'bg-[#2C2111] text-[#FBBF24] border border-[#543E19]'
                        : 'bg-[#0E261E] text-[#34D399] border border-[#1E4738]'
                    }`}
                  >
                    {entry.dropCount} dup dropped
                  </span>
                </div>
              ))}
            </div>
          )
        )}

        {tab === 'logs' && (
          telemetry.length === 0 ? (
            <div className="h-full flex items-center justify-center text-[#6E7681] py-8">
              No radio events recorded yet.
            </div>
          ) : (
            <div className="space-y-1.5">
              {telemetry.map((ev) => {
                const badgeClass =
                  ev.kind === 'DUP_DROP' || ev.kind === 'TTL_EXPIRED'
                    ? 'text-[#FBBF24] bg-[#291F10]'
                    : ev.kind === 'NOSTR'
                      ? 'text-[#C4B5FD] bg-[#221A33]'
                      : ev.kind === 'BLE_PROBE'
                        ? 'text-[#38BDF8] bg-[#102636]'
                        : 'text-[#34D399] bg-[#0F261D]';
                return (
                  <div key={ev.id} className="p-2 rounded bg-[#11161E] border border-[#1B222D]">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${badgeClass}`}>
                        {ev.kind}
                      </span>
                      <span className="text-[10px] text-[#6E7681]">
                        {new Date(ev.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#E6EDF3] mt-1">{ev.summary}</div>
                    <div className="text-[10px] text-[#7D8590] mt-0.5">{ev.detail}</div>
                  </div>
                );
              })}
            </div>
          )
        )}
      </div>
    </div>
  );
};
