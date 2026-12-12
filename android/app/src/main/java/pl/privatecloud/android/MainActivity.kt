package pl.privatecloud.android

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Folder
import androidx.compose.material.icons.rounded.Logout
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import pl.privatecloud.android.ui.MainViewModel
import pl.privatecloud.android.ui.screens.FilesScreen
import pl.privatecloud.android.ui.screens.LoginScreen
import pl.privatecloud.android.ui.screens.SyncScreen
import pl.privatecloud.android.ui.theme.PrivateCloudTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            PrivateCloudTheme {
                PrivateCloudRoot()
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PrivateCloudRoot(viewModel: MainViewModel = viewModel()) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val snackbarHostState = remember { SnackbarHostState() }
    var selectedTab by rememberSaveable { mutableIntStateOf(0) }

    LaunchedEffect(state.statusMessage) {
        val message = state.statusMessage
        if (!message.isNullOrBlank()) {
            snackbarHostState.showSnackbar(message)
            viewModel.consumeStatusMessage()
        }
    }

    val openDocumentLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument(),
    ) { uri ->
        if (uri != null) {
            viewModel.uploadSingleFile(uri)
        }
    }

    val openFolderLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocumentTree(),
    ) { treeUri ->
        if (treeUri != null) {
            viewModel.onSyncFolderSelected(treeUri)
        }
    }

    if (state.checkingSession) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator()
        }
        return
    }

    if (!state.isLoggedIn) {
        Scaffold(snackbarHost = { SnackbarHost(snackbarHostState) }) { padding ->
            Box(modifier = Modifier.padding(padding)) {
                LoginScreen(
                    initialServerUrl = state.serverUrl,
                    loading = state.loginLoading,
                    errorMessage = state.loginError,
                    onLogin = viewModel::login,
                )
            }
        }
        return
    }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbarHostState) },
        topBar = {
            TopAppBar(
                title = {
                    val title = if (selectedTab == 0) "Pliki w chmurze" else "Synchronizacja"
                    Text(title)
                },
                actions = {
                    IconButton(onClick = viewModel::logout) {
                        Icon(Icons.Rounded.Logout, contentDescription = "Wyloguj")
                    }
                },
            )
        },
        bottomBar = {
            NavigationBar {
                NavigationBarItem(
                    selected = selectedTab == 0,
                    onClick = { selectedTab = 0 },
                    icon = { Icon(Icons.Rounded.Folder, contentDescription = null) },
                    label = { Text("Pliki") },
                )
                NavigationBarItem(
                    selected = selectedTab == 1,
                    onClick = {
                        selectedTab = 1
                        viewModel.refreshRemoteSyncJobs()
                    },
                    icon = { Icon(Icons.Rounded.Sync, contentDescription = null) },
                    label = { Text("Synchronizacja") },
                )
            }
        },
    ) { innerPadding ->
        if (selectedTab == 0) {
            FilesScreen(
                files = state.files,
                loading = state.filesLoading,
                uploading = state.uploadingManualFile,
                errorMessage = state.filesError,
                searchQuery = state.searchQuery,
                selectedCategory = state.selectedCategory,
                onSearchChange = viewModel::onSearchQueryChanged,
                onCategorySelected = viewModel::onCategorySelected,
                onRefresh = viewModel::refreshFiles,
                onPickFileToUpload = { openDocumentLauncher.launch(arrayOf("*/*")) },
                modifier = Modifier.padding(innerPadding),
            )
        } else {
            SyncScreen(
                folderLabel = state.syncFolderLabel,
                periodicEnabled = state.periodicSyncEnabled,
                wifiOnly = state.wifiOnly,
                intervalMinutes = state.syncIntervalMinutes,
                trackedFilesCount = state.trackedFilesCount,
                manualWorkState = state.manualWorkState,
                periodicWorkState = state.periodicWorkState,
                syncProgressText = state.syncProgressText,
                lastSyncSummary = state.lastSyncSummary,
                remoteSyncJobs = state.remoteSyncJobs,
                syncJobsLoading = state.syncJobsLoading,
                onPickFolder = { openFolderLauncher.launch(null) },
                onTogglePeriodic = viewModel::onPeriodicSyncToggled,
                onToggleWifiOnly = viewModel::onWifiOnlyToggled,
                onTriggerSyncNow = viewModel::triggerSyncNow,
                onClearLedger = viewModel::clearSyncLedger,
                onRefreshRemoteJobs = viewModel::refreshRemoteSyncJobs,
                modifier = Modifier.padding(innerPadding),
            )
        }
    }
}
