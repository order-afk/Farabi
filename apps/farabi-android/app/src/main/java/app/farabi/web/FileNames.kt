package app.farabi.web

import java.util.Locale

object FileNames {
    private const val MAX_LENGTH = 100
    private const val FALLBACK = "farabi-dosya"

    fun sanitize(raw: String): String {
        val name = raw.map { if (it in "/\\:*?\"<>|" || it.isISOControl()) '_' else it }.joinToString("")
            .trim().trimStart('.', '_', ' ')
        if (name.isEmpty()) return FALLBACK
        if (name.length <= MAX_LENGTH) return name
        val extension = name.substringAfterLast('.', "").takeIf { it.length in 1..8 }?.let { ".$it" }.orEmpty()
        return name.take(MAX_LENGTH - extension.length) + extension
    }

    fun mimeType(name: String): String = when (name.substringAfterLast('.', "").lowercase(Locale.ROOT)) {
        "pdf" -> "application/pdf"
        "xlsx" -> "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        "json" -> "application/json"
        else -> "application/octet-stream"
    }
}
