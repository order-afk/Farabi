package app.farabi.setup

import android.app.Activity
import android.content.Intent
import android.os.Looper
import android.view.View
import android.widget.EditText
import android.widget.RadioGroup
import android.widget.TextView
import app.farabi.FakeServer
import app.farabi.FakeServer.Companion.PIN
import app.farabi.FakeServer.Companion.SCHOOL
import app.farabi.FakeServer.Companion.SECURE
import app.farabi.FakeServer.Companion.SERVER
import app.farabi.R
import app.farabi.config.AppConfig
import app.farabi.config.PinCheck
import app.farabi.net.ServerProbe
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

@RunWith(RobolectricTestRunner::class)
class SetupActivityTest {
    private val fake = FakeServer()
    private val activity by lazy { Robolectric.buildActivity(SetupActivity::class.java).setup().get() }

    private fun idle(seconds: Long = 0) = shadowOf(Looper.getMainLooper()).idleFor(seconds, TimeUnit.SECONDS)
    private fun type(id: Int, text: String) = activity.findViewById<EditText>(id).setText(text)
    private fun text(id: Int) = activity.findViewById<TextView>(id).text.toString()
    private fun isShown(id: Int) = activity.findViewById<View>(id).isShown
    private fun click(id: Int) {
        activity.findViewById<View>(id).performClick()
        idle()
    }

    private fun chooseKiosk() = activity.findViewById<RadioGroup>(R.id.mode).check(R.id.mode_kiosk)

    private fun fillKiosk(school: String = SCHOOL, pin: String = PIN, repeat: String = pin) {
        type(R.id.server, SERVER.origin)
        chooseKiosk()
        type(R.id.school, school)
        type(R.id.pin, pin)
        type(R.id.pin_repeat, repeat)
        click(R.id.save)
    }

    @Test
    fun `connects and saves`() {
        type(R.id.server, " 192.168.1.50:8080 ")
        click(R.id.save)
        assertEquals(AppConfig(SERVER, null, false), fake.store.load())
        assertEquals(Activity.RESULT_OK, shadowOf(activity).resultCode)
        assertTrue(activity.isFinishing)
    }

    @Test
    fun `saves the address that the server moved to`() {
        fake.answer = { ServerProbe.Result.Ready(SECURE) }
        type(R.id.server, SERVER.origin)
        click(R.id.save)
        assertEquals(SECURE, fake.store.load()?.serverUrl)
    }

    @Test
    fun `explains a wrong address without trying it`() {
        type(R.id.server, "http://okul.example.com")
        click(R.id.save)
        assertEquals(
            "http:// yalnızca okul ağındaki adresler için kullanılabilir. İnternetteki bir sunucu için https:// yazın.",
            text(R.id.message),
        )
        assertTrue(fake.checks.isEmpty())
        assertNull(fake.store.load())
    }

    @Test
    fun `warns that the camera needs HTTPS`() {
        type(R.id.server, "http://192.168.1.50:8080")
        assertTrue(isShown(R.id.http_hint))
        type(R.id.server, "https://192.168.1.50:8443")
        assertFalse(isShown(R.id.http_hint))
    }

    @Test
    fun `lets the administrator save while the server is off`() {
        fake.answer = { ServerProbe.Result.Unreachable }
        type(R.id.server, SERVER.origin)
        click(R.id.save)
        assertTrue(text(R.id.message).startsWith("Okul sunucusuna ulaşılamıyor"))
        assertNull(fake.store.load())
        click(R.id.save_untested)
        assertEquals(SERVER, fake.store.load()?.serverUrl)
        assertTrue(activity.isFinishing)
    }

    @Test
    fun `saves nothing after the administrator went back`() {
        val waiting = mutableListOf<Runnable>()
        fake.app.network = java.util.concurrent.Executor(waiting::add)
        type(R.id.server, SERVER.origin)
        click(R.id.save)
        activity.finish()
        waiting.single().run()
        idle()
        assertNull(fake.store.load())
    }

    @Test
    fun `sets up a kiosk with its PIN`() {
        fillKiosk(school = "dzc-farabi-al")
        assertEquals(AppConfig(SERVER, SCHOOL, true), fake.store.load())
        assertEquals(PinCheck.Correct, app.farabi.config.ConfigStore(activity).checkPin(PIN, 1))
        assertEquals(listOf(SERVER to SCHOOL), fake.checks)
    }

    @Test
    fun `sets up no kiosk without a school code and a good PIN`() {
        fun refused(message: String) {
            assertEquals(message, text(R.id.message))
            assertNull(fake.store.load())
            assertFalse(fake.store.hasPin)
        }
        fillKiosk(school = "?")
        refused("Okul kodu 2–64 karakter olmalı; yalnızca İngilizce harf, rakam ve tire içerebilir.")
        fillKiosk(pin = "")
        refused("PIN 6–12 rakam olmalıdır.")
        fillKiosk(pin = "123456")
        refused("Bu PIN çok kolay tahmin edilir. Aynı veya ardışık rakamlar kullanmayın.")
        fillKiosk(repeat = "482916")
        refused("PIN’ler birbirinden farklı.")
    }

    @Test
    fun `keeps the PIN when the kiosk's settings change`() {
        fake.configured(kiosk = true)
        assertEquals(SERVER.origin, text(R.id.server))
        assertEquals(SCHOOL, text(R.id.school))
        type(R.id.server, SECURE.origin)
        click(R.id.save)
        assertEquals(AppConfig(SECURE, SCHOOL, true), fake.store.load())
        assertEquals(PinCheck.Correct, fake.store.checkPin(PIN, 1))
    }

    @Test
    fun `fills in a scanned code`() {
        fun scan(code: String) {
            click(R.id.scan)
            val asked = shadowOf(activity).nextStartedActivityForResult.intent
            assertEquals(QrScanActivity::class.java.name, asked.component?.className)
            val result = Intent().putExtra(QrScanActivity.EXTRA_TEXT, code)
            shadowOf(activity).receiveResult(asked, Activity.RESULT_OK, result)
            idle()
        }
        scan("https://192.168.1.50:8443/?kiosk=DZC-FARABI-AL&shelf=A1")
        assertEquals("https://192.168.1.50:8443", text(R.id.server))
        assertEquals(SCHOOL, text(R.id.school))
        scan("9789750719387")
        assertEquals("Bu karekod bir FARABİ kurulum karekodu değil.", text(R.id.message))
        assertEquals("https://192.168.1.50:8443", text(R.id.server))
    }

    @Test
    fun `the settings of a kiosk do not stay open unattended`() {
        fake.configured(kiosk = true)
        assertFalse(activity.isFinishing)
        idle(SetupActivity.KIOSK_TIMEOUT_MS / 1_000 + 1)
        assertTrue(activity.isFinishing)
        assertEquals(Activity.RESULT_CANCELED, shadowOf(activity).resultCode)
    }
}
