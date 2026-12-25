package app.farabi.net

/**
 * Reads a setup QR code. The shelf stickers that Farabi prints work as one: they hold the server's
 * address and the school code (`http://<server>/?kiosk=<school>&shelf=<shelf>`).
 */
object SetupQrParser {
    private const val SHELF_PREFIX = "FARABI-SHELF:"

    sealed interface Result {
        data class Server(val url: ServerUrl, val schoolCode: String?) : Result
        data class SchoolOnly(val schoolCode: String) : Result
        data class BadAddress(val problem: ServerUrl.Problem) : Result
        data object NotASetupCode : Result
    }

    fun parse(raw: String): Result {
        val text = raw.trim()
        if (text.startsWith(SHELF_PREFIX)) {
            val parts = text.removePrefix(SHELF_PREFIX).split(':')
            val school = parts.first().takeIf { parts.size == 2 }?.let(SchoolCode::normalize)
            return if (school == null) Result.NotASetupCode else Result.SchoolOnly(school)
        }
        if (!text.startsWith("http://", ignoreCase = true) && !text.startsWith("https://", ignoreCase = true)) {
            return Result.NotASetupCode
        }
        return when (val address = ServerUrl.parse(text)) {
            is ServerUrl.ParseResult.Invalid -> Result.BadAddress(address.problem)
            is ServerUrl.ParseResult.Valid -> Result.Server(address.url, schoolCodeIn(text))
        }
    }

    private fun schoolCodeIn(url: String): String? =
        url.substringBefore('#').substringAfter('?', "").split('&')
            .firstOrNull { it.startsWith("kiosk=") }
            ?.let { SchoolCode.normalize(it.removePrefix("kiosk=")) }
}
