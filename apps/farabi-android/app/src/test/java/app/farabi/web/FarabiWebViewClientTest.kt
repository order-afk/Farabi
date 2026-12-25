package app.farabi.web

import android.net.Uri
import android.net.http.SslCertificate
import android.net.http.SslError
import android.webkit.SslErrorHandler
import android.webkit.WebResourceRequest
import android.webkit.WebView
import app.farabi.net.NavigationPolicy
import app.farabi.net.ServerUrl
import java.util.Date
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowSslErrorHandler

@RunWith(RobolectricTestRunner::class)
class FarabiWebViewClientTest {
    private val server = ServerUrl("http", "192.168.1.50", 8080)
    private val webView = WebView(RuntimeEnvironment.getApplication())
    private val events = mutableListOf<String>()

    private val host = object : FarabiWebViewClient.Host {
        override fun onServerMoved(server: ServerUrl) { events += "moved ${server.origin}" }
        override fun onKioskLeft() { events += "kiosk left" }
        override fun onPageShown() { events += "shown" }
        override fun onPageFailed(failure: PageFailure) { events += "failed $failure" }
        override fun onRendererGone() { events += "renderer gone" }
    }

    private fun client(schoolCode: String? = null) = FarabiWebViewClient(NavigationPolicy(server, schoolCode), host)

    private class Request(private val address: String, private val mainFrame: Boolean = true) : WebResourceRequest {
        override fun getUrl(): Uri = Uri.parse(address)
        override fun isForMainFrame() = mainFrame
        override fun isRedirect() = false
        override fun hasGesture() = true
        override fun getMethod() = "GET"
        override fun getRequestHeaders() = emptyMap<String, String>()
    }

    @Test
    fun `never continues after a certificate error`() {
        @Suppress("DEPRECATION")
        val certificate = SslCertificate("CN=192.168.1.50", "CN=Bilinmeyen", Date(0), Date(1))
        for (kind in SslError.SSL_NOTYETVALID..SslError.SSL_INVALID) {
            val handler = Shadow.newInstanceOf(SslErrorHandler::class.java)
            val shadow = Shadow.extract<ShadowSslErrorHandler>(handler)
            client().onReceivedSslError(webView, handler, SslError(kind, certificate, "https://192.168.1.50:8443/"))
            assertTrue("error $kind", shadow.wasCancelCalled())
            assertFalse("error $kind", shadow.wasProceedCalled())
        }
        assertEquals(setOf("failed UNTRUSTED_CERTIFICATE"), events.toSet())
    }

    @Test
    fun `opens the school server only`() {
        assertFalse(client().shouldOverrideUrlLoading(webView, Request("http://192.168.1.50:8080/x")))
        assertTrue(client().shouldOverrideUrlLoading(webView, Request("https://example.com/")))
        assertTrue(client().shouldOverrideUrlLoading(webView, Request("intent://x#Intent;end")))
        assertTrue(client("DZC-FARABI-AL").shouldOverrideUrlLoading(webView, Request("http://192.168.1.50:8080/")))
        assertEquals(emptyList<String>(), events)
    }

    @Test
    fun `follows the server's move to HTTPS at the new address`() {
        assertTrue(client().shouldOverrideUrlLoading(webView, Request("https://192.168.1.50:8443/")))
        assertEquals(listOf("moved https://192.168.1.50:8443"), events)
    }

    @Test
    fun `answers requests to other servers itself`() {
        val blocked = client().shouldInterceptRequest(webView, Request("https://example.com/x.js", mainFrame = false))
        assertNotNull(blocked)
        assertEquals(403, blocked!!.statusCode)
        assertNull(client().shouldInterceptRequest(webView, Request("http://192.168.1.50:8080/x.js", mainFrame = false)))
        assertNull(client().shouldInterceptRequest(webView, Request("data:image/png;base64,AA", mainFrame = false)))
    }

    @Test
    fun `notices when the page leaves the kiosk without loading anything`() {
        client("DZC-FARABI-AL").doUpdateVisitedHistory(webView, "http://192.168.1.50:8080/?kiosk=DZC-FARABI-AL", false)
        assertEquals(emptyList<String>(), events)
        client("DZC-FARABI-AL").doUpdateVisitedHistory(webView, "http://192.168.1.50:8080/", false)
        assertEquals(listOf("kiosk left"), events)
        client().doUpdateVisitedHistory(webView, "http://192.168.1.50:8080/", false)
        assertEquals(1, events.size)
    }

    @Test
    fun `stops a foreign page that got through`() {
        val stopping = object : WebView(RuntimeEnvironment.getApplication()) {
            override fun stopLoading() { events += "stopped" }
        }
        client().onPageStarted(stopping, "https://example.com/", null)
        assertEquals(listOf("stopped", "failed UNREACHABLE"), events)
    }

    @Test
    fun `shows a page only if it loaded without an error`() {
        val client = client()
        client.onPageStarted(webView, "http://192.168.1.50:8080/", null)
        client.onPageFinished(webView, "http://192.168.1.50:8080/")
        assertEquals(listOf("shown"), events)

        events.clear()
        client.onPageStarted(webView, "http://192.168.1.50:8080/", null)
        client.onMainFrameFailure(PageFailure.UNREACHABLE)
        client.onPageFinished(webView, "http://192.168.1.50:8080/")
        assertEquals(listOf("failed UNREACHABLE"), events)
    }

    @Test
    fun `survives a renderer that Android stopped to free memory`() {
        assertTrue(client().onRenderProcessGone(webView, null))
        assertEquals(listOf("renderer gone"), events)
    }
}
