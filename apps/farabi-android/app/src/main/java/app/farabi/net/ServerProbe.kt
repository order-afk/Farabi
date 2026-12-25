package app.farabi.net

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.cert.CertificateException
import javax.net.ssl.SSLPeerUnverifiedException

/** Checks the server before the WebView opens it, so that nobody ever sees Chromium's own error page. */
class ServerProbe(private val timeoutMs: Int = 8_000) {
    sealed interface Result {
        /** [server] is where to continue: the HTTPS address, if the server moved there. */
        data class Ready(val server: ServerUrl) : Result
        data object Unreachable : Result
        data object UntrustedCertificate : Result

        /** Nginx answers, but the API or its database does not yet. */
        data object NotReady : Result
        data object NotFarabi : Result
        data object KioskUnavailable : Result
    }

    /** Blocks; not for the main thread. */
    fun check(server: ServerUrl, kioskSchoolCode: String?): Result = try {
        val start = get(NavigationPolicy(server, kioskSchoolCode).startUrl)
        if (start.status in 300..399) {
            when (val move = NavigationPolicy(server, kioskSchoolCode).decide(start.location)) {
                is NavigationPolicy.Decision.MoveTo -> checkApi(move.server, kioskSchoolCode)
                else -> Result.NotFarabi
            }
        } else {
            checkApi(server, kioskSchoolCode)
        }
    } catch (error: IOException) {
        if (isCertificateProblem(error)) Result.UntrustedCertificate else Result.Unreachable
    }

    private fun checkApi(server: ServerUrl, kioskSchoolCode: String?): Result {
        val health = get("${server.origin}/health")
        return when {
            health.status in 502..504 -> Result.NotReady
            health.status != 200 || !HEALTHY.containsMatchIn(health.body) -> Result.NotFarabi
            kioskSchoolCode == null -> Result.Ready(server)
            else -> when (get("${server.origin}/api/v1/kiosk/$kioskSchoolCode/overview").status) {
                200 -> Result.Ready(server)
                404 -> Result.KioskUnavailable
                else -> Result.NotReady
            }
        }
    }

    private class Response(val status: Int, val location: String?, val body: String)

    private fun get(url: String): Response {
        val connection = URL(url).openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = timeoutMs
            connection.readTimeout = timeoutMs
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            // Android's own value names the tablet's model and build.
            connection.setRequestProperty("User-Agent", "FarabiAndroid")
            val status = connection.responseCode
            val body = if (status == 200) {
                connection.inputStream.use { input ->
                    val head = ByteArray(BODY_LIMIT)
                    var length = 0
                    while (length < head.size) {
                        val read = input.read(head, length, head.size - length)
                        if (read < 0) break
                        length += read
                    }
                    String(head, 0, length, Charsets.UTF_8)
                }
            } else {
                ""
            }
            return Response(status, connection.getHeaderField("Location"), body)
        } finally {
            connection.disconnect()
        }
    }

    private fun isCertificateProblem(error: IOException): Boolean =
        generateSequence<Throwable>(error) { it.cause }.take(10)
            .any { it is CertificateException || it is SSLPeerUnverifiedException }

    private companion object {
        const val BODY_LIMIT = 4_096
        val HEALTHY = Regex("\"status\"\\s*:\\s*\"ok\"")
    }
}
