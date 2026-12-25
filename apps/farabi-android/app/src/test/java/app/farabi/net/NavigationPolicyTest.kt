package app.farabi.net

import app.farabi.net.NavigationPolicy.Decision
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NavigationPolicyTest {
    private val server = ServerUrl("http", "192.168.1.50", 8080)
    private val normal = NavigationPolicy(server, kioskSchoolCode = null)
    private val kiosk = NavigationPolicy(server, kioskSchoolCode = "DZC-FARABI-AL")

    @Test
    fun `starts at the web app or at the school's kiosk`() {
        assertEquals("http://192.168.1.50:8080/", normal.startUrl)
        assertEquals("http://192.168.1.50:8080/?kiosk=DZC-FARABI-AL", kiosk.startUrl)
    }

    @Test
    fun `normal mode stays on the school server`() {
        assertEquals(Decision.Allow, normal.decide("http://192.168.1.50:8080/"))
        assertEquals(Decision.Allow, normal.decide("http://192.168.1.50:8080/?kiosk=DZC-FARABI-AL"))
        assertEquals(Decision.Block, normal.decide("https://example.com/"))
        assertEquals(Decision.Block, normal.decide("tel:123"))
    }

    @Test
    fun `kiosk mode allows the kiosk page of its own school only`() {
        listOf(
            "http://192.168.1.50:8080/?kiosk=DZC-FARABI-AL",
            "http://192.168.1.50:8080/?kiosk=dzc-farabi-al",
            "http://192.168.1.50:8080/?kiosk=DZC-FARABI-AL&shelf=A1",
            "http://192.168.1.50:8080/?shelf=TARIH-1&kiosk=DZC%2DFARABI%2DAL",
            "http://192.168.1.50:8080/?kiosk=DZC-FARABI-AL#top",
        ).forEach { assertTrue(it, kiosk.isAllowedPage(it)) }

        listOf(
            // What "Giriş Ekranına Dön" leaves behind.
            "http://192.168.1.50:8080/",
            "http://192.168.1.50:8080",
            "http://192.168.1.50:8080/?kiosk=",
            "http://192.168.1.50:8080/?kiosk=DZC-BASKA-AL",
            "http://192.168.1.50:8080/?kiosk=DZC-BASKA-AL&kiosk=DZC-FARABI-AL",
            "http://192.168.1.50:8080/?kiosk=DZC-FARABI-AL&login=1",
            "http://192.168.1.50:8080/?x=1#?kiosk=DZC-FARABI-AL",
            "http://192.168.1.50:8080/ayarlar?kiosk=DZC-FARABI-AL",
            "http://192.168.1.50:8080/index.html?kiosk=DZC-FARABI-AL",
            "http://192.168.1.50:8080/?kiosk=%ZZ",
            "http://example.com/?kiosk=DZC-FARABI-AL",
            "about:blank",
            null,
        ).forEach { assertFalse("$it", kiosk.isAllowedPage(it)) }
    }

    @Test
    fun `follows the server's own move to HTTPS`() {
        assertEquals(
            Decision.MoveTo(ServerUrl("https", "192.168.1.50", 8443)),
            normal.decide("https://192.168.1.50:8443/"),
        )
        assertEquals(
            Decision.MoveTo(ServerUrl("https", "192.168.1.50", 8443)),
            kiosk.decide("https://192.168.1.50:8443/?kiosk=DZC-FARABI-AL"),
        )
        assertEquals(Decision.Block, kiosk.decide("https://192.168.1.50:8443/"))
        assertEquals(Decision.Block, normal.decide("https://192.168.1.99:8443/"))
    }

    @Test
    fun `loads files from the school server only, in both modes`() {
        for (policy in listOf(normal, kiosk)) {
            assertTrue(policy.isAllowedResource("http://192.168.1.50:8080/assets/index.js"))
            assertTrue(policy.isAllowedResource("http://192.168.1.50:8080/api/v1/kiosk/X/search?q=a"))
            assertTrue(policy.isAllowedResource("data:image/png;base64,AAAA"))
            assertTrue(policy.isAllowedResource("blob:http://192.168.1.50:8080/0b9c"))
            assertFalse(policy.isAllowedResource("https://fonts.googleapis.com/css"))
            assertFalse(policy.isAllowedResource("http://192.168.1.51:8080/assets/index.js"))
            assertFalse(policy.isAllowedResource("blob:https://example.com/0b9c"))
        }
    }
}
