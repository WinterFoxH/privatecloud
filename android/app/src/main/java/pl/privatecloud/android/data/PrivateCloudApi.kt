package pl.privatecloud.android.data

import android.content.ContentResolver
import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okio.BufferedSink
import okio.source
import java.io.IOException
import java.util.concurrent.TimeUnit

class ApiException(
    val statusCode: Int,
    override val message: String,
) : IOException(message) {
    val isUnauthorized: Boolean get() = statusCode == 401
}

/**
 * Streams file contents from Android ContentResolver directly into an OkHttp multipart body
 * without loading large files completely into memory.
 */
class ContentResolverRequestBody(
    private val contentResolver: ContentResolver,
    private val uri: Uri,
    private val mimeType: String,
    private val knownLength: Long = -1L,
) : RequestBody() {

    override fun contentType(): MediaType? =
        mimeType.toMediaTypeOrNull() ?: "application/octet-stream".toMediaType()

    override fun contentLength(): Long = if (knownLength >= 0L) knownLength else -1L

    override fun writeTo(sink: BufferedSink) {
        val stream = contentResolver.openInputStream(uri)
            ?: throw IOException("Nie można otworzyć strumienia pliku: $uri")
        stream.use { input ->
            sink.writeAll(input.source())
        }
    }
}

class PrivateCloudApi(
    private val client: OkHttpClient = defaultOkHttpClient(),
    private val json: Json = defaultJson(),
) {

    suspend fun login(baseUrl: String, email: String, password: String): LoginResponse =
        withContext(Dispatchers.IO) {
            val normalized = normalizeOrThrow(baseUrl)
            val payload = json.encodeToString(LoginRequest(email.trim(), password))
            val request = Request.Builder()
                .url("$normalized/api/auth/login")
                .post(payload.toRequestBody(JSON_MEDIA_TYPE))
                .build()
            executeAndDecode(request)
        }

    suspend fun getMe(baseUrl: String, token: String): MeResponse =
        withContext(Dispatchers.IO) {
            val normalized = normalizeOrThrow(baseUrl)
            val request = Request.Builder()
                .url("$normalized/api/auth/me")
                .header("Authorization", "Bearer $token")
                .get()
                .build()
            executeAndDecode(request)
        }

    suspend fun listFiles(
        baseUrl: String,
        token: String,
        query: String = "",
        category: String = "all",
        sort: String = "newest",
    ): FilesResponse = withContext(Dispatchers.IO) {
        val normalized = normalizeOrThrow(baseUrl)
        val urlBuilder = "$normalized/api/files".toHttpUrlOrNull()?.newBuilder()
            ?: throw IllegalArgumentException("Nieprawidłowy URL serwera: $baseUrl")

        if (query.isNotBlank()) {
            urlBuilder.addQueryParameter("q", query.trim())
        }
        if (category.isNotBlank() && category != "all") {
            urlBuilder.addQueryParameter("category", category)
        }
        if (sort.isNotBlank()) {
            urlBuilder.addQueryParameter("sort", sort)
        }

        val request = Request.Builder()
            .url(urlBuilder.build())
            .header("Authorization", "Bearer $token")
            .get()
            .build()
        executeAndDecode(request)
    }

    suspend fun uploadFile(
        baseUrl: String,
        token: String,
        filename: String,
        requestBody: RequestBody,
    ): UploadFileResponse = withContext(Dispatchers.IO) {
        val normalized = normalizeOrThrow(baseUrl)
        val multipart = MultipartBody.Builder()
            .setType(MultipartBody.FORM)
            .addFormDataPart("file", filename, requestBody)
            .build()

        val request = Request.Builder()
            .url("$normalized/api/files/upload")
            .header("Authorization", "Bearer $token")
            .post(multipart)
            .build()
        executeAndDecode(request)
    }

    suspend fun uploadFileBytes(
        baseUrl: String,
        token: String,
        filename: String,
        mimeType: String,
        bytes: ByteArray,
    ): UploadFileResponse {
        val mediaType = mimeType.toMediaTypeOrNull() ?: "application/octet-stream".toMediaType()
        return uploadFile(
            baseUrl = baseUrl,
            token = token,
            filename = filename,
            requestBody = bytes.toRequestBody(mediaType),
        )
    }

    suspend fun listSyncJobs(baseUrl: String, token: String): SyncJobsResponse =
        withContext(Dispatchers.IO) {
            val normalized = normalizeOrThrow(baseUrl)
            val request = Request.Builder()
                .url("$normalized/api/sync/jobs")
                .header("Authorization", "Bearer $token")
                .get()
                .build()
            executeAndDecode(request)
        }

    suspend fun createSyncJob(
        baseUrl: String,
        token: String,
        device: String,
        filesQueued: Int,
    ): SyncJobResponse = withContext(Dispatchers.IO) {
        val normalized = normalizeOrThrow(baseUrl)
        val payload = json.encodeToString(
            CreateSyncJobRequest(
                device = device.take(80),
                filesQueued = filesQueued.coerceAtLeast(1),
            ),
        )
        val request = Request.Builder()
            .url("$normalized/api/sync/jobs")
            .header("Authorization", "Bearer $token")
            .post(payload.toRequestBody(JSON_MEDIA_TYPE))
            .build()
        executeAndDecode(request)
    }

    suspend fun updateSyncJobStatus(
        baseUrl: String,
        token: String,
        jobId: String,
        status: String? = null,
        progress: Int? = null,
        filesQueued: Int? = null,
    ): SyncJobResponse = withContext(Dispatchers.IO) {
        val normalized = normalizeOrThrow(baseUrl)
        val payload = json.encodeToString(
            UpdateSyncJobRequest(
                status = status,
                progress = progress?.coerceIn(0, 100),
                filesQueued = filesQueued?.coerceAtLeast(0),
            ),
        )
        val request = Request.Builder()
            .url("$normalized/api/sync/jobs/$jobId")
            .header("Authorization", "Bearer $token")
            .patch(payload.toRequestBody(JSON_MEDIA_TYPE))
            .build()
        executeAndDecode(request)
    }

    private fun normalizeOrThrow(baseUrl: String): String =
        ServerUrlValidator.normalize(baseUrl).getOrElse { throw it }

    private inline fun <reified T> executeAndDecode(request: Request): T {
        client.newCall(request).execute().use { response ->
            val bodyText = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                val parsedError = runCatching {
                    json.decodeFromString<ApiErrorBody>(bodyText).error
                }.getOrNull()
                val message = parsedError?.takeIf { it.isNotBlank() }
                    ?: "Błąd serwera HTTP ${response.code}"
                throw ApiException(response.code, message)
            }
            return json.decodeFromString(bodyText)
        }
    }

    companion object {
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()

        fun defaultJson(): Json = Json {
            ignoreUnknownKeys = true
            coerceInputValues = true
        }

        fun defaultOkHttpClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(60, TimeUnit.SECONDS)
            .build()
    }
}
