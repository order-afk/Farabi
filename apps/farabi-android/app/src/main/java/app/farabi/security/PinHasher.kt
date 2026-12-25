package app.farabi.security

import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/** PBKDF2 (RFC 8018) over HMAC-SHA-256. Android offers this algorithm itself only from version 8 on. */
internal object Pbkdf2 {
    fun hmacSha256(password: ByteArray, salt: ByteArray, iterations: Int, keyLength: Int): ByteArray {
        val mac = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(password, algorithm)) }
        val key = ByteArray(keyLength)
        var written = 0
        var block = 1
        while (written < keyLength) {
            mac.update(salt)
            var u = mac.doFinal(byteArrayOf((block shr 24).toByte(), (block shr 16).toByte(), (block shr 8).toByte(), block.toByte()))
            val t = u.copyOf()
            repeat(iterations - 1) {
                u = mac.doFinal(u)
                for (i in t.indices) t[i] = (t[i].toInt() xor u[i].toInt()).toByte()
            }
            val count = minOf(t.size, keyLength - written)
            t.copyInto(key, written, 0, count)
            written += count
            block++
        }
        return key
    }
}

/** Turns the kiosk PIN into a salted hash for storage. Slow on purpose; not for the main thread. */
class PinHasher(private val iterations: Int = DEFAULT_ITERATIONS) {
    fun hash(pin: String): String {
        val salt = ByteArray(SALT_BYTES).also(SecureRandom()::nextBytes)
        return listOf(ALGORITHM, iterations, salt.toHex(), derive(pin, salt, iterations).toHex()).joinToString("$")
    }

    fun verify(pin: String, stored: String): Boolean {
        val (rounds, salt, expected) = STORED.matchEntire(stored)?.destructured ?: return false
        val storedIterations = rounds.toIntOrNull()?.takeIf { it in 1..MAX_ITERATIONS } ?: return false
        if (pin.isEmpty()) return false
        return MessageDigest.isEqual(derive(pin, salt.hexToBytes(), storedIterations), expected.hexToBytes())
    }

    private fun derive(pin: String, salt: ByteArray, iterations: Int) =
        Pbkdf2.hmacSha256(pin.toByteArray(Charsets.UTF_8), salt, iterations, KEY_BYTES)

    private fun ByteArray.toHex() = joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }

    private fun String.hexToBytes() = chunked(2).map { it.toInt(16).toByte() }.toByteArray()

    companion object {
        /** About half a second on a slow tablet. The lockout in [PinThrottle] is what stops guessing. */
        const val DEFAULT_ITERATIONS = 120_000
        private const val MAX_ITERATIONS = 2_000_000
        private const val ALGORITHM = "pbkdf2-sha256"
        private const val SALT_BYTES = 16
        private const val KEY_BYTES = 32
        private val STORED = Regex("$ALGORITHM\\$([0-9]{1,10})\\$([0-9a-f]{32})\\$([0-9a-f]{64})")
    }
}
