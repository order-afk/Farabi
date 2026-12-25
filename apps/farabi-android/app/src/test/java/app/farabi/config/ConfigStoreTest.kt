package app.farabi.config

import android.content.Context
import app.farabi.net.ServerUrl
import app.farabi.security.PinHasher
import app.farabi.security.PinThrottle
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
class ConfigStoreTest {
    private val context: Context = RuntimeEnvironment.getApplication()
    private val store = ConfigStore(context, PinHasher(iterations = 10))
    private val server = ServerUrl("http", "192.168.1.50", 8080)

    private fun preferences() = context.getSharedPreferences(ConfigStore.FILE, Context.MODE_PRIVATE)

    @Test
    fun `is empty before the first setup`() = assertNull(store.load())

    @Test
    fun `keeps the settings of both modes`() {
        store.save(AppConfig(server, schoolCode = null, kioskModeEnabled = false))
        assertEquals(AppConfig(server, null, false), ConfigStore(context).load())

        store.setPin("482915")
        store.save(AppConfig(server, "DZC-FARABI-AL", kioskModeEnabled = true))
        assertEquals(AppConfig(server, "DZC-FARABI-AL", true), ConfigStore(context).load())
    }

    @Test
    fun `never stores the PIN itself`() {
        store.setPin("482915")
        assertTrue(store.hasPin)
        assertFalse(preferences().all.toString().contains("482915"))
    }

    @Test
    fun `counts wrong PINs, also across a restart, until the right one`() {
        val now = 1_800_000_000_000L
        store.setPin("482915")
        repeat(5) { assertEquals(PinCheck.Wrong, store.checkPin("111222", now)) }
        assertEquals(PinCheck.Locked(30_000), ConfigStore(context, PinHasher(10)).checkPin("482915", now))
        assertEquals("A locked attempt is not counted.", 5, store.throttle.failures)
        assertEquals(PinCheck.Correct, store.checkPin("482915", now + 30_000))
        assertEquals(PinThrottle(), store.throttle)
    }

    @Test
    fun `without a stored PIN no PIN is right`() {
        assertEquals(PinCheck.Wrong, store.checkPin("", 1))
        assertEquals(PinCheck.Wrong, store.checkPin("482915", 1))
    }

    @Test
    fun `damaged settings lead to setup, not to an open kiosk`() {
        store.save(AppConfig(server, "DZC-FARABI-AL", kioskModeEnabled = true))
        assertNull("A kiosk without a PIN could never be left.", store.load())

        store.setPin("482915")
        assertEquals("DZC-FARABI-AL", store.load()?.schoolCode)

        preferences().edit().putString("server_url", "http://example.com").commit()
        assertNull(store.load())
    }

    @Test
    fun `a kiosk needs a school`() {
        store.setPin("482915")
        store.save(AppConfig(server, schoolCode = null, kioskModeEnabled = true))
        assertNull(store.load())
    }
}
