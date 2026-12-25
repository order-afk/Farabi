package app.farabi

import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.xmlpull.v1.XmlPullParser

@RunWith(RobolectricTestRunner::class)
class ManifestTest {
    private val context = RuntimeEnvironment.getApplication()

    @Test
    fun `asks for the network and the camera only`() {
        val info = context.packageManager.getPackageInfo("app.farabi", PackageManager.GET_PERMISSIONS)
        val asked = info.requestedPermissions.orEmpty().filterNot { it.startsWith("app.farabi.") }
        assertEquals(setOf("android.permission.INTERNET", "android.permission.CAMERA"), asked.toSet())
    }

    @Test
    fun `settings and exports stay out of backups`() {
        assertFalse(context.applicationInfo.flags and ApplicationInfo.FLAG_ALLOW_BACKUP != 0)
    }

    @Test
    fun `trusts the system's certificates and those the school installed`() {
        val parser = context.resources.getXml(R.xml.network_security_config)
        val sources = mutableListOf<String>()
        val elements = mutableSetOf<String>()
        while (parser.next() != XmlPullParser.END_DOCUMENT) {
            if (parser.eventType != XmlPullParser.START_TAG) continue
            elements += parser.name
            if (parser.name == "certificates") {
                sources += parser.getAttributeValue(null, "src")
                assertEquals(null, parser.getAttributeValue(null, "overridePins"))
            }
        }
        assertEquals(listOf("system", "user"), sources)
        assertEquals(setOf("network-security-config", "base-config", "trust-anchors", "certificates"), elements)
    }

    @Test
    fun `only the entry points are open to other apps`() {
        val flags = PackageManager.GET_ACTIVITIES or PackageManager.GET_RECEIVERS or PackageManager.GET_PROVIDERS or
            PackageManager.GET_SERVICES or PackageManager.MATCH_DISABLED_COMPONENTS
        val info = context.packageManager.getPackageInfo("app.farabi", flags)
        val components = info.activities.orEmpty().toList() + info.receivers.orEmpty() + info.providers.orEmpty() + info.services.orEmpty()
        assertEquals(
            setOf(
                "app.farabi.web.MainActivity",
                "app.farabi.kiosk.KioskHome",
                "app.farabi.kiosk.FarabiDeviceAdminReceiver",
            ),
            components.filter { it.exported && it.name.startsWith("app.farabi.") }.map { it.name }.toSet(),
        )
    }
}
