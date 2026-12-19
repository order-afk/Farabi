# Changelog

All notable changes to **FARABİ (Bilgiyle Geleceğe)** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.1] - 2026-12-19

### Fixed

- Hardened digital library card Code 128B barcode quiet zones against Chromium/Cromite/Samsung Internet Auto-Dark and Force-Dark inversion by adding a `.barcode-light-lock` utility (`color-scheme: only light`, `forced-color-adjust: none`, explicit `#ffffff`/`#000000`) to `Code128Barcode` (container and `<svg>`) and the full-screen `Okutma Modu (Büyüt)` scan overlay, complementing the existing `<meta name="color-scheme" content="light dark" />` declaration and ISO/IEC 15417 `>= 10`-module `#ffffff` SVG quiet zone.

## [1.0.0] - 2026-12-19

First production release of FARABİ for isolated school LANs (Pardus 23 / Debian 12, legacy 3–4 GB RAM PCs), completing Phases 1–3.

### Added

- **Authentication, RBAC & Multi-Tenancy:**
  - Strict school-isolated tenant scoping (`school_id`) across all school-scoped database tables and queries.
  - Argon2id password hashing and rotating `HttpOnly` refresh cookies with reuse detection.
  - Five-role RBAC model: `school_admin`, `librarian`, `student_assistant`, `student`, and `teacher`.
  - Append-only, non-PII `audit_logs` table tracking sensitive operations.
- **Catalog, Inventory & USB HID Scanning:**
  - `Material != Copy` domain model separating bibliographic records from physical book copies.
  - Library units and shelf location management.
  - Automatic and manual asset barcode assignment, keyboard-wedge USB HID scanner lookup, and Turkish-aware search.
- **Circulation & FIFO Reservations:**
  - Atomic 2-scan checkout and 1-scan return workflows.
  - Configurable renewal limits and overdue checks.
  - Transactional FIFO reservation queue with automatic promotion when a copy is returned.
- **MEB Excel Transfer & Offline Label Printing:**
  - MEB 6-column `.xlsx` preview/commit import and export with formula-injection neutralization.
  - Offline A4 Code 128 book label PDF generation using bundled `DejaVuSans` UTF-8 Turkish fonts.
- **Student Registry & Digital Library Cards:**
  - Staff student CRUD with soft-delete (`is_active = false` / `deleted_at`) semantics.
  - Atomic, revocable cryptographic library cards (`frb_card_` + 24-byte `base64url`) with automatic revocation on rotation or student deactivation.
  - Printable A4 2×4 student library card PDFs.
- **Mobile-First Student Experience:**
  - Pure offline TypeScript ISO/IEC 15417 Code 128B SVG renderer with dark-mode-safe white quiet zone.
  - Full-screen `Okutma Modu (Büyüt)` for reliable barcode scanning from student phones.
  - Mobile bottom navigation with zero overflow at `375×812`.
- **Reports, Policy Settings & Safe Backups:**
  - Overview KPIs, `Europe/Istanbul` 6-month circulation trend chart, top borrowed materials, and overdue `.xlsx` export.
  - `school_admin` circulation policy editor persisted in `schools.settings_json`.
  - Turkish audit activity feed and KVKK-safe tenant JSON snapshot export.
- **School LAN & Pardus 23 Deployment Kit:**
  - Multi-stage Dockerfiles for `@farabi/api` and `@farabi/web`.
  - Nginx LAN reverse proxy with `client_max_body_size 10m` and dynamic Docker DNS resolution.
  - Low-RAM `docker-compose.lan.yml` stack capped at `~1.15 GB` total RAM.
  - One-command `scripts/ops/setup-pardus.sh` installer with `LAN_IP` CORS and `schema_migrations` tracking.
  - 14-day rotating `pg_dump`/`pg_restore` backup and recovery scripts (`scripts/ops/backup-db.sh`, `scripts/ops/restore-db.sh`).
  - End-to-end LAN deployment guide in `docs/lan-deployment.md`.
