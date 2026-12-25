package app.farabi.security

import org.junit.Assert.assertEquals
import org.junit.Test

class PinRulesTest {
    @Test
    fun `accepts 6 to 12 digits`() {
        listOf("482915", "102030405060").forEach { assertEquals(it, PinRules.Problem.NONE, PinRules.check(it)) }
    }

    @Test
    fun `refuses short, long and non-digit PINs`() {
        listOf("", "48291", "4829150482915", "48291a", "48 915", "٤٨٢٩١٥")
            .forEach { assertEquals(it, PinRules.Problem.FORMAT, PinRules.check(it)) }
    }

    @Test
    fun `refuses the PINs that students try first`() {
        listOf("000000", "777777", "123456", "654321", "0123456789", "987654")
            .forEach { assertEquals(it, PinRules.Problem.TOO_SIMPLE, PinRules.check(it)) }
    }
}
