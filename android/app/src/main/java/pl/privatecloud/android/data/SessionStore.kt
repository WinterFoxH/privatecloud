package pl.privatecloud.android.data

import android.content.Context
import android.content.SharedPreferences

data class LastSyncSummary(
    val timestampEpochMs: Long,
    val uploadedCount: Int,
    val skippedCount: Int,
    val failedCount: Int,
    val message: String,
)

/**
 * Persists session credentials, backend server URL, and background sync preferences.
 */
class SessionStore(context: Context) {
    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    var serverUrl: String
        get() = prefs.getString(KEY_SERVER_URL, ServerUrlValidator.DEFAULT_SERVER_URL)
            ?: ServerUrlValidator.DEFAULT_SERVER_URL
        set(value) = prefs.edit().putString(KEY_SERVER_URL, value).apply()

    var accessToken: String?
        get() = prefs.getString(KEY_ACCESS_TOKEN, null)?.takeIf { it.isNotBlank() }
        set(value) = prefs.edit().putString(KEY_ACCESS_TOKEN, value).apply()

    var userEmail: String?
        get() = prefs.getString(KEY_USER_EMAIL, null)
        set(value) = prefs.edit().putString(KEY_USER_EMAIL, value).apply()

    var userName: String?
        get() = prefs.getString(KEY_USER_NAME, null)
        set(value) = prefs.edit().putString(KEY_USER_NAME, value).apply()

    var syncFolderUri: String?
        get() = prefs.getString(KEY_SYNC_FOLDER_URI, null)?.takeIf { it.isNotBlank() }
        set(value) = prefs.edit().putString(KEY_SYNC_FOLDER_URI, value).apply()

    var syncFolderLabel: String?
        get() = prefs.getString(KEY_SYNC_FOLDER_LABEL, null)
        set(value) = prefs.edit().putString(KEY_SYNC_FOLDER_LABEL, value).apply()

    var periodicSyncEnabled: Boolean
        get() = prefs.getBoolean(KEY_PERIODIC_SYNC_ENABLED, false)
        set(value) = prefs.edit().putBoolean(KEY_PERIODIC_SYNC_ENABLED, value).apply()

    var wifiOnly: Boolean
        get() = prefs.getBoolean(KEY_WIFI_ONLY, true)
        set(value) = prefs.edit().putBoolean(KEY_WIFI_ONLY, value).apply()

    var syncIntervalMinutes: Long
        get() = prefs.getLong(KEY_SYNC_INTERVAL_MIN, DEFAULT_SYNC_INTERVAL_MINUTES)
            .coerceAtLeast(15L)
        set(value) = prefs.edit().putLong(KEY_SYNC_INTERVAL_MIN, value.coerceAtLeast(15L)).apply()

    fun saveSession(serverUrl: String, token: String, user: UserDto) {
        prefs.edit()
            .putString(KEY_SERVER_URL, serverUrl)
            .putString(KEY_ACCESS_TOKEN, token)
            .putString(KEY_USER_EMAIL, user.email)
            .putString(KEY_USER_NAME, user.name.ifBlank { user.email })
            .apply()
    }

    fun clearSession() {
        prefs.edit()
            .remove(KEY_ACCESS_TOKEN)
            .remove(KEY_USER_EMAIL)
            .remove(KEY_USER_NAME)
            .apply()
    }

    fun saveLastSyncSummary(summary: LastSyncSummary) {
        prefs.edit()
            .putLong(KEY_LAST_SYNC_TS, summary.timestampEpochMs)
            .putInt(KEY_LAST_SYNC_UPLOADED, summary.uploadedCount)
            .putInt(KEY_LAST_SYNC_SKIPPED, summary.skippedCount)
            .putInt(KEY_LAST_SYNC_FAILED, summary.failedCount)
            .putString(KEY_LAST_SYNC_MSG, summary.message)
            .apply()
    }

    fun getLastSyncSummary(): LastSyncSummary? {
        val ts = prefs.getLong(KEY_LAST_SYNC_TS, 0L)
        if (ts <= 0L) return null
        return LastSyncSummary(
            timestampEpochMs = ts,
            uploadedCount = prefs.getInt(KEY_LAST_SYNC_UPLOADED, 0),
            skippedCount = prefs.getInt(KEY_LAST_SYNC_SKIPPED, 0),
            failedCount = prefs.getInt(KEY_LAST_SYNC_FAILED, 0),
            message = prefs.getString(KEY_LAST_SYNC_MSG, "") ?: "",
        )
    }

    companion object {
        private const val PREFS_NAME = "privatecloud_session"
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_ACCESS_TOKEN = "access_token"
        private const val KEY_USER_EMAIL = "user_email"
        private const val KEY_USER_NAME = "user_name"
        private const val KEY_SYNC_FOLDER_URI = "sync_folder_uri"
        private const val KEY_SYNC_FOLDER_LABEL = "sync_folder_label"
        private const val KEY_PERIODIC_SYNC_ENABLED = "periodic_sync_enabled"
        private const val KEY_WIFI_ONLY = "wifi_only"
        private const val KEY_SYNC_INTERVAL_MIN = "sync_interval_minutes"
        private const val KEY_LAST_SYNC_TS = "last_sync_ts"
        private const val KEY_LAST_SYNC_UPLOADED = "last_sync_uploaded"
        private const val KEY_LAST_SYNC_SKIPPED = "last_sync_skipped"
        private const val KEY_LAST_SYNC_FAILED = "last_sync_failed"
        private const val KEY_LAST_SYNC_MSG = "last_sync_msg"
        const val DEFAULT_SYNC_INTERVAL_MINUTES = 15L
    }
}
