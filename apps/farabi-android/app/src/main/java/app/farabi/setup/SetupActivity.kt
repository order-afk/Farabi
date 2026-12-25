package app.farabi.setup

import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.webkit.WebSettings
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.isVisible
import androidx.core.widget.doAfterTextChanged
import app.farabi.FarabiApp
import app.farabi.R
import app.farabi.config.AppConfig
import app.farabi.config.ConfigStore
import app.farabi.databinding.ActivitySetupBinding
import app.farabi.drawBehindSystemBars
import app.farabi.keepClearOfSystemBars
import app.farabi.kiosk.KioskLockController
import app.farabi.limitWidth
import app.farabi.net.SchoolCode
import app.farabi.net.ServerProbe
import app.farabi.net.ServerUrl
import app.farabi.net.SetupQrParser
import app.farabi.security.PinRules
import app.farabi.web.PageFailure
import app.farabi.web.WebViewVersion

/** Server address, mode, school code and PIN. In kiosk mode this opens only after the PIN. */
class SetupActivity : ComponentActivity() {
    private class Entry(val config: AppConfig, val newPin: String?)

    private val app get() = application as FarabiApp
    private val handler = Handler(Looper.getMainLooper())
    private val closeUnattended = Runnable { finish() }
    private lateinit var binding: ActivitySetupBinding
    private lateinit var store: ConfigStore
    private var isKiosk = false

    private val scanner = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        result.data?.getStringExtra(QrScanActivity.EXTRA_TEXT)?.let(::useScan)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        drawBehindSystemBars()
        super.onCreate(savedInstanceState)
        store = ConfigStore(this)
        binding = ActivitySetupBinding.inflate(layoutInflater)
        setContentView(binding.root)
        binding.root.keepClearOfSystemBars()
        binding.form.limitWidth(resources.getDimensionPixelSize(R.dimen.content_width))

        binding.server.doAfterTextChanged { showHttpHint() }
        binding.mode.setOnCheckedChangeListener { _, _ -> showKioskFields() }
        binding.scan.setOnClickListener { scanner.launch(Intent(this, QrScanActivity::class.java)) }
        binding.save.setOnClickListener { read()?.let(::connect) }
        binding.saveUntested.setOnClickListener { read()?.let { save(it, it.config.serverUrl) } }

