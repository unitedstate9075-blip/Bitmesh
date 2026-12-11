import { PeerNode } from '../types/mesh';

export const RF_MAX_RANGE = 38; // Normalized coordinate distance on 0..100 RF map

export interface MeshLink {
  fromId: string;
  toId: string;
  distance: number;
  rssi: number;
  transport: 'BLE_GATT' | 'NEARBY_CLUSTER' | 'BROADCAST_RF';
}

export function distanceBetween(a: PeerNode, b: PeerNode): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}

export function estimateRssi(distance: number): number {
  // Realistic BLE/Wi-Fi Direct RSSI curve (-36 dBm at 0 dist down to -92 dBm at RF_MAX_RANGE)
  const rssi = -36 - Math.round((distance / RF_MAX_RANGE) * 56);
  return Math.max(-96, Math.min(-34, rssi));
}

export function computeMeshLinks(nodes: PeerNode[]): MeshLink[] {
  const links: MeshLink[] = [];
  const onlineNodes = nodes.filter((n) => n.online);

  for (let i = 0; i < onlineNodes.length; i++) {
    for (let j = i + 1; j < onlineNodes.length; j++) {
      const a = onlineNodes[i];
      const b = onlineNodes[j];

      // Real browser tabs are always directly linked on the virtual RF air interface
      const isTabPair = (a.isLocal && b.isRealTabPeer) || (b.isLocal && a.isRealTabPeer);
      const dist = distanceBetween(a, b);

      if (isTabPair || dist <= RF_MAX_RANGE) {
        const transport = isTabPair
          ? 'BROADCAST_RF'
          : a.transport === 'NEARBY_CLUSTER' && b.transport === 'NEARBY_CLUSTER' && dist < 28
            ? 'NEARBY_CLUSTER'
            : 'BLE_GATT';

        links.push({
          fromId: a.id,
          toId: b.id,
          distance: dist,
          rssi: isTabPair ? -41 : estimateRssi(dist),
          transport,
        });
      }
    }
  }
  return links;
}

export function computeHopDistances(
  nodes: PeerNode[],
  links: MeshLink[],
  originId: string
): Record<string, number> {
  const adj = new Map<string, string[]>();
  for (const node of nodes) {
    if (node.online) adj.set(node.id, []);
  }
  for (const link of links) {
    adj.get(link.fromId)?.push(link.toId);
    adj.get(link.toId)?.push(link.fromId);
  }

  const dists: Record<string, number> = {};
  const queue: string[] = [originId];
  dists[originId] = 0;

  while (queue.length > 0) {
    const curr = queue.shift()!;
    const currHop = dists[curr];
    for (const next of adj.get(curr) ?? []) {
      if (dists[next] === undefined) {
        dists[next] = currHop + 1;
        queue.push(next);
      }
    }
  }
  return dists;
}

export interface HopStep {
  hop: number;
  fromId: string;
  toId: string;
  ttlAfterHop: number;
  droppedBecauseDuplicate: boolean;
  droppedBecauseTtlZero: boolean;
}

/**
 * Simulates decentralized multi-hop flooding (Bitchat / Meshtastic style):
 * Every node forwards unseen packets once if ttl > 1, decrementing TTL on each hop.
 */
