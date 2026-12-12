package pl.privatecloud.android.sync

import android.content.Context
import android.net.Uri
import android.os.Build
import androidx.documentfile.provider.DocumentFile
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import pl.privatecloud.android.data.ApiException
import pl.privatecloud.android.data.ContentResolverRequestBody
import pl.privatecloud.android.data.LastSyncSummary
import pl.privatecloud.android.data.PrivateCloudApi
import pl.privatecloud.android.data.SessionStore
import java.io.IOException

/**
 * WorkManager worker scanning the user-selected SAF folder, deduplicating via [SyncLedger],
 * uploading new or changed files to POST /api/files/upload, and reporting job lifecycle to
 * POST /api/sync/jobs + PATCH /api/sync/jobs/:id.
 */
class SyncWorker(
    appContext: Context,
    params: WorkerParameters,
) : CoroutineWorker(appContext, params) {

    private data class LocalDocument(
        val key: String,
        val uri: Uri,
        val name: String,
        val sizeBytes: Long,
        val lastModified: Long,
        val mimeType: String,
    )

    override suspend fun doWork(): Result {
        val sessionStore = SessionStore(applicationContext)
        val token = sessionStore.accessToken
        val folderUriRaw = sessionStore.syncFolderUri
        val serverUrl = sessionStore.serverUrl

        if (token.isNullOrBlank()) {
            return failWithSummary(sessionStore, "Brak aktywnej sesji — zaloguj się ponownie")
        }
        if (folderUriRaw.isNullOrBlank()) {
            return failWithSummary(sessionStore, "Nie wybrano folderu do synchronizacji")
        }

        val treeUri = Uri.parse(folderUriRaw)
        val rootDir = DocumentFile.fromTreeUri(applicationContext, treeUri)
        if (rootDir == null || !rootDir.exists() || !rootDir.canRead()) {
            return failWithSummary(sessionStore, "Brak dostępu do wybranego folderu (wybierz ponownie)")
        }

        val api = PrivateCloudApi()
        val ledger = SyncLedger(SharedPreferencesLedgerStorage(applicationContext))

        val localDocs = mutableListOf<LocalDocument>()
        collectDocuments(rootDir, prefix = "", depth = 0, out = localDocs)

        val pending = localDocs.filter { doc ->
            ledger.needsUpload(doc.key, doc.sizeBytes, doc.lastModified)
        }
        val skipped = localDocs.size - pending.size

        if (pending.isEmpty()) {
            val msg = if (localDocs.isEmpty()) {
                "Folder jest pusty (0 plików)"
            } else {
                "Wszystkie pliki ($skipped) są już zsynchronizowane"
            }
            val summary = LastSyncSummary(
                timestampEpochMs = System.currentTimeMillis(),
                uploadedCount = 0,
                skippedCount = skipped,
                failedCount = 0,
                message = msg,
            )
            sessionStore.saveLastSyncSummary(summary)
            return Result.success(
                workDataOf(
                    KEY_UPLOADED to 0,
                    KEY_SKIPPED to skipped,
                    KEY_FAILED to 0,
                    KEY_MESSAGE to msg,
                ),
            )
        }

        // Register sync job on PrivateCloud backend (non-fatal if backend rejects)
        val deviceName = "Android (${Build.MANUFACTURER} ${Build.MODEL})".trim()
        val remoteJobId = runCatching {
            api.createSyncJob(
                baseUrl = serverUrl,
                token = token,
                device = deviceName,
                filesQueued = pending.size,
            ).job.id
        }.getOrNull()

        var uploaded = 0
        var failed = 0
        var unauthorized = false
        var lastError: String? = null

        for ((index, doc) in pending.withIndex()) {
            setProgress(
                workDataOf(
                    KEY_CURRENT_INDEX to (index + 1),
                    KEY_TOTAL_PENDING to pending.size,
                    KEY_CURRENT_FILE to doc.name,
                ),
            )

            try {
                val requestBody = ContentResolverRequestBody(
                    contentResolver = applicationContext.contentResolver,
                    uri = doc.uri,
                    mimeType = doc.mimeType,
                    knownLength = doc.sizeBytes,
                )
                api.uploadFile(
                    baseUrl = serverUrl,
                    token = token,
                    filename = doc.name,
                    requestBody = requestBody,
                )
                ledger.markUploaded(
                    fileKey = doc.key,
                    sizeBytes = doc.sizeBytes,
                    lastModified = doc.lastModified,
                )
                uploaded++
                if (remoteJobId != null && (index + 1) < pending.size) {
                    val progressPercent = ((uploaded * 100) / pending.size).coerceIn(0, 100)
                    val remainingFiles = (pending.size - uploaded).coerceAtLeast(0)
                    runCatching {
                        api.updateSyncJobStatus(
                            baseUrl = serverUrl,
                            token = token,
                            jobId = remoteJobId,
                            status = "running",
                            progress = progressPercent,
                            filesQueued = remainingFiles,
                        )
                    }
                }
            } catch (e: ApiException) {
                failed++
                lastError = e.message
                if (e.isUnauthorized) {
                    unauthorized = true
                    break
                }
            } catch (e: IOException) {
                failed++
                lastError = e.message ?: "Błąd sieci podczas wysyłania ${doc.name}"
            } catch (e: Exception) {
                failed++
                lastError = e.message ?: "Błąd odczytu ${doc.name}"
            }
        }

        // Report final real job state to backend
        if (remoteJobId != null && !unauthorized) {
            val targetStatus = if (failed == 0) "idle" else "error"
            val finalProgress = if (failed == 0) {
                100
            } else {
                ((uploaded * 100) / pending.size).coerceIn(0, 100)
            }
            val finalRemaining = if (failed == 0) 0 else (pending.size - uploaded).coerceAtLeast(0)
            runCatching {
                api.updateSyncJobStatus(
                    baseUrl = serverUrl,
                    token = token,
                    jobId = remoteJobId,
                    status = targetStatus,
                    progress = finalProgress,
                    filesQueued = finalRemaining,
                )
            }
        }

        val message = when {
            unauthorized -> "Sesja wygasła (401) — zaloguj się ponownie"
            failed == 0 -> "Wysłano $uploaded plik(ów), pominięto $skipped bez zmian"
            else -> "Wysłano $uploaded, błędy: $failed (${lastError ?: "błąd sieci"})"
        }

        sessionStore.saveLastSyncSummary(
            LastSyncSummary(
                timestampEpochMs = System.currentTimeMillis(),
                uploadedCount = uploaded,
                skippedCount = skipped,
                failedCount = failed,
                message = message,
            ),
        )

        val output = workDataOf(
            KEY_UPLOADED to uploaded,
            KEY_SKIPPED to skipped,
            KEY_FAILED to failed,
            KEY_MESSAGE to message,
        )

        return when {
            unauthorized -> Result.failure(output)
            failed > 0 && runAttemptCount < MAX_RETRIES -> Result.retry()
            failed > 0 -> Result.failure(output)
            else -> Result.success(output)
        }
    }

    private fun collectDocuments(
        dir: DocumentFile,
        prefix: String,
        depth: Int,
        out: MutableList<LocalDocument>,
    ) {
        if (depth > MAX_FOLDER_DEPTH) return
        val children = runCatching { dir.listFiles() }.getOrElse { return }
        for (child in children) {
            val name = child.name ?: continue
            if (name.startsWith(".")) continue
            val relativeKey = if (prefix.isEmpty()) name else "$prefix/$name"
            if (child.isDirectory) {
                collectDocuments(child, relativeKey, depth + 1, out)
            } else if (child.isFile && child.canRead()) {
                val size = child.length()
                if (size < 0L || size > MAX_FILE_SIZE_BYTES) continue
                out += LocalDocument(
                    key = "${child.uri}|$relativeKey",
                    uri = child.uri,
                    name = name,
                    sizeBytes = size,
                    lastModified = child.lastModified(),
                    mimeType = child.type ?: "application/octet-stream",
                )
            }
        }
    }

    private fun failWithSummary(sessionStore: SessionStore, reason: String): Result {
        sessionStore.saveLastSyncSummary(
            LastSyncSummary(
                timestampEpochMs = System.currentTimeMillis(),
                uploadedCount = 0,
                skippedCount = 0,
                failedCount = 1,
                message = reason,
            ),
        )
        return Result.failure(workDataOf(KEY_MESSAGE to reason))
    }

    companion object {
        const val KEY_UPLOADED = "uploaded_count"
        const val KEY_SKIPPED = "skipped_count"
        const val KEY_FAILED = "failed_count"
        const val KEY_MESSAGE = "sync_message"
        const val KEY_CURRENT_INDEX = "current_index"
        const val KEY_TOTAL_PENDING = "total_pending"
        const val KEY_CURRENT_FILE = "current_file"

        private const val MAX_FOLDER_DEPTH = 3
        private const val MAX_FILE_SIZE_BYTES = 100L * 1024L * 1024L // matches backend multer 100 MB limit
        private const val MAX_RETRIES = 3
    }
}
