package app.farabi.net

import java.util.Locale
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SchoolCodeTest {
    private val systemLocale = Locale.getDefault()

    @After
    fun restoreLocale() = Locale.setDefault(systemLocale)

    @Test
    fun `normalizes like the server`() {
        assertEquals("DZC-FARABI-AL", SchoolCode.normalize("  dzc-farabi-al "))
        assertEquals("A1", SchoolCode.normalize("a1"))
    }

    @Test
    fun `reads the i of a Turkish keyboard as the plain letter`() {
        Locale.setDefault(Locale.forLanguageTag("tr-TR"))
        assertEquals("DZC-FARABI-AL", SchoolCode.normalize("dzc-farabi-al"))
        assertEquals("DZC-FARABI-AL", SchoolCode.normalize("DZC-FARABİ-AL"))
        assertEquals("DZC-FARABI-AL", SchoolCode.normalize("dzc-farabı-al"))
    }

    @Test
    fun `refuses codes that the server cannot hold`() {
        listOf("", "A", "-AB", "AB CD", "AB/CD", "AB&x=1", "OKUL_1", "ÖRNEK", "A".repeat(65))
            .forEach { assertNull(it, SchoolCode.normalize(it)) }
    }
}
