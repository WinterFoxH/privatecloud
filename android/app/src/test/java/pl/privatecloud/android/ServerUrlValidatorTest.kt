package pl.privatecloud.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import pl.privatecloud.android.data.ServerUrlValidator

class ServerUrlValidatorTest {

    @Test
    fun `normalizes bare host and port with http default`() {
        val result = ServerUrlValidator.normalize("  192.168.1.50:8080/  ")
        assertTrue(result.isSuccess)
        assertEquals("http://192.168.1.50:8080", result.getOrThrow())
    }

    @Test
    fun `strips trailing slashes and accidental api suffix`() {
        val result = ServerUrlValidator.normalize("http://10.0.2.2:8080/api///")
        assertTrue(result.isSuccess)
        assertEquals("http://10.0.2.2:8080", result.getOrThrow())
    }

    @Test
    fun `preserves https scheme and reverse proxy path prefix`() {
        val result = ServerUrlValidator.normalize("https://cloud.dom.local/privatecloud/")
        assertTrue(result.isSuccess)
        assertEquals("https://cloud.dom.local/privatecloud", result.getOrThrow())
    }

    @Test
    fun `rejects empty input`() {
        val result = ServerUrlValidator.normalize("   ")
        assertTrue(result.isFailure)
    }

    @Test
    fun `rejects non-http schemes`() {
        val result = ServerUrlValidator.normalize("ftp://192.168.1.10:21")
        assertTrue(result.isFailure)
    }

    @Test
    fun `rejects query parameters or fragments in base url`() {
        assertTrue(ServerUrlValidator.normalize("http://10.0.2.2:8080?foo=1").isFailure)
        assertTrue(ServerUrlValidator.normalize("http://10.0.2.2:8080#section").isFailure)
    }
}
