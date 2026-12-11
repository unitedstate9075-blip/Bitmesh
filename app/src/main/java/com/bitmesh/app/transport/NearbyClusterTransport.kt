package com.bitmesh.app.transport

import android.content.Context
import com.bitmesh.app.protocol.MeshPacket
import com.bitmesh.app.protocol.MeshPacketCodec
import com.bitmesh.app.protocol.TransportType
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.nearby.Nearby
import com.google.android.gms.nearby.connection.AdvertisingOptions
import com.google.android.gms.nearby.connection.ConnectionInfo
import com.google.android.gms.nearby.connection.ConnectionLifecycleCallback
import com.google.android.gms.nearby.connection.ConnectionResolution
import com.google.android.gms.nearby.connection.ConnectionsClient
import com.google.android.gms.nearby.connection.DiscoveredEndpointInfo
import com.google.android.gms.nearby.connection.DiscoveryOptions
import com.google.android.gms.nearby.connection.EndpointDiscoveryCallback
import com.google.android.gms.nearby.connection.Payload
import com.google.android.gms.nearby.connection.PayloadCallback
import com.google.android.gms.nearby.connection.PayloadTransferUpdate
import com.google.android.gms.nearby.connection.Strategy
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.concurrent.ConcurrentHashMap

class NearbyClusterTransport(
    private val context: Context,
    private val localPeerId: String,
    private val localHandle: String,
    private val onLog: (kind: String, summary: String, detail: String) -> Unit
) {
    companion object {
        private const val SERVICE_ID = "com.bitmesh.app.cluster.v1"
    }

    private val client: ConnectionsClient? = runCatching {
        val gmsStatus = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context)
        if (gmsStatus == ConnectionResult.SUCCESS) Nearby.getConnectionsClient(context) else null
    }.getOrNull()

    private val endpointNames = ConcurrentHashMap<String, String>()

    private val _status = MutableStateFlow("Idle")
    val status = _status.asStateFlow()

    private val _connectedEndpoints = MutableStateFlow<Map<String, String>>(emptyMap())
    val connectedEndpoints = _connectedEndpoints.asStateFlow()

    private val _inboundPackets = MutableSharedFlow<MeshPacket>(extraBufferCapacity = 64)
    val inboundPackets = _inboundPackets.asSharedFlow()

    fun start() {
        val nearbyClient = client
        if (nearbyClient == null) {
            _status.value = "Play Services unavailable (BLE/Nostr active)"
            onLog("NEARBY", "Google Play Services unavailable on device", "Using Raw BLE GATT + Nostr")
            return
        }

        val advertisingOptions = AdvertisingOptions.Builder()
            .setStrategy(Strategy.P2P_CLUSTER)
            .build()
        val discoveryOptions = DiscoveryOptions.Builder()
            .setStrategy(Strategy.P2P_CLUSTER)
            .build()

        val localEndpointName = "$localPeerId|$localHandle"
        _status.value = "Advertising + Discovering (P2P_CLUSTER)"

        nearbyClient.startAdvertising(
            localEndpointName,
            SERVICE_ID,
            connectionLifecycleCallback,
            advertisingOptions
        ).addOnSuccessListener {
            onLog("NEARBY", "P2P_CLUSTER advertising active", "Service $SERVICE_ID")
        }.addOnFailureListener { err ->
            _status.value = "Unavailable: ${err.localizedMessage ?: "Permissions / hardware"}"
            onLog("NEARBY", "Advertising unavailable", err.localizedMessage ?: "Error")
        }

        nearbyClient.startDiscovery(
            SERVICE_ID,
            endpointDiscoveryCallback,
            discoveryOptions
        ).addOnSuccessListener {
            onLog("NEARBY", "P2P_CLUSTER discovery active", "Scanning BLE + Wi-Fi Direct")
        }.addOnFailureListener { err ->
            onLog("NEARBY", "Discovery unavailable", err.localizedMessage ?: "Error")
        }
    }

    fun sendPacket(packet: MeshPacket) {
        val nearbyClient = client ?: return
        if (endpointNames.isEmpty()) return
        val payload = Payload.fromBytes(MeshPacketCodec.encode(packet))
        nearbyClient.sendPayload(endpointNames.keys.toList(), payload)
        onLog(
            "TX",
            "Sent P2P_CLUSTER payload (${packet.rawBytes.size}B)",
            "Endpoints: ${endpointNames.size} · TTL=${packet.ttl}"
        )
    }

    fun stop() {
        val nearbyClient = client
        if (nearbyClient != null) {
            runCatching {
                nearbyClient.stopAdvertising()
                nearbyClient.stopDiscovery()
                nearbyClient.stopAllEndpoints()
            }
        }
        endpointNames.clear()
        _connectedEndpoints.value = emptyMap()
        _status.value = "Stopped"
    }

    private val endpointDiscoveryCallback = object : EndpointDiscoveryCallback() {
        override fun onEndpointFound(endpointId: String, info: DiscoveredEndpointInfo) {
            val remoteId = info.endpointName.substringBefore("|")
            if (localPeerId < remoteId) {
                client?.requestConnection(
                    "$localPeerId|$localHandle",
                    endpointId,
                    connectionLifecycleCallback
                )
            }
        }

        override fun onEndpointLost(endpointId: String) {
            endpointNames.remove(endpointId)
            _connectedEndpoints.value = endpointNames.toMap()
        }
    }

    private val connectionLifecycleCallback = object : ConnectionLifecycleCallback() {
        override fun onConnectionInitiated(endpointId: String, info: ConnectionInfo) {
            endpointNames[endpointId] = info.endpointName
            client?.acceptConnection(endpointId, payloadCallback)
        }

        override fun onConnectionResult(endpointId: String, result: ConnectionResolution) {
            if (result.status.isSuccess) {
                _connectedEndpoints.value = endpointNames.toMap()
                onLog("NEARBY", "Connected peer $endpointId", endpointNames[endpointId] ?: "")
            } else {
                endpointNames.remove(endpointId)
            }
        }

        override fun onDisconnected(endpointId: String) {
            endpointNames.remove(endpointId)
            _connectedEndpoints.value = endpointNames.toMap()
        }
    }

    private val payloadCallback = object : PayloadCallback() {
        override fun onPayloadReceived(endpointId: String, payload: Payload) {
            val bytes = payload.asBytes() ?: return
            val decoded = MeshPacketCodec.decode(bytes, TransportType.NEARBY_CLUSTER) ?: return
            _inboundPackets.tryEmit(decoded.copy(hops = decoded.hops + 1))
        }

        override fun onPayloadTransferUpdate(endpointId: String, update: PayloadTransferUpdate) = Unit
    }
}
