package app.farabi.setup

import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import java.nio.ByteBuffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class QrDecoderTest {
    private val decoder = QrDecoder()

    /** A camera's brightness plane: rows are padded, and the last row stops at the last pixel. */
    private fun frame(text: String, format: BarcodeFormat, width: Int, height: Int, rowStride: Int): ByteBuffer {
        val matrix = if (format == BarcodeFormat.QR_CODE) {
            QRCodeWriter().encode(text, format, width, height)
        } else {
            com.google.zxing.oned.Code128Writer().encode(text, format, width, height)
        }
        val bytes = ByteArray(rowStride * (height - 1) + width) { 90 }
        for (y in 0 until height) {
            for (x in 0 until width) bytes[y * rowStride + x] = if (matrix[x, y]) 20 else 220.toByte()
        }
        return ByteBuffer.wrap(bytes)
    }

    @Test
    fun `reads a QR code from a padded camera frame`() {
        val url = "http://192.168.1.50:8080/?kiosk=DZC-FARABI-AL&shelf=A1"
        val plane = frame(url, BarcodeFormat.QR_CODE, width = 640, height = 480, rowStride = 704)
        assertEquals(url, decoder.decode(plane, rowStride = 704, width = 640, height = 480))
    }

    @Test
    fun `reads one frame after another`() {
        repeat(2) {
            val plane = frame("https://10.0.0.$it", BarcodeFormat.QR_CODE, 320, 240, 320)
            assertEquals("https://10.0.0.$it", decoder.decode(plane, 320, 320, 240))
        }
    }

    @Test
    fun `finds nothing in an empty frame`() {
        assertNull(decoder.decode(ByteBuffer.wrap(ByteArray(320 * 240)), 320, 320, 240))
    }

    @Test
    fun `ignores the barcodes on books`() {
        val plane = frame("FRB-2026-000142", BarcodeFormat.CODE_128, 640, 480, 640)
        assertNull(decoder.decode(plane, 640, 640, 480))
    }
}
