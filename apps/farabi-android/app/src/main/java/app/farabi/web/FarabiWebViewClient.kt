package app.farabi.web

import android.graphics.Bitmap
import android.net.http.SslError
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import app.farabi.net.NavigationPolicy
import app.farabi.net.NavigationPolicy.Decision
import app.farabi.net.ServerUrl
import java.io.ByteArrayInputStream

/** Keeps the WebView on the school server, and in kiosk mode on the kiosk page. */
class FarabiWebViewClient(private val policy: NavigationPolicy, private val host: Host) : WebViewClient() {
    interface Host {
        fun onServerMoved(server: ServerUrl)

        /** The kiosk page turned into another one, for example by "Giriş Ekranına Dön". */
        fun onKioskLeft()
        fun onPageShown()
        fun onPageFailed(failure: PageFailure)
        fun onRendererGone()
    }

    private var failed = false

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        val url = request.url.toString()
        if (!request.isForMainFrame) return !policy.isAllowedResource(url)
        return when (val decision = policy.decide(url)) {
            Decision.Allow -> false
            Decision.Block -> true
            is Decision.MoveTo -> {
                host.onServerMoved(decision.server)
                true
            }
        }
    }

    /** Called on a background thread. The server's Content-Security-Policy says the same; this does not rely on it. */
    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        if (policy.isAllowedResource(request.url.toString())) return null
        return WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(ByteArray(0)))
    }

    override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
        failed = false
        when (val decision = policy.decide(url)) {
            Decision.Allow -> Unit
            is Decision.MoveTo -> {
                view.stopLoading()
                host.onServerMoved(decision.server)
            }
            Decision.Block -> {
                view.stopLoading()
                onMainFrameFailure(PageFailure.UNREACHABLE)
            }
        }
    }

    override fun onPageFinished(view: WebView, url: String?) {
        if (!failed) host.onPageShown()
    }

    /** Also called when the page only rewrites its address, which no other callback reports. */
    override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
        if (policy.isKiosk && !policy.isAllowedPage(url)) host.onKioskLeft()
    }

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
        if (request.isForMainFrame) onMainFrameFailure(PageFailure.UNREACHABLE)
    }

    override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
        if (request.isForMainFrame) onMainFrameFailure(PageFailure.SERVER_NOT_READY)
    }

    /** There is no way around a bad certificate; the school's own root certificate can be installed instead. */
    override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
        handler.cancel()
        onMainFrameFailure(PageFailure.UNTRUSTED_CERTIFICATE)
    }

    /** Android 8 and later. Returning false would end the whole app. */
    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail?): Boolean {
        host.onRendererGone()
        return true
    }

    internal fun onMainFrameFailure(failure: PageFailure) {
        failed = true
        host.onPageFailed(failure)
    }
}
