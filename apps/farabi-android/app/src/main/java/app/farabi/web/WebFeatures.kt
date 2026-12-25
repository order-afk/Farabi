package app.farabi.web

import android.webkit.PermissionRequest
import app.farabi.net.NavigationPolicy
import app.farabi.net.OriginPolicy

/** What the page may use besides the network. The public kiosk gets none of it. */
data class WebFeatures(val downloads: Boolean, val uploads: Boolean, val camera: Boolean) {
    companion object {
        fun of(policy: NavigationPolicy): WebFeatures =
            (!policy.isKiosk).let { WebFeatures(downloads = it, uploads = it, camera = it) }
    }
}

object CameraPolicy {
    /** The part of a page's permission request that may be granted: the camera, for the school server only. */
    fun grantable(policy: NavigationPolicy, origin: String, resources: Array<String>): Array<String> {
        val allowed = WebFeatures.of(policy).camera && OriginPolicy.isSameOrigin(policy.server, origin)
        return resources.filter { allowed && it == PermissionRequest.RESOURCE_VIDEO_CAPTURE }.toTypedArray()
    }
}
