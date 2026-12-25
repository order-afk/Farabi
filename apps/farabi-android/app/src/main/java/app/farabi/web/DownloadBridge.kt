package app.farabi.web

import android.util.Base64
import android.webkit.WebView
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import app.farabi.net.OriginPolicy
import app.farabi.net.ServerUrl
import java.io.File
import java.io.IOException
import java.util.concurrent.Executor
import org.json.JSONException
import org.json.JSONObject

/**
 * Takes over the files that the web interface builds in memory (`blob:` addresses), which a WebView cannot
 * download. The script in res/raw/download_shim.js sends them in chunks and waits for an answer after each,
 * so that only one chunk is in memory here. Never attached in kiosk mode, see [WebFeatures].
 */
class DownloadBridge(
    private val server: ServerUrl,
    private val transfer: BlobTransfer,
    private val disk: Executor,
    private val main: Executor,
    private val listener: Listener,
) {
    enum class Problem { TOO_LARGE, FAILED }

    interface Listener {
        fun onFileReady(file: File)
        fun onFileRefused(problem: Problem)
    }

    /** Used on [disk] only. */
    private var activeId: Int? = null

    /** Returns false when this WebView is too old for the bridge. */
    fun attach(webView: WebView, script: String): Boolean {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return false
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return false
        val origins = setOf(server.origin)
        WebViewCompat.addWebMessageListener(webView, JS_NAME, origins) { _, message, origin, isMainFrame, reply ->
            onMessage(message.data, origin.toString(), isMainFrame, reply::postMessage)
        }
        WebViewCompat.addDocumentStartJavaScript(webView, script, origins)
        return true
    }

    internal fun onMessage(message: String?, origin: String, isMainFrame: Boolean, reply: (String) -> Unit) {
        if (message == null || !isMainFrame || !OriginPolicy.isSameOrigin(server, origin)) return
        disk.execute { handle(message, reply) }
    }

    private fun handle(message: String, reply: (String) -> Unit) {
        if (message.length > MAX_MESSAGE_LENGTH) {
            activeId?.let { refuse(it, Problem.FAILED, reply) }
            return
        }
        val json = try {
            JSONObject(message)
        } catch (_: JSONException) {
            return
        }
        val id = json.optInt("id", 0)
        try {
            when (json.optString("type")) {
                "start" -> start(id, json, reply)
                "chunk" -> if (id == activeId) append(id, json, reply)
                "end" -> if (id == activeId) finish(id, reply)
            }
        } catch (_: IOException) {
            refuse(id, Problem.FAILED, reply)
        }
    }

    private fun start(id: Int, json: JSONObject, reply: (String) -> Unit) {
        activeId = null
        when (transfer.start(json.optString("name"), json.optLong("size", 0))) {
            BlobTransfer.Start.ACCEPTED -> {
                activeId = id
                answer(id, true, reply)
            }
            BlobTransfer.Start.TOO_LARGE -> refuse(id, Problem.TOO_LARGE, reply)
            BlobTransfer.Start.INVALID -> refuse(id, Problem.FAILED, reply)
        }
    }

    private fun append(id: Int, json: JSONObject, reply: (String) -> Unit) {
        val chunk = try {
            Base64.decode(json.optString("data"), Base64.DEFAULT)
        } catch (_: IllegalArgumentException) {
            null
        }
        if (chunk != null && transfer.append(chunk)) answer(id, true, reply) else refuse(id, Problem.FAILED, reply)
    }

    private fun finish(id: Int, reply: (String) -> Unit) {
        val file = transfer.finish() ?: return refuse(id, Problem.FAILED, reply)
        activeId = null
        main.execute { listener.onFileReady(file) }
    }

    private fun refuse(id: Int, problem: Problem, reply: (String) -> Unit) {
        activeId = null
        transfer.abort()
        answer(id, false, reply)
        main.execute { listener.onFileRefused(problem) }
    }

    private fun answer(id: Int, next: Boolean, reply: (String) -> Unit) {
        val message = JSONObject().put("id", id).put("next", next).toString()
        main.execute { reply(message) }
    }

    companion object {
        /** Known to download_shim.js under this name. */
        const val JS_NAME = "farabiAndroidDownloads"

        /** One 256 KB chunk in Base64, with room for the rest of the message. */
        const val MAX_MESSAGE_LENGTH = 360_000
    }
}
