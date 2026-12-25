package app.farabi

import android.app.Application
import app.farabi.net.ServerProbe
import app.farabi.net.ServerUrl
import java.util.concurrent.Executor
import java.util.concurrent.Executors

/** Holds what the screens share: two background threads and the way to the school server. */
class FarabiApp : Application() {
    /** Separate from [disk], so that a server that does not answer never holds up the PIN prompt. */
    internal var network: Executor = Executors.newSingleThreadExecutor()
    internal var disk: Executor = Executors.newSingleThreadExecutor()
    internal var probe: (ServerUrl, String?) -> ServerProbe.Result = ServerProbe()::check
}
