package app.farabi.security

/** The wait after wrong PINs. It is stored, so restarting the tablet does not end it. */
data class PinThrottle(val failures: Int = 0, val lastFailureAt: Long = 0) {
    fun afterFailure(now: Long) = PinThrottle(minOf(failures + 1, 1_000), now)

    fun remainingMs(now: Long): Long {
        if (failures < FREE_FAILURES) return 0
        val wait = minOf(FIRST_WAIT_MS shl minOf(failures - FREE_FAILURES, 10), MAX_WAIT_MS)
        // A clock that was turned back counts as no time passed.
        val passed = maxOf(now - lastFailureAt, 0)
        return maxOf(wait - passed, 0)
    }

    private companion object {
        const val FREE_FAILURES = 5
        const val FIRST_WAIT_MS = 30_000L
        const val MAX_WAIT_MS = 15 * 60_000L
    }
}
