package app.farabi.web

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WebViewVersionTest {
    private fun agent(chrome: String) =
        "Mozilla/5.0 (Linux; Android 10; AGS3-W09; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 $chrome Safari/537.36"

    @Test
    fun `reads the engine version from the user agent, as vendors number their packages differently`() {
        assertEquals(114, WebViewVersion.chromiumMajor(agent("Chrome/114.0.5735.196")))
        assertNull(WebViewVersion.chromiumMajor(agent("")))
        assertNull(WebViewVersion.chromiumMajor(null))
    }

    @Test
    fun `Farabi's web interface needs Chromium 111`() {
        assertTrue(WebViewVersion.isOutdated(agent("Chrome/110.0.0.0")))
        assertFalse(WebViewVersion.isOutdated(agent("Chrome/111.0.0.0")))
        assertFalse("An unknown version must not lock anybody out.", WebViewVersion.isOutdated(agent("")))
    }
}
