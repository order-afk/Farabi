package app.farabi.security

object PinRules {
    enum class Problem { NONE, FORMAT, TOO_SIMPLE }

    private val FORMAT = Regex("^[0-9]{6,12}$")

    fun check(pin: String): Problem {
        if (!FORMAT.matches(pin)) return Problem.FORMAT
        val steps = pin.zipWithNext { a, b -> b - a }.distinct()
        return if (steps.size == 1 && steps.single() in -1..1) Problem.TOO_SIMPLE else Problem.NONE
    }
}
