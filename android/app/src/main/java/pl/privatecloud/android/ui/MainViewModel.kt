package pl.privatecloud.android.ui

import android.app.Application
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import androidx.documentfile.provider.DocumentFile
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.work.WorkInfo
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import pl.privatecloud.android.data.ApiException
import pl.privatecloud.android.data.ContentResolverRequestBody
import pl.privatecloud.android.data.FileCategory
import pl.privatecloud.android.data.LastSyncSummary
import pl.privatecloud.android.data.PrivateCloudApi
import pl.privatecloud.android.data.RemoteFileDto
import pl.privatecloud.android.data.ServerUrlValidator
import pl.privatecloud.android.data.SessionStore
import pl.privatecloud.android.data.SyncJobDto
import pl.privatecloud.android.data.UserDto
import pl.privatecloud.android.sync.SharedPreferencesLedgerStorage
import pl.privatecloud.android.sync.SyncLedger
import pl.privatecloud.android.sync.SyncScheduler
import pl.privatecloud.android.sync.SyncWorker

data class MainUiState(
    val checkingSession: Boolean = true,
    val isLoggedIn: Boolean = false,
    val serverUrl: String = ServerUrlValidator.DEFAULT_SERVER_URL,
    val currentUser: UserDto? = null,
    val loginLoading: Boolean = false,
    val loginError: String? = null,

    // Files & search
    val files: List<RemoteFileDto> = emptyList(),
    val filesLoading: Boolean = false,
    val filesError: String? = null,
    val searchQuery: String = "",
    val selectedCategory: FileCategory = FileCategory.ALL,
    val uploadingManualFile: Boolean = false,

    // Background folder sync
    val syncFolderUri: String? = null,
    val syncFolderLabel: String? = null,
    val periodicSyncEnabled: Boolean = false,
    val wifiOnly: Boolean = true,
    val syncIntervalMinutes: Long = SessionStore.DEFAULT_SYNC_INTERVAL_MINUTES,
    val trackedFilesCount: Int = 0,
    val manualWorkState: WorkInfo.State? = null,
    val periodicWorkState: WorkInfo.State? = null,
    val syncProgressText: String? = null,
    val lastSyncSummary: LastSyncSummary? = null,
    val remoteSyncJobs: List<SyncJobDto> = emptyList(),
    val syncJobsLoading: Boolean = false,

    // Transient banner / snackbar message
    val statusMessage: String? = null,
)

class MainViewModel(application: Application) : AndroidViewModel(application) {
    private val appContext = application.applicationContext
    private val sessionStore = SessionStore(appContext)
    private val api = PrivateCloudApi()
    private val syncScheduler = SyncScheduler(appContext)
    private val syncLedger = SyncLedger(SharedPreferencesLedgerStorage(appContext))

    private val _uiState = MutableStateFlow(
        MainUiState(
            serverUrl = sessionStore.serverUrl,
            syncFolderUri = sessionStore.syncFolderUri,
            syncFolderLabel = sessionStore.syncFolderLabel,
            periodicSyncEnabled = sessionStore.periodicSyncEnabled,
            wifiOnly = sessionStore.wifiOnly,
            syncIntervalMinutes = sessionStore.syncIntervalMinutes,
            trackedFilesCount = syncLedger.trackedCount(),
            lastSyncSummary = sessionStore.getLastSyncSummary(),
        ),
    )
    val uiState: StateFlow<MainUiState> = _uiState.asStateFlow()

    private var searchDebounceJob: Job? = null

    init {
        observeSyncWork()
        validateExistingSession()
    }

