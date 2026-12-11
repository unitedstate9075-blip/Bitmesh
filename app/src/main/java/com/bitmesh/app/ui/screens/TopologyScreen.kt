package com.bitmesh.app.ui.screens

import android.Manifest
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Bluetooth
import androidx.compose.material.icons.filled.PowerSettingsNew
import androidx.compose.material.icons.filled.Radio
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import com.bitmesh.app.R
import com.bitmesh.app.mesh.MeshRoutingEngine
import com.bitmesh.app.protocol.TransportType
import com.bitmesh.app.ui.MeshUiState
import kotlin.math.hypot

@Composable
fun TopologyScreen(
    uiState: MeshUiState,
    onBack: () -> Unit,
    onRadioPermissionsResult: (Boolean) -> Unit,
    onToggleRadios: () -> Unit,
    onSelectPeer: (String?) -> Unit,
    onMovePeer: (String, Float, Float) -> Unit,
    onTogglePeerOnline: (String) -> Unit,
    onSpawnLabRelay: () -> Unit,
    modifier: Modifier = Modifier
) {
    BackHandler { onBack() }

    val requiredPermissions = remember {
        buildList {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                add(Manifest.permission.BLUETOOTH_SCAN)
                add(Manifest.permission.BLUETOOTH_ADVERTISE)
                add(Manifest.permission.BLUETOOTH_CONNECT)
            }
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
                add(Manifest.permission.ACCESS_FINE_LOCATION)
                add(Manifest.permission.ACCESS_COARSE_LOCATION)
            } else {
                add(Manifest.permission.NEARBY_WIFI_DEVICES)
                add(Manifest.permission.POST_NOTIFICATIONS)
            }
        }.toTypedArray()
    }

    val permissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val coreGranted = results.entries
            .filterNot {
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                    it.key == Manifest.permission.POST_NOTIFICATIONS
            }
            .all { it.value }
        onRadioPermissionsResult(coreGranted)
    }

    val textMeasurer: TextMeasurer = rememberTextMeasurer()
    var canvasSize by remember { mutableStateOf(IntSize.Zero) }
    var draggedPeerId by remember { mutableStateOf<String?>(null) }

    val primaryColor = MaterialTheme.colorScheme.primary
    val secondaryColor = MaterialTheme.colorScheme.secondary
    val tertiaryColor = MaterialTheme.colorScheme.tertiary
    val amberColor = MaterialTheme.colorScheme.error
    val outlineColor = MaterialTheme.colorScheme.outline
    val surfaceColor = MaterialTheme.colorScheme.surface
    val textPrimary = MaterialTheme.colorScheme.onBackground
    val labelStyle = MaterialTheme.typography.labelSmall

    val selectedPeer = uiState.peers.firstOrNull { it.id == uiState.selectedPeerId }

    Column(
        modifier = modifier
            .fillMaxSize()
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        // Hardware Radio & Permission Controls Card
        Surface(
            color = MaterialTheme.colorScheme.surface,
            shape = RoundedCornerShape(14.dp),
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(
                modifier = Modifier.padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Bluetooth,
                            contentDescription = "Hardware radio status",
                            tint = MaterialTheme.colorScheme.secondary
                        )
                        Column {
                            Text(
                                text = "Nearby: ${uiState.nearbyStatus}",
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                            Text(
                                text = "BLE GATT: ${uiState.bleStatus}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Button(
                        onClick = {
                            if (uiState.radioPermissionsGranted) {
                                onToggleRadios()
                            } else {
                                permissionLauncher.launch(requiredPermissions)
                            }
                        },
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (uiState.radiosEnabled) MaterialTheme.colorScheme.errorContainer
                            else MaterialTheme.colorScheme.primary,
                            contentColor = if (uiState.radiosEnabled) MaterialTheme.colorScheme.onErrorContainer
                            else MaterialTheme.colorScheme.onPrimary
                        ),
                        modifier = Modifier
                            .weight(1f)
                            .testTag("enable_radios_button")
                    ) {
                        Icon(Icons.Default.Radio, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.size(6.dp))
                        Text(
                            text = when {
                                uiState.radiosEnabled -> "Stop Radios"
                                uiState.radioPermissionsGranted -> "Start Radios"
                                else -> stringResource(R.string.grant_radio_permissions)
                            },
                            style = MaterialTheme.typography.labelMedium
                        )
                    }

                    OutlinedButton(
                        onClick = onSpawnLabRelay,
                        modifier = Modifier.testTag("spawn_lab_relay_button")
                    ) {
                        Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.size(4.dp))
                        Text("Lab Node", style = MaterialTheme.typography.labelMedium)
                    }
                }
            }
        }

        // Interactive RF Topology Canvas
        Surface(
            color = MaterialTheme.colorScheme.surface,
            shape = RoundedCornerShape(14.dp),
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
        ) {
            Box(modifier = Modifier.fillMaxSize()) {
                Canvas(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(MaterialTheme.colorScheme.background)
                        .onSizeChanged { canvasSize = it }
                        .pointerInput(uiState.peers, canvasSize) {
                            detectTapGestures { tap ->
                                val w = canvasSize.width.toFloat().coerceAtLeast(1f)
                                val h = canvasSize.height.toFloat().coerceAtLeast(1f)
                                val hit = uiState.peers.firstOrNull { peer ->
                                    val px = peer.posX * w
                                    val py = peer.posY * h
                                    hypot((tap.x - px).toDouble(), (tap.y - py).toDouble()) < 68.0
                                }
                                onSelectPeer(hit?.id)
                            }
                        }
                        .pointerInput(uiState.peers, canvasSize) {
                            detectDragGestures(
                                onDragStart = { start ->
                                    val w = canvasSize.width.toFloat().coerceAtLeast(1f)
                                    val h = canvasSize.height.toFloat().coerceAtLeast(1f)
                                    draggedPeerId = uiState.peers.firstOrNull { peer ->
                                        val px = peer.posX * w
                                        val py = peer.posY * h
                                        hypot((start.x - px).toDouble(), (start.y - py).toDouble()) < 72.0
                                    }?.id
                                    if (draggedPeerId != null) onSelectPeer(draggedPeerId)
                                },
                                onDragEnd = { draggedPeerId = null },
                                onDragCancel = { draggedPeerId = null },
                                onDrag = { change, _ ->
                                    val id = draggedPeerId ?: return@detectDragGestures
                                    change.consume()
                                    val w = canvasSize.width.toFloat().coerceAtLeast(1f)
                                    val h = canvasSize.height.toFloat().coerceAtLeast(1f)
                                    onMovePeer(id, change.position.x / w, change.position.y / h)
                                }
                            )
                        }
                ) {
                    val w = size.width
                    val h = size.height
                    val peerMap = uiState.peers.associateBy { it.id }

                    // Local RF range circle
                    uiState.peers.firstOrNull { it.isSelf }?.let { local ->
                        drawCircle(
                            color = primaryColor.copy(alpha = 0.16f),
                            radius = MeshRoutingEngine.RF_RANGE * minOf(w, h),
                            center = Offset(local.posX * w, local.posY * h),
                            style = Stroke(
                                width = 2f,
                                pathEffect = PathEffect.dashPathEffect(floatArrayOf(12f, 10f))
                            )
                        )
                    }

                    // Active mesh links
                    uiState.links.forEach { link ->
                        val a = peerMap[link.fromId] ?: return@forEach
                        val b = peerMap[link.toId] ?: return@forEach
                        val isNearby = link.transport == TransportType.NEARBY_CLUSTER
                        drawLine(
                            color = if (isNearby) primaryColor.copy(alpha = 0.55f)
                            else tertiaryColor.copy(alpha = 0.5f),
                            start = Offset(a.posX * w, a.posY * h),
                            end = Offset(b.posX * w, b.posY * h),
                            strokeWidth = if (isNearby) 4f else 2.5f,
                            pathEffect = if (isNearby) null else PathEffect.dashPathEffect(floatArrayOf(10f, 8f))
                        )
                    }

                    // Active multi-hop flood pulses
                    uiState.activePulses.forEach { pulse ->
                        val a = peerMap[pulse.fromId] ?: return@forEach
                        val b = peerMap[pulse.toId] ?: return@forEach
                        drawLine(
                            color = if (pulse.dropped) amberColor else primaryColor,
                            start = Offset(a.posX * w, a.posY * h),
                            end = Offset(b.posX * w, b.posY * h),
                            strokeWidth = 8f
                        )
                    }

                    // Peer nodes
                    uiState.peers.forEach { peer ->
                        val center = Offset(peer.posX * w, peer.posY * h)
                        val nodeColor = when {
                            !peer.online -> outlineColor
                            peer.isSelf -> primaryColor
                            peer.isBridgeNode && !uiState.offlineRadioOnly -> tertiaryColor
                            else -> secondaryColor
                        }

                        drawCircle(
                            color = surfaceColor,
                            radius = 28f,
                            center = center
                        )
                        drawCircle(
                            color = nodeColor,
                            radius = 28f,
                            center = center,
                            style = Stroke(width = if (peer.id == uiState.selectedPeerId) 6f else 3.5f)
                        )

                        val hopLabel = if (!peer.online) "OFF"
                        else if (peer.isSelf) "LOCAL"
                        else if (peer.hopsFromSelf == Int.MAX_VALUE) "NO PATH"
                        else "${peer.hopsFromSelf}h"

                        val textResult = textMeasurer.measure(
                            text = "${peer.handle} · $hopLabel",
                            style = labelStyle.copy(color = textPrimary)
                        )
                        drawText(
                            textLayoutResult = textResult,
                            topLeft = Offset(
                                (center.x - textResult.size.width / 2f).coerceIn(8f, w - textResult.size.width - 8f),
                                (center.y + 34f).coerceAtMost(h - textResult.size.height - 8f)
                            )
                        )
                    }
                }

                Text(
                    text = "RF Loopback Lab · Drag nodes to test range & multi-hop paths",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .padding(10.dp)
                )
            }
        }

        // Selected node action bar
        if (selectedPeer != null) {
            Surface(
                color = MaterialTheme.colorScheme.surface,
                shape = RoundedCornerShape(12.dp),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column {
                        Text(
                            text = "${selectedPeer.handle} (${selectedPeer.deviceLabel})",
                            style = MaterialTheme.typography.labelLarge
                        )
                        Text(
                            text = "${selectedPeer.transport.label} · ${selectedPeer.rssiDbm} dBm",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }

                    if (!selectedPeer.isSelf) {
                        OutlinedButton(
                            onClick = { onTogglePeerOnline(selectedPeer.id) },
                            modifier = Modifier.testTag("toggle_peer_online_button")
                        ) {
                            Icon(
                                imageVector = Icons.Default.PowerSettingsNew,
                                contentDescription = null,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.size(6.dp))
                            Text(
                                text = if (selectedPeer.online) "Cut Radio" else "Restore",
                                style = MaterialTheme.typography.labelMedium
                            )
                        }
                    }
                }
            }
        }
    }
}
