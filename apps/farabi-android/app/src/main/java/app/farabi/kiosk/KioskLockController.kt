package app.farabi.kiosk

import android.app.Activity
import android.app.ActivityManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build

/**
 * Locks the tablet to this app. As Device Owner that is Android's Lock Task Mode, which nobody can leave
 * without the PIN. Otherwise it is only screen pinning, which Android lets everybody end.
 */
class KioskLockController(private val activity: Activity) {
    private val policies = activity.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
    private val activities = activity.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    private val packageName = activity.packageName
    private val admin = ComponentName(activity, FarabiDeviceAdminReceiver::class.java)
    private val home = ComponentName(packageName, "app.farabi.kiosk.KioskHome")
    private var prepared = false
    private var pinningOffered = false

    val isDeviceOwner: Boolean get() = policies.isDeviceOwnerApp(packageName)

    private val isLocked: Boolean get() = activities.lockTaskModeState != ActivityManager.LOCK_TASK_MODE_NONE

    /** Call while the activity is in the foreground. */
    fun enter() {
        if (isDeviceOwner) {
            if (!prepared) prepare()
        } else {
            // Android asks the person to confirm; whoever refuses is not asked at every return to the app.
            if (pinningOffered) return
            pinningOffered = true
        }
        if (isLocked) return
        try {
            activity.startLockTask()
        } catch (_: IllegalArgumentException) {
            // Not in the foreground any more. The next enter() tries again as Device Owner.
        }
    }

    /** Unlocks for the administrator's settings; [enter] locks again. */
    fun pause() {
        pinningOffered = false
        if (isLocked) activity.stopLockTask()
    }

    /** Unlocks the tablet and makes it an ordinary one again. */
    fun leave() {
        pause()
        if (!isDeviceOwner) return
        prepared = false
        policies.clearPackagePersistentPreferredActivities(admin, packageName)
        setHomeEnabled(false)
        policies.setKeyguardDisabled(admin, false)
        policies.setLockTaskPackages(admin, emptyArray())
    }

    fun giveUpDeviceOwner() {
        leave()
        // Deprecated without a successor for apps; the alternative is to reset the tablet.
        @Suppress("DEPRECATION")
        policies.clearDeviceOwnerApp(packageName)
    }

    private fun prepare() {
        policies.setLockTaskPackages(admin, arrayOf(packageName))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            // Only the power menu, so that the tablet can be shut down properly. No Home, recents or notifications.
            policies.setLockTaskFeatures(admin, DevicePolicyManager.LOCK_TASK_FEATURE_GLOBAL_ACTIONS)
        }
        // As the home screen, the app comes back by itself after a restart.
        setHomeEnabled(true)
        val homeScreen = IntentFilter(Intent.ACTION_MAIN).apply {
            addCategory(Intent.CATEGORY_HOME)
            addCategory(Intent.CATEGORY_DEFAULT)
        }
        policies.addPersistentPreferredActivity(admin, homeScreen, home)
        policies.setKeyguardDisabled(admin, true)
        prepared = true
    }

    private fun setHomeEnabled(enabled: Boolean) {
        val state = if (enabled) {
            PackageManager.COMPONENT_ENABLED_STATE_ENABLED
        } else {
            PackageManager.COMPONENT_ENABLED_STATE_DISABLED
        }
        activity.packageManager.setComponentEnabledSetting(home, state, PackageManager.DONT_KILL_APP)
    }
}
