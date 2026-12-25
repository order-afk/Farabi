package app.farabi.setup

import android.os.Looper
import app.farabi.R
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class QrScanActivityTest {
    private val activity = Robolectric.buildActivity(QrScanActivity::class.java).setup().get()

    @Test
    fun `asks for the camera first`() {
        val asked = shadowOf(activity).lastRequestedPermission
        assertEquals(listOf(android.Manifest.permission.CAMERA), asked.requestedPermissions.toList())
    }

    @Test
    fun `does not stay open unattended, because the kiosk is unlocked meanwhile`() {
        assertFalse(activity.isFinishing)
        shadowOf(Looper.getMainLooper()).idleFor(121, TimeUnit.SECONDS)
        assertTrue(activity.isFinishing)
    }

    @Test
    fun `can be cancelled`() {
        activity.findViewById<android.view.View>(R.id.cancel).performClick()
        assertTrue(activity.isFinishing)
    }
}
