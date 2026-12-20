# FARABİ (Bilgiyle Geleceğe) — v2.2.0

**FARABİ** is a multi-tenant **School Library Management & Student Platform** built for on-premise, isolated school LANs (**Pardus 23 / Debian 12**, including legacy 3–4 GB RAM PCs with HDD storage). It is designed for **Farabi Anadolu Lisesi (Düzce, Türkiye)** and portable to a single centralized Linux server/VPS.

**Status:** **v2.2.0 — Production-ready** for school LAN deployment (Phases 1–4, Modern Academic Library UI/UX, Student Reading Platform, v2.1 Identity/Covers/Reading Culture, and v2.2 Physical Shelves/QR Stickers/Kiosk complete). See [CHANGELOG.md](CHANGELOG.md) for the full release summary.

> End-user UI is in Turkish (`tr-TR`, `DD.MM.YYYY`). Repository documentation remains in English.

## Key Features (Phases 1–4, v2.0.0–v2.2.0)

- **Authentication, RBAC & Multi-Tenancy:** School-isolated `school_id` scoping, Argon2id passwords, rotating `HttpOnly` refresh cookies with reuse detection, 5 roles (`school_admin`, `librarian`, `student_assistant`, `student`, `teacher`), and append-only non-PII `audit_logs`.
- **Catalog, Inventory & USB HID Scanning:** Strict `Material != Copy` model, units and shelf locations, automatic/manual asset barcodes, keyboard-wedge USB HID scanner lookup, and Turkish-aware search.
- **Circulation & FIFO Reservations:** Atomic 2-scan checkout, 1-scan return, renewal limits, overdue checks, and transactional FIFO reservation queues with automatic promotion on return.
- **MEB Excel Transfer & Offline Label Printing:** MEB 6-column `.xlsx` preview/commit import & export with formula-injection neutralization, plus offline A4 Code 128 book label PDFs using bundled `DejaVuSans` Turkish UTF-8 fonts.
- **Student Registry & Digital Library Cards:** Staff student CRUD, revocable cryptographic card tokens (`frb_card_` + 24-byte `base64url`), automatic revocation on rotation/deactivation, and printable A4 2×4 student card PDFs.
- **Mobile-First Student Experience:** Pure offline TypeScript ISO/IEC 15417 Code 128B SVG renderer, dark-mode-safe white quiet zone, full-screen `Okutma Modu (Büyüt)`, and zero-overflow mobile bottom navigation (`375×812`).
- **Reports, Policy Settings & Safe Backups:** Overview KPIs, `Europe/Istanbul` 6-month trend chart, top borrowed materials, overdue `.xlsx` export, `school_admin` circulation policy editor (`schools.settings_json`), Turkish audit activity feed, and KVKK-safe tenant JSON snapshot export.
- **Bulk Student Excel Import & Class-Filtered Card PDFs:** Preview → transactional Commit flow with strict 4-column KVKK allowlist (`Okul No`, `Ad`, `Soyad`, `Sınıf / Şube`), safe grade promotion, auto-issued `frb_card_` tokens, and class/section-filtered A4 2×4 card PDFs.
- **Offline Camera Barcode Scanner & Optional LAN HTTPS/TLS:** Client-side Code 128 + EAN-13/EAN-8 scanner (`BarcodeDetector` + lazy `@zxing/library` fallback) in Circulation Desk, Catalog, and Quick Lookup, plus optional `--with-tls` offline OpenSSL CA/SAN setup (`https://<LAN_IP>:8443`).
- **End-of-Term Clearance & Password Reset:** Class-filtered clearance UI with formula-safe `.xlsx` export, student-only staff one-time password reset/activation (CSPRNG, refresh-token revocation, `no-store`), and self-service `Parola Değiştir` modal.
- **Modern Academic Library UI/UX (v1.2.0):** Warm Ivory / Reading Room Anthracite themes, inline monochrome SVG icons, grouped `240px` staff sidebar, top-bar `BarcodeLookupBar`, 2-step Circulation Desk, Dewey spine badges, 3-tab Reports, editorial student Digital Library Card, and expanded visual regression checks.
- **Student Reading Platform & Editorial UI (v2.0.0):** Zero-CDN editorial serif typography and interactive 4-spread `FarabiWelcomeBook`, cloth-bound Dewey `BookCover` cards, personal reading hub (**Okuma Alanım**, **Kitaplığım**, private journals, annual goals, checkout auto-sync), offline Dewey/author recommendations, linear ISBN lookup with camera scan for personal books, and KVKK-safe opt-in peer milestone feed with school-admin kill-switch.
- **Identity, Theme Engine, Book Covers & Reading Culture (v2.1.0):** 3×8 theme engine (`Kağıt`, `Gece`, `AMOLED` × 8 WCAG AA accents, default `Kiremit`), closed-to-open `FarabiWelcomeBook`, multi-school raster logo upload (`<= 128 KB`, magic-byte verified), 32 offline daily literary quotes, tenant-scoped offline book covers (`<= 180 KB`, client-side `<canvas>` compression), `Ayın Okurları` report tab with A4 Turkish UTF-8 PDF award sheet, KVKK-safe `Bu Ayın En Aktif Sınıfı` badge, and copy donation attribution (`Bağış Nüshası`).
- **Physical Shelves, Vector QR Stickers, Kiosk & UX Polish (v2.2.0):** Fixed dark/AMOLED 24/24 WCAG AA accents, comfortable 100% desktop scaling, bidirectional 3D `FarabiWelcomeBook`, SSRF-hardened Open Library ISBN cover fetch, `EditPersonalBookModal` with linear ISBN checksum validation, offline similar-author clusters, D&R-style batch shelf coding (`A1..D4`), pure TypeScript ISO/IEC 18004 QR matrix encoder with A4 3×5 vector QR sticker PDF, copy shelf badges & return-desk prompts, and login-free zero-PII **Teneffüs Raf Bulucu (Kiosk)** with admin kill-switch.

