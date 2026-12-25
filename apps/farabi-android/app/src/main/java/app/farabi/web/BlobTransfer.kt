package app.farabi.web

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.OutputStream
import java.util.UUID

/**
 * Receives one file from the page in chunks and writes it to [folder]. The page only announces a size;
 * this class enforces it, so a page can neither fill the memory nor the storage of a small tablet.
 */
class BlobTransfer(private val folder: File, private val maxBytes: Long = MAX_BYTES) {
    enum class Start { ACCEPTED, TOO_LARGE, INVALID }

    private class Active(val file: File, val output: OutputStream, val size: Long, var written: Long = 0)

    private var active: Active? = null

    @Throws(IOException::class)
    fun start(name: String, size: Long): Start {
        abort()
        if (size <= 0) return Start.INVALID
        if (size > maxBytes) return Start.TOO_LARGE
        val target = File(folder, UUID.randomUUID().toString())
        if (!target.mkdirs()) throw IOException("The export folder cannot be created.")
        val file = File(target, FileNames.sanitize(name))
        active = Active(file, FileOutputStream(file), size)
        return Start.ACCEPTED
    }

    @Throws(IOException::class)
    fun append(chunk: ByteArray): Boolean {
        val current = active ?: return false
        if (current.written + chunk.size > current.size) {
            abort()
            return false
        }
        current.output.write(chunk)
        current.written += chunk.size
        return true
    }

    /** The complete file, or null when data is missing. */
    @Throws(IOException::class)
    fun finish(): File? {
        val current = active ?: return null
        if (current.written != current.size) {
            abort()
            return null
        }
        current.output.close()
        active = null
        return current.file
    }

    fun abort() {
        val current = active ?: return
        active = null
        try {
            current.output.close()
        } catch (_: IOException) {
            // The file is deleted anyway.
        }
        current.file.parentFile?.deleteRecursively()
    }

    companion object {
        const val MAX_BYTES = 25L * 1024 * 1024

        /** Exports can hold student names, so copies do not stay behind. */
        fun purge(folder: File) {
            folder.listFiles()?.forEach(File::deleteRecursively)
        }
    }
}