export function simulatePacketFlood(
  nodes: PeerNode[],
  links: MeshLink[],
  originId: string,
  initialTtl: number
): {
  steps: HopStep[];
  reachedNodeIds: string[];
  duplicateDrops: number;
  ttlDrops: number;
} {
  const adj = new Map<string, string[]>();
  for (const node of nodes) {
    if (node.online) adj.set(node.id, []);
  }
  for (const link of links) {
    adj.get(link.fromId)?.push(link.toId);
    adj.get(link.toId)?.push(link.fromId);
  }

  const seenByNode = new Set<string>([originId]);
  const steps: HopStep[] = [];
  let duplicateDrops = 0;
  let ttlDrops = 0;

  interface FrontierItem {
    nodeId: string;
    ttl: number;
    hop: number;
  }

  const queue: FrontierItem[] = [{ nodeId: originId, ttl: initialTtl, hop: 0 }];

  while (queue.length > 0) {
    const current = queue.shift()!;
    const neighbors = adj.get(current.nodeId) ?? [];

    for (const neighbor of neighbors) {
      if (current.ttl <= 0) {
        ttlDrops++;
        steps.push({
          hop: current.hop + 1,
          fromId: current.nodeId,
          toId: neighbor,
          ttlAfterHop: 0,
          droppedBecauseDuplicate: false,
          droppedBecauseTtlZero: true,
        });
        continue;
      }

      const nextTtl = current.ttl - 1;
      const alreadySeen = seenByNode.has(neighbor);

      steps.push({
        hop: current.hop + 1,
        fromId: current.nodeId,
        toId: neighbor,
        ttlAfterHop: nextTtl,
        droppedBecauseDuplicate: alreadySeen,
        droppedBecauseTtlZero: false,
      });

      if (alreadySeen) {
        duplicateDrops++;
      } else {
        seenByNode.add(neighbor);
        if (nextTtl > 0) {
          queue.push({ nodeId: neighbor, ttl: nextTtl, hop: current.hop + 1 });
        } else {
          // Node received packet at TTL=0, does not re-broadcast further
          ttlDrops++;
        }
      }
    }
  }

  return {
    steps,
    reachedNodeIds: Array.from(seenByNode),
    duplicateDrops,
    ttlDrops,
  };
}

export function createInitialMeshNodes(localId: string, localHandle: string, localPubHex: string): PeerNode[] {
  const now = Date.now();
  return [
    {
      id: localId,
      handle: localHandle,
      deviceType: 'Phone (Android)',
      transport: 'NEARBY_CLUSTER',
      x: 24,
      y: 52,
      rssi: -34,
      online: true,
      isLocal: true,
      lastSeen: now,
      publicKeyHex: localPubHex,
      hopsFromLocal: 0,
    },
    {
      id: 'a7c1e904',
      handle: '@kael_pixel',
      deviceType: 'Foldable',
      transport: 'NEARBY_CLUSTER',
      x: 44,
      y: 34,
      rssi: -52,
      online: true,
      isLocal: false,
      lastSeen: now - 1400,
      publicKeyHex: '04a7c1e9049b2188d0e3c721f02a',
      hopsFromLocal: 1,
    },
    {
      id: '3f88b12d',
      handle: '@mira_ios',
      deviceType: 'Phone (iOS BLE)',
      transport: 'BLE_GATT',
      x: 42,
      y: 74,
      rssi: -61,
      online: true,
      isLocal: false,
      lastSeen: now - 3100,
      publicKeyHex: '043f88b12dc794a011e8b44109fc',
      hopsFromLocal: 1,
    },
    {
      id: 'd509a411',
      handle: '@relay_tab',
      deviceType: 'Tablet',
      transport: 'NEARBY_CLUSTER',
      x: 68,
      y: 50,
      rssi: -76,
      online: true,
      isLocal: false,
      lastSeen: now - 4800,
      publicKeyHex: '04d509a41188a3c4e29100b8d721',
      hopsFromLocal: 2,
    },
    {
      id: 'e92f04bc',
      handle: '@nostr_gw01',
      deviceType: 'Bridge Gateway',
      transport: 'BLE_GATT',
      x: 86,
      y: 28,
      rssi: -82,
      online: true,
      isLocal: false,
      isBridgeNode: true,
      lastSeen: now - 6200,
      publicKeyHex: '04e92f04bc721094ff3182a4c09e',
      hopsFromLocal: 3,
    },
    {
      id: '71b4c802',
      handle: '@soren_edge',
      deviceType: 'Phone (Android)',
      transport: 'BLE_GATT',
      x: 84,
      y: 78,
      rssi: -84,
      online: true,
      isLocal: false,
      lastSeen: now - 9100,
      publicKeyHex: '0471b4c80219ab73f104d2c88e11',
      hopsFromLocal: 3,
    },
  ];
}
