package app.farabi.security

import org.junit.Assert.assertEquals
import org.junit.Test

class PinThrottleTest {
    private val now = 1_800_000_000_000L

    private fun after(failures: Int) = (1..failures).fold(PinThrottle()) { state, _ -> state.afterFailure(now) }

    @Test
    fun `four mistakes cost nothing`() {
        assertEquals(0L, after(4).remainingMs(now))
    }

    @Test
    fun `from the fifth mistake on, the wait doubles up to 15 minutes`() {
        assertEquals(30_000L, after(5).remainingMs(now))
        assertEquals(60_000L, after(6).remainingMs(now))
        assertEquals(120_000L, after(7).remainingMs(now))
        assertEquals(900_000L, after(12).remainingMs(now))
        assertEquals(900_000L, after(500).remainingMs(now))
    }

    @Test
    fun `the wait runs out`() {
        assertEquals(1L, after(5).remainingMs(now + 29_999))
        assertEquals(0L, after(5).remainingMs(now + 30_000))
    }

    @Test
    fun `turning the clock back does not shorten or prolong the wait`() {
        assertEquals(30_000L, after(5).remainingMs(now - 86_400_000))
    }
}
