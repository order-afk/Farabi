package app.farabi.web

import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentInfo
import android.print.PrintManager
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContract
import androidx.core.content.FileProvider
import app.farabi.R
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.concurrent.Executor

/** Lets the person decide what happens to a downloaded file. Nothing is saved or shared without a choice. */
class ExportActions(private val activity: ComponentActivity, private val disk: Executor) {
    private var toSave: File? = null

    private val save = activity.registerForActivityResult(CreateDocument()) { target ->
        val source = toSave
        toSave = null
        if (target != null && source != null) {
            disk.execute {
                val saved = try {
                    activity.contentResolver.openOutputStream(target)?.use { output ->
                        source.inputStream().use { it.copyTo(output) }
                    } != null
                } catch (_: IOException) {
                    false
                }
                activity.runOnUiThread { toast(if (saved) R.string.file_saved else R.string.file_failed) }
            }
        }
    }

    fun offer(file: File) {
        val mimeType = FileNames.mimeType(file.name)
        val actions = buildList<Pair<Int, () -> Unit>> {
            add(R.string.file_save to {
                toSave = file
                start { save.launch(file.name) }
            })
            if (mimeType == PDF) add(R.string.file_print to { print(file) })
            add(R.string.file_open to {
                start { activity.startActivity(viewIntent(file, mimeType)) }
            })
            add(R.string.file_share to {
                start { activity.startActivity(Intent.createChooser(shareIntent(file, mimeType), file.name)) }
            })
        }
        AlertDialog.Builder(activity)
            .setTitle(file.name)
            .setItems(actions.map { activity.getString(it.first) }.toTypedArray()) { _, index -> actions[index].second() }
            .setNegativeButton(R.string.cancel, null)
            .show()
    }

    private fun start(action: () -> Unit) = try {
        action()
    } catch (_: ActivityNotFoundException) {
        toast(R.string.no_app_for_file)
    }

    private fun print(file: File) {
        val printer = activity.getSystemService(Context.PRINT_SERVICE) as? PrintManager
        if (printer == null) {
            toast(R.string.print_unavailable)
            return
        }
        val a4 = PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build()
        printer.print(file.name, PdfPrintAdapter(file, disk), a4)
    }

    private fun uriOf(file: File) = FileProvider.getUriForFile(activity, "${activity.packageName}.exports", file)

    private fun viewIntent(file: File, mimeType: String) = Intent(Intent.ACTION_VIEW)
        .setDataAndType(uriOf(file), mimeType)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)

    private fun shareIntent(file: File, mimeType: String) = Intent(Intent.ACTION_SEND)
        .setType(mimeType)
        .putExtra(Intent.EXTRA_STREAM, uriOf(file))
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)

    private fun toast(message: Int) = Toast.makeText(activity, message, Toast.LENGTH_LONG).show()

    /** The system's "save as" screen, which needs no storage permission. */
    private class CreateDocument : ActivityResultContract<String, android.net.Uri?>() {
        override fun createIntent(context: Context, input: String): Intent = Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(FileNames.mimeType(input))
            .putExtra(Intent.EXTRA_TITLE, input)

        override fun parseResult(resultCode: Int, intent: Intent?) = intent?.data
    }

    private companion object {
        const val PDF = "application/pdf"
    }
}

/** Hands a finished PDF to Android's print service unchanged. */
class PdfPrintAdapter(private val file: File, private val disk: Executor) : PrintDocumentAdapter() {
    override fun onLayout(
        oldAttributes: PrintAttributes?,
        newAttributes: PrintAttributes?,
        cancellationSignal: CancellationSignal?,
        callback: LayoutResultCallback,
        extras: Bundle?,
    ) {
        if (cancellationSignal?.isCanceled == true) {
            callback.onLayoutCancelled()
            return
        }
        val info = PrintDocumentInfo.Builder(file.name).setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT).build()
        callback.onLayoutFinished(info, oldAttributes != newAttributes)
    }

    override fun onWrite(
        pages: Array<out PageRange>?,
        destination: ParcelFileDescriptor,
        cancellationSignal: CancellationSignal?,
        callback: WriteResultCallback,
    ) = disk.execute {
        try {
            FileOutputStream(destination.fileDescriptor).use { output -> file.inputStream().use { it.copyTo(output) } }
            callback.onWriteFinished(arrayOf(PageRange.ALL_PAGES))
        } catch (error: IOException) {
            callback.onWriteFailed(error.message)
        }
    }
}
