package app.farabi.kiosk

import android.app.admin.DeviceAdminReceiver

/**
 * Lets the app become Device Owner on a tablet that belongs to the library:
 * `adb shell dpm set-device-owner app.farabi/.kiosk.FarabiDeviceAdminReceiver`
 */
class FarabiDeviceAdminReceiver : DeviceAdminReceiver()
