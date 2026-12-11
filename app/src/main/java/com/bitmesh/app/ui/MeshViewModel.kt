package com.bitmesh.app.ui

import android.Manifest
import android.app.Application
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.bitmesh.app.data.local.MeshDatabase
import com.bitmesh.app.data.local.MeshRepository
import com.bitmesh.app.data.local.MessageEntity
import com.bitmesh.app.mesh.MeshLink
import com.bitmesh.app.mesh.MeshRoutingEngine
import com.bitmesh.app.protocol.DedupRecord
import com.bitmesh.app.protocol.LocalCryptoIdentity
import com.bitmesh.app.protocol.MeshCryptoIdentity
import com.bitmesh.app.protocol.MeshMessageUi
import com.bitmesh.app.protocol.MeshPacketCodec
import com.bitmesh.app.protocol.MeshPeer
import com.bitmesh.app.protocol.PacketType
import com.bitmesh.app.protocol.RelayConnectionState
import com.bitmesh.app.protocol.TelemetryLog
import com.bitmesh.app.protocol.TransportType
import com.bitmesh.app.transport.BleGattMeshService
import com.bitmesh.app.transport.MeshForegroundService
import com.bitmesh.app.transport.NearbyClusterTransport
import com.bitmesh.app.transport.NostrRelayBridge
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID

data class ActiveFloodPulse(
    val id: String = UUID.randomUUID().toString(),
    val fromId: String,
    val toId: String,
    val dropped: Boolean
)

data class MeshUiState(
    val localIdentity: LocalCryptoIdentity,
    val activeChannel: String = "#mesh",
    val channels: List<String> = listOf("#mesh", "#u4pru", "#emergency"),
    val ttl: Int = 5,
    val preferredTransport: TransportType = TransportType.NEARBY_CLUSTER,
    val offlineRadioOnly: Boolean = true,
    val radiosEnabled: Boolean = false,
    val radioPermissionsGranted: Boolean = false,
    val peers: List<MeshPeer> = emptyList(),
    val links: List<MeshLink> = emptyList(),
    val selectedPeerId: String? = null,
    val inspectedPacket: MeshMessageUi? = null,
    val activePulses: List<ActiveFloodPulse> = emptyList(),
    val telemetryLogs: List<TelemetryLog> = emptyList(),
    val nearbyStatus: String = "Standby (Grant permissions to start)",
    val bleStatus: String = "Standby (Grant permissions to start)"
)

class MeshViewModel(application: Application) : AndroidViewModel(application) {
    private val repository = MeshRepository(MeshDatabase.getInstance(application).meshDao())
    private val initialIdentity = MeshCryptoIdentity.generate("droid")

    private val _state = MutableStateFlow(
        MeshUiState(
            localIdentity = initialIdentity,
            peers = MeshRoutingEngine.initialLabTopology(initialIdentity.peerId, initialIdentity.handle)
        )
    )
    val state: StateFlow<MeshUiState> = _state.asStateFlow()

    val messages: StateFlow<List<MeshMessageUi>> = repository.allMessages
        .map { list ->
            list.map { e ->
                MeshMessageUi(
                    id = e.id,
                    packetUuid = e.packetUuid,
                    channel = e.channel,
                    senderId = e.senderId,
                    senderHandle = e.senderHandle,
                    text = e.text,
                    timestampMs = e.timestampMs,
                    hops = e.hops,
                    ttlRemaining = e.ttlRemaining,
                    transport = runCatching { TransportType.valueOf(e.transportName) }
                        .getOrDefault(TransportType.NEARBY_CLUSTER),
                    isSelf = e.isSelf,
                    verified = e.verified,
                    encrypted = e.encrypted,
                    isSystem = e.isSystem,
                    byteSize = e.byteSize,
                    hexDump = e.hexDump
                )
            }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())

