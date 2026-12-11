import { MeshPacket, PacketType, TransportLayer } from '../types/mesh';

export interface LocalIdentity {
  id: string; // 8-char hex fingerprint
  handle: string;
  publicKeyHex: string;
  keyPair: CryptoKeyPair | null;
}

const PACKET_TYPE_CODE: Record<PacketType, number> = {
  ANNOUNCE: 0x01,
  CHAT_CHANNEL: 0x02,
  DIRECT_MSG: 0x03,
  ACK: 0x04,
  NOSTR_BRIDGE: 0x05,
};

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function formatHexDump(hex: string, bytesPerLine = 16): string {
  const clean = hex.replace(/\s+/g, '');
  const pairs: string[] = [];
  for (let i = 0; i < clean.length; i += 2) {
    pairs.push(clean.slice(i, i + 2));
  }
  const lines: string[] = [];
  for (let i = 0; i < pairs.length; i += bytesPerLine) {
    const offset = i.toString(16).padStart(4, '0');
    const slice = pairs.slice(i, i + bytesPerLine);
    const hexPart = slice.join(' ').padEnd(bytesPerLine * 3 - 1, ' ');
    const asciiPart = slice
      .map((byteHex) => {
        const code = parseInt(byteHex, 16);
        return code >= 32 && code <= 126 ? String.fromCharCode(code) : '.';
      })
      .join('');
    lines.push(`${offset}: ${hexPart}  |${asciiPart}|`);
  }
  return lines.join('\n');
}

export function generateUuidV4(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytesToHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function generateIdentity(handlePrefix = 'node'): Promise<LocalIdentity> {
  try {
    const keyPair = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify']
    );
    const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey));
    const hashBuf = await crypto.subtle.digest('SHA-256', rawPub);
    const fingerprint = bytesToHex(new Uint8Array(hashBuf)).slice(0, 8);
    return {
      id: fingerprint,
      handle: `@${handlePrefix}_${fingerprint.slice(0, 4)}`,
      publicKeyHex: bytesToHex(rawPub),
      keyPair,
    };
  } catch {
    const fallbackBytes = new Uint8Array(4);
    crypto.getRandomValues(fallbackBytes);
    const fingerprint = bytesToHex(fallbackBytes);
    return {
      id: fingerprint,
      handle: `@${handlePrefix}_${fingerprint.slice(0, 4)}`,
      publicKeyHex: fingerprint.repeat(8),
      keyPair: null,
    };
  }
}

export async function signPayload(
  keyPair: CryptoKeyPair | null,
  data: Uint8Array
): Promise<string> {
  if (!keyPair) {
    const hash = await crypto.subtle.digest('SHA-256', data as BufferSource);
    return bytesToHex(new Uint8Array(hash));
  }
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    keyPair.privateKey,
    data as BufferSource
  );
  return bytesToHex(new Uint8Array(sig));
}

export async function buildSignedMeshPacket(params: {
  identity: LocalIdentity;
  type: PacketType;
  ttl: number;
  channel: string;
  payload: string;
  transport: TransportLayer;
  recipientId?: string;
  encrypted?: boolean;
  packetUuid?: string;
}): Promise<MeshPacket> {
  const version = 1;
  const timestamp = Date.now();
  const packetUuid = params.packetUuid ?? generateUuidV4();
  const encoder = new TextEncoder();
  const payloadBytes = encoder.encode(params.payload);
  const channelBytes = encoder.encode(params.channel);

  // Build Bitchat-style compact binary frame header + payload:
  // [Version 1B][Type 1B][TTL 1B][Flags 1B][Timestamp 8B][SenderID 4B][PacketUUID 16B][PayloadLen 2B][Payload]
  const uuidHex = packetUuid.replace(/-/g, '').padEnd(32, '0').slice(0, 32);
  const headerLen = 1 + 1 + 1 + 1 + 8 + 4 + 16 + 2;
  const frameWithoutSig = new Uint8Array(headerLen + payloadBytes.length);
  const view = new DataView(frameWithoutSig.buffer);

  frameWithoutSig[0] = version;
  frameWithoutSig[1] = PACKET_TYPE_CODE[params.type];
  frameWithoutSig[2] = Math.max(0, Math.min(255, params.ttl));
  frameWithoutSig[3] = (params.encrypted ? 0x01 : 0x00) | (channelBytes.length > 0 ? 0x02 : 0x00);

  // Timestamp (64-bit)
  const high = Math.floor(timestamp / 0x100000000);
  const low = timestamp >>> 0;
  view.setUint32(4, high);
  view.setUint32(8, low);

  // SenderID 4 bytes
  const senderClean = params.identity.id.padEnd(8, '0').slice(0, 8);
  for (let i = 0; i < 4; i++) {
    frameWithoutSig[12 + i] = parseInt(senderClean.slice(i * 2, i * 2 + 2), 16) || 0;
  }

  // PacketUUID 16 bytes
  for (let i = 0; i < 16; i++) {
    frameWithoutSig[16 + i] = parseInt(uuidHex.slice(i * 2, i * 2 + 2), 16) || 0;
  }

  // PayloadLen 2 bytes
  view.setUint16(32, payloadBytes.length);
  frameWithoutSig.set(payloadBytes, headerLen);

  const signatureHex = await signPayload(params.identity.keyPair, frameWithoutSig);
  const rawFrameHex = bytesToHex(frameWithoutSig) + signatureHex;

  return {
    version,
    type: params.type,
    ttl: params.ttl,
    maxTtl: params.ttl,
    hops: 0,
    timestamp,
    senderId: params.identity.id,
    senderHandle: params.identity.handle,
    packetUuid,
    channel: params.channel,
    recipientId: params.recipientId,
    payload: params.payload,
    transport: params.transport,
    signatureHex,
    signatureValid: true,
    rawFrameHex,
    byteSize: rawFrameHex.length / 2,
    encrypted: Boolean(params.encrypted),
  };
}
