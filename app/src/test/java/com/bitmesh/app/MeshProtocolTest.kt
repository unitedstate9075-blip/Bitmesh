package com.bitmesh.app

import com.bitmesh.app.mesh.MeshRoutingEngine
import com.bitmesh.app.protocol.MeshCryptoIdentity
import com.bitmesh.app.protocol.MeshPacketCodec
import com.bitmesh.app.protocol.PacketType
import com.bitmesh.app.protocol.TransportType
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MeshProtocolTest {
    @Test
    fun packetCodecRoundTripPreservesFieldsAndSignature() {
        val identity = MeshCryptoIdentity.generate("test")
        val packet = MeshPacketCodec.buildSignedPacket(
            identity = identity,
            type = PacketType.CHAT_CHANNEL,
            ttl = 5,
            channel = "#mesh",
            payloadText = "Hello decentralized mesh",
            transport = TransportType.BLE_GATT
        )
        val decoded = MeshPacketCodec.decode(packet.rawBytes, TransportType.BLE_GATT)
        assertNotNull(decoded)
        assertEquals(packet.packetUuid, decoded?.packetUuid)
        assertEquals("#mesh", decoded?.channel)
        assertEquals("Hello decentralized mesh", decoded?.payloadText)
        assertEquals(5, decoded?.ttl)
        assertTrue(decoded?.signatureVerified == true)
    }

    @Test
    fun multiHopFloodPreventsDuplicateLoops() {
        val localId = "11223344"
        val peers = MeshRoutingEngine.initialLabTopology(localId, "@local")
        val links = MeshRoutingEngine.computeLinks(peers)
        val result = MeshRoutingEngine.simulateFlood(peers, links, localId, initialTtl = 6)
        assertTrue(result.reachedIds.size >= 4)
        assertTrue(result.duplicateDrops > 0)
    }
}
