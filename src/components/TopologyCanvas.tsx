import React, { useRef, useState } from 'react';
import {
  Radio,
  Smartphone,
  Tablet,
  Wifi,
  Bluetooth,
  Globe,
  Plus,
  Power,
  Activity,
} from 'lucide-react';
import { MeshLink, RF_MAX_RANGE } from '../mesh/meshRouting';
import { PeerNode, TransmissionPulse } from '../types/mesh';

interface TopologyCanvasProps {
  nodes: PeerNode[];
  links: MeshLink[];
  pulses: TransmissionPulse[];
  selectedNodeId: string | null;
  offlineMode: boolean;
  onSelectNode: (nodeId: string) => void;
  onMoveNode: (nodeId: string, x: number, y: number) => void;
  onToggleNodeOnline: (nodeId: string) => void;
  onAddRelayNode: () => void;
  onProbeWebBluetooth: () => void;
}

export const TopologyCanvas: React.FC<TopologyCanvasProps> = ({
  nodes,
  links,
  pulses,
  selectedNodeId,
  offlineMode,
  onSelectNode,
  onMoveNode,
  onToggleNodeOnline,
  onAddRelayNode,
  onProbeWebBluetooth,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingId || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = Math.max(6, Math.min(94, ((e.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(10, Math.min(90, ((e.clientY - rect.top) / rect.height) * 100));
    onMoveNode(draggingId, x, y);
  };

  const handlePointerUp = () => {
    setDraggingId(null);
  };

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const selectedNode = selectedNodeId ? nodeMap.get(selectedNodeId) : null;

  return (
    <div className="flex flex-col h-full bg-[#0C0F14] border border-[#1E242E] rounded-xl overflow-hidden">
      {/* Header toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 border-b border-[#1E242E] bg-[#10141B]">
        <div className="flex items-center gap-2">
          <Radio className="w-4 h-4 text-[#10B981]" />
          <span className="text-xs font-mono font-semibold uppercase tracking-wider text-[#E6EDF3]">
            RF Mesh Topology
          </span>
          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-[#18202A] text-[#8B949E]">
            {links.length} links
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={onProbeWebBluetooth}
            title="Probe hardware BLE radio via browser WebBluetooth API"
            className="flex items-center gap-1 px-2 py-1 text-[11px] font-mono rounded-md bg-[#161C24] hover:bg-[#1E2631] text-[#38BDF8] border border-[#243040] transition-colors cursor-pointer"
          >
            <Bluetooth className="w-3 h-3" />
            BLE Probe
          </button>
          <button
            onClick={onAddRelayNode}
            className="flex items-center gap-1 px-2 py-1 text-[11px] font-mono rounded-md bg-[#161C24] hover:bg-[#1E2631] text-[#10B981] border border-[#233830] transition-colors cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            Spawn Relay
          </button>
        </div>
      </div>

      {/* Interactive SVG + Node Canvas */}
      <div
        ref={containerRef}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        className="relative flex-1 min-h-[260px] select-none touch-none overflow-hidden"
        style={{
          backgroundImage:
            'radial-gradient(circle at 1px 1px, rgba(148, 163, 184, 0.12) 1px, transparent 0)',
          backgroundSize: '20px 20px',
        }}
      >
        <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 100 100" preserveAspectRatio="none">
          {/* RF Range halo around local node */}
          {nodes
            .filter((n) => n.isLocal && n.online)
            .map((local) => (
              <circle
                key={`halo-${local.id}`}
                cx={local.x}
                cy={local.y}
                r={RF_MAX_RANGE}
                fill="rgba(16, 185, 129, 0.03)"
                stroke="rgba(16, 185, 129, 0.16)"
                strokeWidth="0.3"
                strokeDasharray="1.5 1.5"
              />
            ))}

          {/* Active RF links */}
          {links.map((link) => {
            const a = nodeMap.get(link.fromId);
            const b = nodeMap.get(link.toId);
            if (!a || !b) return null;
            const isNearby = link.transport === 'NEARBY_CLUSTER';
            const isBroadcastTab = link.transport === 'BROADCAST_RF';
            const strokeColor = isBroadcastTab
              ? 'rgba(56, 189, 248, 0.65)'
              : isNearby
                ? 'rgba(16, 185, 129, 0.45)'
                : 'rgba(139, 92, 246, 0.42)';

            return (
              <g key={`${link.fromId}-${link.toId}`}>
                <line
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke={strokeColor}
                  strokeWidth={isNearby || isBroadcastTab ? '0.65' : '0.45'}
                  strokeDasharray={link.transport === 'BLE_GATT' ? '1.2 1' : undefined}
                />
              </g>
            );
          })}

          {/* Animated packet flood pulses */}
          {pulses.map((pulse) => {
            const from = nodeMap.get(pulse.fromNodeId);
            const to = nodeMap.get(pulse.toNodeId);
            if (!from || !to) return null;
            return (
              <line
                key={pulse.id}
                x1={from.x}
                y1={from.y}
                x2={to.x}
                y2={to.y}
                stroke={pulse.dropped ? '#F59E0B' : '#34D399'}
                strokeWidth="1.25"
                strokeLinecap="round"
                opacity="0.9"
              />
            );
          })}
        </svg>

        {/* Link RSSI labels */}
        {links.map((link) => {
          const a = nodeMap.get(link.fromId);
          const b = nodeMap.get(link.toId);
          if (!a || !b) return null;
          const mx = (a.x + b.x) / 2;
          const my = (a.y + b.y) / 2;
          return (
            <div
              key={`lbl-${link.fromId}-${link.toId}`}
              style={{ left: `${mx}%`, top: `${my}%` }}
              className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none px-1 py-0.2 rounded bg-[#090B0E]/85 border border-[#1E242E] text-[9px] font-mono text-[#7D8590]"
            >
              {link.rssi}dBm
            </div>
          );
        })}

        {/* Peer Nodes */}
        {nodes.map((node) => {
          const isSelected = node.id === selectedNodeId;
          const unreachable = !node.online || node.hopsFromLocal === Infinity;

          return (
            <div
              key={node.id}
              onPointerDown={(e) => {
                e.stopPropagation();
                onSelectNode(node.id);
                setDraggingId(node.id);
              }}
              style={{ left: `${node.x}%`, top: `${node.y}%` }}
              className={`absolute -translate-x-1/2 -translate-y-1/2 cursor-grab active:cursor-grabbing group transition-opacity ${
                !node.online ? 'opacity-45' : 'opacity-100'
              }`}
            >
              <div
                className={`relative flex items-center justify-center w-9 h-9 rounded-full border-2 shadow-lg transition-transform ${
                  node.isLocal
                    ? 'bg-[#0E2920] border-[#10B981] text-[#34D399]'
                    : node.isRealTabPeer
                      ? 'bg-[#0C2538] border-[#38BDF8] text-[#7DD3FC]'
                      : node.isBridgeNode && !offlineMode
                        ? 'bg-[#261B38] border-[#A78BFA] text-[#C4B5FD]'
                        : !node.online
                          ? 'bg-[#171A21] border-[#4B5563] text-[#6B7280]'
                          : 'bg-[#141922] border-[#2E3A4B] text-[#E6EDF3]'
                } ${isSelected ? 'ring-2 ring-[#38BDF8]/60 scale-110' : 'hover:scale-105'}`}
              >
                {node.isBridgeNode ? (
                  <Globe className="w-4 h-4" />
                ) : node.deviceType === 'Tablet' || node.deviceType === 'Foldable' ? (
                  <Tablet className="w-4 h-4" />
                ) : (
                  <Smartphone className="w-4 h-4" />
                )}

                {node.online && (
                  <span
                    className={`absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border border-[#090B0E] ${
                      node.isLocal
                        ? 'bg-[#10B981]'
                        : unreachable
                          ? 'bg-[#F59E0B]'
                          : 'bg-[#34D399]'
                    }`}
                  />
                )}
              </div>

              <div className="mt-1 flex flex-col items-center pointer-events-none">
                <span className="px-1.5 py-0.5 rounded bg-[#090B0E]/90 border border-[#1E242E] text-[10px] font-mono whitespace-nowrap text-[#E6EDF3]">
                  {node.handle}
                </span>
                <span className="text-[9px] font-mono text-[#7D8590]">
                  {!node.online
                    ? 'OFFLINE'
                    : node.isLocal
                      ? 'LOCAL'
                      : unreachable
                        ? 'NO PATH'
                        : `${node.hopsFromLocal}h · ${
                            node.transport === 'NEARBY_CLUSTER'
                              ? 'P2P'
                              : node.transport === 'BROADCAST_RF'
                                ? 'TAB'
                                : 'BLE'
                          }`}
                </span>
              </div>
            </div>
          );
        })}

        {/* Helper hint */}
        <div className="absolute bottom-2 left-2.5 pointer-events-none text-[10px] font-mono text-[#6E7681] bg-[#090B0E]/80 px-2 py-1 rounded border border-[#1A2029]">
          Drag nodes to test RF range &amp; multi-hop rerouting
        </div>
      </div>

      {/* Selected Node Quick Control Footer */}
      {selectedNode && (
        <div className="px-3.5 py-2.5 border-t border-[#1E242E] bg-[#10141B] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Activity className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
            <div className="text-xs font-mono truncate">
              <span className="text-[#E6EDF3] font-semibold">{selectedNode.handle}</span>{' '}
              <span className="text-[#7D8590]">
                ({selectedNode.id}) · {selectedNode.deviceType}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] font-mono text-[#8B949E] flex items-center gap-1">
              {selectedNode.transport === 'NEARBY_CLUSTER' ? (
                <>
                  <Wifi className="w-3 h-3 text-[#10B981]" /> P2P_CLUSTER
                </>
              ) : (
                <>
                  <Bluetooth className="w-3 h-3 text-[#A78BFA]" /> BLE_GATT
                </>
              )}
            </span>

            {!selectedNode.isLocal && (
              <button
                onClick={() => onToggleNodeOnline(selectedNode.id)}
                className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-mono border cursor-pointer transition-colors ${
                  selectedNode.online
                    ? 'bg-[#2A1618] border-[#5B262B] text-[#FCA5A5] hover:bg-[#3A1E21]'
                    : 'bg-[#0F2A20] border-[#1F4E3C] text-[#6EE7B7] hover:bg-[#14372A]'
                }`}
              >
                <Power className="w-3 h-3" />
                {selectedNode.online ? 'Cut Radio' : 'Restore Radio'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
