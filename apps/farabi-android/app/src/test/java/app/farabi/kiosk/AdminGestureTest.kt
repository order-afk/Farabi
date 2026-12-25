package app.farabi.kiosk

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AdminGestureTest {
    private val gesture = AdminGesture(zoneSize = 100f)

    private fun taps(count: Int, x: Float = 50f, y: Float = 50f, from: Long = 0, gap: Long = 200): List<Boolean> =
        (0 until count).map { gesture.onTap(x, y, from + it * gap) }

    @Test
    fun `eight rapid taps in the corner open the admin screen`() {
        assertEquals(List(7) { false } + true, taps(8))
    }

    @Test
    fun `starts over after it fired`() {
        taps(8)
        assertFalse(taps(7, from = 1_600).any { it })
    }

    @Test
    fun `a tap elsewhere starts the count over`() {
        taps(7)
        assertFalse(gesture.onTap(101f, 50f, 1_400))
        assertFalse(taps(7, from = 1_600).any { it })
    }

    @Test
    fun `slow taps do not count`() {
        assertFalse(taps(20, gap = 700).any { it })
    }

    @Test
    fun `the corner is small`() {
        assertFalse(taps(8, x = 50f, y = 101f).any { it })
        assertTrue(taps(8, x = 100f, y = 100f, from = 60_000).last())
    }
}
