package app.farabi.web

import android.app.Activity
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.webkit.WebSettings
import android.webkit.WebView
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.TextView
import app.farabi.FakeServer
import app.farabi.FakeServer.Companion.PIN
import app.farabi.FakeServer.Companion.SECURE
import app.farabi.FakeServer.Companion.SERVER
import app.farabi.R
import app.farabi.net.ServerProbe
import app.farabi.setup.SetupActivity
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowAlertDialog
import org.robolectric.shadows.ShadowDialog

@RunWith(RobolectricTestRunner::class)
class MainActivityTest {
    private val fake = FakeServer()
    private val kioskUrl = "http://192.168.1.50:8080/?kiosk=DZC-FARABI-AL"

    private fun open(): MainActivity = Robolectric.buildActivity(MainActivity::class.java).setup().get().also { idle() }

    private fun idle(seconds: Long = 0) = shadowOf(Looper.getMainLooper()).idleFor(seconds, TimeUnit.SECONDS)

    private val MainActivity.webView get() = findViewById<FrameLayout>(R.id.web_container).getChildAt(0) as? WebView
    private val MainActivity.loaded get() = webView?.let { shadowOf(it).lastLoadedUrl }
    private fun MainActivity.isShown(id: Int) = findViewById<View>(id).isShown
    private fun MainActivity.text(id: Int) = findViewById<TextView>(id).text.toString()
    private val MainActivity.keepsScreenOn
        get() = window.attributes.flags and WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON != 0

    private fun MainActivity.finishLoading() {
        val view = webView!!
        val client = shadowOf(view).webViewClient
        client.onPageStarted(view, loaded, null)
        client.onPageFinished(view, loaded)
        idle()
    }

