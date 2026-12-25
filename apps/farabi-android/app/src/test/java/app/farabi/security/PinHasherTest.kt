package app.farabi.security

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PinHasherTest {
    private val hasher = PinHasher(iterations = 1_000)

    private fun hex(value: String): ByteArray =
        value.filterNot(Char::isWhitespace).chunked(2).map { it.toInt(16).toByte() }.toByteArray()

    /** RFC 7914, section 11. */
    @Test
    fun `matches the published PBKDF2-HMAC-SHA256 vectors`() {
        assertArrayEquals(
            hex(
                """
                55 ac 04 6e 56 e3 08 9f ec 16 91 c2 25 44 b6 05 f9 41 85 21 6d de 04 65 e6 8b 9d 57 c2 0d ac bc
                49 ca 9c cc f1 79 b6 45 99 16 64 b3 9d 77 ef 31 7c 71 b8 45 b1 e3 0b d5 09 11 20 41 d3 a1 97 83
                """,
            ),
            Pbkdf2.hmacSha256("passwd".toByteArray(), "salt".toByteArray(), iterations = 1, keyLength = 64),
        )
        assertArrayEquals(
            hex(
                """
                4d dc d8 f6 0b 98 be 21 83 0c ee 5e f2 27 01 f9 64 1a 44 18 d0 4c 04 14 ae ff 08 87 6b 34 ab 56
                a1 d4 25 a1 22 58 33 54 9a db 84 1b 51 c9 b3 17 6a 27 2b de bb a1 d0 78 47 8f 62 b3 97 f3 3c 8d
                """,
            ),
            Pbkdf2.hmacSha256("Password".toByteArray(), "NaCl".toByteArray(), iterations = 80_000, keyLength = 64),
        )
    }

    /** The platform's own implementation is missing on Android 7, but this JVM has it. */
    @Test
    fun `agrees with the JDK for a PIN`() {
        val salt = ByteArray(16) { it.toByte() }
        val expected = javax.crypto.SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
            .generateSecret(javax.crypto.spec.PBEKeySpec("482915".toCharArray(), salt, 1_234, 256)).encoded
        assertArrayEquals(expected, Pbkdf2.hmacSha256("482915".toByteArray(), salt, 1_234, 32))
    }

    @Test
    fun `accepts the right PIN and no other`() {
        val stored = hasher.hash("482915")
        assertTrue(hasher.verify("482915", stored))
        listOf("482916", "48291", "4829150", "", " 482915").forEach { assertFalse(it, hasher.verify(it, stored)) }
    }

    @Test
    fun `stores a salted hash, never the PIN`() {
        val first = hasher.hash("482915")
        val second = hasher.hash("482915")
        assertNotEquals(first, second)
        assertFalse(first.contains("482915"))
        assertTrue(first, first.matches(Regex("pbkdf2-sha256\\$1000\\$[0-9a-f]{32}\\$[0-9a-f]{64}")))
    }

    @Test
    fun `verifies with the iterations of the stored hash, so the default can be raised later`() {
        assertTrue(PinHasher(iterations = 2_000).verify("482915", hasher.hash("482915")))
    }

    @Test
    fun `uses at least 100,000 iterations by default`() {
        assertTrue(PinHasher.DEFAULT_ITERATIONS >= 100_000)
    }

    @Test
    fun `refuses damaged records`() {
        val stored = hasher.hash("482915")
        listOf(
            "",
            "482915",
            stored.replace("pbkdf2-sha256", "sha256"),
            stored.dropLast(2),
            stored.replace("$1000$", "$0$"),
            stored.replace("$1000$", "$-5$"),
            stored.replace("$1000$", "$2000000000$"),
            "$stored\$00",
        ).forEach { assertFalse(it, hasher.verify("482915", it)) }
    }
}
