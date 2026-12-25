package app.farabi.web

import android.graphics.Bitmap
import android.net.Uri
import android.webkit.ConsoleMessage
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import androidx.core.graphics.createBitmap
import app.farabi.net.NavigationPolicy

class FarabiChromeClient(private val policy: NavigationPolicy, private val host: Host) : WebChromeClient() {
    interface Host {
        /** Makes sure that the app itself has the camera permission, asking the person if needed. */
        fun askForCamera(answer: (Boolean) -> Unit)
        fun pickFile(mimeTypes: List<String>, answer: (Uri?) -> Unit)
    }

    private var pending: PermissionRequest? = null

    override fun onPermissionRequest(request: PermissionRequest) {
        val grantable = CameraPolicy.grantable(policy, request.origin?.toString().orEmpty(), request.resources)
        if (grantable.isEmpty()) {
            request.deny()
            return
        }
        pending = request
        host.askForCamera { allowed ->
            if (pending === request) {
                pending = null
                if (allowed) request.grant(grantable) else request.deny()
            }
        }
    }

    override fun onPermissionRequestCanceled(request: PermissionRequest) {
        if (pending === request) pending = null
    }

    override fun onShowFileChooser(
        webView: WebView,
        filePathCallback: ValueCallback<Array<Uri>>,
        fileChooserParams: FileChooserParams,
    ): Boolean {
        if (!WebFeatures.of(policy).uploads) {
            filePathCallback.onReceiveValue(null)
            return true
        }
        host.pickFile(mimeTypes(fileChooserParams.acceptTypes)) { file ->
            filePathCallback.onReceiveValue(file?.let { arrayOf(it) })
        }
        return true
    }

    /** `accept` holds MIME types and file extensions; Android's file picker knows only the former. */
    private fun mimeTypes(accept: Array<String>): List<String> =
        accept.flatMap { it.split(',') }.map(String::trim).filter(String::isNotEmpty)
            .map { if (it.startsWith(".")) FileNames.mimeType(it) else it }
            .distinct().ifEmpty { listOf("*/*") }

    /** The page's messages could name students, so they stay out of the device log. */
    override fun onConsoleMessage(consoleMessage: ConsoleMessage): Boolean = true

    /** Without this, Android draws a grey play button until the camera picture appears. */
    override fun getDefaultVideoPoster(): Bitmap = createBitmap(1, 1)
}
