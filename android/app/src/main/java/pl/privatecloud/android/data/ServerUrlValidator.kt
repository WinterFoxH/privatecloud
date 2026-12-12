package pl.privatecloud.android.data

import java.net.URI

/**
 * Normalizes and validates user-provided PrivateCloud backend base URLs.
 * Pure JVM (no Android framework dependencies) so it can be thoroughly unit-tested.
 */
object ServerUrlValidator {
    const val DEFAULT_SERVER_URL = "http://10.0.2.2:8080"

    fun normalize(raw: String): Result<String> {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) {
            return Result.failure(IllegalArgumentException("Adres serwera nie może być pusty"))
        }

        val withScheme = if (trimmed.contains("://")) trimmed else "http://$trimmed"

        val uri = try {
            URI(withScheme)
        } catch (e: Exception) {
            return Result.failure(IllegalArgumentException("Nieprawidłowy format adresu URL"))
        }

        val scheme = uri.scheme?.lowercase()
        if (scheme != "http" && scheme != "https") {
            return Result.failure(IllegalArgumentException("Dozwolone protokoły to wyłącznie http:// lub https://"))
        }

        val host = uri.host
        if (host.isNullOrBlank()) {
            return Result.failure(IllegalArgumentException("Brak poprawnej nazwy hosta lub adresu IP"))
        }

        if (uri.port != -1 && (uri.port < 1 || uri.port > 65535)) {
            return Result.failure(IllegalArgumentException("Port musi mieścić się w zakresie 1–65535"))
        }

        if (!uri.query.isNullOrEmpty() || !uri.fragment.isNullOrEmpty()) {
            return Result.failure(IllegalArgumentException("Adres bazowy serwera nie może zawierać parametrów ani fragmentu"))
        }

        var cleanPath = (uri.path ?: "").trimEnd('/')
        if (cleanPath.endsWith("/api", ignoreCase = true)) {
            cleanPath = cleanPath.dropLast(4).trimEnd('/')
        }

        val portSuffix = if (uri.port != -1) ":${uri.port}" else ""
        return Result.success("$scheme://$host$portSuffix$cleanPath")
    }
}
