package com.bitmesh.app.transport

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.ParcelUuid
import com.bitmesh.app.protocol.MeshPacket
import com.bitmesh.app.protocol.MeshPacketCodec
import com.bitmesh.app.protocol.TransportType
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.Collections
import java.util.UUID

/**
 * Cross-platform raw BLE GATT Mesh transport compatible with Android 8.0+ and iOS CoreBluetooth peers.
 * Handles scan deduplication by MAC address, MTU 512 negotiation, TTL relay, and LRU UUID dedup.
 */
@SuppressLint("MissingPermission")
class BleGattMeshService(
    private val context: Context,
    private val onLog: (kind: String, summary: String, detail: String) -> Unit
) {
    companion object {
        val MESH_SERVICE_UUID: UUID = UUID.fromString("F47B5E2D-4A9E-4C5A-9B3F-8E1D2C3A4B5C")
        val MESH_CHAR_UUID: UUID = UUID.fromString("A1B2C3D4-E5F6-4A5B-8C9D-0E1F2A3B4C5D")
        private const val MAX_LRU_DEDUP_SIZE = 512
        private const val PREFERRED_BLE_MTU = 512
    }

    private val bluetoothManager = context.getSystemService(BluetoothManager::class.java)
    private val adapter: BluetoothAdapter? = bluetoothManager?.adapter
    private val connectedGatts = Collections.synchronizedSet(mutableSetOf<BluetoothGatt>())
    private val activeDeviceAddresses = Collections.synchronizedSet(mutableSetOf<String>())

    private val seenUuids = Collections.synchronizedSet(
        object : LinkedHashMap<UUID, Boolean>(MAX_LRU_DEDUP_SIZE, 0.75f, true) {
            override fun removeEldestEntry(eldest: MutableMap.MutableEntry<UUID, Boolean>?): Boolean {
                return size > MAX_LRU_DEDUP_SIZE
            }
        }.keys
    )

    private var gattServer: BluetoothGattServer? = null
    private var advertisingActive = false
    private var scanningActive = false

    private val _status = MutableStateFlow("Idle")
    val status = _status.asStateFlow()

    private val _inboundPackets = MutableSharedFlow<MeshPacket>(extraBufferCapacity = 64)
    val inboundPackets = _inboundPackets.asSharedFlow()

    fun start() {
        val hasBleFeature = context.packageManager.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE)
        val bleAdapter = adapter
        if (!hasBleFeature || bleAdapter == null || !bleAdapter.isEnabled) {
            _status.value = if (!hasBleFeature) {
                "No BLE hardware on device"
            } else {
                "Bluetooth radio disabled"
            }
            onLog("BLE_GATT", _status.value, "RF Lab & Nostr fallback remain operational")
            return
        }

        runCatching {
            startGattServer()
            startAdvertising(bleAdapter)
            startScanning(bleAdapter)
            _status.value = "GATT Server + BLE Scanner Active"
        }.onFailure { err ->
            _status.value = "BLE error: ${err.localizedMessage ?: "Permission required"}"
            onLog("BLE_GATT", "BLE start failed", err.localizedMessage ?: "Error")
        }
    }

    fun broadcastPacket(packet: MeshPacket) {
        seenUuids.add(packet.packetUuid)
        val encoded = MeshPacketCodec.encode(packet)
        relayRawFrame(encoded)
    }

    fun stop() {
        runCatching {
            if (scanningActive) {
                adapter?.bluetoothLeScanner?.stopScan(scanCallback)
                scanningActive = false
            }
            if (advertisingActive) {
                adapter?.bluetoothLeAdvertiser?.stopAdvertising(advertiseCallback)
                advertisingActive = false
            }
            synchronized(connectedGatts) {
                connectedGatts.forEach { runCatching { it.close() } }
                connectedGatts.clear()
            }
            activeDeviceAddresses.clear()
            gattServer?.close()
            gattServer = null
        }
        _status.value = "Stopped"
    }

    private fun startGattServer() {
        gattServer = bluetoothManager?.openGattServer(context, gattServerCallback)
        val service = BluetoothGattService(
            MESH_SERVICE_UUID,
            BluetoothGattService.SERVICE_TYPE_PRIMARY
        )
        val characteristic = BluetoothGattCharacteristic(
            MESH_CHAR_UUID,
            BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE or BluetoothGattCharacteristic.PROPERTY_NOTIFY,
            BluetoothGattCharacteristic.PERMISSION_WRITE
        )
        service.addCharacteristic(characteristic)
        gattServer?.addService(service)
    }

    private fun startAdvertising(bleAdapter: BluetoothAdapter) {
        val advertiser = bleAdapter.bluetoothLeAdvertiser
        if (advertiser == null) {
            onLog("BLE_GATT", "BLE advertising unsupported on model", "Running scan-only Central role")
            return
        }
        val settings = AdvertiseSettings.Builder()
            .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_POWER)
            .setConnectable(true)
            .build()
        val data = AdvertiseData.Builder()
            .addServiceUuid(ParcelUuid(MESH_SERVICE_UUID))
            .setIncludeDeviceName(false)
            .build()
        advertiser.startAdvertising(settings, data, advertiseCallback)
    }

    private fun startScanning(bleAdapter: BluetoothAdapter) {
        val scanner = bleAdapter.bluetoothLeScanner ?: return
        val filter = ScanFilter.Builder()
            .setServiceUuid(ParcelUuid(MESH_SERVICE_UUID))
            .build()
        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_BALANCED)
            .build()
        scanner.startScan(listOf(filter), settings, scanCallback)
        scanningActive = true
    }

    private fun handleInboundBytes(bytes: ByteArray) {
        val packet = MeshPacketCodec.decode(bytes, TransportType.BLE_GATT) ?: return
        if (!seenUuids.add(packet.packetUuid)) {
            onLog(
                "DUP_DROP",
                "Dropped duplicate BLE GATT packet",
                "UUID ${packet.packetUuid.toString().take(8)}"
            )
            return
        }

        val delivered = packet.copy(hops = packet.hops + 1)
        _inboundPackets.tryEmit(delivered)

        if (delivered.ttl > 0) {
            val relayed = delivered.copy(ttl = delivered.ttl - 1)
            relayRawFrame(MeshPacketCodec.encode(relayed))
        }
    }

    private fun relayRawFrame(bytes: ByteArray) {
        synchronized(connectedGatts) {
            connectedGatts.forEach { gatt ->
                runCatching {
                    val characteristic = gatt.getService(MESH_SERVICE_UUID)
                        ?.getCharacteristic(MESH_CHAR_UUID) ?: return@forEach
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        gatt.writeCharacteristic(
                            characteristic,
                            bytes,
                            BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
                        )
                    } else {
                        @Suppress("DEPRECATION")
                        characteristic.value = bytes
                        @Suppress("DEPRECATION")
                        characteristic.writeType = BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
                        @Suppress("DEPRECATION")
                        gatt.writeCharacteristic(characteristic)
                    }
                }
            }
        }
    }

    private val advertiseCallback = object : AdvertiseCallback() {
        override fun onStartSuccess(settingsInEffect: AdvertiseSettings?) {
            advertisingActive = true
            onLog("BLE_GATT", "Advertising custom GATT service", MESH_SERVICE_UUID.toString().take(13))
        }

        override fun onStartFailure(errorCode: Int) {
            advertisingActive = false
            onLog("BLE_GATT", "BLE advertise failed (code $errorCode)", "Model peripheral limit")
        }
    }

    private val scanCallback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            val device = result.device ?: return
            val address = device.address ?: return
            if (!activeDeviceAddresses.add(address)) return
            runCatching {
                device.connectGatt(context, false, gattClientCallback, BluetoothDevice.TRANSPORT_LE)
            }.onFailure {
                activeDeviceAddresses.remove(address)
            }
        }
    }

    private val gattClientCallback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                connectedGatts.add(gatt)
                if (!gatt.requestMtu(PREFERRED_BLE_MTU)) {
                    gatt.discoverServices()
                }
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                connectedGatts.remove(gatt)
                gatt.device?.address?.let { activeDeviceAddresses.remove(it) }
                runCatching { gatt.close() }
            }
        }

        override fun onMtuChanged(gatt: BluetoothGatt, mtu: Int, status: Int) {
            gatt.discoverServices()
        }
    }

    private val gattServerCallback = object : BluetoothGattServerCallback() {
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
                handleInboundBytes(value)
            }
            if (responseNeeded) {
                gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, 0, null)
            }
        }
    }
}
