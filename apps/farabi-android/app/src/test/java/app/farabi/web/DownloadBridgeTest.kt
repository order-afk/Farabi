package app.farabi.web

import android.util.Base64
import app.farabi.net.ServerUrl
import java.io.File
import java.util.concurrent.Executor
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class DownloadBridgeTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val origin = "https://192.168.1.50:8443"
    private val direct = Executor(Runnable::run)
    private val files = mutableListOf<File>()
    private val problems = mutableListOf<DownloadBridge.Problem>()
    private val replies = mutableListOf<Boolean>()
    private val bridge by lazy {
        DownloadBridge(
            ServerUrl("https", "192.168.1.50", 8443),
            BlobTransfer(folder.root, maxBytes = 1_000),
            disk = direct,
            main = direct,
            object : DownloadBridge.Listener {
                override fun onFileReady(file: File) { files += file }
                override fun onFileRefused(problem: DownloadBridge.Problem) { problems += problem }
            },
        )
    }

    private fun send(message: String?, from: String = origin, mainFrame: Boolean = true) =
        bridge.onMessage(message, from, mainFrame) { replies += JSONObject(it).getBoolean("next") }

    private fun start(size: Int, name: String = "etiket.pdf") =
        send(JSONObject().put("type", "start").put("id", 1).put("name", name).put("size", size).toString())

    private fun chunk(bytes: ByteArray) =
        send(JSONObject().put("type", "chunk").put("id", 1).put("data", Base64.encodeToString(bytes, Base64.NO_WRAP)).toString())

    private fun end() = send("""{"type":"end","id":1}""")

    @Test
    fun `hands over the file that the page made`() {
        start(5)
        chunk(byteArrayOf(1, 2, 3))
        chunk(byteArrayOf(4, 5))
        end()
        assertEquals("etiket.pdf", files.single().name)
        assertArrayEquals(byteArrayOf(1, 2, 3, 4, 5), files.single().readBytes())
        assertEquals("The page may send its next chunk only after each answer.", listOf(true, true, true), replies)
    }

    @Test
    fun `refuses a file that is too large before the page sends any of it`() {
        start(1_001)
        assertEquals(listOf(false), replies)
        assertEquals(listOf(DownloadBridge.Problem.TOO_LARGE), problems)
        chunk(byteArrayOf(1))
        end()
        assertTrue(files.isEmpty())
        assertEquals(1, problems.size)
    }

    @Test
    fun `ignores other origins and embedded frames`() {
        send("""{"type":"start","id":1,"name":"a.pdf","size":1}""", from = "https://example.com")
        send("""{"type":"start","id":1,"name":"a.pdf","size":1}""", mainFrame = false)
        assertTrue(replies.isEmpty())
        assertTrue(folder.root.list()!!.isEmpty())
    }

    @Test
    fun `reports a transfer that went wrong once`() {
        start(3)
        chunk(byteArrayOf(1, 2, 3, 4))
        chunk(byteArrayOf(1))
        end()
        assertEquals(listOf(DownloadBridge.Problem.FAILED), problems)
        assertEquals(listOf(true, false), replies)
        assertTrue(files.isEmpty())
        assertTrue(folder.root.list()!!.isEmpty())
    }

    @Test
    fun `survives nonsense`() {
        listOf(null, "", "x", "[]", "{}", """{"type":"start"}""", """{"type":"chunk","id":7,"data":"%%"}""", """{"type":5}""")
            .forEach { send(it) }
        assertTrue(files.isEmpty())
        assertTrue(folder.root.list()!!.isEmpty())
    }

    @Test
    fun `refuses an oversized message without decoding it`() {
        start(1_000)
        send("""{"type":"chunk","id":1,"data":"${"A".repeat(DownloadBridge.MAX_MESSAGE_LENGTH)}"}""")
        assertEquals(listOf(DownloadBridge.Problem.FAILED), problems)
        assertTrue(folder.root.list()!!.isEmpty())
    }
}
