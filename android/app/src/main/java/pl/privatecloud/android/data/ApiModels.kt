package pl.privatecloud.android.data

import kotlinx.serialization.Serializable

@Serializable
data class LoginRequest(
    val email: String,
    val password: String,
)

@Serializable
data class UserDto(
    val id: String,
    val email: String,
    val name: String = "",
    val role: String = "user",
)

@Serializable
data class LoginResponse(
    val accessToken: String,
    val user: UserDto,
)

@Serializable
data class MeResponse(
    val user: UserDto,
)

@Serializable
data class RemoteFileDto(
    val id: String,
    val name: String,
    val type: String = "document",
    val mimeType: String = "application/octet-stream",
    val sizeBytes: Long = 0L,
    val modifiedAt: String = "",
    val synced: Boolean = true,
    val inTrash: Boolean = false,
    val path: String = "/",
)

@Serializable
data class FilesResponse(
    val files: List<RemoteFileDto> = emptyList(),
    val total: Int = 0,
)

@Serializable
data class UploadFileResponse(
    val file: RemoteFileDto,
)

@Serializable
data class SyncJobDto(
    val id: String,
    val device: String,
    val status: String,
    val progress: Int = 0,
    val filesQueued: Int = 0,
    val lastSync: String = "—",
)

@Serializable
data class SyncJobsResponse(
    val jobs: List<SyncJobDto> = emptyList(),
    val total: Int = 0,
)

@Serializable
data class CreateSyncJobRequest(
    val device: String,
    val filesQueued: Int,
)

@Serializable
data class UpdateSyncJobRequest(
    val status: String? = null,
    val progress: Int? = null,
    val filesQueued: Int? = null,
)

@Serializable
data class SyncJobResponse(
    val job: SyncJobDto,
)

@Serializable
data class ApiErrorBody(
    val error: String? = null,
)

enum class FileCategory(val apiValue: String, val label: String) {
    ALL("all", "Wszystkie"),
    IMAGE("image", "Obrazy"),
    VIDEO("video", "Wideo"),
    DOCUMENT("document", "Dokumenty"),
    OTHER("other", "Inne"),
}