    private fun observeSyncWork() {
        viewModelScope.launch {
            syncScheduler.observeManualSync().collect { infos ->
                val info = infos.firstOrNull()
                val progressText = if (info?.state == WorkInfo.State.RUNNING) {
                    val idx = info.progress.getInt(SyncWorker.KEY_CURRENT_INDEX, 0)
                    val total = info.progress.getInt(SyncWorker.KEY_TOTAL_PENDING, 0)
                    val name = info.progress.getString(SyncWorker.KEY_CURRENT_FILE)
                    if (total > 0 && name != null) {
                        "Wysyłanie $idx/$total: $name"
                    } else {
                        "Skanowanie folderu..."
                    }
                } else {
                    null
                }

                _uiState.update {
                    it.copy(
                        manualWorkState = info?.state,
                        syncProgressText = progressText,
                        trackedFilesCount = syncLedger.trackedCount(),
                        lastSyncSummary = sessionStore.getLastSyncSummary(),
                    )
                }

                if (info?.state == WorkInfo.State.SUCCEEDED || info?.state == WorkInfo.State.FAILED) {
                    if (_uiState.value.isLoggedIn) {
                        refreshFiles()
                        refreshRemoteSyncJobs()
                    }
                }
            }
        }

        viewModelScope.launch {
            syncScheduler.observePeriodicSync().collect { infos ->
                val info = infos.firstOrNull()
                _uiState.update {
                    it.copy(
                        periodicWorkState = info?.state,
                        trackedFilesCount = syncLedger.trackedCount(),
                        lastSyncSummary = sessionStore.getLastSyncSummary(),
                    )
                }
            }
        }
    }

    private fun validateExistingSession() {
        val token = sessionStore.accessToken
        if (token.isNullOrBlank()) {
            _uiState.update { it.copy(checkingSession = false, isLoggedIn = false) }
            return
        }

        viewModelScope.launch {
            try {
                val me = api.getMe(sessionStore.serverUrl, token)
                _uiState.update {
                    it.copy(
                        checkingSession = false,
                        isLoggedIn = true,
                        currentUser = me.user,
                    )
                }
                refreshFiles()
                refreshRemoteSyncJobs()
            } catch (e: ApiException) {
                if (e.isUnauthorized) {
                    sessionStore.clearSession()
                    _uiState.update {
                        it.copy(
                            checkingSession = false,
                            isLoggedIn = false,
                            loginError = "Sesja wygasła — zaloguj się ponownie",
                        )
                    }
                } else {
                    // Server error but token exists; keep cached user so user can retry or change URL
                    _uiState.update {
                        it.copy(
                            checkingSession = false,
                            isLoggedIn = false,
                            loginError = e.message,
                        )
                    }
                }
            } catch (e: Exception) {
                _uiState.update {
                    it.copy(
                        checkingSession = false,
                        isLoggedIn = false,
                        loginError = "Nie można połączyć z ${sessionStore.serverUrl}: ${e.message ?: "błąd sieci"}",
                    )
                }
            }
        }
    }

    fun login(rawServerUrl: String, email: String, password: String) {
        val normalizedResult = ServerUrlValidator.normalize(rawServerUrl)
        val normalizedUrl = normalizedResult.getOrElse { err ->
            _uiState.update { it.copy(loginError = err.message ?: "Nieprawidłowy adres serwera") }
            return
        }

        if (email.isBlank() || password.isBlank()) {
            _uiState.update { it.copy(loginError = "Podaj adres e-mail oraz hasło") }
            return
        }

        viewModelScope.launch {
            _uiState.update { it.copy(loginLoading = true, loginError = null) }
            try {
                val response = api.login(normalizedUrl, email, password)
                sessionStore.saveSession(normalizedUrl, response.accessToken, response.user)
                _uiState.update {
                    it.copy(
                        loginLoading = false,
                        isLoggedIn = true,
                        serverUrl = normalizedUrl,
                        currentUser = response.user,
                        loginError = null,
                        statusMessage = "Zalogowano jako ${response.user.name.ifBlank { response.user.email }}",
                    )
                }
                refreshFiles()
                refreshRemoteSyncJobs()
            } catch (e: Exception) {
                _uiState.update {
                    it.copy(
                        loginLoading = false,
                        loginError = e.message ?: "Błąd logowania",
                    )
                }
            }
        }
    }

