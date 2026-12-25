package app.farabi.web

import android.webkit.PermissionRequest
import app.farabi.net.NavigationPolicy
import app.farabi.net.ServerUrl
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class WebFeaturesTest {
    private val server = ServerUrl("https", "192.168.1.50", 8443)
    private val normal = NavigationPolicy(server, null)
    private val kiosk = NavigationPolicy(server, "DZC-FARABI-AL")
    private val video = PermissionRequest.RESOURCE_VIDEO_CAPTURE
    private val audio = PermissionRequest.RESOURCE_AUDIO_CAPTURE

    @Test
    fun `the kiosk has no downloads, no uploads and no camera`() {
        assertEquals(WebFeatures(downloads = false, uploads = false, camera = false), WebFeatures.of(kiosk))
        assertEquals(WebFeatures(downloads = true, uploads = true, camera = true), WebFeatures.of(normal))
    }

    private fun granted(policy: NavigationPolicy, origin: String, vararg resources: String) =
        CameraPolicy.grantable(policy, origin, arrayOf(*resources))

    @Test
    fun `gives the school server the camera and nothing else`() {
        assertArrayEquals(arrayOf(video), granted(normal, "https://192.168.1.50:8443/", video))
        assertArrayEquals(arrayOf(video), granted(normal, "https://192.168.1.50:8443", audio, video))
        assertArrayEquals(emptyArray(), granted(normal, "https://192.168.1.50:8443/", audio))
        assertArrayEquals(
            emptyArray(),
            granted(normal, "https://192.168.1.50:8443/", PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID),
        )
    }

    @Test
    fun `gives no other origin the camera`() {
        listOf(
            "https://example.com/",
            "http://192.168.1.50:8443/",
            "https://192.168.1.50/",
            "https://192.168.1.50:8443.example.com/",
            "null",
            "",
        ).forEach { assertArrayEquals(it, emptyArray(), granted(normal, it, video)) }
    }

    @Test
    fun `gives the kiosk no camera, not even for its own server`() {
        assertArrayEquals(emptyArray(), granted(kiosk, "https://192.168.1.50:8443/", video))
    }
}
