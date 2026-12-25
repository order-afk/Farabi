package app.farabi.net

import java.net.URLDecoder

/** Decides what the WebView may open: the school server, and in kiosk mode only that school's kiosk page. */
class NavigationPolicy(val server: ServerUrl, private val kioskSchoolCode: String?) {
    val isKiosk: Boolean get() = kioskSchoolCode != null

    /** School codes hold only letters, digits and hyphens, so nothing needs to be encoded. */
    val startUrl: String get() = server.origin + if (kioskSchoolCode == null) "/" else "/?kiosk=$kioskSchoolCode"

    sealed interface Decision {
        data object Allow : Decision
        data object Block : Decision

        /** The server itself moved from HTTP to HTTPS; the app continues at the new address. */
        data class MoveTo(val server: ServerUrl) : Decision
    }

    fun decide(url: String?): Decision {
        if (isAllowedPage(url)) return Decision.Allow
        val secure = server.secureVersionAt(url) ?: return Decision.Block
        return if (NavigationPolicy(secure, kioskSchoolCode).isAllowedPage(url)) Decision.MoveTo(secure) else Decision.Block
    }

    fun isAllowedPage(url: String?): Boolean =
        OriginPolicy.isSameOrigin(server, url) && (kioskSchoolCode == null || isKioskPage(url.orEmpty()))

    fun isAllowedResource(url: String): Boolean = when {
        url.startsWith("data:") -> true
        url.startsWith("blob:") -> OriginPolicy.isSameOrigin(server, url.removePrefix("blob:"))
        else -> OriginPolicy.isSameOrigin(server, url)
    }

    private fun isKioskPage(url: String): Boolean {
        val afterHost = url.substringBefore('#').substringAfter("://").dropWhile { it != '/' && it != '?' }
        if (afterHost.substringBefore('?') !in setOf("", "/")) return false
        val parameters = afterHost.substringAfter('?', "").split('&').filter(String::isNotEmpty)
            .map { decode(it.substringBefore('=')) to decode(it.substringAfter('=', "")) }
        val schools = parameters.filter { it.first == "kiosk" }.map { it.second }
        return schools.size == 1 &&
            schools.single()?.let(SchoolCode::normalize) == kioskSchoolCode &&
            parameters.all { it.first == "kiosk" || it.first == "shelf" }
    }

    private fun decode(value: String): String? = try {
        URLDecoder.decode(value, "UTF-8")
    } catch (_: IllegalArgumentException) {
        null
    }
}