    fun logout() {
        syncScheduler.cancelPeriodic()
        sessionStore.periodicSyncEnabled = false
        sessionStore.clearSession()
        _uiState.update {
            it.copy(
                isLoggedIn = false,
                currentUser = null,
                files = emptyList(),
                remoteSyncJobs = emptyList(),
                periodicSyncEnabled = false,
                loginError = null,
                statusMessage = "Wylogowano z konta",
            )
        }
    }

    fun onSearchQueryChanged(query: String) {
        _uiState.update { it.copy(searchQuery = query) }
        searchDebounceJob?.cancel()
        searchDebounceJob = viewModelScope.launch {
            delay(300)
            refreshFiles()
        }
    }

    fun onCategorySelected(category: FileCategory) {
        _uiState.update { it.copy(selectedCategory = category) }
        refreshFiles()
    }

    fun refreshFiles() {
        val token = sessionStore.accessToken ?: return
        val state = _uiState.value
        viewModelScope.launch {
            _uiState.update { it.copy(filesLoading = true, filesError = null) }
            try {
                val result = api.listFiles(
                    baseUrl = sessionStore.serverUrl,
                    token = token,
                    query = state.searchQuery,
                    category = state.selectedCategory.apiValue,
                )
                _uiState.update {
                    it.copy(
                        files = result.files,
                        filesLoading = false,
                        filesError = null,
                    )
                }
            } catch (e: ApiException) {
                if (e.isUnauthorized) {
                    handleUnauthorized()
                } else {
                    _uiState.update { it.copy(filesLoading = false, filesError = e.message) }
                }
            } catch (e: Exception) {
                _uiState.update {
                    it.copy(
                        filesLoading = false,
                        filesError = "Błąd pobierania listy plików: ${e.message ?: "brak połączenia"}",
                    )
                }
            }
        }
    }

    fun uploadSingleFile(uri: Uri) {
        val token = sessionStore.accessToken ?: return
        viewModelScope.launch {
            _uiState.update { it.copy(uploadingManualFile = true) }
            try {
                val (filename, sizeBytes) = resolveFileMeta(uri)
                val mimeType = appContext.contentResolver.getType(uri) ?: "application/octet-stream"
                val body = ContentResolverRequestBody(
                    contentResolver = appContext.contentResolver,
                    uri = uri,
                    mimeType = mimeType,
                    knownLength = sizeBytes,
                )
                val response = api.uploadFile(
                    baseUrl = sessionStore.serverUrl,
                    token = token,
                    filename = filename,
                    requestBody = body,
                )
                _uiState.update {
                    it.copy(
                        uploadingManualFile = false,
                        statusMessage = "Wysłano plik: ${response.file.name}",
                    )
                }
                refreshFiles()
            } catch (e: ApiException) {
                if (e.isUnauthorized) {
                    handleUnauthorized()
                } else {
                    _uiState.update {
                        it.copy(
                            uploadingManualFile = false,
                            statusMessage = "Błąd wysyłania: ${e.message}",
                        )
                    }
                }
            } catch (e: Exception) {
                _uiState.update {
                    it.copy(
                        uploadingManualFile = false,
                        statusMessage = "Błąd wysyłania: ${e.message ?: "nieznany błąd"}",
                    )
                }
            }
        }
    }

    fun onSyncFolderSelected(treeUri: Uri) {
        val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION
        runCatching {
            appContext.contentResolver.takePersistableUriPermission(treeUri, flags)
        }

        val doc = DocumentFile.fromTreeUri(appContext, treeUri)
        val label = doc?.name ?: treeUri.lastPathSegment ?: treeUri.toString()
        val previousUri = sessionStore.syncFolderUri
        if (previousUri != treeUri.toString()) {
            syncLedger.clear()
        }

        sessionStore.syncFolderUri = treeUri.toString()
        sessionStore.syncFolderLabel = label

        _uiState.update {
            it.copy(
                syncFolderUri = treeUri.toString(),
                syncFolderLabel = label,
                trackedFilesCount = syncLedger.trackedCount(),
                statusMessage = "Wybrano folder: $label",
            )
        }
    }

