package pl.privatecloud.android.sync

import android.content.Context
import kotlinx.serialization.Serializable
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

@Serializable
data class FileFingerprint(
    val sizeBytes: Long,
    val lastModified: Long,
    val uploadedAtEpochMs: Long = 0L,
)

data class SyncCandidate(
    val key: String,
    val name: String,
    val sizeBytes: Long,
    val lastModified: Long,
    val mimeType: String,
)

interface LedgerStorage {
    fun readRaw(): String?
    fun writeRaw(serialized: String)
    fun clear()
}

class InMemoryLedgerStorage : LedgerStorage {
    private var data: String? = null
    override fun readRaw(): String? = data
    override fun writeRaw(serialized: String) {
        data = serialized
    }
    override fun clear() {
        data = null
    }
}

class SharedPreferencesLedgerStorage(context: Context) : LedgerStorage {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    override fun readRaw(): String? = prefs.getString(KEY_LEDGER_JSON, null)

    override fun writeRaw(serialized: String) {
        prefs.edit().putString(KEY_LEDGER_JSON, serialized).apply()
    }

    override fun clear() {
        prefs.edit().remove(KEY_LEDGER_JSON).apply()
    }

    companion object {
        private const val PREFS_NAME = "privatecloud_sync_ledger"
        private const val KEY_LEDGER_JSON = "entries_json"
    }
}

/**
 * Tracks files already uploaded by background folder sync using (fileKey -> size + lastModified).
 * Unchanged files are skipped on subsequent WorkManager runs; modified files are re-uploaded.
 */
class SyncLedger(
    private val storage: LedgerStorage,
    private val json: Json = Json { ignoreUnknownKeys = true },
) {
    private val lock = Any()
    private val entries: MutableMap<String, FileFingerprint> = loadEntries()

    fun needsUpload(fileKey: String, sizeBytes: Long, lastModified: Long): Boolean = synchronized(lock) {
        val previous = entries[fileKey] ?: return@synchronized true
        previous.sizeBytes != sizeBytes || previous.lastModified != lastModified
    }

    fun filterPending(candidates: List<SyncCandidate>): List<SyncCandidate> = synchronized(lock) {
        candidates.filter { candidate ->
            val previous = entries[candidate.key]
            previous == null ||
                previous.sizeBytes != candidate.sizeBytes ||
                previous.lastModified != candidate.lastModified
        }
    }

    fun markUploaded(
        fileKey: String,
        sizeBytes: Long,
        lastModified: Long,
        uploadedAtEpochMs: Long = System.currentTimeMillis(),
    ) = synchronized(lock) {
        entries[fileKey] = FileFingerprint(
            sizeBytes = sizeBytes,
            lastModified = lastModified,
            uploadedAtEpochMs = uploadedAtEpochMs,
        )
        persistLocked()
    }

    fun getRecord(fileKey: String): FileFingerprint? = synchronized(lock) {
        entries[fileKey]
    }

    fun trackedCount(): Int = synchronized(lock) {
        entries.size
    }

    fun clear() = synchronized(lock) {
        entries.clear()
        storage.clear()
    }

    private fun loadEntries(): MutableMap<String, FileFingerprint> {
        val raw = storage.readRaw() ?: return mutableMapOf()
        return runCatching {
            json.decodeFromString<Map<String, FileFingerprint>>(raw).toMutableMap()
        }.getOrElse { mutableMapOf() }
    }

    private fun persistLocked() {
        storage.writeRaw(json.encodeToString(entries.toMap()))
    }
}
