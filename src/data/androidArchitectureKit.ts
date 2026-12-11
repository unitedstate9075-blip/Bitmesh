export interface AndroidSourceFile {
  id: string;
  path: string;
  layer: 'Manifest & Gradle' | 'Nearby Cluster' | 'Raw BLE GATT' | 'Protocol & Crypto' | 'Nostr Bridge' | 'Compose UI';
  summary: string;
  code: string;
}

export const ANDROID_ARCHITECTURE_FILES: AndroidSourceFile[] = [
  {
    id: 'manifest',
    path: 'app/src/main/AndroidManifest.xml',
    layer: 'Manifest & Gradle',
    summary: 'Least-privilege Android 12+ BLE & Nearby Wi-Fi Direct permissions plus connectedDevice foreground service.',
    code: `<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <!-- Android 12+ (API 31+) Bluetooth permissions without location tracking -->
    <uses-permission
        android:name="android.permission.BLUETOOTH_SCAN"
        android:usesPermissionFlags="neverForLocation" />
    <uses-permission android:name="android.permission.BLUETOOTH_ADVERTISE" />
    <uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />

    <!-- Android 13+ (API 33+) Wi-Fi Direct / Nearby Connections -->
    <uses-permission
        android:name="android.permission.NEARBY_WIFI_DEVICES"
        android:usesPermissionFlags="neverForLocation" />

    <!-- Legacy fallback for API 24-30 BLE scanning only -->
    <uses-permission
        android:name="android.permission.ACCESS_FINE_LOCATION"
        android:maxSdkVersion="30" />

    <!-- Foreground mesh service & optional Nostr WebSocket bridge -->
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE" />
    <uses-permission android:name="android.permission.INTERNET" />

    <uses-feature android:name="android.hardware.bluetooth_le" android:required="true" />

    <application
        android:name=".BitMeshApplication"
        android:label="BitMesh"
        android:theme="@style/Theme.BitMesh">

        <service
            android:name=".mesh.MeshForegroundService"
            android:exported="false"
            android:foregroundServiceType="connectedDevice" />
    </application>
</manifest>`,
  },
  {
    id: 'nearby',
    path: 'app/src/main/java/com/bitmesh/transport/NearbyClusterTransport.kt',
    layer: 'Nearby Cluster',
    summary: 'High-bandwidth Android-to-Android multi-hop mesh over BLE + Wi-Fi Direct via Strategy.P2P_CLUSTER.',
    code: `package com.bitmesh.transport

import android.content.Context
import com.bitmesh.protocol.MeshPacket
import com.bitmesh.protocol.MeshPacketCodec
import com.google.android.gms.nearby.Nearby
import com.google.android.gms.nearby.connection.*
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.concurrent.ConcurrentHashMap

class NearbyClusterTransport(
    context: Context,
    private val localPeerId: String,
    private val localHandle: String
) {
    private val connectionsClient = Nearby.getConnectionsClient(context)
    private val serviceId = "org.bitmesh.cluster.v1"

    private val connectedEndpoints = ConcurrentHashMap<String, String>()
    private val _peers = MutableStateFlow<Map<String, String>>(emptyMap())
    val peers = _peers.asStateFlow()

    private val _inboundPackets = MutableSharedFlow<MeshPacket>(extraBufferCapacity = 64)
    val inboundPackets = _inboundPackets.asSharedFlow()

    fun startMesh() {
        val advertisingOptions = AdvertisingOptions.Builder()
            .setStrategy(Strategy.P2P_CLUSTER)
            .build()

        connectionsClient.startAdvertising(
            "$localPeerId|$localHandle",
            serviceId,
            connectionLifecycleCallback,
            advertisingOptions
        )

        val discoveryOptions = DiscoveryOptions.Builder()
            .setStrategy(Strategy.P2P_CLUSTER)
            .build()

        connectionsClient.startDiscovery(
            serviceId,
            endpointDiscoveryCallback,
            discoveryOptions
        )
    }

    fun broadcastFrame(frameBytes: ByteArray) {
        if (connectedEndpoints.isEmpty()) return
        val payload = Payload.fromBytes(frameBytes)
        connectionsClient.sendPayload(connectedEndpoints.keys.toList(), payload)
    }

    fun stopMesh() {
        connectionsClient.stopAdvertising()
        connectionsClient.stopDiscovery()
        connectionsClient.stopAllEndpoints()
        connectedEndpoints.clear()
        _peers.value = emptyMap()
    }

    private val endpointDiscoveryCallback = object : EndpointDiscoveryCallback() {
        override fun onEndpointFound(endpointId: String, info: DiscoveredEndpointInfo) {
            // Deterministic tie-breaker prevents simultaneous dual-connect collisions
            if (localPeerId < info.endpointName.substringBefore("|")) {
                connectionsClient.requestConnection(
                    "$localPeerId|$localHandle",
                    endpointId,
                    connectionLifecycleCallback
                )
            }
        }

        override fun onEndpointLost(endpointId: String) {
            connectedEndpoints.remove(endpointId)
            _peers.value = connectedEndpoints.toMap()
        }
    }

    private val connectionLifecycleCallback = object : ConnectionLifecycleCallback() {
        override fun onConnectionInitiated(endpointId: String, info: ConnectionInfo) {
            connectionsClient.acceptConnection(endpointId, payloadCallback)
        }

        override fun onConnectionResult(endpointId: String, result: ConnectionResolution) {
            if (result.status.isSuccess) {
                connectedEndpoints[endpointId] = endpointId
                _peers.value = connectedEndpoints.toMap()
            }
        }

        override fun onDisconnected(endpointId: String) {
            connectedEndpoints.remove(endpointId)
            _peers.value = connectedEndpoints.toMap()
        }
    }

    private val payloadCallback = object : PayloadCallback() {
        override fun onPayloadReceived(endpointId: String, payload: Payload) {
            val bytes = payload.asBytes() ?: return
            MeshPacketCodec.decode(bytes)?.let { packet ->
                _inboundPackets.tryEmit(packet)
            }
        }

        override fun onPayloadTransferUpdate(endpointId: String, update: PayloadTransferUpdate) = Unit
    }
}`,
  },
  {
    id: 'ble_gatt',
    path: 'app/src/main/java/com/bitmesh/transport/BleGattMeshService.kt',
    layer: 'Raw BLE GATT',
    summary: 'Cross-platform Android/iOS raw BLE GATT advertiser, scanner, and TTL + UUID deduplication relay loop.',
    code: `package com.bitmesh.transport

import android.annotation.SuppressLint
import android.bluetooth.*
import android.bluetooth.le.*
import android.content.Context
import android.os.ParcelUuid
import com.bitmesh.protocol.MeshPacketCodec
import java.util.Collections
import java.util.UUID

/**
 * Cross-platform raw BLE mesh compatible with iOS CoreBluetooth peers.
 * Implements manual multi-hop TTL decrementing and LRU packet UUID deduplication.
 */
@SuppressLint("MissingPermission")
class BleGattMeshService(
    private val context: Context,
    private val onPacketDelivered: (ByteArray) -> Unit
) {
    companion object {
        val MESH_SERVICE_UUID: UUID = UUID.fromString("F47B5E2D-4A9E-4C5A-9B3F-8E1D2C3A4B5C")
        val MESH_CHAR_UUID: UUID = UUID.fromString("A1B2C3D4-E5F6-4A5B-8C9D-0E1F2A3B4C5D")
        private const val MAX_DEDUP_CACHE = 512
    }

    private val bluetoothManager = context.getSystemService(BluetoothManager::class.java)
    private val adapter: BluetoothAdapter? = bluetoothManager?.adapter
    private val connectedGatts = Collections.synchronizedSet(mutableSetOf<BluetoothGatt>())

    // Thread-safe bounded LRU cache for seen Packet UUIDs
    private val seenPacketUuids: MutableSet<UUID> = Collections.synchronizedSet(
        object : LinkedHashMap<UUID, Boolean>(MAX_DEDUP_CACHE, 0.75f, true) {
            override fun removeEldestEntry(eldest: MutableMap.MutableEntry<UUID, Boolean>?): Boolean {
                return size > MAX_DEDUP_CACHE
            }
        }.keys
    )

    private var gattServer: BluetoothGattServer? = null

    fun startAdvertisingAndScanning() {
        startGattServer()
        startBleAdvertising()
        startBleScanning()
    }

    private fun startGattServer() {
        gattServer = bluetoothManager?.openGattServer(context, object : BluetoothGattServerCallback() {
            override fun onCharacteristicWriteRequest(
                device: BluetoothDevice,
                requestId: Int,
                characteristic: BluetoothGattCharacteristic,
                preparedWrite: Boolean,
                responseNeeded: Boolean,
                offset: Int,
                value: ByteArray
            ) {
                if (characteristic.uuid == MESH_CHAR_UUID) {
                    handleIncomingFrame(value)
                }
                if (responseNeeded) {
                    gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, 0, null)
                }
            }
        })

        val service = BluetoothGattService(MESH_SERVICE_UUID, BluetoothGattService.SERVICE_TYPE_PRIMARY)
        val writeChar = BluetoothGattCharacteristic(
            MESH_CHAR_UUID,
            BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE or BluetoothGattCharacteristic.PROPERTY_NOTIFY,
            BluetoothGattCharacteristic.PERMISSION_WRITE
        )
        service.addCharacteristic(writeChar)
        gattServer?.addService(service)
    }

    private fun handleIncomingFrame(frame: ByteArray) {
        val packet = MeshPacketCodec.decode(frame) ?: return
        // Drop duplicates already seen by this node
        if (!seenPacketUuids.add(packet.packetUuid)) return

        onPacketDelivered(frame)

        // Relay to neighbors if TTL > 0
        if (packet.ttl > 0) {
            val relayed = packet.copy(ttl = (packet.ttl - 1).toByte())
            relayToConnectedGatts(MeshPacketCodec.encode(relayed))
        }
    }

    private fun relayToConnectedGatts(bytes: ByteArray) {
        synchronized(connectedGatts) {
            connectedGatts.forEach { gatt ->
                val char = gatt.getService(MESH_SERVICE_UUID)?.getCharacteristic(MESH_CHAR_UUID)
                if (char != null) {
                    gatt.writeCharacteristic(
                        char,
                        bytes,
                        BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
                    )
                }
            }
        }
    }

    private fun startBleAdvertising() {
        val advertiser = adapter?.bluetoothLeAdvertiser ?: return
        val settings = AdvertiseSettings.Builder()
            .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_POWER)
            .setConnectable(true)
            .build()
        val data = AdvertiseData.Builder()
            .addServiceUuid(ParcelUuid(MESH_SERVICE_UUID))
            .setIncludeDeviceName(false) // Privacy: keep MAC/device name hidden
            .build()
        advertiser.startAdvertising(settings, data, object : AdvertiseCallback() {})
    }

    private fun startBleScanning() {
        val scanner = adapter?.bluetoothLeScanner ?: return
        val filter = ScanFilter.Builder().setServiceUuid(ParcelUuid(MESH_SERVICE_UUID)).build()
        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_BALANCED)
            .build()
        scanner.startScan(listOf(filter), settings, scanCallback)
    }

    private val scanCallback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            result.device?.connectGatt(context, false, object : BluetoothGattCallback() {
                override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
                    if (newState == BluetoothProfile.STATE_CONNECTED) {
                        connectedGatts.add(gatt)
                        gatt.discoverServices()
                    } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                        connectedGatts.remove(gatt)
                        gatt.close()
                    }
                }
            }, BluetoothDevice.TRANSPORT_LE)
        }
    }
}`,
  },
  {
    id: 'codec',
    path: 'app/src/main/java/com/bitmesh/protocol/MeshPacketCodec.kt',
    layer: 'Protocol & Crypto',
    summary: 'Zero-overhead binary wire encoder/decoder matching BLE MTU constraints with UUID & Ed25519 signature slot.',
    code: `package com.bitmesh.protocol

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID

data class MeshPacket(
    val version: Byte = 1,
    val type: Byte,
    val ttl: Byte,
    val flags: Byte,
    val timestampMs: Long,
    val senderId: Int,
    val packetUuid: UUID,
    val payload: ByteArray,
    val signature: ByteArray
)

object MeshPacketCodec {
    private const val HEADER_BYTES = 34 // 1+1+1+1+8+4+16+2
    private const val SIG_BYTES = 64

    fun encode(packet: MeshPacket): ByteArray {
        val buf = ByteBuffer.allocate(HEADER_BYTES + packet.payload.size + SIG_BYTES)
            .order(ByteOrder.BIG_ENDIAN)

        buf.put(packet.version)
        buf.put(packet.type)
        buf.put(packet.ttl)
        buf.put(packet.flags)
        buf.putLong(packet.timestampMs)
        buf.putInt(packet.senderId)
        buf.putLong(packet.packetUuid.mostSignificantBits)
        buf.putLong(packet.packetUuid.leastSignificantBits)
        buf.putShort(packet.payload.size.toShort())
        buf.put(packet.payload)
        buf.put(packet.signature.copyOf(SIG_BYTES))

        return buf.array()
    }

    fun decode(bytes: ByteArray): MeshPacket? {
        if (bytes.size < HEADER_BYTES + SIG_BYTES) return null
        val buf = ByteBuffer.wrap(bytes).order(ByteOrder.BIG_ENDIAN)

        val version = buf.get()
        val type = buf.get()
        val ttl = buf.get()
        val flags = buf.get()
        val timestampMs = buf.getLong()
        val senderId = buf.getInt()
        val msb = buf.getLong()
        val lsb = buf.getLong()
        val payloadLen = buf.getShort().toInt() and 0xFFFF

        if (bytes.size < HEADER_BYTES + payloadLen + SIG_BYTES) return null
        val payload = ByteArray(payloadLen)
        buf.get(payload)
        val sig = ByteArray(SIG_BYTES)
        buf.get(sig)

        return MeshPacket(
            version = version,
            type = type,
            ttl = ttl,
            flags = flags,
            timestampMs = timestampMs,
            senderId = senderId,
            packetUuid = UUID(msb, lsb),
            payload = payload,
            signature = sig
        )
    }
}`,
  },
  {
    id: 'nostr',
    path: 'app/src/main/java/com/bitmesh/transport/NostrRelayBridge.kt',
    layer: 'Nostr Bridge',
    summary: 'Optional OkHttp WebSocket Nostr relay bridge for global/geohash channel fallback when internet is available.',
    code: `package com.bitmesh.transport

import okhttp3.*
import org.json.JSONArray
import org.json.JSONObject

class NostrRelayBridge(
    private val relayUrls: List<String> = listOf("wss://relay.damus.io", "wss://nos.lol"),
    private val onRelayEvent: (relay: String, content: String, pubkey: String) -> Unit
) {
    private val client = OkHttpClient()
    private val sockets = mutableListOf<WebSocket>()

    fun connect(hashtag: String = "mesh") {
        relayUrls.forEach { url ->
            val request = Request.Builder().url(url).build()
            val ws = client.newWebSocket(request, object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    val filter = JSONObject().apply {
                        put("kinds", JSONArray().put(1))
                        put("#t", JSONArray().put(hashtag))
                        put("limit", 20)
                    }
                    val reqFrame = JSONArray().apply {
                        put("REQ")
                        put("bitmesh-sub")
                        put(filter)
                    }
                    webSocket.send(reqFrame.toString())
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    val arr = runCatching { JSONArray(text) }.getOrNull() ?: return
                    if (arr.optString(0) == "EVENT") {
                        val event = arr.optJSONObject(2) ?: return
                        onRelayEvent(
                            url,
                            event.optString("content"),
                            event.optString("pubkey").take(8)
                        )
                    }
                }
            })
            sockets.add(ws)
        }
    }

    fun disconnect() {
        sockets.forEach { it.close(1000, "Offline radio mode") }
        sockets.clear()
    }
}`,
  },
  {
    id: 'compose_ui',
    path: 'app/src/main/java/com/bitmesh/ui/MeshAdaptiveScreen.kt',
    layer: 'Compose UI',
    summary: 'Adaptive Jetpack Compose UI supporting phones, foldables, tablets, and ChromeOS via WindowSizeClass.',
    code: `package com.bitmesh.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.material3.windowsizeclass.WindowWidthSizeClass
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@Composable
fun MeshAdaptiveScreen(
    widthClass: WindowWidthSizeClass,
    peerCount: Int,
    isOfflineRadioOnly: Boolean,
    onToggleOffline: () -> Unit,
    chatPane: @Composable (Modifier) -> Unit,
    topologyPane: @Composable (Modifier) -> Unit
) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("BitMesh • $peerCount peers") },
                actions = {
                    FilterChip(
                        selected = isOfflineRadioOnly,
                        onClick = onToggleOffline,
                        label = { Text(if (isOfflineRadioOnly) "Radio Only" else "Hybrid Nostr") }
                    )
                }
            )
        }
    ) { padding ->
        if (widthClass == WindowWidthSizeClass.Expanded) {
            // Tablet / Foldable Unfolded / ChromeOS two-pane layout
            Row(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding)
            ) {
                chatPane(Modifier.weight(1.3f).fillMaxHeight())
                VerticalDivider()
                topologyPane(Modifier.weight(1f).fillMaxHeight().padding(12.dp))
            }
        } else {
            // Compact handheld layout
            chatPane(Modifier.fillMaxSize().padding(padding))
        }
    }
}`,
  },
];
