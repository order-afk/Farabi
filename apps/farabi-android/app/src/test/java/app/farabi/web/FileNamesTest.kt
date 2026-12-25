package app.farabi.web

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class FileNamesTest {
    @Test
    fun `keeps names with Turkish letters`() {
        assertEquals("ödünç-çizelgesi 2026.xlsx", FileNames.sanitize("ödünç-çizelgesi 2026.xlsx"))
    }

    @Test
    fun `a name cannot leave its folder`() {
        listOf("../../shared_prefs/farabi_config.xml", "..\\..\\a.pdf", "/data/a.pdf", "a\u0000/b.pdf", "..", ".gizli")
            .map(FileNames::sanitize)
            .forEach {
                assertTrue(it, it.none { c -> c == '/' || c == '\\' || c.isISOControl() })
                assertTrue(it, !it.startsWith("."))
            }
    }

    @Test
    fun `shortens long names but keeps the extension`() {
        val name = FileNames.sanitize("a".repeat(500) + ".pdf")
        assertTrue(name.length <= 100)
        assertTrue(name.endsWith(".pdf"))
    }

    @Test
    fun `gives unnamed files a name`() {
        listOf("", "   ", "...").forEach { assertEquals("farabi-dosya", FileNames.sanitize(it)) }
    }

    @Test
    fun `knows the types that Farabi exports`() {
        assertEquals("application/pdf", FileNames.mimeType("a.PDF"))
        assertEquals(
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            FileNames.mimeType("a.xlsx"),
        )
        assertEquals("application/json", FileNames.mimeType("yedek.json"))
        assertEquals("application/octet-stream", FileNames.mimeType("a.exe"))
        assertEquals("application/octet-stream", FileNames.mimeType("adsiz"))
    }
}
