package com.bitmesh.app.protocol

import java.util.UUID

enum class TransportType(val label: String) {
    NEARBY_CLUSTER("P2P_CLUSTER"),
    BLE_GATT("BLE_GATT"),
    NOSTR_RELAY("NOSTR"),
    RF_LOOPBACK("RF_LAB")
}

enum class PacketType(val code: Byte) {
    ANNOUNCE(0x01),
    CHAT_CHANNEL(0x02),
    DIRECT_MSG(0x03),
    ACK(0x04),
    NOSTR_BRIDGE(0x05);

    companion object {
        fun fromCode(code: Byte): PacketType = entries.firstOrNull { it.code == code } ?: CHAT_CHANNEL
    }
}

data class MeshPacket(
    val version: Byte = 1,
    val type: PacketType,
    val ttl: Int,
    val maxTtl: Int,
    val hops: Int = 0,
    val timestampMs: Long = System.currentTimeMillis(),
    val senderId: String,
    val senderHandle: String,
    val packetUuid: UUID = UUID.randomUUID(),
    val channel: String,
    val payloadText: String,
    val encrypted: Boolean = false,
    val signature: ByteArray = ByteArray(0),
    val rawBytes: ByteArray = ByteArray(0),
    val transport: TransportType = TransportType.NEARBY_CLUSTER,
    val signatureVerified: Boolean = true
)

data class MeshPeer(
    val id: String,
    val handle: String,
    val deviceLabel: String,
    val transport: TransportType,
    val rssiDbm: Int,
    val hopsFromSelf: Int,
    val online: Boolean = true,
    val isSelf: Boolean = false,
    val isSimulatedLabNode: Boolean = false,
    val isBridgeNode: Boolean = false,
    val posX: Float = 0.5f,
    val posY: Float = 0.5f,
    val lastSeenMs: Long = System.currentTimeMillis()
)

data class MeshMessageUi(
    val id: String,
    val packetUuid: String,
    val channel: String,
    val senderId: String,
    val senderHandle: String,
    val text: String,
    val timestampMs: Long,
    val hops: Int,
    val ttlRemaining: Int,
    val transport: TransportType,
    val isSelf: Boolean,
    val verified: Boolean,
    val encrypted: Boolean,
    val isSystem: Boolean = false,
    val byteSize: Int = 0,
    val hexDump: String = ""
)

data class DedupRecord(
    val packetUuid: String,
    val senderId: String,
    val channel: String,
    val firstSeenMs: Long,
    val dropCount: Int
)

data class TelemetryLog(
    val id: String = UUID.randomUUID().toString(),
    val timestampMs: Long = System.currentTimeMillis(),
    val kind: String,
    val summary: String,
    val detail: String
)

data class RelayConnectionState(
    val url: String,
    val status: String,
    val eventsRx: Int = 0
)
