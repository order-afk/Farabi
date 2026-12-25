# FARABİ — Android App & Kiosk Tablet Guide

`apps/farabi-android` is a thin Android wrapper around the web interface of your school's FARABİ server. One APK has two modes:

| Mode | What it opens | For |
| --- | --- | --- |
| **Normal** | The full web interface with login, camera barcode scanning, file uploads and PDF/Excel downloads | Librarians, teachers, students |
| **Kiosk** (*Teneffüs Raf Bulucu*) | Only `/?kiosk=<school code>`, without login | A shared tablet in the library |

The app needs Android 7.0 or later (API 24) and no Google Play Services. It contains no analytics, crash reporters or proprietary SDKs, and it connects to your school's server only.

> **This is a test build, not a release.** Read [Signing keys and updates](#7-signing-keys-and-updates) before you roll the app out to more than one test tablet.

## 1. Requirements

- A running FARABİ server on the school network: [lan-deployment.md](lan-deployment.md).
- **Android System WebView based on Chromium 111 or later.** Tablets without Google Play often ship an older one and do not update it by themselves. The setup screen warns you if yours is too old. Update it through the manufacturer's software update or app store.
- For camera barcode scanning: the server's HTTPS address (`https://<LAN_IP>:8443`, `--with-tls`). Browsers and WebViews give no camera to a page served over plain HTTP.
- For the kiosk: the school admin must allow it in FARABİ (*Girişsiz Teneffüs Raf Bulucu (Kiosk) ekranına izin ver*).

## 2. Build and install

Every pull request that touches the app has a debug APK under **Actions → Android CI → farabi-android-debug**. To build it yourself you need JDK 17 or later (CI uses 21) and the Android SDK:

```bash
cd apps/farabi-android
export ANDROID_HOME=/path/to/android-sdk
./gradlew testDebugUnitTest lintDebug assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Never commit `local.properties`; use `ANDROID_HOME`.

## 3. Install the school's root certificate (HTTPS)

If your server uses the certificate from `scripts/ops/setup-lan-tls.sh`, each tablet must trust the school's root certificate once.

1. Copy `docker/tls/farabi-lan-ca.crt` from the server to the tablet, for example by USB. Copy only this file. The `.key` files must never leave the server.
2. On the tablet open **Ayarlar → Güvenlik → Şifreleme ve kimlik bilgileri → Sertifika yükle → CA sertifikası**. The names differ a little between manufacturers; searching the settings for "sertifika" finds it.
3. Confirm Android's warning and choose the file.

The app trusts Android's own certificates and the ones installed this way. It never skips a certificate error. If you see **Güvenli bağlantı kurulamadı**, the certificate is missing or expired, the address is not in it, or the tablet's date is wrong.

Some Android versions ask for a screen lock before they install a certificate. The tablet then also asks for that lock after each restart, before the kiosk appears.

## 4. Connect the app

On the first start the app asks for the server address. You can type it or scan a QR code with **Karekod Okut**:

- a shelf sticker that FARABİ printed. It holds the server address and the school code, as long as it was printed from the address that the tablets use;
- your own code, for example `qrencode -o kurulum.png 'https://192.168.1.50:8443/?kiosk=DZC-ORNEK-AL'`.

`http://` works only for addresses on the school network (private IP addresses, `.local`, `.lan` and names without a dot). Any other server needs `https://`. If the server redirects to its own HTTPS address, the app follows and remembers it.

To come back to the settings, tap the **top left corner of the screen 8 times** quickly. This also works while the server is unreachable.

## 5. Kiosk mode

Choose **Kiosk** in the setup, then enter the school code and an administrator PIN of 6–12 digits. The app stores only a salted hash of the PIN. After five wrong attempts it makes you wait, longer each time, up to 15 minutes.

In kiosk mode:

- only the shelf finder opens; every other page, including the login form, brings the kiosk back;
- downloads, file uploads and the camera are off;
- the screen stays on, and the app reconnects by itself when the server comes back.

Eight taps in the top left corner and the PIN open **Kiosk yönetimi**, where you can change the settings or leave the kiosk.

> **Write the PIN down and keep it safe.** On a tablet with full lock, a forgotten PIN means a factory reset.

### Without full lock

The app then uses Android's screen pinning (*ekran sabitleme*). Android asks for confirmation once, and **anybody can end it** by holding Back and Overview. After a restart someone must open the app again. Use this only where the tablet is supervised.

### Full lock (Device Owner)

As Device Owner the app uses Android's Lock Task Mode: no Home, no recent apps, no notifications, and the kiosk starts by itself after a restart. Only the power menu stays available.

Do this on a tablet that belongs to the library and is used for nothing else:

1. Reset the tablet to factory settings. Skip every account during the setup: Android refuses the command below if an account exists.
2. Turn on **Geliştirici seçenekleri → USB hata ayıklama**, connect the tablet to a computer and allow the connection.
3. Install the APK and make it the Device Owner:

   ```bash
   adb install app-debug.apk
   adb shell dpm set-device-owner app.farabi/.kiosk.FarabiDeviceAdminReceiver
   ```

   It should answer `Success: Device owner set to package app.farabi`.
4. Install the school's root certificate (section 3) **before** you turn the kiosk on.
5. Open the app and set up the kiosk. The setup screen should say *Tam kilit etkin*.
6. Turn USB debugging off again.

## 6. Remove the full lock

Android does not let you uninstall a Device Owner app. Open **Kiosk yönetimi** (8 taps and the PIN) and choose **Cihaz sahipliğini kaldır**. After that the app can be uninstalled like any other. Without the PIN, only a factory reset helps.

## 7. Signing keys and updates

Android installs an update only if it is signed with the same key as the installed app.

- **Debug APKs from CI are signed with a new key in every run.** They cannot update each other. You must uninstall the old one first, which deletes its settings, and a Device Owner tablet must first go through section 6.
- **Do not provision several tablets with a debug APK.** Create a permanent release key first, keep it outside of the repository and back it up. If the key is lost, every tablet must be reset to move to a new one.
- `./gradlew assembleRelease` builds a smaller, unsigned APK that must be signed with that key.

## 8. Good to know

- **Downloads:** the app offers *Kaydet*, *Yazdır* (PDF only), *Aç* and *Paylaş*. Printing needs a print service for your printer on the tablet. Files are limited to 25 MB. Temporary copies are deleted when the app next starts.
- **Shared tablets in Normal mode:** the login stays until someone logs out, as in a browser.
- **Switching to kiosk mode** ends any login on that tablet.

| Message | Meaning |
| --- | --- |
| Okul sunucusuna ulaşılamıyor | Wrong Wi-Fi, server off, or firewall (`8080/tcp`, `8443/tcp`) |
| Güvenli bağlantı kurulamadı | See section 3 |
| Sunucu hazırlanıyor | The web server answers, but the API or database is not ready yet |
| Bu adreste FARABİ bulunamadı | Another device or port answers at this address |
| Raf bulucu bu okul için açık değil | Wrong school code, or the kiosk is not allowed in FARABİ's settings |

## 9. Checklist for a real tablet

The automated tests cover the rules above without a device. These points need real hardware. Test them on the tablet model you will use, before every rollout.

- [ ] **Setup QR:** a printed shelf sticker is recognised; the camera picture is upright and undistorted in portrait and landscape.
- [ ] **LAN certificate:** without `farabi-lan-ca.crt` the app shows *Güvenli bağlantı kurulamadı* and offers no way around it. After installing it, `https://<LAN_IP>:8443` opens.
- [ ] **Camera barcode scan:** in Normal mode over HTTPS, *Kamera* on the circulation desk asks for permission, stays open while Android asks, and reads an ISBN.
- [ ] **Camera refused:** after refusing the permission, the app explains how to allow it.
- [ ] **Excel export:** *Kaydet* stores a file that opens in a spreadsheet app.
- [ ] **PDF labels:** *Yazdır* shows the preview and prints an A4 page at the correct size.
- [ ] **File upload:** an Excel import and a cover image can be chosen.
- [ ] **Device Owner:** `adb shell dpm set-device-owner …` succeeds, and Home, recent apps and notifications are blocked in kiosk mode.
- [ ] **Restart:** the kiosk starts by itself after a reboot and after pulling the power.
- [ ] **Network loss:** with Wi-Fi off, a restarted kiosk shows the app's own message, never the browser's error page, and recovers by itself.
- [ ] **Kiosk exit:** *Giriş Ekranına Dön* brings the kiosk back within a few seconds.
- [ ] **Administrator:** 8 taps ask for the PIN; a wrong PIN does not get through; *Kiosktan çık* restores Home and notifications.
- [ ] **Release of Device Owner:** *Cihaz sahipliğini kaldır* works, and the app can be uninstalled afterwards.
- [ ] **Long run:** the kiosk still answers after a full school day.
- [ ] **Release key:** the APK is signed with the permanent key (section 7), not with a debug key.
