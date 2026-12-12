package pl.privatecloud.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import pl.privatecloud.android.sync.InMemoryLedgerStorage
import pl.privatecloud.android.sync.SyncCandidate
import pl.privatecloud.android.sync.SyncLedger

class SyncLedgerTest {

    @Test
    fun `skips unchanged files and flags new or modified files`() {
        val storage = InMemoryLedgerStorage()
        val ledger = SyncLedger(storage)

        assertTrue(ledger.needsUpload("doc1", sizeBytes = 1024L, lastModified = 1000L))

        ledger.markUploaded("doc1", sizeBytes = 1024L, lastModified = 1000L, uploadedAtEpochMs = 5000L)
        assertFalse(ledger.needsUpload("doc1", sizeBytes = 1024L, lastModified = 1000L))

        // Size changed -> must re-upload
        assertTrue(ledger.needsUpload("doc1", sizeBytes = 2048L, lastModified = 1000L))

        // Timestamp changed -> must re-upload
        assertTrue(ledger.needsUpload("doc1", sizeBytes = 1024L, lastModified = 2000L))
    }

    @Test
    fun `persists records across ledger instances`() {
        val storage = InMemoryLedgerStorage()
        val first = SyncLedger(storage)
        first.markUploaded("uri|photo.jpg", sizeBytes = 500_000L, lastModified = 1700000000L)

        val restored = SyncLedger(storage)
        assertEquals(1, restored.trackedCount())
        assertFalse(restored.needsUpload("uri|photo.jpg", sizeBytes = 500_000L, lastModified = 1700000000L))
        assertTrue(restored.needsUpload("uri|other.jpg", sizeBytes = 500_000L, lastModified = 1700000000L))
    }

    @Test
    fun `filters pending candidates accurately`() {
        val ledger = SyncLedger(InMemoryLedgerStorage())
        ledger.markUploaded("a", sizeBytes = 100L, lastModified = 10L)
        ledger.markUploaded("b", sizeBytes = 200L, lastModified = 20L)

        val candidates = listOf(
            SyncCandidate("a", "a.txt", 100L, 10L, "text/plain"), // unchanged
            SyncCandidate("b", "b.txt", 250L, 25L, "text/plain"), // modified
            SyncCandidate("c", "c.pdf", 300L, 30L, "application/pdf"), // new
        )

        val pending = ledger.filterPending(candidates)
        assertEquals(listOf("b", "c"), pending.map { it.key })
    }

    @Test
    fun `clear removes all entries and resets count`() {
        val storage = InMemoryLedgerStorage()
        val ledger = SyncLedger(storage)
        ledger.markUploaded("doc1", sizeBytes = 10L, lastModified = 10L)
        assertEquals(1, ledger.trackedCount())

        ledger.clear()
        assertEquals(0, ledger.trackedCount())
        assertTrue(ledger.needsUpload("doc1", sizeBytes = 10L, lastModified = 10L))
    }

    @Test
    fun `handles corrupted stored json gracefully`() {
        val storage = InMemoryLedgerStorage()
        storage.writeRaw("{not valid json")
        val ledger = SyncLedger(storage)
        assertEquals(0, ledger.trackedCount())
        assertTrue(ledger.needsUpload("any", 1L, 1L))
    }
}
