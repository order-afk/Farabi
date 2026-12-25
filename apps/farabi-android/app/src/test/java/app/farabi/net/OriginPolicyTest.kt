package app.farabi.net

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OriginPolicyTest {
    private val server = ServerUrl("https", "192.168.1.50", 8443)

    @Test
    fun `accepts every address of the school server`() {
        listOf(
            "https://192.168.1.50:8443",
            "https://192.168.1.50:8443/",
            "https://192.168.1.50:8443/assets/index.js",
            "https://192.168.1.50:8443/?kiosk=X#y",
            "HTTPS://192.168.1.50:8443/",
        ).forEach { assertTrue(it, OriginPolicy.isSameOrigin(server, it)) }
        assertTrue(OriginPolicy.isSameOrigin(ServerUrl("https", "farabi.lan", 443), "https://farabi.lan:443/"))
    }

    @Test
    fun `refuses another scheme, host or port`() {
        listOf(
            null,
            "",
            "about:blank",
            "http://192.168.1.50:8443/",
            "https://192.168.1.50/",
            "https://192.168.1.50:8080/",
            "https://192.168.1.51:8443/",
            "https://192.168.1.50:8443.example.com/",
            "https://192.168.1.50.example.com:8443/",
            "https://192.168.1.50:8443@example.com/",
            "https://example.com/https://192.168.1.50:8443/",
            "https://example.com\\@192.168.1.50:8443/",
            "blob:https://192.168.1.50:8443/0b9c",
            "javascript:alert(1)//https://192.168.1.50:8443/",
            "file:///data/data/app.farabi/shared_prefs/farabi_config.xml",
            "intent://192.168.1.50:8443/#Intent;scheme=https;end",
        ).forEach { assertFalse("$it", OriginPolicy.isSameOrigin(server, it)) }
    }
}
