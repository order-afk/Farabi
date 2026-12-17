---
name: capacitor-android
description: Thin Capacitor Android wrapper architecture, configurable school LAN server URL, Network Security Config for RFC1918 cleartext, offline inventory queue, and secure token storage.
---

# Capacitor & Android Build Guidelines

This skill governs `apps/farabi-mobile` and Android packaging for **FARABİ**.

## 1. Thin Capacitor Shell Architecture
- `apps/farabi-mobile` must wrap the built web bundle from `apps/farabi-web/dist` via Capacitor.
- **No duplicated UI or business logic:** Do not create a separate native Kotlin app or duplicate React screens inside `apps/farabi-mobile`. Platform-specific capabilities (ML Kit barcode scanning, haptic feedback, secure storage, LAN URL configuration) must be accessed through small, clean capability adapters.

## 2. On-Premise School LAN Server Configuration
- Because the pilot server runs on-premise at the school (e.g., `http://192.168.1.50:3000` or `http://farabi.local:3000`), the mobile app must allow configuring and persisting the **School Server URL** (*Okul Sunucu Adresi*) from the login/settings screen and testing `GET /health` before authenticating.
- **Android Network Security Config (`network_security_config.xml`):**
  - Never enable global `cleartextTrafficPermitted="true"` for arbitrary public internet domains.
  - Restrict cleartext HTTP strictly to private RFC1918 LAN ranges / local development (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `localhost`, `127.0.0.1`, `.local`) while enforcing HTTPS for any public hostname.

## 3. Offline Inventory Queue & Digital Student Card Cache
- **Offline Inventory Scan Queue:** Librarians/duty students scanning shelves in areas with weak Wi-Fi must be able to queue `asset_number` scans locally (persisted across app restarts) and batch-sync them to `apps/farabi-api` once LAN connectivity returns.
- **Locally Cached Digital Student Card:** Cache the authenticated student's `card_token` (and minimal display info: name, school number, grade/section) securely on-device so the student can display their QR/Code 128 digital library card even when offline.

## 4. Security & Build Hygiene
- **Minimum SDK:** Target **Android API 28+** (Android 9+) as `minSdkVersion`.
- **Secure Token Storage:** Store JWT refresh tokens and cached `card_token` in encrypted/secure native preferences (not plain `localStorage` if avoidable, or via Capacitor Preferences/Secure Storage plugin).
- **No Committed Secrets:** Never commit `.keystore`, `.jks`, `google-services.json`, or signing passwords to git. Signing credentials belong in GitHub Actions Secrets / local untracked `.env` only.
