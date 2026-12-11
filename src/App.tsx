import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Radio,
  Code2,
  MessageSquare,
  Network,
  Binary,
  WifiOff,
  Globe,
  RefreshCw,
  Shield,
} from 'lucide-react';
import {
  buildSignedMeshPacket,
  generateIdentity,
  generateUuidV4,
  LocalIdentity,
} from './crypto/meshCrypto';
import {
  computeHopDistances,
  computeMeshLinks,
  createInitialMeshNodes,
  simulatePacketFlood,
} from './mesh/meshRouting';
import { NostrBridgeClient } from './mesh/nostrBridge';
import {
  ChatMessage,
  DeduplicationEntry,
  MeshPacket,
  NostrRelayStatus,
  PeerNode,
  TelemetryEvent,
  TransmissionPulse,
  TransportLayer,
} from './types/mesh';
import { MeshChatPane } from './components/MeshChatPane';
import { TopologyCanvas } from './components/TopologyCanvas';
import { PacketInspectorPanel } from './components/PacketInspectorPanel';
import { AndroidKitView } from './components/AndroidKitView';

const CHANNELS = ['#mesh', '#u4pru', '#emergency'];
const RF_BROADCAST_CHANNEL = 'bitmesh-rf-v1';

type WorkspaceMode = 'workbench' | 'android-kit';
type MobileTab = 'chat' | 'topology' | 'inspector';