    val dedupRecords: StateFlow<List<DedupRecord>> = repository.seenPackets
        .map { list ->
            list.map {
                DedupRecord(
                    packetUuid = it.packetUuid,
                    senderId = it.senderId,
                    channel = it.channel,
                    firstSeenMs = it.firstSeenMs,
                    dropCount = it.dropCount
                )
            }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())

    private val nostrBridge = NostrRelayBridge(::appendLog)
    val relayStates: StateFlow<List<RelayConnectionState>> = nostrBridge.relayStates

    private var nearbyTransport: NearbyClusterTransport? = null
    private var bleService: BleGattMeshService? = null

    init {
        refreshPermissionState()
        recomputeTopology()
        seedBootMessageIfEmpty()
        observeNostrInbound()
    }

    private fun refreshPermissionState() {
        val ctx = getApplication<Application>()
        val corePerms = buildList {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                add(Manifest.permission.BLUETOOTH_SCAN)
                add(Manifest.permission.BLUETOOTH_ADVERTISE)
                add(Manifest.permission.BLUETOOTH_CONNECT)
            }
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
                add(Manifest.permission.ACCESS_FINE_LOCATION)
            } else {
                add(Manifest.permission.NEARBY_WIFI_DEVICES)
            }
        }
        val granted = corePerms.all {
            ContextCompat.checkSelfPermission(ctx, it) == PackageManager.PERMISSION_GRANTED
        }
        if (granted) {
            _state.update { it.copy(radioPermissionsGranted = true) }
        }
    }

    private fun seedBootMessageIfEmpty() {
        viewModelScope.launch {
            val id = _state.value.localIdentity
            val bootPacket = MeshPacketCodec.buildSignedPacket(
                identity = id,
                type = PacketType.ANNOUNCE,
                ttl = 5,
                channel = "#mesh",
                payloadText = "Node ${id.handle} ready (P2P_CLUSTER + BLE_GATT + Room LRU)",
                transport = TransportType.NEARBY_CLUSTER
            )
            val unseen = repository.markPacketSeen(bootPacket.packetUuid.toString(), id.peerId, "#mesh")
            if (unseen) {
                repository.saveMessage(
                    MessageEntity(
                        id = "boot-${id.peerId}",
                        packetUuid = bootPacket.packetUuid.toString(),
                        channel = "#mesh",
                        senderId = id.peerId,
                        senderHandle = id.handle,
                        text = "Mesh node initialized with EC secp256r1 identity (${id.peerId}). Use Radio Permissions to activate hardware BLE/Nearby, or test multi-hop TTL & UUID deduplication in the RF Lab.",
                        timestampMs = System.currentTimeMillis(),
                        hops = 0,
                        ttlRemaining = 5,
                        transportName = TransportType.NEARBY_CLUSTER.name,
                        isSelf = true,
                        verified = true,
                        encrypted = false,
                        isSystem = true,
                        byteSize = bootPacket.rawBytes.size,
                        hexDump = MeshPacketCodec.formatHexDump(bootPacket.rawBytes)
                    )
                )
            }
            appendLog("INIT", "ECDSA P-256 identity ${id.handle}", "Peer ID ${id.peerId}")
        }
    }

    private fun observeNostrInbound() {
        viewModelScope.launch {
            nostrBridge.inboundMessages.collect { msg ->
                val unseen = repository.markPacketSeen(msg.packetUuid, msg.senderId, msg.channel)
                if (unseen) {
                    repository.saveMessage(
                        MessageEntity(
                            id = msg.id,
                            packetUuid = msg.packetUuid,
                            channel = msg.channel,
                            senderId = msg.senderId,
                            senderHandle = msg.senderHandle,
                            text = msg.text,
                            timestampMs = msg.timestampMs,
                            hops = msg.hops,
                            ttlRemaining = msg.ttlRemaining,
                            transportName = msg.transport.name,
                            isSelf = false,
                            verified = msg.verified,
                            encrypted = false,
                            isSystem = false,
                            byteSize = msg.byteSize,
                            hexDump = ""
                        )
                    )
                }
            }
        }
    }

    fun onRadioPermissionsResult(allGranted: Boolean) {
        _state.update { it.copy(radioPermissionsGranted = allGranted) }
        if (allGranted) {
            startHardwareRadios()
        } else {
            appendLog(
                "PERMS",
                "Bluetooth / Nearby permissions denied",
                "Hardware radios paused; RF Lab & Nostr remain usable"
            )
        }
    }

    fun startHardwareRadios() {
        val ctx = getApplication<Application>()
        val id = _state.value.localIdentity
        if (nearbyTransport == null) {
            nearbyTransport = NearbyClusterTransport(ctx, id.peerId, id.handle, ::appendLog).also {
                viewModelScope.launch {
                    it.status.collect { st -> _state.update { s -> s.copy(nearbyStatus = st) } }
                }
                viewModelScope.launch {
                    it.inboundPackets.collect { pkt -> handleInboundRadioPacket(pkt) }
                }
                viewModelScope.launch {
                    it.connectedEndpoints.collect { map -> mergeRealNearbyPeers(map) }
                }
            }
        }
        if (bleService == null) {
            bleService = BleGattMeshService(ctx, ::appendLog).also {
                viewModelScope.launch {
                    it.status.collect { st -> _state.update { s -> s.copy(bleStatus = st) } }
                }
                viewModelScope.launch {
                    it.inboundPackets.collect { pkt -> handleInboundRadioPacket(pkt) }
                }
            }
        }

        nearbyTransport?.start()
        bleService?.start()
        runCatching { MeshForegroundService.start(ctx) }
        _state.update { it.copy(radiosEnabled = true) }
    }

    fun stopHardwareRadios() {
        nearbyTransport?.stop()
        bleService?.stop()
        runCatching { MeshForegroundService.stop(getApplication()) }
        _state.update {
            it.copy(
                radiosEnabled = false,
                nearbyStatus = "Stopped",
                bleStatus = "Stopped"
            )
        }
    }

    private fun mergeRealNearbyPeers(endpoints: Map<String, String>) {
        val realPeers = endpoints.entries.mapIndexed { idx, (endpointId, rawName) ->
            val parts = rawName.split("|")
            MeshPeer(
                id = parts.getOrNull(0)?.takeIf { it.isNotBlank() } ?: endpointId,
                handle = parts.getOrNull(1)?.takeIf { it.isNotBlank() } ?: "@nearby_${endpointId.take(4)}",
                deviceLabel = "Nearby Peer",
                transport = TransportType.NEARBY_CLUSTER,
                rssiDbm = -46,
                hopsFromSelf = 1,
                online = true,
                isSelf = false,
                isSimulatedLabNode = false,
                posX = 0.25f + ((idx + 1) * 0.14f).coerceAtMost(0.6f),
                posY = 0.25f
            )
        }
        _state.update { current ->
            val kept = current.peers.filter { it.isSelf || it.isSimulatedLabNode }
            current.copy(peers = kept + realPeers)
        }
        recomputeTopology()
    }

    private suspend fun handleInboundRadioPacket(packet: com.bitmesh.app.protocol.MeshPacket) {
        val unseen = repository.markPacketSeen(
            packet.packetUuid.toString(),
            packet.senderId,
            packet.channel
        )
        if (!unseen) {
            appendLog(
                "DUP_DROP",
                "Dropped duplicate ${packet.transport.label} packet",
                "UUID ${packet.packetUuid.toString().take(8)}"
            )
            return
        }

        val bytes = if (packet.rawBytes.isEmpty()) {
            MeshPacketCodec.encode(packet)
        } else {
            packet.rawBytes
        }
        repository.saveMessage(
            MessageEntity(
                id = packet.packetUuid.toString(),
                packetUuid = packet.packetUuid.toString(),
                channel = packet.channel,
                senderId = packet.senderId,
                senderHandle = packet.senderHandle,
                text = packet.payloadText,
                timestampMs = packet.timestampMs,
                hops = packet.hops,
                ttlRemaining = packet.ttl,
                transportName = packet.transport.name,
                isSelf = false,
                verified = packet.signatureVerified,
                encrypted = packet.encrypted,
                isSystem = false,
                byteSize = bytes.size,
                hexDump = MeshPacketCodec.formatHexDump(bytes)
            )
        )

        if (packet.ttl > 0) {
            val relayed = packet.copy(ttl = packet.ttl - 1)
            nearbyTransport?.sendPacket(relayed)
            bleService?.broadcastPacket(relayed)
        }
    }

    fun selectChannel(channel: String) {
        _state.update { it.copy(activeChannel = channel) }
        if (!_state.value.offlineRadioOnly && channel.startsWith("#")) {
            nostrBridge.connect(channel)
        }
    }

    fun setTtl(ttl: Int) {
        _state.update { it.copy(ttl = ttl.coerceIn(1, 7)) }
    }

    fun setPreferredTransport(transport: TransportType) {
        _state.update { it.copy(preferredTransport = transport) }
    }

    fun toggleOfflineMode() {
        val nextOffline = !_state.value.offlineRadioOnly
        _state.update { it.copy(offlineRadioOnly = nextOffline) }
        if (nextOffline) {
            nostrBridge.disconnect()
            appendLog("NOSTR", "Offline Radio-Only Mode enabled", "All WebSockets closed")
        } else {
            val ch = _state.value.activeChannel
            nostrBridge.connect(if (ch.startsWith("#")) ch else "mesh")
        }
    }

    fun rotateIdentity() {
        val next = MeshCryptoIdentity.generate("droid")
        _state.update { s ->
            s.copy(
                localIdentity = next,
                peers = s.peers.map { p ->
                    if (p.isSelf) p.copy(id = next.peerId, handle = next.handle) else p
                }
            )
        }
        recomputeTopology()
        appendLog("CRYPTO", "Rotated identity to ${next.handle}", "ID ${next.peerId}")
    }

    fun selectPeer(peerId: String?) {
        _state.update { it.copy(selectedPeerId = peerId) }
    }

    fun movePeer(peerId: String, x: Float, y: Float) {
        _state.update { s ->
            s.copy(
                peers = s.peers.map {
                    if (it.id == peerId) it.copy(posX = x.coerceIn(0.08f, 0.92f), posY = y.coerceIn(0.10f, 0.90f)) else it
                }
            )
        }
        recomputeTopology()
    }

    fun togglePeerOnline(peerId: String) {
        _state.update { s ->
            s.copy(
                peers = s.peers.map {
                    if (it.id == peerId && !it.isSelf) it.copy(online = !it.online) else it
                }
            )
        }
        recomputeTopology()
    }

    fun spawnLabRelay() {
        val hex = UUID.randomUUID().toString().replace("-", "").take(8)
        val newPeer = MeshPeer(
            id = hex,
            handle = "@relay_${hex.take(4)}",
            deviceLabel = "Lab Relay",
            transport = if (System.currentTimeMillis() % 2L == 0L) TransportType.NEARBY_CLUSTER else TransportType.BLE_GATT,
            rssiDbm = -58,
            hopsFromSelf = 1,
            online = true,
            isSimulatedLabNode = true,
            posX = 0.25f + (Math.random().toFloat() * 0.55f),
            posY = 0.20f + (Math.random().toFloat() * 0.60f)
        )
        _state.update { it.copy(peers = it.peers + newPeer, selectedPeerId = newPeer.id) }
        recomputeTopology()
        appendLog("LAB", "Spawned RF Lab node ${newPeer.handle}", newPeer.transport.label)
    }

    fun inspectMessage(msg: MeshMessageUi?) {
        _state.update { it.copy(inspectedPacket = msg) }
    }

    fun clearLogs() {
        _state.update { it.copy(telemetryLogs = emptyList()) }
    }

    fun sendMessage(rawInput: String) {
        val trimmed = rawInput.trim()
        if (trimmed.isEmpty()) return

        viewModelScope.launch {
            val current = _state.value
            val id = current.localIdentity

            if (trimmed.startsWith("/")) {
                handleSlashCommand(trimmed)
                return@launch
            }

            val isDm = current.activeChannel.startsWith("dm:")
            val packet = MeshPacketCodec.buildSignedPacket(
                identity = id,
                type = if (isDm) PacketType.DIRECT_MSG else PacketType.CHAT_CHANNEL,
                ttl = current.ttl,
                channel = current.activeChannel,
                payloadText = trimmed,
                transport = current.preferredTransport,
                encrypted = isDm
            )
            val hexDump = MeshPacketCodec.formatHexDump(packet.rawBytes)
            repository.markPacketSeen(packet.packetUuid.toString(), id.peerId, current.activeChannel)

            val entity = MessageEntity(
                id = packet.packetUuid.toString(),
                packetUuid = packet.packetUuid.toString(),
                channel = current.activeChannel,
                senderId = id.peerId,
                senderHandle = id.handle,
                text = trimmed,
                timestampMs = packet.timestampMs,
                hops = 0,
                ttlRemaining = current.ttl,
                transportName = current.preferredTransport.name,
                isSelf = true,
                verified = true,
                encrypted = isDm,
                isSystem = false,
                byteSize = packet.rawBytes.size,
                hexDump = hexDump
            )
            repository.saveMessage(entity)

            _state.update {
                it.copy(
                    inspectedPacket = MeshMessageUi(
                        id = entity.id,
                        packetUuid = entity.packetUuid,
                        channel = entity.channel,
                        senderId = entity.senderId,
                        senderHandle = entity.senderHandle,
                        text = entity.text,
                        timestampMs = entity.timestampMs,
                        hops = 0,
                        ttlRemaining = entity.ttlRemaining,
                        transport = current.preferredTransport,
                        isSelf = true,
                        verified = true,
                        encrypted = isDm,
                        byteSize = entity.byteSize,
                        hexDump = hexDump
                    )
                )
            }

            appendLog(
                "TX",
                "TX ${packet.type.name} (${packet.rawBytes.size}B) -> ${current.activeChannel}",
                "TTL=${current.ttl} · UUID ${packet.packetUuid.toString().take(8)}"
            )

            // Transmit over hardware Nearby & BLE GATT if active
            if (current.radiosEnabled) {
                nearbyTransport?.sendPacket(packet)
                bleService?.broadcastPacket(packet)
            }

            // Animate multi-hop RF propagation across topology graph
            val sim = MeshRoutingEngine.simulateFlood(current.peers, current.links, id.peerId, current.ttl)
            if (sim.duplicateDrops > 0) {
                repository.incrementDropCount(
                    packet.packetUuid.toString(),
                    id.peerId,
                    current.activeChannel,
                    sim.duplicateDrops
                )
                appendLog(
                    "DUP_DROP",
                    "Prevented ${sim.duplicateDrops} loop rebroadcasts",
                    "UUID ${packet.packetUuid.toString().take(8)} caught by LRU cache"
                )
            }
            animateFloodSteps(sim.steps)
        }
    }

    private suspend fun handleSlashCommand(cmdLine: String) {
        val parts = cmdLine.split(Regex("\\s+"))
        val cmd = parts[0].lowercase()
        val arg = parts.getOrNull(1)
        val current = _state.value

        when (cmd) {
            "/clear" -> repository.clearChannel(current.activeChannel)
            "/ttl" -> {
                val next = arg?.toIntOrNull()?.coerceIn(1, 7) ?: current.ttl
                setTtl(next)
                saveSystemNote(current.activeChannel, "Flood TTL updated to $next hops.")
            }
            "/nick" -> if (!arg.isNullOrBlank()) {
                val nick = if (arg.startsWith("@")) arg else "@$arg"
                _state.update { s ->
                    s.copy(
                        localIdentity = s.localIdentity.copy(handle = nick),
                        peers = s.peers.map { p -> if (p.isSelf) p.copy(handle = nick) else p }
                    )
                }
                saveSystemNote(current.activeChannel, "Handle updated to $nick.")
            }
            "/who" -> {
                val summary = current.peers.filter { it.online }.joinToString(" · ") {
                    "${it.handle} (${if (it.hopsFromSelf == Int.MAX_VALUE) "unreachable" else "${it.hopsFromSelf}h"})"
                }
                saveSystemNote(current.activeChannel, "Active nodes: $summary")
            }
            "/ping" -> {
                val sim = MeshRoutingEngine.simulateFlood(
                    current.peers,
                    current.links,
                    current.localIdentity.peerId,
                    current.ttl
                )
                animateFloodSteps(sim.steps)
                saveSystemNote(
                    current.activeChannel,
                    "Flood ping (TTL=${current.ttl}): reached ${sim.reachedIds.size} nodes, ${sim.duplicateDrops} duplicate loops dropped."
                )
            }
            else -> saveSystemNote(current.activeChannel, "Commands: /who, /ping, /ttl <1-7>, /nick <name>, /clear")
        }
    }

    private suspend fun saveSystemNote(channel: String, text: String) {
        val id = _state.value.localIdentity
        repository.saveMessage(
            MessageEntity(
                id = UUID.randomUUID().toString(),
                packetUuid = UUID.randomUUID().toString(),
                channel = channel,
                senderId = id.peerId,
                senderHandle = "system",
                text = text,
                timestampMs = System.currentTimeMillis(),
                hops = 0,
                ttlRemaining = _state.value.ttl,
                transportName = _state.value.preferredTransport.name,
                isSelf = false,
                verified = true,
                encrypted = false,
                isSystem = true,
                byteSize = 0,
                hexDump = ""
            )
        )
    }

    private fun animateFloodSteps(steps: List<com.bitmesh.app.mesh.FloodHopStep>) {
        val maxHop = steps.maxOfOrNull { it.hop } ?: 0
        for (h in 1..maxHop) {
            val wave = steps.filter { it.hop == h }
            viewModelScope.launch {
                delay((h - 1) * 200L)
                val pulses = wave.map {
                    ActiveFloodPulse(
                        fromId = it.fromId,
                        toId = it.toId,
                        dropped = it.droppedDuplicate || it.droppedTtlZero
                    )
                }
                _state.update { it.copy(activePulses = it.activePulses + pulses) }
                delay(480L)
                val ids = pulses.map { it.id }.toSet()
                _state.update { it.copy(activePulses = it.activePulses.filterNot { p -> p.id in ids }) }
            }
        }
    }

    private fun recomputeTopology() {
        _state.update { s ->
            val links = MeshRoutingEngine.computeLinks(s.peers)
            val hops = MeshRoutingEngine.computeHopDistances(s.peers, links, s.localIdentity.peerId)
            val updatedPeers = s.peers.map { p ->
                p.copy(hopsFromSelf = hops[p.id] ?: Int.MAX_VALUE)
            }
            s.copy(peers = updatedPeers, links = links)
        }
    }

    private fun appendLog(kind: String, summary: String, detail: String) {
        val entry = TelemetryLog(kind = kind, summary = summary, detail = detail)
        _state.update { s -> s.copy(telemetryLogs = (listOf(entry) + s.telemetryLogs).take(60)) }
    }

    override fun onCleared() {
        super.onCleared()
        nostrBridge.disconnect()
        nearbyTransport?.stop()
        bleService?.stop()
    }
}