## Architecture

Modular monolith backed by **PostgreSQL 16** (no microservices, Redis, Kafka, or mandatory third-party cloud services):

- `apps/farabi-api` — Fastify + TypeScript + Drizzle ORM + Zod + offline PDF/Excel generation (`pdf-lib`, `bwip-js`, `read-excel-file`, `write-excel-file`)
- `apps/farabi-web` — React + Vite + Tailwind CSS legacy-friendly web client (no heavy animations, blur filters, or unpaginated tables)
- `packages/farabi-shared` — Shared domain constants, Zod schemas, and barcode parsers

## KVKK & Privacy Guarantees

- Never requests, stores, or logs Turkish National ID numbers.
- Digital student cards encode only revocable random tokens (`card_token`).
- Soft-delete semantics (`is_active = false` / `deleted_at`) preserve historical circulation and audit integrity.
- Synthetic test data only in seeds, fixtures, and tests.

## School LAN Deployment (Pardus 23 / Debian 12)

Deploy the low-RAM Docker Compose stack (`~1.15 GB` total cap) with a single command:

```bash
bash scripts/ops/setup-pardus.sh
```

Only the Nginx reverse proxy (`:8080`) is published to the school LAN; PostgreSQL (`:5432`) and the API (`:3000`) remain internal. For prerequisites, firewall rules, HTTP cookie settings, 14-day rotating `pg_dump`/`pg_restore` backups, and smoke verification, see [docs/lan-deployment.md](docs/lan-deployment.md).

## Local Development Quickstart

Requirements: Node.js `>= 22`, `pnpm >= 9.15.0`, and PostgreSQL 16 (or Docker Compose).

```bash
pnpm install --frozen-lockfile
pnpm db:up
pnpm run skills:check
pnpm lint && pnpm typecheck
pnpm --filter @farabi/shared test
pnpm --filter @farabi/web build
```

Run the API and web dev servers in separate terminals:

```bash
pnpm dev:api
pnpm dev:web
```

## Documentation

- [Release Notes (v2.2.0)](CHANGELOG.md)
- [School LAN Deployment Guide](docs/lan-deployment.md)
- [Engineering & Agent Constitution](AGENTS.md)
