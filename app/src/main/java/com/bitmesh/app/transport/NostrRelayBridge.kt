package com.bitmesh.app.transport

import com.bitmesh.app.protocol.MeshMessageUi
import com.bitmesh.app.protocol.RelayConnectionState
import com.bitmesh.app.protocol.TransportType
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

class NostrRelayBridge(
    private val onLog: (kind: String, summary: String, detail: String) -> Unit
) {
    companion object {
        val DEFAULT_RELAYS = listOf(
            "wss://relay.damus.io",
            "wss://nos.lol"
        )
    }

    private val client = OkHttpClient.Builder()
        .pingInterval(25, TimeUnit.SECONDS)
        .build()

    private val sockets = ConcurrentHashMap<String, WebSocket>()
    private val seenEventIds = Collections.synchronizedSet(mutableSetOf<String>())

    private val _relayStates = MutableStateFlow(
        DEFAULT_RELAYS.map { RelayConnectionState(it, "Disconnected", 0) }
    )
    val relayStates = _relayStates.asStateFlow()

    private val _inboundMessages = MutableSharedFlow<MeshMessageUi>(extraBufferCapacity = 32)
    val inboundMessages = _inboundMessages.asSharedFlow()

    fun connect(hashtag: String = "mesh") {
        val cleanTag = hashtag.removePrefix("#").ifBlank { "mesh" }
        DEFAULT_RELAYS.forEach { url ->
            if (sockets.containsKey(url)) return@forEach
            updateRelayState(url, "Connecting…")

            val req = Request.Builder().url(url).build()
            val ws = client.newWebSocket(req, object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    updateRelayState(url, "Connected")
                    val filter = JSONObject().apply {
                        put("kinds", JSONArray().put(1))
                        put("#t", JSONArray().put(cleanTag).put("bitchat"))
                        put("limit", 10)
                    }
                    val sub = JSONArray().apply {
                        put("REQ")
                        put("bitmesh_$cleanTag")
                        put(filter)
                    }
                    webSocket.send(sub.toString())
                    onLog("NOSTR", "Connected $url", "Subscribed #$cleanTag (NIP-01 REQ)")
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    val arr = runCatching { JSONArray(text) }.getOrNull() ?: return
                    when (arr.optString(0)) {
                        "EVENT" -> {
                            val event = arr.optJSONObject(2) ?: return
                            val eventId = event.optString("id")
                            if (eventId.isBlank() || !seenEventIds.add(eventId)) return
                            val pubkey = event.optString("pubkey")
                            val content = event.optString("content")
                            val createdAt = event.optLong("created_at") * 1000L

                            incrementEventsRx(url)
                            _inboundMessages.tryEmit(
                                MeshMessageUi(
                                    id = eventId,
                                    packetUuid = eventId.take(32),
                                    channel = "#$cleanTag",
                                    senderId = pubkey.take(8),
                                    senderHandle = "@nostr_${pubkey.take(4)}",
                                    text = content,
                                    timestampMs = if (createdAt > 0) createdAt else System.currentTimeMillis(),
                                    hops = 1,
                                    ttlRemaining = 0,
                                    transport = TransportType.NOSTR_RELAY,
                                    isSelf = false,
                                    verified = true,
                                    encrypted = false,
                                    byteSize = content.toByteArray().size
                                )
                            )
                        }
                        "EOSE" -> {
                            onLog("NOSTR", "EOSE from $url", "Initial #$cleanTag stream synced")
                        }
                    }
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    sockets.remove(url)
                    updateRelayState(url, "Offline / Blocked")
                    onLog("NOSTR", "Relay failed: $url", t.localizedMessage ?: "Network unavailable")
                }

                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                    sockets.remove(url)
                    updateRelayState(url, "Disconnected")
                }
            })
            sockets[url] = ws
        }
    }

    fun disconnect() {
        sockets.values.forEach { ws ->
            runCatching { ws.close(1000, "Radio-only mode enabled") }
        }
        sockets.clear()
        _relayStates.value = DEFAULT_RELAYS.map { RelayConnectionState(it, "Disconnected", 0) }
    }

    private fun updateRelayState(url: String, status: String) {
        _relayStates.value = _relayStates.value.map {
            if (it.url == url) it.copy(status = status) else it
        }
    }

    private fun incrementEventsRx(url: String) {
        _relayStates.value = _relayStates.value.map {
            if (it.url == url) it.copy(eventsRx = it.eventsRx + 1) else it
        }
    }
}
