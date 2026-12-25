package app.farabi.kiosk

import android.app.Activity
import android.app.AlertDialog
import android.os.Handler
import android.os.Looper
import android.text.InputFilter
import android.text.InputType
import android.view.WindowManager
import android.widget.EditText
import android.widget.FrameLayout
import app.farabi.R
import app.farabi.config.ConfigStore
import app.farabi.config.PinCheck
import java.util.concurrent.Executor

/** The PIN prompt behind the hidden corner of the kiosk, and what an administrator can do there. */
class AdminDialogs(
    private val activity: Activity,
    private val store: ConfigStore,
    private val background: Executor,
    private val listener: Listener,
) {
    interface Listener {
        fun onKioskSettings()
        fun onKioskExit()
        fun onGiveUpDeviceOwner()
    }

    private val handler = Handler(Looper.getMainLooper())
    private var open: AlertDialog? = null

    fun askForPin(isDeviceOwner: Boolean) {
        if (open != null) return
        val pin = EditText(activity).apply {
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            filters = arrayOf(InputFilter.LengthFilter(12))
            contentDescription = activity.getString(R.string.pin_prompt)
        }
        val margin = activity.resources.getDimensionPixelSize(R.dimen.dialog_margin)
        val frame = FrameLayout(activity).apply { setPadding(margin, margin / 2, margin, 0) }
        frame.addView(pin)
        val dialog = AlertDialog.Builder(activity)
            .setTitle(R.string.pin_prompt)
            .setView(frame)
            .setPositiveButton(R.string.pin_confirm, null)
            .setNegativeButton(R.string.cancel, null)
            .create()
        dialog.window?.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE)
        show(dialog)

        val confirm = dialog.getButton(AlertDialog.BUTTON_POSITIVE)
        confirm.setOnClickListener {
            confirm.isEnabled = false
            val typed = pin.text.toString()
            background.execute {
                val result = store.checkPin(typed, System.currentTimeMillis())
                handler.post {
                    if (open !== dialog) return@post
                    confirm.isEnabled = true
                    pin.text.clear()
                    when (result) {
                        PinCheck.Correct -> {
                            dialog.dismiss()
                            showActions(isDeviceOwner)
                        }
                        PinCheck.Wrong -> pin.error = activity.getString(R.string.pin_wrong)
                        is PinCheck.Locked -> pin.error =
                            activity.getString(R.string.pin_locked, formatWait(result.remainingMs))
                    }
                }
            }
        }
    }

    fun close() {
        open?.dismiss()
    }

    private fun showActions(isDeviceOwner: Boolean) {
        val actions = buildList<Pair<Int, () -> Unit>> {
            add(R.string.admin_settings to listener::onKioskSettings)
            add(R.string.admin_exit to listener::onKioskExit)
            if (isDeviceOwner) add(R.string.admin_give_up_owner to ::confirmGivingUpOwner)
        }
        show(
            AlertDialog.Builder(activity)
                .setTitle(R.string.admin_title)
                .setItems(actions.map { activity.getString(it.first) }.toTypedArray()) { dialog, index ->
                    dialog.dismiss()
                    actions[index].second()
                }
                .setNegativeButton(R.string.cancel, null)
                .create(),
        )
    }

    private fun confirmGivingUpOwner() = show(
        AlertDialog.Builder(activity)
            .setTitle(R.string.admin_give_up_owner)
            .setMessage(R.string.admin_give_up_owner_message)
            .setPositiveButton(R.string.admin_give_up_owner_confirm) { _, _ -> listener.onGiveUpDeviceOwner() }
            .setNegativeButton(R.string.cancel, null)
            .create(),
    )

    /** Closes by itself, so that nobody finds an open administrator's screen. */
    private fun show(dialog: AlertDialog) {
        val timeout = Runnable { dialog.dismiss() }
        open = dialog
        dialog.setOnDismissListener {
            handler.removeCallbacks(timeout)
            if (open === dialog) open = null
        }
        dialog.show()
        handler.postDelayed(timeout, TIMEOUT_MS)
    }

    private fun formatWait(ms: Long): String {
        val seconds = (ms + 999) / 1_000
        return if (seconds < 60) "$seconds sn" else "${(seconds + 59) / 60} dk"
    }

    private companion object {
        const val TIMEOUT_MS = 60_000L
    }
}
