package app.farabi.config

import app.farabi.net.NavigationPolicy
import app.farabi.net.ServerUrl

data class AppConfig(val serverUrl: ServerUrl, val schoolCode: String?, val kioskModeEnabled: Boolean) {
    val policy: NavigationPolicy get() = NavigationPolicy(serverUrl, schoolCode.takeIf { kioskModeEnabled })
}
