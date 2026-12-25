package app.farabi.net

import app.farabi.net.ServerProbe.Result
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class ServerProbeTest {
    private val http = MockWebServer()
    private val probe = ServerProbe(timeoutMs = 2_000)
    private val responses = mutableMapOf(
        "/" to MockResponse().setBody("<!doctype html>"),
        "/?kiosk=DZC-FARABI-AL" to MockResponse().setBody("<!doctype html>"),
        "/health" to MockResponse().setBody("""{"status":"ok","db":"up"}"""),
        "/api/v1/kiosk/DZC-FARABI-AL/overview" to MockResponse().setBody("{}"),
    )
    private val dispatcher = object : Dispatcher() {
        override fun dispatch(request: RecordedRequest) =
            responses[request.path] ?: MockResponse().setResponseCode(404)
    }

    @After
    fun stop() = http.shutdown()

    private fun server(): ServerUrl {
        http.dispatcher = dispatcher
        return ServerUrl("http", http.hostName, http.port)
    }

    private fun requestedPaths() = List(http.requestCount) { http.takeRequest().path }

    @Test
    fun `finds a running server`() {
        val server = server()
        assertEquals(Result.Ready(server), probe.check(server, kioskSchoolCode = null))
        assertEquals(listOf("/", "/health"), requestedPaths())
    }

    @Test
    fun `checks that the school's kiosk is open`() {
        val server = server()
        assertEquals(Result.Ready(server), probe.check(server, "DZC-FARABI-AL"))
        responses["/api/v1/kiosk/DZC-FARABI-AL/overview"] = MockResponse().setResponseCode(404)
        assertEquals(Result.KioskUnavailable, probe.check(server, "DZC-FARABI-AL"))
    }

    @Test
    fun `reports a server whose API is still starting`() {
        val server = server()
        responses["/health"] = MockResponse().setResponseCode(503).setBody("""{"status":"degraded","db":"down"}""")
        assertEquals(Result.NotReady, probe.check(server, null))
        responses["/health"] = MockResponse().setResponseCode(502).setBody("Bad Gateway")
        assertEquals(Result.NotReady, probe.check(server, null))
    }

    @Test
    fun `reports a device that is not Farabi`() {
        val server = server()
        responses["/health"] = MockResponse().setBody("<html>Modem giriş</html>")
        assertEquals(Result.NotFarabi, probe.check(server, null))
        responses["/health"] = MockResponse().setResponseCode(404)
        assertEquals(Result.NotFarabi, probe.check(server, null))
    }

    @Test
    fun `does not follow a redirect to another host`() {
        val server = server()
        responses["/"] = MockResponse().setResponseCode(302).setHeader("Location", "https://example.com/")
        assertEquals(Result.NotFarabi, probe.check(server, null))
        assertEquals(listOf("/"), requestedPaths())
    }

    @Test
    fun `reports a server that is off`() {
        val server = server()
        http.shutdown()
        assertEquals(Result.Unreachable, probe.check(server, null))
    }

    @Test
    fun `reports a connection that breaks off`() {
        val server = server()
        responses["/"] = MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST)
        assertEquals(Result.Unreachable, probe.check(server, null))
    }

    @Test
    fun `follows the move to HTTPS but refuses a certificate it does not trust`() {
        val certificate = HeldCertificate.Builder().addSubjectAlternativeName(http.hostName).build()
        val https = MockWebServer()
        https.useHttps(HandshakeCertificates.Builder().heldCertificate(certificate).build().sslSocketFactory(), false)
        https.start()
        try {
            val server = server()
            responses["/"] = MockResponse().setResponseCode(302)
                .setHeader("Location", "https://${http.hostName}:${https.port}/")
            assertEquals(Result.UntrustedCertificate, probe.check(server, null))
            assertEquals("No request may go through the untrusted connection.", 0, https.requestCount)
        } finally {
            https.shutdown()
        }
    }

    @Test
    fun `an https address for the plain HTTP port is not a certificate problem`() {
        val server = server()
        assertEquals(Result.Unreachable, probe.check(server.copy(scheme = "https"), null))
    }

    @Test
    fun `tells the server log nothing about the tablet`() {
        probe.check(server(), null)
        val agent = http.takeRequest().getHeader("User-Agent").orEmpty()
        assertEquals("FarabiAndroid", agent)
        assertFalse(agent.contains("Android ", ignoreCase = false))
    }
}
