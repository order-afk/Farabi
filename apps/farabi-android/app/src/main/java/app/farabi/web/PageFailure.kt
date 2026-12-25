package app.farabi.web

import androidx.annotation.StringRes
import app.farabi.R
import app.farabi.net.ServerProbe

/** Why the page cannot be shown, and how the app says so. */
enum class PageFailure(@param:StringRes val title: Int, @param:StringRes val message: Int) {
    UNREACHABLE(R.string.unreachable_title, R.string.unreachable_message),
    UNTRUSTED_CERTIFICATE(R.string.certificate_title, R.string.certificate_message),
    SERVER_NOT_READY(R.string.not_ready_title, R.string.not_ready_message),
    NOT_FARABI(R.string.not_farabi_title, R.string.not_farabi_message),
    KIOSK_UNAVAILABLE(R.string.kiosk_unavailable_title, R.string.kiosk_unavailable_message),
    PAGE_CRASHED(R.string.crashed_title, R.string.crashed_message),
    ;

    companion object {
        fun of(result: ServerProbe.Result): PageFailure? = when (result) {
            is ServerProbe.Result.Ready -> null
            ServerProbe.Result.Unreachable -> UNREACHABLE
            ServerProbe.Result.UntrustedCertificate -> UNTRUSTED_CERTIFICATE
            ServerProbe.Result.NotReady -> SERVER_NOT_READY
            ServerProbe.Result.NotFarabi -> NOT_FARABI
            ServerProbe.Result.KioskUnavailable -> KIOSK_UNAVAILABLE
        }
    }
}
