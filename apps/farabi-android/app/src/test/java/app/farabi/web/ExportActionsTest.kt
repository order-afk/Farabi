package app.farabi.web

import java.io.File
import java.util.concurrent.Executor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.shadows.ShadowAlertDialog
import org.robolectric.Shadows.shadowOf
import android.content.Intent
import androidx.activity.ComponentActivity

@RunWith(RobolectricTestRunner::class)
class ExportActionsTest {
    private val controller = Robolectric.buildActivity(ComponentActivity::class.java).create()
    private val activity = controller.get()
    private val exports = ExportActions(activity, Executor(Runnable::run))

    init {
        controller.start().resume().visible()
    }

    private fun offer(name: String): List<String> {
        val file = File(activity.cacheDir, "exports/1/$name").apply {
            parentFile!!.mkdirs()
            writeText("içerik")
        }
        exports.offer(file)
        return shadowOf(ShadowAlertDialog.getLatestAlertDialog()).items.map(CharSequence::toString)
    }

    private fun choose(action: String) = shadowOf(ShadowAlertDialog.getLatestAlertDialog()).run {
        clickOnItem(items.indexOf(action))
    }

    @Test
    fun `offers printing for PDF files only`() {
        assertEquals(listOf("Kaydet", "Yazdır", "Aç", "Paylaş"), offer("etiket.pdf"))
        assertEquals(listOf("Kaydet", "Aç", "Paylaş"), offer("katalog.xlsx"))
    }

    @Test
    fun `saves where the person chooses`() {
        offer("katalog.xlsx")
        choose("Kaydet")
        val asked = shadowOf(activity).nextStartedActivity
        assertEquals(Intent.ACTION_CREATE_DOCUMENT, asked.action)
        assertEquals("katalog.xlsx", asked.getStringExtra(Intent.EXTRA_TITLE))
        assertEquals("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", asked.type)
    }

    @Test
    fun `opens a file by a temporary address, not by its path`() {
        offer("etiket.pdf")
        choose("Aç")
        val asked = shadowOf(activity).nextStartedActivity
        assertEquals("content://app.farabi.exports/exports/1/etiket.pdf", asked.data.toString())
        assertTrue(asked.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION != 0)
        assertEquals(0, asked.flags and Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
    }
}
