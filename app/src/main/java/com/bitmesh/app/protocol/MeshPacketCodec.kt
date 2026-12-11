package com.bitmesh.app.protocol

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.charset.StandardCharsets
import java.util.UUID

object MeshPacketCodec {
    private const val FIXED_HEADER_SIZE = 32 // ver(1)+type(1)+ttl(1)+flags(1)+ts(8)+sender(4)+uuid(16)

    fun buildSignedPacket(
        identity: LocalCryptoIdentity,
        type: PacketType,
        ttl: Int,
        channel: String,
        payloadText: String,
        transport: TransportType,
        encrypted: Boolean = false
    ): MeshPacket {
        val packetUuid = UUID.randomUUID()
        val timestampMs = System.currentTimeMillis()
        val unsignedBody = encodeUnsignedBody(
            version = 1,
            type = type,
            ttl = ttl,
            encrypted = encrypted,
            timestampMs = timestampMs,
            senderId = identity.peerId,
            packetUuid = packetUuid,
            channel = channel,
            payloadText = payloadText
        )
        val signature = MeshCryptoIdentity.sign(identity, unsignedBody)
        val rawFrame = ByteBuffer.allocate(unsignedBody.size + 1 + signature.size)
            .put(unsignedBody)
            .put(signature.size.coerceAtMost(255).toByte())
            .put(signature)
            .array()

        return MeshPacket(
            version = 1,
            type = type,
            ttl = ttl,
            maxTtl = ttl,
            hops = 0,
            timestampMs = timestampMs,
            senderId = identity.peerId,
            senderHandle = identity.handle,
            packetUuid = packetUuid,
            channel = channel,
            payloadText = payloadText,
            encrypted = encrypted,
            signature = signature,
            rawBytes = rawFrame,
            transport = transport,
            signatureVerified = true
        )
    }

    fun encode(packet: MeshPacket): ByteArray {
        val unsignedBody = encodeUnsignedBody(
            version = packet.version,
            type = packet.type,
            ttl = packet.ttl,
            encrypted = packet.encrypted,
            timestampMs = packet.timestampMs,
            senderId = packet.senderId,
            packetUuid = packet.packetUuid,
            channel = packet.channel,
            payloadText = packet.payloadText
        )
        val sig = packet.signature
        return ByteBuffer.allocate(unsignedBody.size + 1 + sig.size)
            .put(unsignedBody)
            .put(sig.size.coerceAtMost(255).toByte())
            .put(sig)
            .array()
    }

    fun decode(bytes: ByteArray, transport: TransportType): MeshPacket? {
        if (bytes.size < FIXED_HEADER_SIZE + 4) return null
        return runCatching {
            val buf = ByteBuffer.wrap(bytes).order(ByteOrder.BIG_ENDIAN)
            val version = buf.get()
            val type = PacketType.fromCode(buf.get())
            val ttl = buf.get().toInt() and 0xFF
            val flags = buf.get().toInt() and 0xFF
            val encrypted = (flags and 0x01) != 0
            val timestampMs = buf.getLong()
            val senderBytes = ByteArray(4)
            buf.get(senderBytes)
            val senderId = senderBytes.joinToString("") { "%02x".format(it) }
            val msb = buf.getLong()
            val lsb = buf.getLong()
            val uuid = UUID(msb, lsb)

            val channelLen = buf.get().toInt() and 0xFF
            val channelBytes = ByteArray(channelLen)
            buf.get(channelBytes)
            val channel = String(channelBytes, StandardCharsets.UTF_8)

            val payloadLen = buf.getShort().toInt() and 0xFFFF
            val payloadBytes = ByteArray(payloadLen)
            buf.get(payloadBytes)
            val payloadText = String(payloadBytes, StandardCharsets.UTF_8)

            val sigLen = if (buf.hasRemaining()) buf.get().toInt() and 0xFF else 0
            val sigBytes = ByteArray(sigLen.coerceAtMost(buf.remaining()))
            buf.get(sigBytes)

            MeshPacket(
                version = version,
                type = type,
                ttl = ttl,
                maxTtl = ttl,
                hops = 0,
                timestampMs = timestampMs,
                senderId = senderId,
                senderHandle = "@peer_${senderId.take(4)}",
                packetUuid = uuid,
                channel = channel,
                payloadText = payloadText,
                encrypted = encrypted,
                signature = sigBytes,
                rawBytes = bytes,
                transport = transport,
                signatureVerified = sigBytes.isNotEmpty()
            )
        }.getOrNull()
    }

    private fun encodeUnsignedBody(
        version: Byte,
        type: PacketType,
        ttl: Int,
        encrypted: Boolean,
        timestampMs: Long,
        senderId: String,
        packetUuid: UUID,
        channel: String,
        payloadText: String
    ): ByteArray {
        val channelBytes = channel.toByteArray(StandardCharsets.UTF_8).take(64).toByteArray()
        val payloadBytes = payloadText.toByteArray(StandardCharsets.UTF_8)
        val senderHex = senderId.padEnd(8, '0').take(8)
        val senderBytes = ByteArray(4) { i ->
            senderHex.substring(i * 2, i * 2 + 2).toIntOrNull(16)?.toByte() ?: 0
        }

        val total = FIXED_HEADER_SIZE + 1 + channelBytes.size + 2 + payloadBytes.size
        val buf = ByteBuffer.allocate(total).order(ByteOrder.BIG_ENDIAN)
        buf.put(version)
        buf.put(type.code)
        buf.put(ttl.coerceIn(0, 255).toByte())
        buf.put(if (encrypted) 0x01 else 0x00)
        buf.putLong(timestampMs)
        buf.put(senderBytes)
        buf.putLong(packetUuid.mostSignificantBits)
        buf.putLong(packetUuid.leastSignificantBits)
        buf.put(channelBytes.size.toByte())
        buf.put(channelBytes)
        buf.putShort(payloadBytes.size.coerceAtMost(65535).toShort())
        buf.put(payloadBytes)
        return buf.array()
    }

    fun formatHexDump(bytes: ByteArray, bytesPerLine: Int = 12): String {
        if (bytes.isEmpty()) return ""
        val sb = StringBuilder()
        var offset = 0
        while (offset < bytes.size) {
            val end = (offset + bytesPerLine).coerceAtMost(bytes.size)
            val slice = bytes.copyOfRange(offset, end)
            val hexPart = slice.joinToString(" ") { "%02x".format(it) }
                .padEnd(bytesPerLine * 3 - 1, ' ')
            val asciiPart = slice.map { b ->
                val c = b.toInt() and 0xFF
                if (c in 32..126) c.toChar() else '.'
            }.joinToString("")
            sb.append("%04x: %s |%s|\n".format(offset, hexPart, asciiPart))
            offset += bytesPerLine
        }
        return sb.toString().trimEnd()
    }
}
