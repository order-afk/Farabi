package app.farabi.net

import java.util.Locale

/** The origin (scheme, host and port) of the school's Farabi server, spelled as a browser spells it. */
@ConsistentCopyVisibility
data class ServerUrl internal constructor(val scheme: String, val host: String, val port: Int) {
    val isHttps: Boolean get() = scheme == "https"

    val origin: String get() = if (port == defaultPort(scheme)) "$scheme://$host" else "$scheme://$host:$port"

    /** The HTTPS address of this same host in [url]; null for any other move, which is not followed. */
    fun secureVersionAt(url: String?): ServerUrl? {
        if (isHttps) return null
        val target = OriginPolicy.serverOf(url) ?: return null
        return target.takeIf { it.isHttps && it.host == host }
    }

    enum class Problem { EMPTY, UNSUPPORTED_SCHEME, INVALID_ADDRESS, LOOPBACK, PUBLIC_CLEARTEXT }

    sealed interface ParseResult {
        data class Valid(val url: ServerUrl) : ParseResult
        data class Invalid(val problem: Problem) : ParseResult
    }

    companion object {
        private val SCHEME = Regex("^([A-Za-z][A-Za-z0-9+.-]*)://(.*)$", RegexOption.DOT_MATCHES_ALL)
        private val AUTHORITY = Regex("^([A-Za-z0-9.-]+)(?::([0-9]{1,5}))?$")
        private val LABEL = Regex("^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$")
        private val NUMBER_LABEL = Regex("^([0-9]+|0x[0-9a-f]*)$")

        internal fun defaultPort(scheme: String): Int = if (scheme == "https") 443 else 80

        /** Reads an address that a person typed or scanned. A path or query is dropped. */
        fun parse(raw: String): ParseResult {
            val text = raw.trim()
            if (text.isEmpty()) return ParseResult.Invalid(Problem.EMPTY)

            val withScheme = SCHEME.matchEntire(text)
            val typedScheme = withScheme?.groupValues?.get(1)?.lowercase(Locale.ROOT)
            if (typedScheme != null && typedScheme != "http" && typedScheme != "https") {
                return ParseResult.Invalid(Problem.UNSUPPORTED_SCHEME)
            }

            val authority = (withScheme?.groupValues?.get(2) ?: text).substringBefore('/').substringBefore('?')
                .substringBefore('#')
            val (host, port) = splitAuthority(authority) ?: return ParseResult.Invalid(Problem.INVALID_ADDRESS)
            if (isLoopback(host)) return ParseResult.Invalid(Problem.LOOPBACK)

            val scheme = typedScheme
                ?: if (port == 443 || port == 8443 || !isSchoolNetworkHost(host)) "https" else "http"
            if (scheme == "http" && !isSchoolNetworkHost(host)) return ParseResult.Invalid(Problem.PUBLIC_CLEARTEXT)
            return ParseResult.Valid(ServerUrl(scheme, host, port ?: defaultPort(scheme)))
        }

        /** Host in lower case and port, or null when a browser could read the text in another way. */
        internal fun splitAuthority(authority: String): Pair<String, Int?>? {
            val match = AUTHORITY.matchEntire(authority) ?: return null
            val host = match.groupValues[1].lowercase(Locale.ROOT)
            val port = match.groupValues[2].takeIf(String::isNotEmpty)?.toInt()
            if (port != null && port !in 1..65_535) return null
            return if (isValidHost(host)) host to port else null
        }

        private fun isValidHost(host: String): Boolean {
            val labels = host.split('.')
            if (host.length > 253 || labels.any { !LABEL.matches(it) }) return false
            // Browsers read any host that ends in a number as an IPv4 address, in octal or hex too.
            return !NUMBER_LABEL.matches(labels.last()) || ipv4(host) != null
        }

        private fun ipv4(host: String): List<Int>? {
            val parts = host.split('.')
            if (parts.size != 4) return null
            return parts.map { part ->
                val value = part.takeIf { it.length <= 3 && it.all(Char::isDigit) }?.toInt() ?: return null
                if (value > 255 || value.toString() != part) return null
                value
            }
        }

        private fun isLoopback(host: String): Boolean =
            host == "localhost" || host.endsWith(".localhost") || ipv4(host)?.first() == 127

        /**
         * Hosts that plain HTTP is allowed for. network_security_config.xml cannot name address ranges, so
         * this check is what keeps passwords from crossing the internet unencrypted.
         */
        private fun isSchoolNetworkHost(host: String): Boolean {
            val ip = ipv4(host)
            if (ip != null) {
                val (a, b) = ip
                return a == 10 || (a == 172 && b in 16..31) || (a == 192 && b == 168) || (a == 169 && b == 254)
            }
            return '.' !in host || host.endsWith(".local") || host.endsWith(".lan")
        }
    }
}