        val current = store.load()
        isKiosk = current?.kioskModeEnabled == true
        if (savedInstanceState == null && current != null) {
            binding.server.setText(current.serverUrl.origin)
            binding.school.setText(current.schoolCode.orEmpty())
            binding.mode.check(if (isKiosk) R.id.mode_kiosk else R.id.mode_normal)
        }
        if (store.hasPin) binding.pinLabel.setText(R.string.setup_pin_keep)
        val owner = KioskLockController(this).isDeviceOwner
        binding.ownerState.setText(if (owner) R.string.setup_owner_active else R.string.setup_owner_missing)
        showOutdatedWebView()
        showKioskFields()
        showHttpHint()
    }

    override fun onStart() {
        super.onStart()
        waitForAttention()
    }

    override fun onUserInteraction() {
        super.onUserInteraction()
        waitForAttention()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    /** The settings of a kiosk close by themselves, so that no pupil finds them open. */
    private fun waitForAttention() {
        handler.removeCallbacks(closeUnattended)
        if (isKiosk) handler.postDelayed(closeUnattended, KIOSK_TIMEOUT_MS)
    }

    private fun showKioskFields() {
        binding.kioskFields.isVisible = binding.mode.checkedRadioButtonId == R.id.mode_kiosk
    }

    private fun showHttpHint() {
        val address = ServerUrl.parse(binding.server.text.toString()) as? ServerUrl.ParseResult.Valid
        binding.httpHint.isVisible = address?.url?.isHttps == false
    }

    private fun showOutdatedWebView() {
        val userAgent = WebSettings.getDefaultUserAgent(this)
        val version = WebViewVersion.chromiumMajor(userAgent) ?: return
        binding.webviewWarning.isVisible = WebViewVersion.isOutdated(userAgent)
        binding.webviewWarning.text = getString(R.string.webview_outdated, version, WebViewVersion.MINIMUM)
    }

    private fun useScan(text: String) {
        showMessage(null)
        when (val scan = SetupQrParser.parse(text)) {
            is SetupQrParser.Result.Server -> {
                binding.server.setText(scan.url.origin)
                scan.schoolCode?.let(binding.school::setText)
            }
            is SetupQrParser.Result.SchoolOnly -> {
                binding.school.setText(scan.schoolCode)
                showMessage(getString(R.string.setup_school_scanned))
            }
            is SetupQrParser.Result.BadAddress -> showMessage(getString(messageFor(scan.problem)))
            SetupQrParser.Result.NotASetupCode -> showMessage(getString(R.string.setup_error_not_setup_code))
        }
    }

    /** What was entered, or null after a message about what is wrong with it. */
    private fun read(): Entry? {
        fun refuse(message: Int): Entry? {
            showMessage(getString(message))
            return null
        }
        val server = when (val address = ServerUrl.parse(binding.server.text.toString())) {
            is ServerUrl.ParseResult.Invalid -> return refuse(messageFor(address.problem))
            is ServerUrl.ParseResult.Valid -> address.url
        }
        if (binding.mode.checkedRadioButtonId != R.id.mode_kiosk) {
            return Entry(AppConfig(server, schoolCode = null, kioskModeEnabled = false), newPin = null)
        }
        val school = SchoolCode.normalize(binding.school.text.toString()) ?: return refuse(R.string.setup_error_school)
        val pin = binding.pin.text.toString()
        val repeated = binding.pinRepeat.text.toString()
        val keepsPin = store.hasPin && pin.isEmpty() && repeated.isEmpty()
        if (!keepsPin) {
            when (PinRules.check(pin)) {
                PinRules.Problem.FORMAT -> return refuse(R.string.setup_error_pin_format)
                PinRules.Problem.TOO_SIMPLE -> return refuse(R.string.setup_error_pin_simple)
                PinRules.Problem.NONE -> Unit
            }
            if (pin != repeated) return refuse(R.string.setup_error_pin_repeat)
        }
        return Entry(AppConfig(server, school, kioskModeEnabled = true), pin.takeUnless { keepsPin })
    }

    private fun connect(entry: Entry) {
        showMessage(null)
        setBusy(true)
        val config = entry.config
        app.network.execute {
            val result = app.probe(config.serverUrl, config.schoolCode)
            handler.post {
                if (isFinishing || isDestroyed) return@post
                setBusy(false)
                if (result is ServerProbe.Result.Ready) {
                    save(entry, result.server)
                } else {
                    val failure = PageFailure.of(result) ?: PageFailure.UNREACHABLE
                    showMessage("${getString(failure.title)}. ${getString(failure.message)}")
                    binding.saveUntested.isVisible = true
                }
            }
        }
    }

    private fun save(entry: Entry, server: ServerUrl) {
        setBusy(true)
        app.disk.execute {
            // First the PIN: a kiosk without one could not be left.
            entry.newPin?.let(store::setPin)
            store.save(entry.config.copy(serverUrl = server))
            handler.post {
                setResult(RESULT_OK)
                finish()
            }
        }
    }

    private fun setBusy(busy: Boolean) {
        listOf(binding.save, binding.saveUntested, binding.scan).forEach { it.isEnabled = !busy }
        binding.save.setText(if (busy) R.string.connecting else R.string.setup_save)
    }

    private fun showMessage(text: String?) {
        binding.message.text = text
        binding.message.isVisible = text != null
        binding.saveUntested.isVisible = false
        if (text != null) binding.root.post { binding.root.smoothScrollTo(0, binding.message.top) }
    }

    private fun messageFor(problem: ServerUrl.Problem): Int = when (problem) {
        ServerUrl.Problem.EMPTY -> R.string.setup_error_empty
        ServerUrl.Problem.UNSUPPORTED_SCHEME -> R.string.setup_error_scheme
        ServerUrl.Problem.INVALID_ADDRESS -> R.string.setup_error_address
        ServerUrl.Problem.LOOPBACK -> R.string.setup_error_loopback
        ServerUrl.Problem.PUBLIC_CLEARTEXT -> R.string.setup_error_cleartext
    }

    companion object {
        internal const val KIOSK_TIMEOUT_MS = 180_000L
    }
}
