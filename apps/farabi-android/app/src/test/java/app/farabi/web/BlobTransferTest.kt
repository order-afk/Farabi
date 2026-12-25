package app.farabi.web

import java.io.File
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class BlobTransferTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val transfer by lazy { BlobTransfer(folder.root, maxBytes = 100) }

    private fun filesOnDisk() = folder.root.walkTopDown().filter(File::isFile).toList()

    @Test
    fun `writes the chunks of a file in order`() {
        assertEquals(BlobTransfer.Start.ACCEPTED, transfer.start("raf-etiketleri.pdf", size = 5))
        assertTrue(transfer.append(byteArrayOf(1, 2, 3)))
        assertTrue(transfer.append(byteArrayOf(4, 5)))
        val file = transfer.finish()!!
        assertEquals("raf-etiketleri.pdf", file.name)
        assertArrayEquals(byteArrayOf(1, 2, 3, 4, 5), file.readBytes())
    }

    @Test
    fun `the limit is 25 MB`() {
        assertEquals(25L * 1024 * 1024, BlobTransfer.MAX_BYTES)
    }

    @Test
    fun `refuses a file above the limit before anything is written`() {
        assertEquals(BlobTransfer.Start.ACCEPTED, transfer.start("a.pdf", size = 100))
        transfer.abort()
        assertEquals(BlobTransfer.Start.TOO_LARGE, transfer.start("a.pdf", size = 101))
        assertFalse(transfer.append(byteArrayOf(1)))
        assertEquals(emptyList<File>(), filesOnDisk())
    }

    @Test
    fun `refuses more data than was announced and deletes the rest`() {
        transfer.start("a.pdf", size = 3)
        assertTrue(transfer.append(byteArrayOf(1, 2)))
        assertFalse(transfer.append(byteArrayOf(3, 4)))
        assertNull(transfer.finish())
        assertEquals(emptyList<File>(), filesOnDisk())
    }

    @Test
    fun `an incomplete file is never handed out`() {
        transfer.start("a.pdf", size = 3)
        transfer.append(byteArrayOf(1))
        assertNull(transfer.finish())
        assertEquals(emptyList<File>(), filesOnDisk())
    }

    @Test
    fun `refuses empty and nonsensical sizes`() {
        listOf(0L, -1L, Long.MIN_VALUE).forEach {
            assertEquals(BlobTransfer.Start.INVALID, transfer.start("a.pdf", it))
        }
    }

    @Test
    fun `a new file replaces one that broke off`() {
        transfer.start("eski.pdf", size = 3)
        transfer.append(byteArrayOf(1))
        transfer.start("yeni.pdf", size = 1)
        transfer.append(byteArrayOf(9))
        assertEquals("yeni.pdf", transfer.finish()!!.name)
        assertEquals(listOf("yeni.pdf"), filesOnDisk().map(File::getName))
    }

    @Test
    fun `removes finished files on request`() {
        transfer.start("a.pdf", size = 1)
        transfer.append(byteArrayOf(1))
        transfer.finish()
        BlobTransfer.purge(folder.root)
        assertEquals(emptyList<File>(), filesOnDisk())
        BlobTransfer.purge(File(folder.root, "yok"))
    }
}
