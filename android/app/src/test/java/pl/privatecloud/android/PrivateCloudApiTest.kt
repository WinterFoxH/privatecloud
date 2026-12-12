package pl.privatecloud.android

import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import pl.privatecloud.android.data.ApiException
import pl.privatecloud.android.data.PrivateCloudApi

class PrivateCloudApiTest {

    private lateinit var server: MockWebServer
    private lateinit var api: PrivateCloudApi
    private lateinit var baseUrl: String

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        baseUrl = server.url("/").toString().trimEnd('/')
        api = PrivateCloudApi()
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun `login posts json credentials and parses accessToken and user`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "accessToken": "jwt-token-123",
                      "user": {
                        "id": "u-1",
                        "email": "jan@dom.local",
                        "name": "Jan Kowalski",
                        "role": "admin"
                      }
                    }
                    """.trimIndent(),
                ),
        )

        val response = api.login(baseUrl, "jan@dom.local", "tajne123")
        val recorded = server.takeRequest()

        assertEquals("POST", recorded.method)
        assertEquals("/api/auth/login", recorded.path)
        assertTrue(recorded.body.readUtf8().contains("jan@dom.local"))
        assertEquals("jwt-token-123", response.accessToken)
        assertEquals("Jan Kowalski", response.user.name)
    }

    @Test
    fun `listFiles sends bearer header and query parameters`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "files": [
                        {
                          "id": "f-1",
                          "name": "raport.pdf",
                          "type": "document",
                          "mimeType": "application/pdf",
                          "sizeBytes": 4096,
                          "modifiedAt": "2026-12-10T14:30:00.000Z",
                          "synced": true,
                          "inTrash": false,
                          "path": "/"
                        }
                      ],
                      "total": 1
                    }
                    """.trimIndent(),
                ),
        )

        val response = api.listFiles(
            baseUrl = baseUrl,
            token = "jwt-token-123",
            query = "raport",
            category = "document",
        )
        val recorded = server.takeRequest()

        assertEquals("GET", recorded.method)
        assertEquals("Bearer jwt-token-123", recorded.getHeader("Authorization"))
        assertEquals("/api/files?q=raport&category=document&sort=newest", recorded.path)
        assertEquals(1, response.total)
        assertEquals("raport.pdf", response.files.first().name)
    }

    @Test
    fun `uploadFileBytes sends multipart field named file`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(201)
                .setBody(
                    """
                    {
                      "file": {
                        "id": "f-2",
                        "name": "notatka.txt",
                        "type": "document",
                        "mimeType": "text/plain",
                        "sizeBytes": 11,
                        "modifiedAt": "2026-12-11T10:00:00.000Z",
                        "synced": true,
                        "inTrash": false,
                        "path": "/"
                      }
                    }
                    """.trimIndent(),
                ),
        )

        val result = api.uploadFileBytes(
            baseUrl = baseUrl,
            token = "jwt-token-123",
            filename = "notatka.txt",
            mimeType = "text/plain",
            bytes = "hello world".toByteArray(),
        )
        val recorded = server.takeRequest()
        val rawBody = recorded.body.readUtf8()

        assertEquals("POST", recorded.method)
        assertEquals("/api/files/upload", recorded.path)
        assertEquals("Bearer jwt-token-123", recorded.getHeader("Authorization"))
        assertTrue(rawBody.contains("name=\"file\"; filename=\"notatka.txt\""))
        assertTrue(rawBody.contains("hello world"))
        assertEquals("f-2", result.file.id)
    }

    @Test
    fun `sync job lifecycle matches POST and PATCH endpoints with real progress`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(201)
                .setBody(
                    """
                    {
                      "job": {
                        "id": "job-99",
                        "device": "Android (Samsung Galaxy)",
                        "status": "running",
                        "progress": 0,
                        "filesQueued": 3,
                        "lastSync": "2026-12-11 19:45"
                      }
                    }
                    """.trimIndent(),
                ),
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "job": {
                        "id": "job-99",
                        "device": "Android (Samsung Galaxy)",
                        "status": "running",
                        "progress": 33,
                        "filesQueued": 2,
                        "lastSync": "2026-12-11 19:45"
                      }
                    }
                    """.trimIndent(),
                ),
        )
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """
                    {
                      "job": {
                        "id": "job-99",
                        "device": "Android (Samsung Galaxy)",
                        "status": "idle",
                        "progress": 100,
                        "filesQueued": 0,
                        "lastSync": "2026-12-11 19:46"
                      }
                    }
                    """.trimIndent(),
                ),
        )

        val created = api.createSyncJob(baseUrl, "tok", "Android (Samsung Galaxy)", filesQueued = 3)
        val req1 = server.takeRequest()
        assertEquals("POST", req1.method)
        assertEquals("/api/sync/jobs", req1.path)
        assertEquals("job-99", created.job.id)

        val mid = api.updateSyncJobStatus(
            baseUrl = baseUrl,
            token = "tok",
            jobId = "job-99",
            status = "running",
            progress = 33,
            filesQueued = 2,
        )
        val req2 = server.takeRequest()
        val body2 = req2.body.readUtf8()
        assertEquals("PATCH", req2.method)
        assertEquals("/api/sync/jobs/job-99", req2.path)
        assertTrue(body2.contains("\"progress\":33"))
        assertTrue(body2.contains("\"filesQueued\":2"))
        assertEquals(33, mid.job.progress)
        assertEquals(2, mid.job.filesQueued)

        val finished = api.updateSyncJobStatus(
            baseUrl = baseUrl,
            token = "tok",
            jobId = "job-99",
            status = "idle",
            progress = 100,
            filesQueued = 0,
        )
        val req3 = server.takeRequest()
        val body3 = req3.body.readUtf8()
        assertEquals("PATCH", req3.method)
        assertEquals("/api/sync/jobs/job-99", req3.path)
        assertTrue(body3.contains("\"idle\""))
        assertTrue(body3.contains("\"progress\":100"))
        assertTrue(body3.contains("\"filesQueued\":0"))
        assertEquals(100, finished.job.progress)
    }

    @Test
    fun `parses backend error message on 401 unauthorized`() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(401)
                .setBody("""{"error":"Nieprawidłowy e-mail lub hasło"}"""),
        )

        try {
            api.login(baseUrl, "jan@dom.local", "zle-haslo")
            fail("Expected ApiException")
        } catch (e: ApiException) {
            assertEquals(401, e.statusCode)
            assertTrue(e.isUnauthorized)
            assertEquals("Nieprawidłowy e-mail lub hasło", e.message)
        }
    }
}
