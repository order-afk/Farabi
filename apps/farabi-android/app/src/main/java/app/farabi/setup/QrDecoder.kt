package app.farabi.setup

import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.NotFoundException
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import java.nio.ByteBuffer

/** Finds a QR code in the brightness (Y) plane of a camera frame, on the device and offline. */
class QrDecoder {
    private val reader = MultiFormatReader().apply {
        setHints(mapOf(DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE)))
    }
    private var buffer = ByteArray(0)

    fun decode(plane: ByteBuffer, rowStride: Int, width: Int, height: Int): String? {
        // The last row may stop at its last pixel, before the padding.
        val size = rowStride * height
        if (buffer.size != size) buffer = ByteArray(size)
        plane.rewind()
        plane.get(buffer, 0, minOf(plane.remaining(), size))
        val source = PlanarYUVLuminanceSource(buffer, rowStride, height, 0, 0, width, height, false)
        return try {
            reader.decodeWithState(BinaryBitmap(HybridBinarizer(source))).text
        } catch (_: NotFoundException) {
            null
        } finally {
            reader.reset()
        }
    }
}
