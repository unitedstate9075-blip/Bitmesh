package com.bitmesh.app.mesh

import com.bitmesh.app.protocol.MeshPeer
import com.bitmesh.app.protocol.TransportType
import kotlin.math.hypot
import kotlin.math.roundToInt

data class MeshLink(
    val fromId: String,
    val toId: String,
    val rssiDbm: Int,
    val transport: TransportType
)

data class FloodHopStep(
    val hop: Int,
    val fromId: String,
    val toId: String,
    val droppedDuplicate: Boolean,
    val droppedTtlZero: Boolean
)

data class FloodSimulationResult(
    val steps: List<FloodHopStep>,
    val reachedIds: Set<String>,
    val duplicateDrops: Int,
    val ttlDrops: Int
)

object MeshRoutingEngine {
    const val RF_RANGE = 0.39f

    fun computeLinks(peers: List<MeshPeer>): List<MeshLink> {
        val active = peers.filter { it.online }
        val links = mutableListOf<MeshLink>()
        for (i in active.indices) {
            for (j in i + 1 until active.size) {
                val a = active[i]
                val b = active[j]
                val dist = hypot((a.posX - b.posX).toDouble(), (a.posY - b.posY).toDouble()).toFloat()
                if (dist <= RF_RANGE) {
                    val rssi = (-36 - ((dist / RF_RANGE) * 56)).roundToInt().coerceIn(-95, -35)
                    val linkTransport = if (a.transport == TransportType.NEARBY_CLUSTER &&
                        b.transport == TransportType.NEARBY_CLUSTER && dist < 0.28f
                    ) {
                        TransportType.NEARBY_CLUSTER
                    } else {
                        TransportType.BLE_GATT
                    }
                    links += MeshLink(a.id, b.id, rssi, linkTransport)
                }
            }
        }
        return links
    }

    fun computeHopDistances(peers: List<MeshPeer>, links: List<MeshLink>, originId: String): Map<String, Int> {
        val adj = HashMap<String, MutableList<String>>()
        peers.filter { it.online }.forEach { adj[it.id] = mutableListOf() }
        links.forEach {
            adj[it.fromId]?.add(it.toId)
            adj[it.toId]?.add(it.fromId)
        }
        val dist = HashMap<String, Int>()
        val queue = ArrayDeque<String>()
        dist[originId] = 0
        queue.add(originId)
        while (queue.isNotEmpty()) {
            val curr = queue.removeFirst()
            val d = dist[curr] ?: 0
            adj[curr]?.forEach { next ->
                if (!dist.containsKey(next)) {
                    dist[next] = d + 1
                    queue.add(next)
                }
            }
        }
        return dist
    }

    fun simulateFlood(
        peers: List<MeshPeer>,
        links: List<MeshLink>,
        originId: String,
        initialTtl: Int
    ): FloodSimulationResult {
        val adj = HashMap<String, MutableList<String>>()
        peers.filter { it.online }.forEach { adj[it.id] = mutableListOf() }
        links.forEach {
            adj[it.fromId]?.add(it.toId)
            adj[it.toId]?.add(it.fromId)
        }

        val seen = mutableSetOf(originId)
        val steps = mutableListOf<FloodHopStep>()
        var dupDrops = 0
        var ttlDrops = 0

        data class Frontier(val id: String, val ttl: Int, val hop: Int)
        val queue = ArrayDeque<Frontier>()
        queue.add(Frontier(originId, initialTtl, 0))

        while (queue.isNotEmpty()) {
            val curr = queue.removeFirst()
            val neighbors = adj[curr.id].orEmpty()
            for (next in neighbors) {
                if (curr.ttl <= 0) {
                    ttlDrops++
                    steps += FloodHopStep(curr.hop + 1, curr.id, next, droppedDuplicate = false, droppedTtlZero = true)
                    continue
                }
                val nextTtl = curr.ttl - 1
                val alreadySeen = seen.contains(next)
                steps += FloodHopStep(
                    hop = curr.hop + 1,
                    fromId = curr.id,
                    toId = next,
                    droppedDuplicate = alreadySeen,
                    droppedTtlZero = false
                )
                if (alreadySeen) {
                    dupDrops++
                } else {
                    seen.add(next)
                    if (nextTtl > 0) {
                        queue.add(Frontier(next, nextTtl, curr.hop + 1))
                    } else {
                        ttlDrops++
                    }
                }
            }
        }

        return FloodSimulationResult(
            steps = steps,
            reachedIds = seen,
            duplicateDrops = dupDrops,
            ttlDrops = ttlDrops
        )
    }

    fun initialLabTopology(localId: String, localHandle: String): List<MeshPeer> = listOf(
        MeshPeer(
            id = localId,
            handle = localHandle,
            deviceLabel = "This Device",
            transport = TransportType.NEARBY_CLUSTER,
            rssiDbm = -34,
            hopsFromSelf = 0,
            online = true,
            isSelf = true,
            posX = 0.22f,
            posY = 0.52f
        ),
        MeshPeer(
            id = "a7c1e904",
            handle = "@kael_fold",
            deviceLabel = "Foldable (Lab)",
            transport = TransportType.NEARBY_CLUSTER,
            rssiDbm = -52,
            hopsFromSelf = 1,
            online = true,
            isSimulatedLabNode = true,
            posX = 0.44f,
            posY = 0.32f
        ),
        MeshPeer(
            id = "3f88b12d",
            handle = "@mira_ios",
            deviceLabel = "iOS BLE (Lab)",
            transport = TransportType.BLE_GATT,
            rssiDbm = -60,
            hopsFromSelf = 1,
            online = true,
            isSimulatedLabNode = true,
            posX = 0.42f,
            posY = 0.74f
        ),
        MeshPeer(
            id = "d509a411",
            handle = "@relay_tab",
            deviceLabel = "Tablet (Lab)",
            transport = TransportType.NEARBY_CLUSTER,
            rssiDbm = -74,
            hopsFromSelf = 2,
            online = true,
            isSimulatedLabNode = true,
            posX = 0.68f,
            posY = 0.52f
        ),
        MeshPeer(
            id = "e92f04bc",
            handle = "@nostr_gw01",
            deviceLabel = "Bridge GW (Lab)",
            transport = TransportType.BLE_GATT,
            rssiDbm = -81,
            hopsFromSelf = 3,
            online = true,
            isSimulatedLabNode = true,
            isBridgeNode = true,
            posX = 0.86f,
            posY = 0.28f
        )
    )
}
