package app.farabi.net

/** Tells the school server's own addresses from all others. */
object OriginPolicy {
    private val WEB_URL = Regex("^(https?)://([^/?#]*)(?:[/?#].*)?$", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))

    /** The origin that [url] belongs to, or null when it is not a plain http(s) address. */
    fun serverOf(url: String?): ServerUrl? {
        val match = WEB_URL.matchEntire(url ?: return null) ?: return null
        val scheme = if (match.groupValues[1].length == 5) "https" else "http"
        val (host, port) = ServerUrl.splitAuthority(match.groupValues[2]) ?: return null
        return ServerUrl(scheme, host, port ?: ServerUrl.defaultPort(scheme))
    }

    fun isSameOrigin(server: ServerUrl, url: String?): Boolean = serverOf(url) == server
}
