---
name: capacitor-android
description: Thin Kotlin WebView wrapper (apps/farabi-android) with Normal and Kiosk mode, configurable school LAN server URL, Network Security Config and cleartext rules, camera and download bridges, offline inventory queue, and secure token storage.
---

# Android Wrapper & Build Guidelines

This skill governs `apps/farabi-android` and Android packaging for **FARABİ**. Setup and tablet provisioning: `docs/android-kiosk.md`.

## 1. Thin WebView Shell Architecture
- **Scope:** No full native UI rewrite; only the thin Kotlin WebView wrapper in `apps/farabi-android` (`minSdk = 24`, `targetSdk = 35`) is permitted.
- The wrapper opens the web interface from the school server in one WebView; it bundles no copy of `apps/farabi-web`.
- **No duplicated UI or business logic:** Do not rebuild React screens in Kotlin. Native screens are limited to server setup, the setup QR scanner, the connection error screen, and the kiosk administrator dialog.
- **No proprietary code:** No Google Play Services, ML Kit, Firebase, analytics, or crash reporters. `verifyDebugOpenSourceDependencies` / `verifyReleaseOpenSourceDependencies` fail the build for any library that is not on the allowlist in `app/build.gradle.kts`. The setup QR scanner uses CameraX and ZXing; barcode scanning in the web interface stays the web app's own scanner.
- **Kiosk isolation:** In kiosk mode the WebView may only open `/?kiosk={schoolCode}`. The download bridge, the file chooser, and the camera stay off (`WebFeatures.kt`).

## 2. On-Premise School LAN Server Configuration
- Because the pilot server runs on-premise at the school (e.g., `http://192.168.1.50:3000` or `http://farabi.local:3000`), the mobile app must allow configuring and persisting the **School Server URL** (*Okul Sunucu Adresi*) from the login/settings screen and testing `GET /health` before authenticating.
- **Android Network Security Config (`network_security_config.xml`):**
  - The file cannot name address ranges, so it permits cleartext and `ServerUrl.kt` enforces the limit: cleartext HTTP only for private addresses (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`), `.local`, `.lan`, and single-label host names; HTTPS for any public hostname. Never loosen one without the other.
  - Trust `system` and `user` certificates, so that the school's own root certificate works. Never call `SslErrorHandler.proceed()`.

## 3. Offline Inventory Queue & Digital Student Card Cache
- **Offline Inventory Scan Queue:** Librarians/duty students scanning shelves in areas with weak Wi-Fi must be able to queue `asset_number` scans locally (persisted across app restarts) and batch-sync them to `apps/farabi-api` once LAN connectivity returns.
- **Locally Cached Digital Student Card:** Cache the authenticated student's `card_token` (and minimal display info: name, school number, grade/section) securely on-device so the student can display their QR/Code 128 digital library card even when offline.

## 4. Security & Build Hygiene
- **SDK levels:** `minSdk = 24` (Android 7.0), `targetSdk = 35`.
- **Kiosk PIN:** Store only a salted PBKDF2-HMAC-SHA256 hash, never the PIN.
- **Secure Token Storage:** Store JWT refresh tokens and cached `card_token` in encrypted/secure native preferences (not plain `localStorage` if avoidable, or via Capacitor Preferences/Secure Storage plugin).
- **No Committed Secrets:** Never commit `.keystore`, `.jks`, `google-services.json`, or signing passwords to git. Signing credentials belong in GitHub Actions Secrets / local untracked `.env` only.