    private fun MainActivity.tapCorner(times: Int = 8) = repeat(times) {
        val now = SystemClock.uptimeMillis()
        listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP).forEach { action ->
            dispatchTouchEvent(MotionEvent.obtain(now, now, action, 10f, 10f, 0))
        }
        idle()
    }

    private fun openedActivity(activity: Activity) = shadowOf(activity).nextStartedActivity?.component?.className

    @Test
    fun `starts with the setup`() {
        val activity = open()
        assertEquals(SetupActivity::class.java.name, openedActivity(activity))
        assertNull(activity.webView)
    }

    @Test
    fun `opens the school server and shows it once it has loaded`() {
        fake.configured()
        val activity = open()
        assertEquals("http://192.168.1.50:8080/", activity.loaded)
        assertTrue(activity.isShown(R.id.status))
        activity.finishLoading()
        assertFalse(activity.isShown(R.id.status))
        assertTrue(activity.isShown(R.id.web_container))
        assertFalse(activity.keepsScreenOn)
    }

    @Test
    fun `gives the page no access to files on the tablet`() {
        fake.configured()
        val settings = open().webView!!.settings
        assertFalse(settings.allowFileAccess)
        assertFalse(settings.allowContentAccess)
        assertEquals(WebSettings.MIXED_CONTENT_NEVER_ALLOW, settings.mixedContentMode)
        assertTrue(settings.javaScriptEnabled && settings.domStorageEnabled)
    }

    @Test
    fun `explains an unreachable server and tries again on request`() {
        fake.configured().answer = { ServerProbe.Result.Unreachable }
        val activity = open()
        assertEquals("Okul sunucusuna ulaşılamıyor", activity.text(R.id.status_title))
        assertTrue(activity.isShown(R.id.status_retry) && activity.isShown(R.id.status_settings))
        assertNull(activity.loaded)

        fake.answer = { ServerProbe.Result.Ready(it) }
        activity.findViewById<View>(R.id.status_retry).performClick()
        idle()
        assertEquals("http://192.168.1.50:8080/", activity.loaded)
    }

    @Test
    fun `an error page of the browser never shows`() {
        fake.configured()
        val activity = open()
        val view = activity.webView!!
        val client = shadowOf(view).webViewClient as FarabiWebViewClient
        client.onPageStarted(view, activity.loaded, null)
        client.onMainFrameFailure(PageFailure.UNTRUSTED_CERTIFICATE)
        // The browser's own error page starts and finishes like any other.
        client.onPageStarted(view, activity.loaded, null)
        client.onPageFinished(view, activity.loaded)
        idle()
        assertEquals("Güvenli bağlantı kurulamadı", activity.text(R.id.status_title))
        assertFalse(activity.isShown(R.id.web_container))
    }

    @Test
    fun `gives up on a page that never finishes loading`() {
        fake.configured()
        val activity = open()
        idle(60)
        assertEquals("Okul sunucusuna ulaşılamıyor", activity.text(R.id.status_title))
    }

    @Test
    fun `continues at the HTTPS address and remembers it`() {
        fake.configured().answer = { ServerProbe.Result.Ready(SECURE) }
        val activity = open()
        assertEquals("https://192.168.1.50:8443/", activity.loaded)
        assertEquals(SECURE, fake.store.load()?.serverUrl)
    }

    @Test
    fun `the kiosk opens the shelf finder and stays awake`() {
        fake.configured(kiosk = true)
        val activity = open()
        assertEquals(kioskUrl, activity.loaded)
        assertTrue(activity.keepsScreenOn)
        activity.finishLoading()
        activity.onBackPressedDispatcher.onBackPressed()
        activity.onBackPressedDispatcher.onBackPressed()
        assertFalse(activity.isFinishing)
    }

    @Test
    fun `takes files from the page in normal mode only`() {
        fake.configured()
        assertNotNull(shadowOf(open().webView).downloadListener)
        fake.configured(kiosk = true)
        assertNull(shadowOf(open().webView).downloadListener)
    }

    @Test
    fun `outside of the kiosk the second back press leaves`() {
        fake.configured()
        val activity = open()
        activity.onBackPressedDispatcher.onBackPressed()
        assertFalse(activity.isFinishing)
        activity.onBackPressedDispatcher.onBackPressed()
        assertTrue(activity.isFinishing)
    }

    @Test
    fun `the kiosk reconnects by itself and offers no settings`() {
        fake.configured(kiosk = true).answer = { ServerProbe.Result.Unreachable }
        val activity = open()
        assertEquals("Okul sunucusuna ulaşılamıyor", activity.text(R.id.status_title))
        assertFalse(activity.isShown(R.id.status_settings))
        assertEquals(1, fake.checks.size)

        fake.answer = { ServerProbe.Result.Ready(it) }
        idle(30)
        assertEquals(kioskUrl, activity.loaded)
    }

    @Test
    fun `the kiosk comes back when the page turns into the login form`() {
        fake.configured(kiosk = true)
        val activity = open()
        activity.finishLoading()
        assertEquals(1, fake.checks.size)
        val view = activity.webView!!
        shadowOf(view).webViewClient.doUpdateVisitedHistory(view, "http://192.168.1.50:8080/", false)
        assertTrue("Nobody may use the login form meanwhile.", activity.isShown(R.id.status))
        idle()
        assertEquals(2, fake.checks.size)
        assertEquals(kioskUrl, activity.loaded)
    }

    @Test
    fun `eight taps in the corner of the kiosk ask for the PIN`() {
        fake.configured(kiosk = true)
        val activity = open()
        activity.tapCorner(7)
        assertNull(ShadowDialog.getLatestDialog())
        activity.tapCorner(1)
        val dialog = ShadowAlertDialog.getLatestAlertDialog()
        assertEquals("Yönetici PIN’i", shadowOf(dialog).title)
        assertNull(openedActivity(activity))
    }

    private fun enterPin(pin: String) {
        val dialog = ShadowAlertDialog.getLatestAlertDialog()
        findEditText(dialog.window!!.decorView)!!.setText(pin)
        dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).performClick()
        idle()
    }

    private fun findEditText(view: View): EditText? = when (view) {
        is EditText -> view
        is android.view.ViewGroup -> (0 until view.childCount).firstNotNullOfOrNull { findEditText(view.getChildAt(it)) }
        else -> null
    }

    @Test
    fun `only the right PIN ends the kiosk`() {
        fake.configured(kiosk = true)
        val activity = open()
        activity.tapCorner()
        enterPin("111222")
        assertEquals("Yönetici PIN’i", shadowOf(ShadowAlertDialog.getLatestAlertDialog()).title)
        assertTrue(fake.store.load()!!.kioskModeEnabled)

        enterPin(PIN)
        val panel = ShadowAlertDialog.getLatestAlertDialog()
        assertEquals("Kiosk yönetimi", shadowOf(panel).title)
        shadowOf(panel).clickOnItem(shadowOf(panel).items.indexOf("Kiosktan çık"))
        idle()
        assertFalse(fake.store.load()!!.kioskModeEnabled)
        assertEquals("http://192.168.1.50:8080/", activity.loaded)
        assertFalse(activity.keepsScreenOn)
    }

    @Test
    fun `an open administrator's panel closes by itself`() {
        fake.configured(kiosk = true)
        val activity = open()
        activity.tapCorner()
        enterPin(PIN)
        val panel = ShadowAlertDialog.getLatestAlertDialog()
        assertTrue(panel.isShowing)
        idle(61)
        assertFalse(panel.isShowing)
    }

    @Test
    fun `outside of the kiosk the corner opens the settings`() {
        fake.configured()
        val activity = open()
        activity.tapCorner()
        assertEquals(SetupActivity::class.java.name, openedActivity(activity))
    }

    @Test
    fun `starts a new page after the old one was stopped for lack of memory`() {
        fake.configured()
        val activity = open()
        val first = activity.webView!!
        shadowOf(first).webViewClient.onRenderProcessGone(first, null)
        idle()
        assertNotNull(activity.webView)
        assertNotSame(first, activity.webView)
        assertTrue(shadowOf(first).wasDestroyCalled())

        // Again at once: trying forever would only keep the tablet busy.
        val second = activity.webView!!
        shadowOf(second).webViewClient.onRenderProcessGone(second, null)
        idle()
        assertEquals("Sayfa beklenmedik şekilde kapandı", activity.text(R.id.status_title))
    }

    @Test
    fun `releases the page with the screen`() {
        fake.configured()
        val controller = Robolectric.buildActivity(MainActivity::class.java).setup()
        val view = controller.get().webView!!
        controller.pause()
        assertTrue(shadowOf(view).wasOnPauseCalled())
        controller.stop().destroy()
        assertTrue(shadowOf(view).wasDestroyCalled())
    }
}
