export type TransportLayer =
  | 'BLE_GATT'
  | 'NEARBY_CLUSTER'
  | 'NOSTR_RELAY'
  | 'BROADCAST_RF';

export type PacketType =
  | 'ANNOUNCE'
  | 'CHAT_CHANNEL'
  | 'DIRECT_MSG'
  | 'ACK'
  | 'NOSTR_BRIDGE';

export type DeviceFormFactor =
  | 'Phone (Android)'
  | 'Phone (iOS BLE)'
  | 'Foldable'
  | 'Tablet'
  | 'Bridge Gateway';

export interface PeerNode {
  id: string; // 8-byte hex fingerprint e.g. "9a4f2c10"
  handle: string;
  deviceType: DeviceFormFactor;
  transport: TransportLayer;
  x: number; // Normalized 0..100 for RF topology canvas
  y: number; // Normalized 0..100
  rssi: number; // dBm e.g. -54
  online: boolean;
  isLocal: boolean;
  isRealTabPeer?: boolean;
  isBridgeNode?: boolean;
  lastSeen: number;
  publicKeyHex: string;
  hopsFromLocal: number;
}

export interface MeshPacket {
  version: number;
  type: PacketType;
  ttl: number;
  maxTtl: number;
  hops: number;
  timestamp: number;
  senderId: string;
  senderHandle: string;
  packetUuid: string;
  channel: string;
  recipientId?: string;
  payload: string;
  transport: TransportLayer;
  signatureHex: string;
  signatureValid: boolean;
  rawFrameHex: string;
  byteSize: number;
  encrypted: boolean;
}

export interface ChatMessage {
  id: string;
  packetUuid: string;
  channel: string; // e.g. "#mesh", "#u4pru", or "dm:<peerId>"
  senderId: string;
  senderHandle: string;
  text: string;
  timestamp: number;
  hops: number;
  ttlRemaining: number;
  transport: TransportLayer;
  isSelf: boolean;
  verified: boolean;
  encrypted: boolean;
  isSystem?: boolean;
  packet?: MeshPacket;
}

export interface DeduplicationEntry {
  packetUuid: string;
  senderId: string;
  firstSeenAt: number;
  dropCount: number;
  lastDroppedAt?: number;
  channel: string;
}

export interface TelemetryEvent {
  id: string;
  timestamp: number;
  kind: 'TX' | 'RX' | 'RELAY' | 'DUP_DROP' | 'TTL_EXPIRED' | 'NOSTR' | 'BLE_PROBE';
  summary: string;
  detail: string;
}

export interface TransmissionPulse {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  packetUuid: string;
  hop: number;
  createdAt: number;
  dropped?: boolean;
}

export interface NostrRelayStatus {
  url: string;
  state: 'disconnected' | 'connecting' | 'connected' | 'error';
  eventsRx: number;
  eventsTx: number;
  lastError?: string;
}
