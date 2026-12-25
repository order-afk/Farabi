package app.farabi.config

import android.annotation.SuppressLint
import android.content.Context
import android.content.SharedPreferences
import app.farabi.net.SchoolCode
import app.farabi.net.ServerUrl
import app.farabi.security.PinHasher
import app.farabi.security.PinThrottle

sealed interface PinCheck {
    data object Correct : PinCheck
    data object Wrong : PinCheck
    data class Locked(val remainingMs: Long) : PinCheck
}

/** The app's settings, in its private storage and outside of backups. Holds the PIN only as a salted hash. */
class ConfigStore(context: Context, private val hasher: PinHasher = PinHasher()) {
    private val preferences = context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    val hasPin: Boolean get() = preferences.contains(PIN_HASH)

    val throttle: PinThrottle
        get() = PinThrottle(preferences.getInt(PIN_FAILURES, 0), preferences.getLong(PIN_LAST_FAILURE, 0))

    /** Null before the first setup, and when what is stored could not work. */
    fun load(): AppConfig? {
        val address = ServerUrl.parse(preferences.getString(SERVER_URL, null) ?: return null)
        val server = (address as? ServerUrl.ParseResult.Valid)?.url ?: return null
        val school = preferences.getString(SCHOOL_CODE, null)?.let(SchoolCode::normalize)
        val kiosk = preferences.getBoolean(KIOSK_MODE, false)
        if (kiosk && (school == null || !hasPin)) return null
        return AppConfig(server, school, kiosk)
    }

    fun save(config: AppConfig) = write {
        putString(SERVER_URL, config.serverUrl.origin)
        putString(SCHOOL_CODE, config.schoolCode)
        putBoolean(KIOSK_MODE, config.kioskModeEnabled)
    }

    /** Slow on purpose; not for the main thread. */
    fun setPin(pin: String) {
        val hash = hasher.hash(pin)
        write {
            putString(PIN_HASH, hash)
            putThrottle(PinThrottle())
        }
    }

    /** Slow on purpose; not for the main thread. */
    fun checkPin(pin: String, now: Long): PinCheck {
        val before = throttle
        before.remainingMs(now).let { if (it > 0) return PinCheck.Locked(it) }
        // Counted before the check, so that stopping the app in between gives no free attempt.
        write { putThrottle(before.afterFailure(now)) }
        val stored = preferences.getString(PIN_HASH, null) ?: return PinCheck.Wrong
        if (!hasher.verify(pin, stored)) return PinCheck.Wrong
        write { putThrottle(PinThrottle()) }
        return PinCheck.Correct
    }

    private fun SharedPreferences.Editor.putThrottle(throttle: PinThrottle) {
        putInt(PIN_FAILURES, throttle.failures)
        putLong(PIN_LAST_FAILURE, throttle.lastFailureAt)
    }

    /** Written before it returns, so that cutting the power gives no free PIN attempt. */
    @SuppressLint("ApplySharedPref")
    private fun write(change: SharedPreferences.Editor.() -> Unit) {
        preferences.edit().apply(change).commit()
    }

    companion object {
        internal const val FILE = "farabi_config"
        private const val SERVER_URL = "server_url"
        private const val SCHOOL_CODE = "school_code"
        private const val KIOSK_MODE = "kiosk_mode_enabled"
        private const val PIN_HASH = "pin_hash"
        private const val PIN_FAILURES = "pin_failures"
        private const val PIN_LAST_FAILURE = "pin_last_failure_at"
    }
}