export default function App() {
  const [identity, setIdentity] = useState<LocalIdentity | null>(null);
  const [nodes, setNodes] = useState<PeerNode[]>([]);
  const [activeChannel, setActiveChannel] = useState<string>('#mesh');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [ttl, setTtl] = useState<number>(5);
  const [preferredTransport, setPreferredTransport] = useState<TransportLayer>('NEARBY_CLUSTER');
  const [offlineMode, setOfflineMode] = useState<boolean>(true);
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('workbench');
  const [mobileTab, setMobileTab] = useState<MobileTab>('chat');

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedPacket, setSelectedPacket] = useState<MeshPacket | null>(null);
  const [dedupEntries, setDedupEntries] = useState<DeduplicationEntry[]>([]);
  const [telemetry, setTelemetry] = useState<TelemetryEvent[]>([]);
  const [pulses, setPulses] = useState<TransmissionPulse[]>([]);
  const [relayStatuses, setRelayStatuses] = useState<NostrRelayStatus[]>([]);

  const broadcastRef = useRef<BroadcastChannel | null>(null);
  const nostrRef = useRef<NostrBridgeClient | null>(null);
  const seenUuidsRef = useRef<Set<string>>(new Set());
  const identityRef = useRef<LocalIdentity | null>(null);

  const appendTelemetry = useCallback(
    (kind: TelemetryEvent['kind'], summary: string, detail: string) => {
      setTelemetry((prev) => [
        {
          id: generateUuidV4(),
          timestamp: Date.now(),
          kind,
          summary,
          detail,
        },
        ...prev.slice(0, 59),
      ]);
    },
    []
  );

  const recordDedup = useCallback(
    (packetUuid: string, senderId: string, channel: string, dropped: number) => {
      setDedupEntries((prev) => {
        const idx = prev.findIndex((e) => e.packetUuid === packetUuid);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = {
            ...copy[idx],
            dropCount: copy[idx].dropCount + dropped,
            lastDroppedAt: dropped > 0 ? Date.now() : copy[idx].lastDroppedAt,
          };
          return copy;
        }
        return [
          {
            packetUuid,
            senderId,
            firstSeenAt: Date.now(),
            dropCount: dropped,
            channel,
          },
          ...prev.slice(0, 49),
        ];
      });
    },
    []
  );

  // Initialize local ECDSA cryptographic identity & initial RF neighborhood
  useEffect(() => {
    let mounted = true;
    (async () => {
      const id = await generateIdentity('droid');
      if (!mounted) return;
      identityRef.current = id;
      setIdentity(id);
      const initialNodes = createInitialMeshNodes(id.id, id.handle, id.publicKeyHex);
      setNodes(initialNodes);
      setSelectedNodeId(id.id);

      const bootPacket = await buildSignedMeshPacket({
        identity: id,
        type: 'ANNOUNCE',
        ttl: 5,
        channel: '#mesh',
        payload: `BEACON ${id.handle} READY (P2P_CLUSTER + BLE_GATT)`,
        transport: 'NEARBY_CLUSTER',
      });
      seenUuidsRef.current.add(bootPacket.packetUuid);
      recordDedup(bootPacket.packetUuid, id.id, '#mesh', 0);
      setSelectedPacket(bootPacket);

      setMessages([
        {
          id: generateUuidV4(),
          packetUuid: bootPacket.packetUuid,
          channel: '#mesh',
          senderId: id.id,
          senderHandle: id.handle,
          text: 'Local radio mesh initialized. Nearby P2P_CLUSTER + BLE GATT scanning active with ECDSA-P256 identity.',
          timestamp: Date.now() - 2500,
          hops: 0,
          ttlRemaining: 5,
          transport: 'NEARBY_CLUSTER',
          isSelf: true,
          verified: true,
          encrypted: false,
          isSystem: true,
        },
        {
          id: generateUuidV4(),
          packetUuid: generateUuidV4(),
          channel: '#mesh',
          senderId: 'a7c1e904',
          senderHandle: '@kael_pixel',
          text: 'Relay beacon up on Foldable (P2P_CLUSTER). Bridging nearby BLE iOS nodes toward @nostr_gw01.',
          timestamp: Date.now() - 1200,
          hops: 1,
          ttlRemaining: 4,
          transport: 'NEARBY_CLUSTER',
          isSelf: false,
          verified: true,
          encrypted: false,
        },
      ]);

      appendTelemetry(
        'TX',
        `Identity ${id.handle} (${id.id}) initialized`,
        'ECDSA P-256 keypair generated via Web Crypto API'
      );
    })();

    return () => {
      mounted = false;
    };
  }, [appendTelemetry, recordDedup]);

  // Compute active links and shortest hop counts dynamically whenever node positions/online state change
  const links = useMemo(() => computeMeshLinks(nodes), [nodes]);

  const nodesWithHops = useMemo(() => {
    if (!identity) return nodes;
    const hopsMap = computeHopDistances(nodes, links, identity.id);
    return nodes.map((n) => ({
      ...n,
      hopsFromLocal: hopsMap[n.id] ?? Infinity,
    }));
  }, [nodes, links, identity]);

  // Real multi-tab BroadcastChannel RF peer discovery & packet relay
  useEffect(() => {
    if (!identity || typeof BroadcastChannel === 'undefined') return;
    const bc = new BroadcastChannel(RF_BROADCAST_CHANNEL);
    broadcastRef.current = bc;

    const sendPresence = () => {
      const current = identityRef.current;
      if (!current) return;
      bc.postMessage({
        kind: 'BEACON',
        senderId: current.id,
        senderHandle: current.handle,
        publicKeyHex: current.publicKeyHex,
        timestamp: Date.now(),
      });
    };

    bc.onmessage = (event) => {
      const data = event.data;
      const current = identityRef.current;
      if (!data || !current || data.senderId === current.id) return;

      if (data.kind === 'BEACON') {
        setNodes((prev) => {
          const exists = prev.some((p) => p.id === data.senderId);
          if (exists) {
            return prev.map((p) =>
              p.id === data.senderId
                ? { ...p, handle: data.senderHandle, online: true, lastSeen: Date.now() }
                : p
            );
          }
          appendTelemetry(
            'RX',
            `Discovered live tab peer ${data.senderHandle}`,
            `BroadcastChannel RF link active (${data.senderId})`
          );
          return [
            ...prev,
            {
              id: data.senderId,
              handle: data.senderHandle,
              deviceType: 'Phone (Android)',
              transport: 'BROADCAST_RF',
              x: 24 + ((prev.length * 13) % 45),
              y: 22 + ((prev.length * 17) % 55),
              rssi: -41,
              online: true,
              isLocal: false,
              isRealTabPeer: true,
              lastSeen: Date.now(),
              publicKeyHex: data.publicKeyHex || '',
              hopsFromLocal: 1,
            },
          ];
        });
      } else if (data.kind === 'PACKET' && data.packet) {
        const pkt = data.packet as MeshPacket;
        if (seenUuidsRef.current.has(pkt.packetUuid)) {
          recordDedup(pkt.packetUuid, pkt.senderId, pkt.channel, 1);
          appendTelemetry(
            'DUP_DROP',
            `Dropped duplicate tab packet ${pkt.packetUuid.slice(0, 8)}`,
            `Already present in LRU deduplication cache`
          );
          return;
        }
        seenUuidsRef.current.add(pkt.packetUuid);
        recordDedup(pkt.packetUuid, pkt.senderId, pkt.channel, 0);

        const targetChannel =
          pkt.recipientId === current.id ? `dm:${pkt.senderId}` : pkt.channel;

        setMessages((prev) => [
          ...prev,
          {
            id: generateUuidV4(),
            packetUuid: pkt.packetUuid,
            channel: targetChannel,
            senderId: pkt.senderId,
            senderHandle: pkt.senderHandle,
            text: pkt.payload,
            timestamp: pkt.timestamp,
            hops: pkt.hops + 1,
            ttlRemaining: Math.max(0, pkt.ttl - 1),
            transport: 'BROADCAST_RF',
            isSelf: false,
            verified: pkt.signatureValid,
            encrypted: pkt.encrypted,
            packet: { ...pkt, hops: pkt.hops + 1, ttl: Math.max(0, pkt.ttl - 1) },
          },
        ]);

        appendTelemetry(
          'RX',
          `RX ${pkt.type} from ${pkt.senderHandle} via BroadcastChannel`,
          `UUID ${pkt.packetUuid.slice(0, 8)} · ${pkt.byteSize}B`
        );
      }
    };

    sendPresence();
    const interval = setInterval(sendPresence, 3000);
    return () => {
      clearInterval(interval);
      bc.close();
      broadcastRef.current = null;
    };
  }, [identity?.id, appendTelemetry, recordDedup]);

  // Nostr WebSocket Hybrid Bridge lifecycle
  useEffect(() => {
    const client = new NostrBridgeClient({
      onStatusChange: (statuses) => setRelayStatuses(statuses),
      onEvent: (ev) => {
        const uuid = ev.id.slice(0, 32);
        if (seenUuidsRef.current.has(uuid)) return;
        seenUuidsRef.current.add(uuid);
        setMessages((prev) => [
          ...prev,
          {
            id: ev.id,
            packetUuid: uuid,
            channel: '#mesh',
            senderId: ev.pubkey.slice(0, 8),
            senderHandle: `@nostr_${ev.pubkey.slice(0, 4)}`,
            text: ev.content,
            timestamp: ev.created_at * 1000,
            hops: 1,
            ttlRemaining: 0,
            transport: 'NOSTR_RELAY',
            isSelf: false,
            verified: true,
            encrypted: false,
          },
        ]);
      },
      onLog: (summary, detail) => appendTelemetry('NOSTR', summary, detail),
    });

    nostrRef.current = client;
    setRelayStatuses(client.getStatuses());

    return () => {
      client.disconnect();
    };
  }, [appendTelemetry]);

  useEffect(() => {
    if (!nostrRef.current) return;
    if (offlineMode) {
      nostrRef.current.disconnect();
      appendTelemetry('NOSTR', 'Airplane / Radio-Only Mode enabled', 'All Nostr WebSockets closed');
    } else {
      const tag = activeChannel.startsWith('#') ? activeChannel : 'mesh';
      nostrRef.current.connect(tag);
    }
  }, [offlineMode, activeChannel, appendTelemetry]);

  // Trigger animated flood pulses across topology canvas
  const animateFloodPulses = useCallback(
    (packet: MeshPacket, originId: string) => {
      const result = simulatePacketFlood(nodesWithHops, links, originId, packet.ttl);
      recordDedup(packet.packetUuid, packet.senderId, packet.channel, result.duplicateDrops);

      if (result.duplicateDrops > 0) {
        appendTelemetry(
          'DUP_DROP',
          `Prevented ${result.duplicateDrops} loop rebroadcast(s)`,
          `UUID ${packet.packetUuid.slice(0, 8)} dropped by neighbor LRU caches`
        );
      }
      if (result.ttlDrops > 0) {
        appendTelemetry(
          'TTL_EXPIRED',
          `Packet halted at ${result.ttlDrops} edge node(s) (TTL=0)`,
          `Reached ${result.reachedNodeIds.length}/${nodesWithHops.filter((n) => n.online).length} online nodes`
        );
      }

      // Group steps by hop wave so user sees multi-hop propagation
      const maxHop = result.steps.reduce((acc, s) => Math.max(acc, s.hop), 0);
      for (let h = 1; h <= maxHop; h++) {
        const waveSteps = result.steps.filter((s) => s.hop === h);
        setTimeout(() => {
          const wavePulses: TransmissionPulse[] = waveSteps.map((s) => ({
            id: generateUuidV4(),
            fromNodeId: s.fromId,
            toNodeId: s.toId,
            packetUuid: packet.packetUuid,
            hop: h,
            createdAt: Date.now(),
            dropped: s.droppedBecauseDuplicate || s.droppedBecauseTtlZero,
          }));
          setPulses((prev) => [...prev, ...wavePulses]);

          setTimeout(() => {
            const ids = new Set(wavePulses.map((p) => p.id));
            setPulses((prev) => prev.filter((p) => !ids.has(p.id)));
          }, 520);
        }, (h - 1) * 220);
      }

      return result;
    },
    [nodesWithHops, links, recordDedup, appendTelemetry]
  );

  // Send message or execute IRC slash command
  const handleSendMessage = async (rawText: string) => {
    if (!identity) return;

    // Handle slash commands
    if (rawText.startsWith('/')) {
      const [cmd, ...args] = rawText.trim().split(/\s+/);
      const lower = cmd.toLowerCase();

      if (lower === '/clear') {
        setMessages((prev) => prev.filter((m) => m.channel !== activeChannel));
        return;
      }

      if (lower === '/who') {
        const onlineList = nodesWithHops
          .filter((n) => n.online)
          .map(
            (n) =>
              `${n.handle} (${n.hopsFromLocal === Infinity ? 'unreachable' : `${n.hopsFromLocal}h`}, ${n.transport})`
          )
          .join(' · ');
        setMessages((prev) => [
          ...prev,
          {
            id: generateUuidV4(),
            packetUuid: generateUuidV4(),
            channel: activeChannel,
            senderId: identity.id,
            senderHandle: 'system',
            text: `Online mesh peers: ${onlineList}`,
            timestamp: Date.now(),
            hops: 0,
            ttlRemaining: ttl,
            transport: preferredTransport,
            isSelf: false,
            verified: true,
            encrypted: false,
            isSystem: true,
          },
        ]);
        return;
      }

      if (lower === '/ttl' && args[0]) {
        const nextTtl = Math.max(1, Math.min(7, parseInt(args[0], 10) || ttl));
        setTtl(nextTtl);
        setMessages((prev) => [
          ...prev,
          {
            id: generateUuidV4(),
            packetUuid: generateUuidV4(),
            channel: activeChannel,
            senderId: identity.id,
            senderHandle: 'system',
            text: `Default flood TTL updated to ${nextTtl} hops.`,
            timestamp: Date.now(),
            hops: 0,
            ttlRemaining: nextTtl,
            transport: preferredTransport,
            isSelf: false,
            verified: true,
            encrypted: false,
            isSystem: true,
          },
        ]);
        return;
      }

      if (lower === '/nick' && args[0]) {
        const cleanNick = args[0].startsWith('@') ? args[0] : `@${args[0]}`;
        const updated = { ...identity, handle: cleanNick };
        identityRef.current = updated;
        setIdentity(updated);
        setNodes((prev) =>
          prev.map((n) => (n.isLocal ? { ...n, handle: cleanNick } : n))
        );
        appendTelemetry('TX', `Handle updated to ${cleanNick}`, `Peer ID remains ${identity.id}`);
        return;
      }

      if (lower === '/ping') {
        const pingPacket = await buildSignedMeshPacket({
          identity,
          type: 'ANNOUNCE',
          ttl,
          channel: activeChannel,
          payload: `PING ${identity.handle} TTL=${ttl}`,
          transport: preferredTransport,
        });
        seenUuidsRef.current.add(pingPacket.packetUuid);
        setSelectedPacket(pingPacket);
        const flood = animateFloodPulses(pingPacket, identity.id);
        setMessages((prev) => [
          ...prev,
          {
            id: generateUuidV4(),
            packetUuid: pingPacket.packetUuid,
            channel: activeChannel,
            senderId: identity.id,
            senderHandle: 'system',
            text: `Mesh flood ping complete: reached ${flood.reachedNodeIds.length} node(s), ${flood.duplicateDrops} duplicate loop(s) dropped.`,
            timestamp: Date.now(),
            hops: 0,
            ttlRemaining: ttl,
            transport: preferredTransport,
            isSelf: false,
            verified: true,
            encrypted: false,
            isSystem: true,
          },
        ]);
        return;
      }
    }

    const isDm = activeChannel.startsWith('dm:');
    const recipientId = isDm ? activeChannel.slice(3) : undefined;

    const packet = await buildSignedMeshPacket({
      identity,
      type: isDm ? 'DIRECT_MSG' : 'CHAT_CHANNEL',
      ttl,
      channel: activeChannel,
      payload: rawText,
      transport: preferredTransport,
      recipientId,
      encrypted: isDm,
    });

    seenUuidsRef.current.add(packet.packetUuid);
    setSelectedPacket(packet);

    setMessages((prev) => [
      ...prev,
      {
        id: generateUuidV4(),
        packetUuid: packet.packetUuid,
        channel: activeChannel,
        senderId: identity.id,
        senderHandle: identity.handle,
        text: rawText,
        timestamp: packet.timestamp,
        hops: 0,
        ttlRemaining: ttl,
        transport: preferredTransport,
        isSelf: true,
        verified: true,
        encrypted: isDm,
        packet,
      },
    ]);

    appendTelemetry(
      'TX',
      `TX ${packet.type} to ${activeChannel} (${packet.byteSize}B)`,
      `TTL=${ttl} · UUID ${packet.packetUuid.slice(0, 8)}`
    );

    const flood = animateFloodPulses(packet, identity.id);

    // Send over real BroadcastChannel to any open sibling browser tabs
    broadcastRef.current?.postMessage({
      kind: 'PACKET',
      senderId: identity.id,
      packet,
    });

    // Simulate an organic remote peer reply in the local sandbox when a non-tab simulated peer is reachable
    if (!isDm) {
      const reachableSimPeer = nodesWithHops.find(
        (n) =>
          !n.isLocal &&
          !n.isRealTabPeer &&
          n.online &&
          flood.reachedNodeIds.includes(n.id) &&
          n.hopsFromLocal <= ttl
      );

      if (reachableSimPeer && rawText.toLowerCase().includes('test')) {
        setTimeout(async () => {
          const replyText = `ACK from ${reachableSimPeer.handle} (${reachableSimPeer.hopsFromLocal} hop${reachableSimPeer.hopsFromLocal === 1 ? '' : 's'} away via ${reachableSimPeer.transport})`;
          setMessages((prev) => [
            ...prev,
            {
              id: generateUuidV4(),
              packetUuid: generateUuidV4(),
              channel: activeChannel,
              senderId: reachableSimPeer.id,
              senderHandle: reachableSimPeer.handle,
              text: replyText,
              timestamp: Date.now(),
              hops: reachableSimPeer.hopsFromLocal,
              ttlRemaining: Math.max(0, ttl - reachableSimPeer.hopsFromLocal),
              transport: reachableSimPeer.transport,
              isSelf: false,
              verified: true,
              encrypted: false,
            },
          ]);
        }, 700);
      }
    }
  };

  const handleMoveNode = (nodeId: string, x: number, y: number) => {
    setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, x, y } : n)));
  };

  const handleToggleNodeOnline = (nodeId: string) => {
    setNodes((prev) =>
      prev.map((n) => (n.id === nodeId ? { ...n, online: !n.online } : n))
    );
  };

  const handleAddRelayNode = () => {
    const randHex = generateUuidV4().replace(/-/g, '').slice(0, 8);
    const newNode: PeerNode = {
      id: randHex,
      handle: `@relay_${randHex.slice(0, 4)}`,
      deviceType: Math.random() > 0.5 ? 'Phone (Android)' : 'Foldable',
      transport: Math.random() > 0.4 ? 'NEARBY_CLUSTER' : 'BLE_GATT',
      x: 20 + Math.round(Math.random() * 62),
      y: 20 + Math.round(Math.random() * 62),
      rssi: -58,
      online: true,
      isLocal: false,
      lastSeen: Date.now(),
      publicKeyHex: `04${randHex}a91c`,
      hopsFromLocal: 1,
    };
    setNodes((prev) => [...prev, newNode]);
    setSelectedNodeId(newNode.id);
    appendTelemetry(
      'RELAY',
      `Spawned mesh node ${newNode.handle}`,
      `${newNode.deviceType} · ${newNode.transport}`
    );
  };

  const handleProbeWebBluetooth = async () => {
    const nav = navigator as Navigator & {
      bluetooth?: { requestDevice: (opts: { acceptAllDevices: boolean }) => Promise<{ name?: string; id: string }> };
    };
    if (!nav.bluetooth) {
      appendTelemetry(
        'BLE_PROBE',
        'WebBluetooth unavailable in this browser context',
        'Use Chrome on Android/macOS/Linux over HTTPS, or build the Android Kotlin GATT service'
      );
      return;
    }
    try {
      const device = await nav.bluetooth.requestDevice({ acceptAllDevices: true });
      appendTelemetry(
        'BLE_PROBE',
        `Hardware BLE device paired: ${device.name || 'Unnamed GATT'}`,
        `Device ID: ${device.id}`
      );
    } catch (err) {
      appendTelemetry(
        'BLE_PROBE',
        'WebBluetooth scan cancelled or restricted',
        err instanceof Error ? err.message : 'User dismissed BLE chooser'
      );
    }
  };

  const handleRegenerateIdentity = async () => {
    const next = await generateIdentity('droid');
    identityRef.current = next;
    setIdentity(next);
    setNodes((prev) =>
      prev.map((n) =>
        n.isLocal
          ? { ...n, id: next.id, handle: next.handle, publicKeyHex: next.publicKeyHex }
          : n
      )
    );
    appendTelemetry(
      'TX',
      `Rotated ephemeral ECDSA identity to ${next.handle}`,
      `Fingerprint: ${next.id}`
    );
  };

  const connectedNostrCount = relayStatuses.filter((r) => r.state === 'connected').length;

  return (
    <div className="h-screen flex flex-col bg-[#090B0E] text-[#E6EDF3] overflow-hidden">
      {/* Top Tactical Header */}
      <header className="shrink-0 border-b border-[#1E242E] bg-[#0D1016] px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#0E2920] border border-[#1E543E] flex items-center justify-center shadow-inner">
            <Radio className="w-5 h-5 text-[#10B981]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm sm:text-base font-bold tracking-tight text-[#F0F6FC]">
                BitMesh
              </h1>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#142921] text-[#6EE7B7] border border-[#1E4A38]">
                P2P MESH
              </span>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono text-[#7D8590]">
              <Shield className="w-3 h-3 text-[#38BDF8]" />
              <span>{identity ? `${identity.handle} (${identity.id})` : 'Generating keys...'}</span>
              <button
                onClick={handleRegenerateIdentity}
                title="Rotate ephemeral ECDSA keypair"
                className="hover:text-[#E6EDF3] cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>

        {/* Center/Right Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Offline Radio vs Hybrid Nostr Toggle */}
          <button
            onClick={() => setOfflineMode((v) => !v)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono border cursor-pointer transition-colors ${
              offlineMode
                ? 'bg-[#251B11] border-[#4B361F] text-[#FBBF24]'
                : 'bg-[#1B152C] border-[#392963] text-[#C4B5FD]'
            }`}
          >
            {offlineMode ? (
              <>
                <WifiOff className="w-3.5 h-3.5" />
                <span>Offline Radio Only</span>
              </>
            ) : (
              <>
                <Globe className="w-3.5 h-3.5" />
                <span>Hybrid Nostr ({connectedNostrCount}/{relayStatuses.length})</span>
              </>
            )}
          </button>

          {/* Mode Switcher: Live Mesh Workbench vs Android Studio Kotlin Kit */}
          <div className="flex items-center p-0.5 rounded-lg bg-[#141922] border border-[#222A36]">
            <button
              onClick={() => setWorkspaceMode('workbench')}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono cursor-pointer transition-colors ${
                workspaceMode === 'workbench'
                  ? 'bg-[#1E2734] text-[#E6EDF3]'
                  : 'text-[#8B949E] hover:text-[#E6EDF3]'
              }`}
            >
              <Network className="w-3.5 h-3.5 text-[#10B981]" />
              <span>Live Mesh</span>
            </button>
            <button
              onClick={() => setWorkspaceMode('android-kit')}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono cursor-pointer transition-colors ${
                workspaceMode === 'android-kit'
                  ? 'bg-[#1E2734] text-[#E6EDF3]'
                  : 'text-[#8B949E] hover:text-[#E6EDF3]'
              }`}
            >
              <Code2 className="w-3.5 h-3.5 text-[#38BDF8]" />
              <span>Android Kotlin Kit</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 min-h-0 p-3 sm:p-4 overflow-hidden">
        {workspaceMode === 'android-kit' ? (
          <AndroidKitView />
        ) : (
          <div className="h-full flex flex-col gap-3 min-h-0">
            {/* Mobile view tabs (shown below lg breakpoint) */}
            <div className="flex lg:hidden items-center gap-1 p-1 rounded-lg bg-[#10141B] border border-[#1E242E] shrink-0">
              <button
                onClick={() => setMobileTab('chat')}
                className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded text-xs font-mono cursor-pointer ${
                  mobileTab === 'chat' ? 'bg-[#1A222D] text-[#6EE7B7]' : 'text-[#8B949E]'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                Mesh Chat
              </button>
              <button
                onClick={() => setMobileTab('topology')}
                className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded text-xs font-mono cursor-pointer ${
                  mobileTab === 'topology' ? 'bg-[#1A222D] text-[#10B981]' : 'text-[#8B949E]'
                }`}
              >
                <Network className="w-3.5 h-3.5" />
                Topology
              </button>
              <button
                onClick={() => setMobileTab('inspector')}
                className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded text-xs font-mono cursor-pointer ${
                  mobileTab === 'inspector' ? 'bg-[#1A222D] text-[#38BDF8]' : 'text-[#8B949E]'
                }`}
              >
                <Binary className="w-3.5 h-3.5" />
                Packets
              </button>
            </div>

            {/* Adaptive Desktop 2-Column Split / Mobile Single-Pane */}
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3">
              {/* Left: Decentralized Mesh Chat */}
              <div
                className={`lg:col-span-6 min-h-0 h-full ${
                  mobileTab === 'chat' ? 'block' : 'hidden lg:block'
                }`}
              >
                <MeshChatPane
                  channels={CHANNELS}
                  activeChannel={activeChannel}
                  onSelectChannel={setActiveChannel}
                  messages={messages}
                  peers={nodesWithHops}
                  ttl={ttl}
                  onChangeTtl={setTtl}
                  preferredTransport={preferredTransport}
                  onChangeTransport={setPreferredTransport}
                  offlineMode={offlineMode}
                  onSendMessage={handleSendMessage}
                  onInspectPacket={(pkt) => {
                    setSelectedPacket(pkt);
                    setMobileTab('inspector');
                  }}
                  selectedPacketUuid={selectedPacket?.packetUuid}
                />
              </div>

              {/* Right: Topology Canvas + Wire Frame / Dedup Inspector */}
              <div
                className={`lg:col-span-6 min-h-0 h-full flex flex-col gap-3 ${
                  mobileTab !== 'chat' ? 'flex' : 'hidden lg:flex'
                }`}
              >
                <div
                  className={`min-h-0 flex-1 ${
                    mobileTab === 'topology' ? 'block' : 'hidden lg:block'
                  }`}
                >
                  <TopologyCanvas
                    nodes={nodesWithHops}
                    links={links}
                    pulses={pulses}
                    selectedNodeId={selectedNodeId}
                    offlineMode={offlineMode}
                    onSelectNode={setSelectedNodeId}
                    onMoveNode={handleMoveNode}
                    onToggleNodeOnline={handleToggleNodeOnline}
                    onAddRelayNode={handleAddRelayNode}
                    onProbeWebBluetooth={handleProbeWebBluetooth}
                  />
                </div>

                <div
                  className={`min-h-0 flex-1 ${
                    mobileTab === 'inspector' ? 'block' : 'hidden lg:block'
                  }`}
                >
                  <PacketInspectorPanel
                    selectedPacket={selectedPacket}
                    dedupEntries={dedupEntries}
                    telemetry={telemetry}
                    onClearTelemetry={() => setTelemetry([])}
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
