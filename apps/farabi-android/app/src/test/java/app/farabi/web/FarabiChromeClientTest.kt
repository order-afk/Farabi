package app.farabi.web

import android.net.Uri
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient.FileChooserParams
import android.webkit.WebView
import app.farabi.net.NavigationPolicy
import app.farabi.net.ServerUrl
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
class FarabiChromeClientTest {
    private val server = ServerUrl("https", "192.168.1.50", 8443)
    private val video = PermissionRequest.RESOURCE_VIDEO_CAPTURE
    private val webView = WebView(RuntimeEnvironment.getApplication())
    private val answers = mutableListOf<List<Uri>?>()
    private val chooser = ValueCallback<Array<Uri>> { answers += it?.toList() }

    private class Host : FarabiChromeClient.Host {
        var cameraAsks = mutableListOf<(Boolean) -> Unit>()
        var fileAsks = mutableListOf<Pair<List<String>, (Uri?) -> Unit>>()
        override fun askForCamera(answer: (Boolean) -> Unit) { cameraAsks += answer }
        override fun pickFile(mimeTypes: List<String>, answer: (Uri?) -> Unit) { fileAsks += mimeTypes to answer }
    }

    private class Request(private val from: String, private vararg val asked: String) : PermissionRequest() {
        var granted: Array<String>? = null
        var denied = 0
        override fun getOrigin(): Uri = Uri.parse(from)
        override fun getResources(): Array<String> = arrayOf(*asked)
        override fun grant(resources: Array<String>) { granted = resources }
        override fun deny() { denied++ }
    }

    private class Params(private vararg val types: String) : FileChooserParams() {
        override fun getMode() = MODE_OPEN
        override fun getAcceptTypes(): Array<String> = arrayOf(*types)
        override fun isCaptureEnabled() = false
        override fun getTitle(): CharSequence? = null
        override fun getFilenameHint(): String? = null
        override fun createIntent() = android.content.Intent()
    }

    private val host = Host()
    private fun client(schoolCode: String? = null) = FarabiChromeClient(NavigationPolicy(server, schoolCode), host)

    @Test
    fun `asks the person before the page gets the camera`() {
        val request = Request("https://192.168.1.50:8443/", video)
        client().onPermissionRequest(request)
        assertNull(request.granted)
        host.cameraAsks.single()(true)
        assertArrayEquals(arrayOf(video), request.granted)
        assertEquals(0, request.denied)
    }

    @Test
    fun `passes a refusal on`() {
        val request = Request("https://192.168.1.50:8443/", video)
        client().onPermissionRequest(request)
        host.cameraAsks.single()(false)
        assertEquals(1, request.denied)
        assertNull(request.granted)
    }

    @Test
    fun `refuses other origins and the kiosk without asking`() {
        val foreign = Request("https://example.com/", video)
        client().onPermissionRequest(foreign)
        val fromKiosk = Request("https://192.168.1.50:8443/", video)
        client("DZC-FARABI-AL").onPermissionRequest(fromKiosk)
        assertEquals(listOf(1, 1), listOf(foreign.denied, fromKiosk.denied))
        assertTrue(host.cameraAsks.isEmpty())
    }

    @Test
    fun `does not answer a request that the page took back`() {
        val request = Request("https://192.168.1.50:8443/", video)
        val client = client()
        client.onPermissionRequest(request)
        client.onPermissionRequestCanceled(request)
        host.cameraAsks.single()(true)
        assertNull(request.granted)
    }

    @Test
    fun `offers the file types that the page accepts`() {
        val xlsx = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        assertTrue(client().onShowFileChooser(webView, chooser, Params(".xlsx", xlsx)))
        val (types, answer) = host.fileAsks.single()
        assertEquals(listOf(xlsx), types)
        answer(Uri.parse("content://dosya/1"))
        assertEquals(listOf(listOf(Uri.parse("content://dosya/1"))), answers)
    }

    @Test
    fun `tells the page when no file was picked, so that it can ask again`() {
        client().onShowFileChooser(webView, chooser, Params("image/png", "image/jpeg"))
        host.fileAsks.single().second(null)
        assertEquals(listOf(null), answers)
        assertEquals(listOf("image/png", "image/jpeg"), host.fileAsks.single().first)
    }

    @Test
    fun `opens no file picker in the kiosk`() {
        assertTrue(client("DZC-FARABI-AL").onShowFileChooser(webView, chooser, Params("image/png")))
        assertTrue(host.fileAsks.isEmpty())
        assertEquals(listOf(null), answers)
    }
}
