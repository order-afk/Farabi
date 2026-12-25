[Türkçe](README.md) | English

# FARABİ — Bilgiyle Geleceğe

**Version:** `v2.3.0` · **License:** [GNU AGPL v3](LICENSE)

**FARABİ** is an offline-first, multi-tenant **School Library Management & Student Reading Platform** built for on-premise school LANs (**Pardus 23 / Debian 12**, including legacy 3–4 GB RAM PCs with HDD storage and 64 MB VRAM). Piloted for **Farabi Anadolu Lisesi (Düzce, Türkiye)**, it runs as a modular monolith backed by PostgreSQL 16 with no mandatory cloud services, microservices, Redis, or Kafka.

> End-user UI is in Turkish (`tr-TR`, `DD.MM.YYYY`). Technical release notes and deployment documentation remain in English (`CHANGELOG.md`, `docs/lan-deployment.md`, `AGENTS.md`).

![FARABİ Circulation Desk — Paper + Tile default interface](docs/assets/circulation-desk.png)

> All screenshots contain synthetic demo data only (`SYN-*` students, public-domain titles) and are reproduced deterministically via [`pnpm run screenshots:readme`](scripts/capture-readme-screenshots.ts).

## Core Architecture & Design Principles

- **64 MB VRAM / Offline-First UI:** Zero external CDNs, zero external fonts, zero `backdrop-filter`, and zero continuous `@keyframes` animations. Ships a 3-surface (`Kağıt`, `Gece`, `AMOLED`) × 8-accent theme engine with 24/24 WCAG AA (≥ 4.5:1) contrast (default `Kağıt + Kiremit`) and white quiet-zone protection for barcodes.
- **Zero-PII Break-Time Shelf Locator (Kiosk):** Login-free lookup (`/?kiosk=<SCHOOL_CODE>&shelf=<SHELF>`) with a school-admin kill-switch. Excludes lost, damaged, under-repair, withdrawn, reserved, and non-loanable copies; splits a shelf into **“Bu Rafta Mevcut”** (available on shelf) and **“Ödünçte”** (on loan with estimated return date only). Never exposes borrower identity or donor notes, and signs out any existing browser session on entry.
- **School Library Operations:** Strict `Material != Copy` data model; USB HID and optional LAN HTTPS (`--with-tls`) offline camera scanning (Code 128, EAN-13/EAN-8); 2-scan checkout, 1-scan return, FIFO reservation queues, lost-loan lifecycle, teacher accounts & separate teacher loan limits (`maxTeacherLoans`); `A1`–`D4` batch shelf grid with bulk operations and pure TypeScript ISO/IEC 18004 vector QR shelf sticker A4 PDFs; offline A4 Code 128 book label & class-filtered 2×4 student card PDFs; MEB 6-column `.xlsx` import/export and 4-column KVKK-allowlisted student import; end-of-term clearance reports and `Ayın Okurları` award PDFs; ISBN-13 personal book lookup and pausable server-side cover backfill.
- **KVKK & Security Defaults:** Never requests, stores, or logs Turkish National ID numbers (`T.C. Kimlik No`). Digital library cards encode revocable random tokens (`frb_card_`) only. Historical student and copy records use soft-delete semantics (`is_active = false` / `deleted_at`). Enforces strict `school_id` isolation (including PostgreSQL constraints), Argon2id password hashing, rotating `HttpOnly` refresh cookies, strict Content-Security-Policy, non-PII logs, and opt-in social milestones disabled by default.

## Screenshots

| Screen | Preview |
| --- | --- |
| **Break-Time Shelf Locator (Kiosk)** — splits shelf `A1` into **Bu Rafta Mevcut** and **Ödünçte** (return date only, zero PII) | ![Break-Time Shelf Locator](docs/assets/kiosk-shelf-locator.png) |
| **Student Reading Home** (`1366×768`) — active books, page progress, annual goal, daily quote, opt-in feed | ![Student Reading Home](docs/assets/student-reading-home.png) |
| **Student Digital Library Card** (Mobile `390×844`) — offline Code 128B SVG in white quiet zone, `frb_card_` token | <img src="docs/assets/student-card-mobile.png" alt="Student Digital Library Card (Mobile)" width="260" /> |
| **Bulk Shelf Grid (`A1`–`B4`) & Offline QR Labels** — batch creation, bulk actions, A4 vector QR sticker PDF | ![Bulk Shelf Grid and QR Labels](docs/assets/shelves-and-qr.png) |
| **Theme Engine (`Kağıt` / `Gece` / `AMOLED`)** — 3 surfaces × 8 WCAG AA accents | ![Theme Engine Comparison](docs/assets/theme-engine.png) |

## Quick Start

### School LAN Deployment (Pardus 23 / Debian 12)
Deploy the low-RAM Docker Compose stack (`~1.15 GB` total cap; Nginx `:8080` public on LAN, PostgreSQL 16 and Fastify API internal):

```bash
bash scripts/ops/setup-pardus.sh
```

See [docs/lan-deployment.md](docs/lan-deployment.md) for prerequisites, initial admin bootstrap (`create-school-admin`), firewall rules, 14-day rotating `pg_dump` / `restore-db.sh` backups, and optional `--with-tls` LAN HTTPS setup.

### Local Development
Requirements: Node.js `>= 22`, `pnpm >= 9.15.0`, and Docker Compose (or local PostgreSQL 16).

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

Regenerate all README screenshots and `docs/assets/social-preview.png` (`1280×640`) from synthetic demo data:

```bash
pnpm db:up
pnpm run screenshots:readme
```

## Architecture & Repository Layout

- `apps/farabi-api` — Fastify 5, TypeScript, Drizzle ORM, PostgreSQL 16, Zod, offline PDF/Excel generation (`pdf-lib`, `bwip-js`, `read-excel-file`, `write-excel-file`)
- `apps/farabi-web` — React 19, Vite 8, Tailwind CSS 4, legacy-PC web client + `@zxing/library` offline camera fallback
- `packages/farabi-shared` — Shared domain constants, Zod schemas, barcode and ISBN parsers
- `database/` — Ordered PostgreSQL 16 migrations (`0000`–`0013`) and synthetic pilot seed
- `scripts/ops/` — Pardus setup, transactional migration, 14-day backup/restore, LAN TLS, and verification scripts

## Documentation & License

- [Release Notes (`v2.3.0`)](CHANGELOG.md)
- [School LAN Deployment Guide (Pardus 23 / Debian 12)](docs/lan-deployment.md)
- [Engineering & Agent Constitution](AGENTS.md)
- [License — GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE)
