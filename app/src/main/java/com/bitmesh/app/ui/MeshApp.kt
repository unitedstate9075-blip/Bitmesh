package com.bitmesh.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.Forum
import androidx.compose.material.icons.filled.Hub
import androidx.compose.material.icons.filled.Public
import androidx.compose.material.icons.filled.Radio
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.WifiOff
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.bitmesh.app.R
import com.bitmesh.app.ui.screens.ChatScreen
import com.bitmesh.app.ui.screens.PacketInspectorScreen
import com.bitmesh.app.ui.screens.TopologyScreen

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MeshApp(viewModel: MeshViewModel = viewModel()) {
    val uiState by viewModel.state.collectAsStateWithLifecycle()
    val messages by viewModel.messages.collectAsStateWithLifecycle()
    val dedupRecords by viewModel.dedupRecords.collectAsStateWithLifecycle()
    val relayStates by viewModel.relayStates.collectAsStateWithLifecycle()

    var selectedTab by remember { mutableIntStateOf(0) } // 0 = Chat, 1 = Topology, 2 = Inspector

    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        val isExpanded = maxWidth >= 720.dp

        Scaffold(
            modifier = Modifier.fillMaxSize(),
            containerColor = MaterialTheme.colorScheme.background,
            contentWindowInsets = WindowInsets.statusBars,
            topBar = {
                TopAppBar(
                    colors = TopAppBarDefaults.topAppBarColors(
                        containerColor = MaterialTheme.colorScheme.surface,
                        titleContentColor = MaterialTheme.colorScheme.onSurface
                    ),
                    title = {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Default.Radio,
                                contentDescription = "BitMesh logo",
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(22.dp)
                            )
                            Column {
                                Text(
                                    text = stringResource(R.string.app_name),
                                    style = MaterialTheme.typography.titleMedium
                                )
                                Text(
                                    text = "${uiState.localIdentity.handle} · ${uiState.localIdentity.peerId}",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.secondary
                                )
                            }
                        }
                    },
                    actions = {
                        IconButton(
                            onClick = { viewModel.rotateIdentity() },
                            modifier = Modifier.testTag("rotate_identity_button")
                        ) {
                            Icon(
                                imageVector = Icons.Default.Refresh,
                                contentDescription = "Rotate ECDSA keypair"
                            )
                        }
                        FilterChip(
                            selected = !uiState.offlineRadioOnly,
                            onClick = { viewModel.toggleOfflineMode() },
                            modifier = Modifier
                                .padding(end = 8.dp)
                                .testTag("offline_mode_toggle"),
                            leadingIcon = {
                                Icon(
                                    imageVector = if (uiState.offlineRadioOnly) Icons.Default.WifiOff
                                    else Icons.Default.Public,
                                    contentDescription = null,
                                    modifier = Modifier.size(16.dp)
                                )
                            },
                            label = {
                                Text(
                                    text = stringResource(
                                        if (uiState.offlineRadioOnly) R.string.mode_offline_radio
                                        else R.string.mode_hybrid_nostr
                                    ),
                                    style = MaterialTheme.typography.labelMedium
                                )
                            },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = MaterialTheme.colorScheme.tertiaryContainer,
                                selectedLabelColor = MaterialTheme.colorScheme.onTertiaryContainer
                            )
                        )
                    }
                )
            },
            bottomBar = {
                if (!isExpanded) {
                    NavigationBar(
                        containerColor = MaterialTheme.colorScheme.surface,
                        windowInsets = WindowInsets.navigationBars
                    ) {
                        NavigationBarItem(
                            selected = selectedTab == 0,
                            onClick = { selectedTab = 0 },
                            icon = { Icon(Icons.Default.Forum, contentDescription = null) },
                            label = { Text(stringResource(R.string.tab_chat)) },
                            modifier = Modifier.testTag("nav_chat")
                        )
                        NavigationBarItem(
                            selected = selectedTab == 1,
                            onClick = { selectedTab = 1 },
                            icon = { Icon(Icons.Default.Hub, contentDescription = null) },
                            label = { Text(stringResource(R.string.tab_topology)) },
                            modifier = Modifier.testTag("nav_topology")
                        )
                        NavigationBarItem(
                            selected = selectedTab == 2,
                            onClick = { selectedTab = 2 },
                            icon = { Icon(Icons.Default.Code, contentDescription = null) },
                            label = { Text(stringResource(R.string.tab_inspector)) },
                            modifier = Modifier.testTag("nav_inspector")
                        )
                    }
                }
            }
        ) { innerPadding ->
            if (isExpanded) {
                // Canonical Tablet / Foldable Unfolded / ChromeOS multi-pane workspace
                Row(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(innerPadding)
                        .windowInsetsPadding(WindowInsets.navigationBars)
                ) {
                    NavigationRail(containerColor = MaterialTheme.colorScheme.surface) {
                        Spacer(modifier = Modifier.size(8.dp))
                        NavigationRailItem(
                            selected = selectedTab != 2,
                            onClick = { selectedTab = 1 },
                            icon = { Icon(Icons.Default.Hub, contentDescription = null) },
                            label = { Text(stringResource(R.string.tab_topology)) }
                        )
                        NavigationRailItem(
                            selected = selectedTab == 2,
                            onClick = { selectedTab = 2 },
                            icon = { Icon(Icons.Default.Code, contentDescription = null) },
                            label = { Text(stringResource(R.string.tab_inspector)) }
                        )
                    }

                    VerticalDivider(color = MaterialTheme.colorScheme.outline)

                    ChatScreen(
                        uiState = uiState,
                        messages = messages,
                        onSelectChannel = viewModel::selectChannel,
                        onChangeTtl = viewModel::setTtl,
                        onChangeTransport = viewModel::setPreferredTransport,
                        onSendMessage = viewModel::sendMessage,
                        onInspectMessage = {
                            viewModel.inspectMessage(it)
                            selectedTab = 2
                        },
                        modifier = Modifier
                            .weight(1.25f)
                            .fillMaxHeight()
                    )

                    VerticalDivider(color = MaterialTheme.colorScheme.outline)

                    if (selectedTab == 2) {
                        PacketInspectorScreen(
                            uiState = uiState,
                            dedupRecords = dedupRecords,
                            relayStates = relayStates,
                            onBack = { selectedTab = 1 },
                            onClearLogs = viewModel::clearLogs,
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxHeight()
                        )
                    } else {
                        TopologyScreen(
                            uiState = uiState,
                            onBack = { selectedTab = 0 },
                            onRadioPermissionsResult = viewModel::onRadioPermissionsResult,
                            onToggleRadios = {
                                if (uiState.radiosEnabled) viewModel.stopHardwareRadios()
                                else viewModel.startHardwareRadios()
                            },
                            onSelectPeer = viewModel::selectPeer,
                            onMovePeer = viewModel::movePeer,
                            onTogglePeerOnline = viewModel::togglePeerOnline,
                            onSpawnLabRelay = viewModel::spawnLabRelay,
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxHeight()
                        )
                    }
                }
            } else {
                // Compact handheld single-pane navigation
                val contentMod = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)

                when (selectedTab) {
                    0 -> ChatScreen(
                        uiState = uiState,
                        messages = messages,
                        onSelectChannel = viewModel::selectChannel,
                        onChangeTtl = viewModel::setTtl,
                        onChangeTransport = viewModel::setPreferredTransport,
                        onSendMessage = viewModel::sendMessage,
                        onInspectMessage = {
                            viewModel.inspectMessage(it)
                            selectedTab = 2
                        },
                        modifier = contentMod
                    )

                    1 -> TopologyScreen(
                        uiState = uiState,
                        onBack = { selectedTab = 0 },
                        onRadioPermissionsResult = viewModel::onRadioPermissionsResult,
                        onToggleRadios = {
                            if (uiState.radiosEnabled) viewModel.stopHardwareRadios()
                            else viewModel.startHardwareRadios()
                        },
                        onSelectPeer = viewModel::selectPeer,
                        onMovePeer = viewModel::movePeer,
                        onTogglePeerOnline = viewModel::togglePeerOnline,
                        onSpawnLabRelay = viewModel::spawnLabRelay,
                        modifier = contentMod
                    )

                    else -> PacketInspectorScreen(
                        uiState = uiState,
                        dedupRecords = dedupRecords,
                        relayStates = relayStates,
                        onBack = { selectedTab = 0 },
                        onClearLogs = viewModel::clearLogs,
                        modifier = contentMod
                    )
                }
            }
        }
    }
}
