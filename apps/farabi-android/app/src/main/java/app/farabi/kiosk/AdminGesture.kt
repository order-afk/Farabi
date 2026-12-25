package app.farabi.kiosk

/** Eight rapid taps in the top left corner, the hidden way to the administrator's screen. */
class AdminGesture(private val zoneSize: Float) {
    private var count = 0
    private var lastTapAt = 0L

    /** [x] and [y] are measured from the corner of the visible content. Returns true on the last tap. */
    fun onTap(x: Float, y: Float, timeMs: Long): Boolean {
        if (x > zoneSize || y > zoneSize) {
            count = 0
            return false
        }
        count = if (count > 0 && timeMs - lastTapAt <= MAX_GAP_MS) count + 1 else 1
        lastTapAt = timeMs
        if (count < TAPS) return false
        count = 0
        return true
    }

    private companion object {
        const val TAPS = 8
        const val MAX_GAP_MS = 600L
    }
}
