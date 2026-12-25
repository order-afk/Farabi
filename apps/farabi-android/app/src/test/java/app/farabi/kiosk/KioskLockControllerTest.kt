package app.farabi.kiosk

import android.app.Activity
import android.app.ActivityManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [24, 35])
class KioskLockControllerTest {
    private val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val policies = activity.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
    private val activities = activity.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    private val admin = ComponentName(activity, FarabiDeviceAdminReceiver::class.java)
    private val home = ComponentName(activity, "app.farabi.kiosk.KioskHome")
    private val lock = KioskLockController(activity)

    private fun homeState() = activity.packageManager.getComponentEnabledSetting(home)

    @Test
    fun `the Device Owner command names the real receiver`() {
        assertEquals("app.farabi/.kiosk.FarabiDeviceAdminReceiver", admin.flattenToShortString())
        val receiver = activity.packageManager.getReceiverInfo(admin, PackageManager.GET_META_DATA)
        assertEquals(android.Manifest.permission.BIND_DEVICE_ADMIN, receiver.permission)
        assertTrue(receiver.metaData.containsKey("android.app.device_admin"))
    }

    @Test
    fun `a Device Owner locks the tablet fully and starts with it`() {
        shadowOf(policies).setDeviceOwner(admin)
        assertTrue(lock.isDeviceOwner)
        lock.enter()
        assertTrue(policies.isLockTaskPermitted("app.farabi"))
        assertEquals(PackageManager.COMPONENT_ENABLED_STATE_ENABLED, homeState())
        assertEquals(ActivityManager.LOCK_TASK_MODE_LOCKED, activities.lockTaskModeState)
    }

    @Test
    fun `leaving undoes all of it`() {
        shadowOf(policies).setDeviceOwner(admin)
        lock.enter()
        lock.leave()
        assertFalse(policies.isLockTaskPermitted("app.farabi"))
        assertEquals(PackageManager.COMPONENT_ENABLED_STATE_DISABLED, homeState())
        assertEquals(ActivityManager.LOCK_TASK_MODE_NONE, activities.lockTaskModeState)
    }

    @Test
    fun `without Device Owner it only pins the screen`() {
        assertFalse(lock.isDeviceOwner)
        lock.enter()
        assertFalse(policies.isLockTaskPermitted("app.farabi"))
        assertEquals(PackageManager.COMPONENT_ENABLED_STATE_DEFAULT, homeState())
    }

    @Test
    fun `asks for screen pinning only once, so a refusal does not come back at every return`() {
        lock.enter()
        shadowOf(activities).setLockTaskModeState(ActivityManager.LOCK_TASK_MODE_NONE)
        lock.enter()
        assertEquals(ActivityManager.LOCK_TASK_MODE_NONE, activities.lockTaskModeState)
    }

    @Test
    fun `unlocks the tablet before it gives up Device Owner`() {
        shadowOf(policies).setDeviceOwner(admin)
        lock.enter()
        lock.giveUpDeviceOwner()
        // Robolectric does not simulate clearDeviceOwnerApp itself; docs/android-kiosk.md has it to check on a tablet.
        assertFalse(policies.isLockTaskPermitted("app.farabi"))
        assertEquals(PackageManager.COMPONENT_ENABLED_STATE_DISABLED, homeState())
        assertEquals(ActivityManager.LOCK_TASK_MODE_NONE, activities.lockTaskModeState)
    }
}
