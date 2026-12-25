# FARABİ — Engineering & Agent Constitution

**FARABİ (Bilgiyle Geleceğe)** is a multi-tenant School Library Management & Student Platform for Web (Windows/Linux) and Android (thin Kotlin WebView wrapper), starting with its first pilot at **Farabi Anadolu Lisesi (Düzce, Türkiye)** and designed to scale locally and nationally.

## Architectural Constants
- **Architecture:** Modular Monolith (`apps/farabi-api`, `apps/farabi-web`, `apps/farabi-android`, `packages/farabi-shared`). Do not introduce microservices, Redis, Kafka, or Kubernetes.
- **Android:** No full native UI rewrite; only the thin Kotlin WebView wrapper in `apps/farabi-android` (`minSdk = 24`, `targetSdk = 35`) is permitted. No Google Play Services, ML Kit, or other proprietary SDKs.
- **Tech Stack:** Fastify + TypeScript + Drizzle ORM + PostgreSQL 16 + Zod | React + Vite + Tailwind CSS | Kotlin + Android WebView + CameraX + ZXing.
- **Hosting Model:** On-premise 64-bit Linux server (Docker Compose) at the school, portable to a single centralized Linux server/VPS later. Avoid mandatory third-party cloud dependencies.
- **End-User UI Language:** Turkish (`tr-TR`, date format `DD.MM.YYYY`). Repository documentation and agent skill files remain in English unless requested otherwise.

## Non-Negotiable Guardrails
1. **Material ≠ Copy:** Bibliographic records (`catalog_records` / `school_materials`) and physical book copies (`copies`) must never be merged. Circulation (loan, return, inventory, damage) always operates on `copy_id`.
2. **Strict Tenant Isolation:** Every school-scoped table includes `school_id`. Never write a query without scoping to the authenticated user's `school_id`.
3. **KVKK & Data Minimization:** Never request, store, or log Turkish National ID numbers (`T.C. Kimlik No`). Digital student cards must only encode revocable random tokens (`card_token`).
4. **No Hard Deletes on History:** Never physically delete students or copies with historical records; use `is_active = false` or `deleted_at` soft-delete semantics.
5. **Legacy Hardware Budget:** The pilot library client PC has 2.96 GB usable RAM, 64 MB VRAM, and an HDD. Never ship heavy CSS animations, blur filters, large JS bundles, or unpaginated tables.
6. **Synthetic Test Data Only:** Never commit real student names, IDs, or school records into seeds, fixtures, or tests.

## Domain Skills (`skills/`)
Read the relevant skill file before making changes in its area:
- Library business rules & MEB alignment: `skills/library-domain/SKILL.md`
- API, Drizzle schema & migrations: `skills/api-database/SKILL.md`
- ISBN, Asset Code, QR & USB HID barcode handling: `skills/barcode-scanning/SKILL.md`
- Android wrapper & kiosk builds: `skills/capacitor-android/SKILL.md`
- Web UI, legacy performance & label printing: `skills/web-interface/SKILL.md`
- Auth, RBAC, KVKK & security: `skills/security-privacy/SKILL.md`
- Vitest, Playwright & Maestro automation: `skills/test-automation/SKILL.md`

- Cloud-session AI routing & token efficiency protocol: `docs/AI_ROUTING.md`

> Whenever you edit any file under `skills/`, run `pnpm run skills:sync` to keep `.github/skills/`, `.claude/skills/`, and `.agent/skills/` synchronized.