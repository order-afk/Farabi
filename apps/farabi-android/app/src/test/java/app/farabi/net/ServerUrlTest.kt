package app.farabi.net

import app.farabi.net.ServerUrl.ParseResult.Invalid
import app.farabi.net.ServerUrl.ParseResult.Valid
import app.farabi.net.ServerUrl.Problem
import java.util.Locale
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ServerUrlTest {
    private val systemLocale = Locale.getDefault()

    @After
    fun restoreLocale() = Locale.setDefault(systemLocale)

    private fun origin(raw: String): String = when (val result = ServerUrl.parse(raw)) {
        is Valid -> result.url.origin
        is Invalid -> throw AssertionError("$raw was refused: ${result.problem}")
    }

    private fun problem(raw: String): Problem = when (val result = ServerUrl.parse(raw)) {
        is Valid -> throw AssertionError("$raw was accepted as ${result.url.origin}")
        is Invalid -> result.problem
    }

    @Test
    fun `reduces an address to its origin`() {
        assertEquals("https://192.168.1.50:8443", origin("https://192.168.1.50:8443"))
        assertEquals("https://192.168.1.50:8443", origin("  HTTPS://192.168.1.50:8443/  "))
        assertEquals("https://192.168.1.50:8443", origin("https://192.168.1.50:8443/giris?x=1#y"))
        assertEquals("https://192.168.1.50:8443", origin("https://192.168.1.50:8443?kiosk=X"))
        assertEquals("https://farabi.okul.k12.tr", origin("https://FARABI.okul.k12.tr"))
    }

    @Test
    fun `drops default ports, as browsers do in an origin`() {
        assertEquals("http://192.168.1.50", origin("http://192.168.1.50:80"))
        assertEquals("https://192.168.1.50", origin("https://192.168.1.50:443"))
        assertEquals("http://192.168.1.50:443", origin("http://192.168.1.50:443"))
    }

    @Test
    fun `guesses the scheme of an address typed without one`() {
        assertEquals("http://192.168.1.50:8080", origin("192.168.1.50:8080"))
        assertEquals("https://192.168.1.50:8443", origin("192.168.1.50:8443"))
        assertEquals("http://farabi.local", origin("farabi.local"))
        assertEquals("https://farabi.okul.k12.tr", origin("farabi.okul.k12.tr"))
    }

    @Test
    fun `lower-cases hosts the same way on a Turkish device`() {
        Locale.setDefault(Locale.forLanguageTag("tr-TR"))
        assertEquals("http://kitaplik.local", origin("HTTP://KITAPLIK.LOCAL"))
    }

    @Test
    fun `allows plain HTTP only inside the school network`() {
        listOf(
            "http://10.0.0.5:8080",
            "http://172.16.0.1",
            "http://172.31.255.254",
            "http://192.168.0.10",
            "http://169.254.10.10",
            "http://farabi.local",
            "http://farabi.lan:8080",
            "http://kutuphane-pc:8080",
        ).forEach { assertEquals(it, origin(it)) }

        listOf(
            "http://farabi.okul.k12.tr",
            "http://8.8.8.8",
            "http://172.15.0.1",
            "http://172.32.0.1",
            "http://192.169.0.1",
            "http://11.0.0.1",
            "http://farabi.local.example.com",
            "http://10.0.0.5.example.com",
        ).forEach { assertEquals(it, Problem.PUBLIC_CLEARTEXT, problem(it)) }
    }

    @Test
    fun `refuses the server's own loopback address`() {
        listOf("http://127.0.0.1:8080", "https://localhost:8443", "http://127.1.2.3", "app.localhost")
            .forEach { assertEquals(it, Problem.LOOPBACK, problem(it)) }
    }

    @Test
    fun `refuses other schemes`() {
        listOf("ftp://192.168.1.50", "javascript://192.168.1.50", "file:///etc/hosts", "content://x/y")
            .forEach { assertEquals(it, Problem.UNSUPPORTED_SCHEME, problem(it)) }
    }

    @Test
    fun `refuses addresses that hide their real host`() {
        listOf(
            "https://192.168.1.50@example.com",
            "https://user:pw@192.168.1.50",
            "https://192.168.1.50\\@example.com",
            "https://192.168.1.50\\.example.com",
            "https://exam\u0000ple.com",
            "https://192.168. 1.50",
            "https://örnek.com",
            "https://example.com:80:90",
            "https://example.com:0",
            "https://example.com:65536",
            "https://example.com:8a",
            "https://example.com:",
            "https://-example.com",
            "https://example..com",
            "https://${"a".repeat(64)}.com",
        ).forEach { assertEquals(it, Problem.INVALID_ADDRESS, problem(it)) }
    }

    @Test
    fun `refuses number forms that a browser reads as another IP address`() {
        listOf(
            "http://192.168.1",
            "http://3232235826",
            "http://0300.0250.1.1",
            "http://192.168.1.050",
            "http://192.168.1.256",
            "http://192.168.1.0x32",
            "http://1.2.3.4.5",
        ).forEach { assertEquals(it, Problem.INVALID_ADDRESS, problem(it)) }
    }

    @Test
    fun `reports an empty address as such`() {
        assertEquals(Problem.EMPTY, problem("   "))
        assertEquals(Problem.INVALID_ADDRESS, problem("https://"))
    }

    @Test
    fun `follows only a move from HTTP to HTTPS on the same host`() {
        val http = ServerUrl("http", "192.168.1.50", 8080)
        assertEquals("https://192.168.1.50:8443", http.secureVersionAt("https://192.168.1.50:8443/")?.origin)
        assertNull(http.secureVersionAt("https://192.168.1.51:8443/"))
        assertNull(http.secureVersionAt("http://192.168.1.50:9090/"))
        assertNull(http.secureVersionAt("https://192.168.1.50@example.com/"))
        assertNull(ServerUrl("https", "192.168.1.50", 8443).secureVersionAt("https://192.168.1.50:9443/"))
    }
}
