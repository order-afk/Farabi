package app.farabi.web

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.view.MotionEvent
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.WebSettings
import android.webkit.WebStorage
import android.webkit.WebView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.StringRes
import androidx.core.content.ContextCompat
import androidx.core.graphics.Insets
import androidx.core.net.toUri
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.view.isVisible
import app.farabi.FarabiApp
import app.farabi.R
import app.farabi.config.AppConfig
import app.farabi.config.ConfigStore
import app.farabi.databinding.ActivityMainBinding
import app.farabi.drawBehindSystemBars
import app.farabi.keepClearOfSystemBars
import app.farabi.kiosk.AdminDialogs
import app.farabi.kiosk.AdminGesture
import app.farabi.kiosk.KioskLockController
import app.farabi.limitWidth
import app.farabi.net.ServerProbe
import app.farabi.net.ServerUrl
import app.farabi.setup.SetupActivity
import java.io.File

/** Shows the school's Farabi in one WebView, either all of it or only the shelf finder kiosk. */
class MainActivity :
    ComponentActivity(),
    FarabiWebViewClient.Host,
    FarabiChromeClient.Host,
    DownloadBridge.Listener,
    AdminDialogs.Listener {

    private enum class State { CONNECTING, SHOWN, FAILED }

    private val app get() = application as FarabiApp
    private val handler = Handler(Looper.getMainLooper())
    private val exportFolder by lazy { File(cacheDir, "exports") }
    private val connectAgain = Runnable { connect() }
    private val giveUpLoading = Runnable { onPageFailed(PageFailure.UNREACHABLE) }
    private val watchKiosk = object : Runnable {
        override fun run() {
            checkForLoginForm()
            handler.postDelayed(this, KIOSK_WATCH_MS)
        }
    }

    private lateinit var binding: ActivityMainBinding
    private lateinit var store: ConfigStore
    private lateinit var lock: KioskLockController
    private lateinit var admin: AdminDialogs
    private lateinit var exports: ExportActions
    private lateinit var gesture: AdminGesture

    private var insets = Insets.NONE
    private var config: AppConfig? = null
    private var webView: WebView? = null
    private var state = State.CONNECTING
    private var attempt = 0
    private var failures = 0
    private var lastCrashAt: Long? = null
    private var lastBackAt: Long? = null
    private var cameraAnswer: ((Boolean) -> Unit)? = null
    private var fileAnswer: ((Uri?) -> Unit)? = null

    private val setup = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        when {
            result.resultCode == RESULT_OK -> store.load()?.let(::begin)
            config == null -> finish()
        }
    }

    private val cameraPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        cameraAnswer?.invoke(granted)
        cameraAnswer = null
        if (!granted) explainMissingCamera()
    }

    private val filePicker = registerForActivityResult(ActivityResultContracts.OpenDocument()) { file ->
        fileAnswer?.invoke(file)
        fileAnswer = null
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        drawBehindSystemBars()
        super.onCreate(savedInstanceState)
        store = ConfigStore(this)
        lock = KioskLockController(this)
        admin = AdminDialogs(this, store, app.disk, this)
        exports = ExportActions(this, app.disk)
        gesture = AdminGesture(resources.getDimension(R.dimen.admin_corner))

        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        binding.root.keepClearOfSystemBars { insets = it }
        binding.statusSheet.limitWidth(resources.getDimensionPixelSize(R.dimen.content_width))
        binding.statusRetry.setOnClickListener { connect() }
        binding.statusSettings.setOnClickListener { openSetup() }
        onBackPressedDispatcher.addCallback(this) { onBack() }

        app.disk.execute { BlobTransfer.purge(exportFolder) }
        val saved = store.load()
        when {
            saved != null -> begin(saved)
            // After Android stopped the app in the background, the setup is still open and will answer.
            savedInstanceState == null -> openSetup()
        }
    }

    override fun onResume() {
        super.onResume()
        webView?.onResume()
        if (config?.kioskModeEnabled == true) {
            hideSystemBars()
            lock.enter()
        }
    }

    override fun onPause() {
        // The page closes its scanner when it is hidden, and Android's permission question must not do that.
        if (cameraAnswer == null) webView?.onPause()
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        attempt++
        admin.close()
        destroyWebView()
        super.onDestroy()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && config?.kioskModeEnabled == true) hideSystemBars()
    }

    /** Only watches: the page gets every touch as well. */
    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN &&
            gesture.onTap(event.x - insets.left, event.y - insets.top, event.eventTime)
        ) {
            if (config?.kioskModeEnabled == true) admin.askForPin(lock.isDeviceOwner) else openSetup()
        }
        return super.dispatchTouchEvent(event)
    }

    private fun onBack() {
        if (config?.kioskModeEnabled == true) return
        val now = SystemClock.elapsedRealtime()
        if (lastBackAt?.let { now - it < BACK_TWICE_MS } == true) {
            finish()
        } else {
            lastBackAt = now
            toast(R.string.back_again_to_exit)
        }
    }

    // Configuration

    private fun openSetup() {
        if (config?.kioskModeEnabled == true) lock.pause()
        setup.launch(Intent(this, SetupActivity::class.java))
    }

    private fun begin(next: AppConfig) {
        val previous = config
        config = next
        if (next.kioskModeEnabled) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            hideSystemBars()
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            WindowCompat.getInsetsController(window, binding.root).show(WindowInsetsCompat.Type.systemBars())
            if (previous?.kioskModeEnabled == true) lock.leave()
        }
        destroyWebView()
        failures = 0
        // The kiosk is public, so nobody's session may remain in it, and none moves to another server.
        val sameServer = previous == null || previous.serverUrl.host == next.serverUrl.host
        if (next.kioskModeEnabled || !sameServer) {
            showStatus(State.CONNECTING)
            WebStorage.getInstance().deleteAllData()
            CookieManager.getInstance().removeAllCookies { if (!isDestroyed && config === next) connect() }
        } else {
            connect()
        }
    }

    override fun onServerMoved(server: ServerUrl) {
        val moved = (config ?: return).copy(serverUrl = server)
        store.save(moved)
        config = moved
        // Not at once: the WebView that reports this is still in the middle of its call.
        showStatus(State.CONNECTING)
        handler.post {
            destroyWebView()
            connect()
        }
    }

    // Connection

    private fun connect() {
        val config = config ?: return
        handler.removeCallbacks(connectAgain)
        handler.removeCallbacks(giveUpLoading)
        showStatus(State.CONNECTING)
        val current = ++attempt
        app.network.execute {
            val result = app.probe(config.serverUrl, config.schoolCode.takeIf { config.kioskModeEnabled })
            handler.post { if (current == attempt) onProbed(config, result) }
        }
    }

    private fun onProbed(config: AppConfig, result: ServerProbe.Result) {
        if (result !is ServerProbe.Result.Ready) {
            onPageFailed(PageFailure.of(result) ?: PageFailure.UNREACHABLE)
            return
        }
        val next = config.copy(serverUrl = result.server)
        if (next != config) {
            store.save(next)
            this.config = next
            destroyWebView()
        }
        handler.postDelayed(giveUpLoading, LOADING_TIMEOUT_MS)
        (webView ?: createWebView(next)).loadUrl(next.policy.startUrl)
    }

    override fun onPageShown() {
        if (state != State.CONNECTING) return
        handler.removeCallbacks(giveUpLoading)
        state = State.SHOWN
        failures = 0
        binding.status.isVisible = false
        binding.webContainer.isVisible = true
        if (config?.kioskModeEnabled == true) {
            handler.removeCallbacks(watchKiosk)
            handler.postDelayed(watchKiosk, KIOSK_WATCH_MS)
        }
    }

    override fun onPageFailed(failure: PageFailure) {
        // The first reason counts; what the browser reports after it is about its own error page.
        if (state == State.FAILED) return
        handler.removeCallbacks(giveUpLoading)
        showStatus(State.FAILED, failure)
        webView?.stopLoading()
        failures++
        if (config?.kioskModeEnabled == true) {
            val wait = minOf(RETRY_FIRST_MS shl minOf(failures - 1, 5), RETRY_MAX_MS)
            handler.postDelayed(connectAgain, wait)
        }
    }

    /** Covers the page: neither a half-loaded page nor the browser's own error page is ever seen. */
    private fun showStatus(next: State, failure: PageFailure? = null) {
        state = next
        handler.removeCallbacks(watchKiosk)
        val kiosk = config?.kioskModeEnabled == true
        binding.webContainer.isVisible = false
        binding.status.isVisible = true
        binding.statusTitle.setText(failure?.title ?: R.string.connecting)
        binding.statusMessage.isVisible = failure != null
        failure?.let { binding.statusMessage.text = messageFor(it, kiosk) }
        binding.statusProgress.isVisible = failure == null
        binding.statusRetry.isVisible = failure != null && !kiosk
        binding.statusSettings.isVisible = failure != null && !kiosk
    }

    private fun messageFor(failure: PageFailure, kiosk: Boolean): String =
        if (kiosk) "${getString(failure.message)}\n\n${getString(R.string.auto_retry)}" else getString(failure.message)

    override fun onKioskLeft() {
        if (state == State.SHOWN) connect()
    }

    /** The web app falls back to its login form when the kiosk cannot start, without changing the address. */
    private fun checkForLoginForm() {
        webView?.evaluateJavascript("!!document.querySelector('input[type=password]')") { found ->
            if (found == "true") onKioskLeft()
        }
    }

    // WebView

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView(config: AppConfig): WebView {
        val policy = config.policy
        val features = WebFeatures.of(policy)
        val view = WebView(this)
        view.setBackgroundColor(ContextCompat.getColor(this, R.color.paper))
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            // The scanner's camera picture starts without a further tap.
            mediaPlaybackRequiresUserGesture = false
            setGeolocationEnabled(false)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) safeBrowsingEnabled = false
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, false)
        view.webViewClient = FarabiWebViewClient(policy, this)
        view.webChromeClient = FarabiChromeClient(policy, this)
        if (features.downloads) {
            val script = resources.openRawResource(R.raw.download_shim).bufferedReader().use { it.readText() }
            DownloadBridge(
                policy.server,
                BlobTransfer(exportFolder),
                app.disk,
                ContextCompat.getMainExecutor(this),
                this,
            ).attach(view, script)
            // Only reached when the bridge could not take the file over.
            view.setDownloadListener { _, _, _, _, _ -> toast(R.string.file_unsupported) }
        }
        if (policy.isKiosk) {
            // Selecting text would offer to share it or to search the web for it.
            view.isLongClickable = false
            view.isHapticFeedbackEnabled = false
            view.setOnLongClickListener { true }
        }
        val fill = ViewGroup.LayoutParams.MATCH_PARENT
        binding.webContainer.addView(view, ViewGroup.LayoutParams(fill, fill))
        webView = view
        return view
    }

    private fun destroyWebView() {
        cameraAnswer = null
        fileAnswer = null
        val view = webView ?: return
        webView = null
        binding.webContainer.removeView(view)
        view.stopLoading()
        view.destroy()
    }

    override fun onRendererGone() {
        destroyWebView()
        val now = SystemClock.elapsedRealtime()
        val again = lastCrashAt?.let { now - it < CRASH_AGAIN_MS } == true
        lastCrashAt = now
        if (again) onPageFailed(PageFailure.PAGE_CRASHED) else connect()
    }

    // What the page asks for

    override fun askForCamera(answer: (Boolean) -> Unit) {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            answer(true)
            return
        }
        cameraAnswer?.invoke(false)
        cameraAnswer = answer
        cameraPermission.launch(Manifest.permission.CAMERA)
    }

    private fun explainMissingCamera() {
        if (isFinishing) return
        AlertDialog.Builder(this)
            .setMessage(R.string.camera_denied)
            .setPositiveButton(R.string.open_app_settings) { _, _ ->
                startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, "package:$packageName".toUri()))
            }
            .setNegativeButton(R.string.cancel, null)
            .show()
    }

    override fun pickFile(mimeTypes: List<String>, answer: (Uri?) -> Unit) {
        fileAnswer?.invoke(null)
        fileAnswer = answer
        try {
            filePicker.launch(mimeTypes.toTypedArray())
        } catch (_: ActivityNotFoundException) {
            fileAnswer = null
            answer(null)
            toast(R.string.no_file_picker)
        }
    }

    override fun onFileReady(file: File) {
        if (!isFinishing && !isDestroyed) exports.offer(file)
    }

    override fun onFileRefused(problem: DownloadBridge.Problem) = when (problem) {
        DownloadBridge.Problem.TOO_LARGE ->
            toast(getString(R.string.file_too_large, BlobTransfer.MAX_BYTES / (1024 * 1024)))
        DownloadBridge.Problem.FAILED -> toast(R.string.file_failed)
    }

    // Administrator

    override fun onKioskSettings() = openSetup()

    override fun onKioskExit() {
        val normal = (config ?: return).copy(kioskModeEnabled = false)
        store.save(normal)
        begin(normal)
    }

    override fun onGiveUpDeviceOwner() {
        lock.giveUpDeviceOwner()
        onKioskExit()
    }

    private fun hideSystemBars() {
        WindowCompat.getInsetsController(window, binding.root).apply {
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            hide(WindowInsetsCompat.Type.systemBars())
        }
    }

    private fun toast(@StringRes message: Int) = toast(getString(message))

    private fun toast(message: String) = Toast.makeText(this, message, Toast.LENGTH_LONG).show()

    private companion object {
        const val BACK_TWICE_MS = 2_500L
        const val LOADING_TIMEOUT_MS = 45_000L
        const val RETRY_FIRST_MS = 3_000L
        const val RETRY_MAX_MS = 30_000L
        const val KIOSK_WATCH_MS = 3_000L
        const val CRASH_AGAIN_MS = 60_000L
    }
}