    fun onPeriodicSyncToggled(enabled: Boolean) {
        if (enabled && sessionStore.syncFolderUri.isNullOrBlank()) {
            _uiState.update {
                it.copy(statusMessage = "Najpierw wybierz lokalny folder do synchronizacji")
            }
            return
        }

        sessionStore.periodicSyncEnabled = enabled
        if (enabled) {
            syncScheduler.schedulePeriodic(
                intervalMinutes = sessionStore.syncIntervalMinutes,
                wifiOnly = sessionStore.wifiOnly,
            )
        } else {
            syncScheduler.cancelPeriodic()
        }

        _uiState.update {
            it.copy(
                periodicSyncEnabled = enabled,
                statusMessage = if (enabled) {
                    "Włączono cykliczną synchronizację co ${sessionStore.syncIntervalMinutes} min"
                } else {
                    "Wyłączono cykliczną synchronizację"
                },
            )
        }
    }

    fun onWifiOnlyToggled(wifiOnly: Boolean) {
        sessionStore.wifiOnly = wifiOnly
        if (sessionStore.periodicSyncEnabled) {
            syncScheduler.schedulePeriodic(
                intervalMinutes = sessionStore.syncIntervalMinutes,
                wifiOnly = wifiOnly,
            )
        }
        _uiState.update {
            it.copy(
                wifiOnly = wifiOnly,
                statusMessage = if (wifiOnly) {
                    "Synchronizacja w tle ograniczona do Wi-Fi"
                } else {
                    "Synchronizacja w tle dozwolona w każdej sieci"
                },
            )
        }
    }

    fun triggerSyncNow() {
        if (sessionStore.syncFolderUri.isNullOrBlank()) {
            _uiState.update {
                it.copy(statusMessage = "Najpierw wybierz lokalny folder do synchronizacji")
            }
            return
        }
        syncScheduler.triggerSyncNow(wifiOnly = false)
        _uiState.update {
            it.copy(statusMessage = "Uruchomiono synchronizację folderu...")
        }
    }

    fun clearSyncLedger() {
        syncLedger.clear()
        _uiState.update {
            it.copy(
                trackedFilesCount = 0,
                statusMessage = "Wyczyszczono lokalny rejestr (pliki zostaną ponownie sprawdzone)",
            )
        }
    }

    fun refreshRemoteSyncJobs() {
        val token = sessionStore.accessToken ?: return
        viewModelScope.launch {
            _uiState.update { it.copy(syncJobsLoading = true) }
            try {
                val res = api.listSyncJobs(sessionStore.serverUrl, token)
                _uiState.update {
                    it.copy(
                        remoteSyncJobs = res.jobs,
                        syncJobsLoading = false,
                    )
                }
            } catch (e: ApiException) {
                if (e.isUnauthorized) {
                    handleUnauthorized()
                } else {
                    _uiState.update { it.copy(syncJobsLoading = false) }
                }
            } catch (_: Exception) {
                _uiState.update { it.copy(syncJobsLoading = false) }
            }
        }
    }

    fun consumeStatusMessage() {
        _uiState.update { it.copy(statusMessage = null) }
    }

    private fun handleUnauthorized() {
        sessionStore.clearSession()
        _uiState.update {
            it.copy(
                isLoggedIn = false,
                currentUser = null,
                filesLoading = false,
                uploadingManualFile = false,
                syncJobsLoading = false,
                loginError = "Sesja wygasła (401) — zaloguj się ponownie",
            )
        }
    }

    private fun resolveFileMeta(uri: Uri): Pair<String, Long> {
        var name: String? = null
        var size = -1L
        appContext.contentResolver.query(
            uri,
            arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
            null,
            null,
            null,
        )?.use { cursor ->
            if (cursor.moveToFirst()) {
                val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                if (nameIdx >= 0) name = cursor.getString(nameIdx)
                if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) size = cursor.getLong(sizeIdx)
            }
        }
        val safeName = name?.takeIf { it.isNotBlank() } ?: "upload_${System.currentTimeMillis()}"
        return safeName to size
    }
}
