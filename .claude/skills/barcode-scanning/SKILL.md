---
name: barcode-scanning
description: Three-tier barcode contract (ISBN, Asset Code, Student Card), unified parser in packages/farabi-shared, Web USB HID keyboard hook, and Android ML Kit scanner rules.
---

# Barcode Scanning & Input Contract

This skill governs all barcode/QR parsing and scanner hardware integrations across Web (`apps/farabi-web`) and Android (`apps/farabi-mobile`).

## 1. Three-Tier Barcode Contract
1. **ISBN (Bibliographic):** `EAN-13` (13 digits, `978`/`979` prefix) or `ISBN-10` (10 characters). Always normalize valid `ISBN-10` inputs to `ISBN-13` with recalculated check digit.
2. **Asset Code (Physical Copy):** `Code 128` alphanumeric `asset_number` (e.g., `FRB-2026-000142` or school-defined alphanumeric code). Matches `copies.asset_number`.
3. **Student Card (Member Identity):** `QR` or `Code 128` encoding a revocable random token prefixed with `frb_card_` (e.g., `frb_card_9f8a7b6c...`). Never encode T.C. Kimlik No or raw personal data.

## 2. Unified Parser (`packages/farabi-shared/src/barcode.ts`)
- Implement a single pure, zero-dependency TypeScript parser in `packages/farabi-shared/src/barcode.ts` used by both Web and Mobile/API.
- Input: raw scanned string (trim whitespace, strip control characters).
- Output: discriminated union:
  - `{ type: "student_card"; token: string }`
  - `{ type: "isbn"; isbn13: string; raw: string }`
  - `{ type: "asset_code"; assetNumber: string }`
  - `{ type: "unknown"; raw: string; reason: string }`
- Reject corrupted `EAN-13` / `ISBN-10` check digits cleanly as `unknown` (never silently accept invalid ISBN checksums).

## 3. Web USB HID Keyboard Hook (`apps/farabi-web`)
Physical USB barcode scanners emulate rapid keyboard input followed by `Enter`:
- **Timing threshold:** Detect scanner bursts where inter-keystroke delay is `< 50 ms` and terminated by `Enter` (or `Tab`).
- **Focus-resilient:** Capture bursts globally on circulation/inventory views even if a specific `<input>` is not focused, **without** hijacking or corrupting normal human typing inside `<input>`, `<textarea>`, or `<select>` elements.
- Clear/ignore stray modifier keys and prevent default form submission when routing a scanner burst directly to the circulation handler.

## 4. Android Native Scanner (`@capacitor-mlkit/barcode-scanning`)
- Restrict supported symbologies strictly to:
  - `EAN_13`
  - `EAN_8`
  - `CODE_128`
  - `QR_CODE`
- **UX & Hardware Controls:**
  - Provide a torch/flashlight toggle for low-light library shelves.
  - Trigger haptic vibration and subtle audio feedback on successful decode.
  - Apply a **`1200 ms` debounce** between identical/consecutive scans to prevent duplicate API calls.
  - Handle camera permission denial gracefully with a Turkish (`tr-TR`) recovery prompt and direct shortcut to Android app settings, plus a manual code-entry fallback.
