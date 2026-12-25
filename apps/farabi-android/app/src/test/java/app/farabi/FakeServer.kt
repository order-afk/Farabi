package app.farabi

import app.farabi.config.AppConfig
import app.farabi.config.ConfigStore
import app.farabi.net.ServerProbe
import app.farabi.net.ServerUrl
import app.farabi.security.PinHasher
import org.robolectric.RuntimeEnvironment

/** Stands in for the school's network: the probe answers [answer] at once, without any connection. */
class FakeServer {
    val app: FarabiApp = RuntimeEnvironment.getApplication() as FarabiApp
    val store = ConfigStore(app, PinHasher(iterations = 10))
    val checks = mutableListOf<Pair<ServerUrl, String?>>()
    var answer: (ServerUrl) -> ServerProbe.Result = { ServerProbe.Result.Ready(it) }

    init {
        app.network = java.util.concurrent.Executor(Runnable::run)
        app.disk = java.util.concurrent.Executor(Runnable::run)
        app.probe = { server, school ->
            checks += server to school
            answer(server)
        }
    }

    fun configured(server: ServerUrl = SERVER, kiosk: Boolean = false) = apply {
        if (kiosk) store.setPin(PIN)
        store.save(AppConfig(server, SCHOOL.takeIf { kiosk }, kiosk))
    }

    companion object {
        const val PIN = "482915"
        const val SCHOOL = "DZC-FARABI-AL"
        val SERVER = ServerUrl("http", "192.168.1.50", 8080)
        val SECURE = ServerUrl("https", "192.168.1.50", 8443)
    }
}
