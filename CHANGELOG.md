# Changelog

All notable changes to **FARABİ (Bilgiyle Geleceğe)** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.3.0] - 2026-12-25

Pre-pilot hardening, teacher circulation, bulk shelf management, ISBN metadata auto-fill, automatic server cover backfill, editorial UI/UX & WCAG AA polish, and kiosk copy-visibility alignment (PR #47–#68).

### Added

- Added GNU AGPL v3 `LICENSE` (PR #67).

- Added 3D left-spine vector hardcover welcome book with centered Roman numeral page indicator (PR #47, #48).

- One-time `create-school-admin` ops command that creates the first school and its administrator inside the production `farabi-api` container (see `docs/lan-deployment.md`). It refuses to run once any school administrator exists.

- Librarians and administrators can close an open loan as lost ("Kayıp" in Ödünçler, or `POST /api/v1/circulation/loans/:id/lost`), after a confirmation and with an optional note. The book leaves the student's account, the copy becomes "Kayıp" and the reservation queue keeps waiting. Lost loans have their own filter and do not count as returned or read in reports, the monthly ranking or reading suggestions. If the book turns up, "Bulundu" next to the copy on its title page puts it back in use and offers it to the queue; the loan stays closed as lost.

- Librarians and administrators can lend books to teachers: "Öğretmene Ödünç Ver" on the circulation desk finds an active teacher of the school by name. The school's teacher limit (`maxTeacherLoans`, 5 by default) applies, along with the same overdue, same-title and reserved-copy rules as for students. Loans, the overdue report and its Excel file name the teacher, and Ödünçler can be searched by teacher name. Student assistants cannot lend to teachers or see the list; they can still take the books back. In the API: `teacherUserId` in `POST /api/v1/circulation/checkout`, and `GET /api/v1/circulation/teachers`.

- Librarians and administrators manage teacher accounts on the new "Öğretmenler" page (API: `GET` and `POST /api/v1/teachers`, `PATCH /api/v1/teachers/:userId`, `POST /api/v1/teachers/:userId/reset-password`). A new account gets a temporary password that is shown once and must be changed at the first login; the teacher can borrow books from the desk at once. Deactivating an account ends its sessions, closes the login and takes the teacher off the desk list; it is refused while the teacher has open loans (`409 TEACHER_HAS_ACTIVE_LOANS`). If the login also belongs to a student record, that record's reservations are cancelled and held copies go to the next student or back to the shelf. Reactivating restores the login with the old password, but no old session. "Parola Sıfırla" replaces an active teacher's forgotten password with a new temporary one, shown once, and ends the sessions at the school. It is refused for inactive teachers and for accounts that also have a staff or duty-student role at any school (`409`). Usernames and names containing a T.C. Kimlik No are refused.

- School administrators set how many books a teacher may have at once (1–100) in "Ayarlar & Yedek" (`maxTeacherLoans` in `GET` and `PATCH /api/v1/ops/policy`). Lending uses the new limit from the next loan on.

- School administrators see the date and age of the last server backup in "Ayarlar & Yedek". A `!` on that menu item warns when no backup is recorded or the last one is more than 75 hours old.

- Shelves are easier to manage in "Birimler": tabs with counts for all, active and inactive shelves, a one-click Aktif/Pasif switch in each row, and checkboxes with whole units or shelf rows selectable at once. "Aktife Al", "Pasife Al", "Toplu Düzenle" (unit and label) and "Sil" apply to the selection. Moving shelves to another unit moves their books too. Only shelves without any copy record are deleted; the others are listed with the reason and can be deactivated with one click. In the API: `POST /api/v1/inventory/shelves/bulk`.

- "Evden Kitap Ekle" and "Kitabı Düzenle" fill in title, author, publisher, year and page count from the ISBN, as soon as it is typed or scanned. The server looks in the school catalog, then among books found before, then at Google Books and Open Library; it sends them only the ISBN. New settings: `BOOK_METADATA_ONLINE` and `GOOGLE_BOOKS_API_KEY`, which Google Books needs (see `docs/lan-deployment.md`). Migration `0012` adds publisher, year and `isbn_unverified` to personal books, and a table of books found online.

- The server finds missing book covers at Open Library and, with an API key, Google Books. Titles added or imported with an ISBN get their cover in the background. For all others, administrators start "Eksik Kapakları İnternetten Tamamla" in "Ayarlar & Yedek", which shows its progress and can be paused, resumed and cancelled; without an ISBN it accepts a cover only if title and author clearly match. Covers that staff uploaded or removed are never changed, and the page of a title tells staff when its cover was added automatically. Without internet the job pauses. In the API: `GET`, `POST` and `PATCH /api/v1/inventory/cover-backfill`. Migration `0013` adds the columns and the job table; covers that exist now count as chosen by staff.

### Changed

- **UI/UX Editorial Polish, WCAG AA Contrast & 64 MB VRAM Cleanup (PR #68):** Fixed contrast across all 3 surfaces (`Kağıt`, `Gece`, `AMOLED`) × 8 accents (including `"Bitirdim"`, `ReportsPage` danger text, dark hover/focus tokens, and disabled states); removed heavy CSS filter/shadow overdraw in `styles.css` and `CameraBarcodeScannerModal`; flattened card-in-card nesting in `AppShell`; aligned `MyLibraryCardPage` header with `var(--farabi-primary)`; added 27 form label associations and fixed `<summary>` disclosure semantics; set `socialFeedEnabled` initial client state to `false`; tightened Turkish institutional microcopy (including kiosk shelf headings `"Bu Rafta Mevcut"` and `"Ödünçte"`); added browser `@media print` polish.
- **Breaking (API):** a new personal book needs a valid ISBN; `POST /api/v1/reading/entries` answers 400 without one. If neither the school nor the online sources know the ISBN, the book can still be typed in and is marked "ISBN doğrulanmadı". Books added earlier without an ISBN stay and can be edited. ISBNs are stored as ISBN-13, and other product barcodes are no longer taken for ISBNs.
- **Breaking (API):** the ISBN lookup is now `POST /api/v1/reading/isbn-lookup` with `{ "isbn": "…" }`, limited to 20 per minute and user. The old `GET ?code=` form is gone.
- Fetching a cover by ISBN also refuses addresses that resolve into the local network, and asks Google Books too if a key is set.
- Changes to a single shelf are now recorded in the audit log.
- The kiosk shows a shelf in two groups: "Şu An Bu Rafta (Mevcut)" with the copies ready to borrow, and below it "Bu Rafın Ödünçteki Kitapları (Ödünçte)" with the day each book is due back. Lost, withdrawn, damaged, reserved and reference-only copies are in neither. Nothing about the borrower or the loan is shown or sent.
- **Breaking (API):** `GET /api/v1/kiosk/:schoolCode/search` with `shelf` now answers `{ schoolCode, shelfCode, available, onLoan }`, each group with `items` (one per copy) and `total`, instead of a list of titles. Without `shelf` nothing changes.
- Loans in API responses and in the JSON backup have new `teacherUserId` and `teacherFullName` fields, and overdue report items have `teacherFullName`. Migration `0011` makes PostgreSQL refuse a loan with both a student and a teacher, or with a teacher of another school.
- Loans in API responses and in the JSON backup have a new `lostAt` field, and their `status` can be `lost`. For a lost loan `returnedAt` holds the time it was closed. Migration `0010` adds the column.
- Turning on the LAN HTTPS profile (`--with-tls`) now sets `COOKIE_SECURE=true`, and pages opened at `http://<LAN_IP>:8080` move to the HTTPS address. Install the school's root certificate on every computer that uses FARABİ, not only on phones. Kiosk links, printed shelf QR codes and `http://127.0.0.1` on the server keep working over HTTP; a browser that has already used HTTPS opens the kiosk over HTTPS, so that it can end a staff session left open. Nothing changes without `--with-tls`.
- All ten pop-up dialogs share one wrapper. They take the keyboard focus, keep Tab inside, close on `Esc` and return the focus to the button that opened them. `Esc` waits while a dialog is saving.
- **Breaking (API):** catalog, kiosk, discovery, reading-list, ISBN-lookup and cover-update responses no longer contain the cover image (`coverDataUrl`). They carry `hasCover` and `coverVersion`; the image is at `GET /api/v1/materials/:id/cover?v=<coverVersion>`, or `GET /api/v1/kiosk/:schoolCode/materials/:materialId/cover` for the kiosk. A page of 25 titles is now about 17 KB instead of several MB. Covers load as they scroll into view, and browsers keep them until they change.
- Migration `0009` rewrites the `school_materials` table once, covers included. While the upgrade runs, the server needs free disk space of about the size of that table, besides the backup.
- Upgrades with `setup-pardus.sh` back up the database first, apply all new migrations in one transaction and only then start the new version. If a migration fails, nothing is changed and the old version is started again.
- The API refuses to start on a database whose recorded migrations are older than itself.
- `restore-db.sh` takes a safety backup first and replaces the current database only after the restored one has been loaded and migrated. Restoring an older backup no longer leaves newer tables behind.
- **Breaking (API):** barcode lookup is now `POST /api/v1/barcode/lookup` with `{ "code": "…" }`. The old `GET ?code=` form is gone, so card tokens no longer appear in URLs.
- Deactivating a student now does everything in one transaction: revokes the library card, closes the login and its sessions, cancels open reservations and passes any held copy to the next active student. Reactivating reopens the login, but the student needs a new card. A student record linked to a staff account cannot be deactivated (`409 STUDENT_LINKED_TO_STAFF`).
- Returned titles skip inactive students in the reservation queue.
- Opening the kiosk (`/?kiosk=…`), from any screen or by scanning a shelf QR code, now signs out whoever is logged in on that browser. Leaving the kiosk always shows the login form.
- Logging out in one browser tab also closes the signed-in screen in the others.
- A temporary password handed out by staff now has to be changed at the first login. Until then the API answers every other request with `403 PASSWORD_CHANGE_REQUIRED` and the web app shows only the password form. Temporary passwords issued before this version are not affected.
- Student assistants get a "Barkod Sorgu" page for scans in place of the catalog, loans and reservations pages.
- Circulation desk: choosing a student moves the cursor to the book field, a student card can be scanned there to switch students, and `Esc` returns to the student field.
- The desk fields are emptied as soon as a code is submitted. If the server refuses it, the message names the code.

### Security

- Every page is sent with a strict Content-Security-Policy: only FARABİ's own files run, and inline scripts, `eval`, framing and other sites are blocked. API responses carry a policy that allows nothing.
- `setup-pardus.sh` refuses to start HTTPS without `COOKIE_SECURE=true`, and warns when it is `true` but HTTPS was not started.
- When a different user signs in in another tab, the first user's screen closes at once with a notice. A tab never sends or repeats a request as anyone but the user it shows.
- Withdrawing consent for the reading feed now works while the school has the feature switched off, and switching it on again does not bring the consent back. Giving and withdrawing consent are both recorded in the audit log.
- Logging out also closes a session whose last renewal never reached the browser.
- A password change can no longer overwrite a reset made by staff at the same moment.
- PostgreSQL itself now refuses to link a copy to another school's shelf, or a shelf to another school's unit.
- **Breaking (API):** `student_assistant` may now call only checkout, return, barcode lookup and its own account endpoints; every other authenticated route returns `403`, including routes added later. Its responses leave out `donorNote`, copy notes, grade and section, and a return names neither the borrower nor the next student in the queue.
- A logout the server does not confirm is no longer ignored. The user is warned, and the browser will not restore that session, even after a reload, until a retry succeeds or someone signs in.
- The kiosk refuses to open while a previous session cannot be closed.
- Login attempts can no longer dodge the rate limit with a forged `X-Forwarded-For` header, and repeated failures on one username are slowed down whatever IP they come from.
- API, nginx and PostgreSQL logs no longer contain search text, card tokens, student names or school numbers. Unexpected errors are logged by type, code and location only.
- Container logs in `docker-compose.lan.yml` are rotated (5 files of 10 MB per service).

### Fixed

- Aligned unauthenticated kiosk copy-visibility filtering across `GET /api/v1/kiosk/:schoolCode/overview`, general `search`, asset-number lookup, and `search?shelf=...` so `lost`, `damaged`, `under_repair`, `withdrawn`, `reserved`, deleted, and non-loanable available copies never inflate shelf or search counts (PR #68).
- The loans list no longer shows every open loan instead of the search result when the first, slower answer arrives late.
- The public kiosk answers `400` instead of `500` when its URL contains a NUL byte (`%00`).
- When PostgreSQL ends a checkout, return, renewal, reservation, copy change, MEB import or student update to resolve a deadlock, the API repeats it up to twice instead of answering `500` at once.
- Text on the login booklet and on the inactive step of the circulation desk now has WCAG AA contrast in all 24 theme combinations.
- Fields in the progress and reading-journal dialogs have labels that screen readers can announce.
- Catalog, kiosk, student, loan and copy search now ignore letter case the Turkish way whatever system PostgreSQL runs on: `ışık` finds `IŞIK`, `ÇALIKUŞU` finds `Çalıkuşu`, `istanbul` finds `İSTANBUL`. `İ`, `I`, `ı` and `i` count as one letter, so that foreign titles are still found. Title searches use an index, so they stay fast in large catalogues.
- Reloading a page while its session was being renewed no longer signs the user out on every device. The same renewal can be repeated for 15 seconds; any older token, or a later repeat, still ends all of the user's sessions at that school.
- When a student with a book held for them borrows another copy of the same title, the held copy now goes to the next active student in the queue, or back to the shelf. Before, it stayed "Rezerve" with no owner.
- New copies, copies imported from a MEB file and copies restored from lost, withdrawn, damaged or repair status are now held for the first active student in the queue. Before, anyone could borrow them first.
- Adding or importing copies of a title while it is being borrowed no longer fails with a database deadlock (`500`).
- A scan made while a checkout or return is still running is no longer dropped silently. The desk lists it as not saved until it is scanned again or the warning is closed.
- The return condition goes back to "İyi" after every return, so "Hasarlı" no longer carries over to the next book.
- The desk no longer accepts ISBNs or asset codes as a school number.
- When a session can no longer be renewed, the user is returned to the login form with an explanation instead of staying on a screen where every action fails. Changing the password also renews an expired session first.
- Scanning a shelf QR code in the top-bar lookup now shows its result; before, nothing appeared.
- Two student imports that collide now return `409 STUDENT_IMPORT_CONFLICT` instead of `500`; nothing from the losing import is saved.
- `GET /api/v1/reading/discover` no longer loads every book cover in the school into memory. Titles are ranked in PostgreSQL without reading any cover, which stops the API running out of memory when a class opens the catalog together.
- The documented backup cron entry now logs to `backups/farabi-backup.log` inside the project folder, so it runs for non-root users.

## [2.2.0] - 2026-12-21

Physical Shelves, Vector QR Stickers, Break-Time Kiosk Mode & UX Polish release spanning Phases A–B.

### Added

- **Phase A — Dark/AMOLED Accent Fix, 100% Zoom Scaling, Bidirectional 3D Book, ISBN Cover Fetch, Personal-Book Validation/Edit & Similar-Author Recs (PR #39):** Bidirectional CSS-transition book cover hinge & turning-leaf page flips (zero `@keyframes`/`backdrop-filter`); SSRF-hardened 1-click Open Library ISBN cover fetch cached locally (`POST /api/v1/inventory/materials/:materialId/cover/fetch-isbn`) + distinct 3-variant `BookCover` fallbacks; linear `O(n)` ISBN-10/ISBN-13 checksum validation & `EditPersonalBookModal`; offline Turkish/world literary author-similarity clusters (`author-similarity.ts`).
- **Phase B — D&R-Style Physical Shelf Coding, Vector QR Sticker PDF & Break-Time Kiosk Mode (PR #40):** SQL migration `0005_physical_shelves_and_kiosk.sql` (`schools.kiosk_enabled`, `shelf_locations`, `copies.shelf_location_id`); zero-dependency pure TypeScript ISO/IEC 18004 QR matrix encoder (`qr-matrix.ts`); idempotent D&R batch shelf grid generator (`A1..D4`, max 120/batch); offline A4 3×5 vector QR shelf sticker PDF with bundled DejaVu Sans fonts & 4-module quiet zone; copy shelf assignment, catalog/barcode shelf badges & return-desk shelving prompts; login-free, read-only, strictly zero-PII/zero-`donorNote` **Teneffüs Raf Bulucu (Kiosk)** (`/?kiosk=<schoolCode>&shelf=<CODE>`) with school-admin kill-switch in `Ayarlar & Yedek`.

### Fixed / Changed

- Fixed `styles.css` specificity so all 8 accents update across `Kağıt`, `Gece`, and `AMOLED` (24/24 WCAG AA); dynamic sidebar version via `__APP_VERSION__`; comfortable 100% desktop scaling.

## [2.1.0] - 2026-12-20

Identity, Theme Engine, Offline Book Covers & School Reading Culture release spanning Phases A–B.

### Added

- **Phase A — 3×8 Theme Engine, Interactive Book, Multi-School Logo & Daily Quotes (PR #36):** Prosona-inspired 3 surface modes (`Kağıt`, `Gece`, `AMOLED` `#000000`) × 8 WCAG AA accent colors (defaulting to warm `Kiremit`) with zero-FOUC pre-paint sync and preserved `.barcode-light-lock` protection; closed-to-open cloth-bound `FarabiWelcomeBook` with top-spine bookmark and lightweight CSS transitions (zero `@keyframes`/`backdrop-filter`); multi-school logo support (`0003_school_logo.sql`, `PUT/DELETE /api/v1/ops/school-logo` with strict PNG/JPEG/WebP magic-byte verification, SVG rejection, `128 KB` cap, live `<SchoolLogoBadge />` with monogram fallback); and 32 offline Turkish/world literary quotes (`getDailyLiteraryQuote`).
- **Phase B — Offline Book Covers, Monthly Readers A4 PDF & Donation Bridge (PR #37):** Tenant-scoped offline book cover storage (`0004_covers_and_donations.sql`: `school_materials.cover_data_url` + `copies.donor_note`), shared strict raster image validator (`<= 180 KB` covers, strict base64 padding & magic-byte checks), client-side `<canvas>` cover compression in `MaterialDetailPage`, `Ayın Okurları` 4th sub-tab in `ReportsPage` with 1-click offline Turkish UTF-8 A4 award sheet PDF (`GET /api/v1/reports/monthly-readers` & `/pdf`), KVKK-safe `Bu Ayın En Aktif Sınıfı` aggregate badge on `StudentReadingHomePage`, and copy donation attribution (`Bağış Nüshası`) + personal-book donation encouragement banner.

### Changed

- Refreshed the visual identity, theme customization, multi-school branding, cover rendering, and school reading-culture workflows into **v2.1.0** while preserving strict `school_id` isolation, KVKK defaults, and legacy-PC performance constraints.

## [2.0.0] - 2026-12-20

Student Reading Platform & Editorial UI release spanning Phases A–C.

### Added

- **Phase A — Interactive Welcome Book & Editorial Covers (PR #32):** Zero-CDN system serif typography (`.font-editorial`), interactive 4-spread `FarabiWelcomeBook` (`Neden Fârâbî?`, `Öğrenciler İçin`, `Kütüphane ve Okul İçin`, `Pilot Uygulama ve Açık Kaynak`) with split desktop / mobile-first login layout, zero-network 2:3 Dewey cloth-bound `BookCover` (`sm`/`md`/`lg`) across student catalog/detail/loans, and warm Turkish student micro-copy (zero legacy-PC CSS violations).
- **Phase B — Hardcover-Inspired Personal Reading Hub, Private Journal & Annual Goals (PR #33):** SQL migration `0001_student_reading_journal.sql` (`materials.page_count`, `reading_entries`, `reading_progress_logs`, `reading_journals`, `reading_goals`), owner-only & multi-tenant `/api/v1/reading/*` API with checkout auto-sync, **Okuma Alanım** (`Şu An Okuyorum`, page progress bar, monthly stats, annual reading goal, returned-book completion prompts) and **Kitaplığım** (4 shelves, 1–5 star ratings, strictly private notes/quotes, off-catalog personal books).
- **Phase C — Offline Discover, KVKK-Safe Opt-In Peer Feed & Home ISBN Scan (PR #34):** SQL migration `0002_discovery_and_optin_social.sql` (`schools.social_feed_enabled`, `reading_social_profiles` defaulting `social_opt_in = false`, `student_follows`), 100% offline Dewey/author recommendation engine (`GET /api/v1/reading/discover`), linear `O(n)` student ISBN lookup with offline `CameraBarcodeScannerModal` inside `+ Evden Kitap Ekle`, structured milestone-only peer activity feed (zero DMs/comments/journal exposure) with school-admin kill-switch in `Ayarlar & Yedek`, and full PostgreSQL 16 + Playwright E2E regression coverage.

### Changed

- Refreshed the student login experience, catalog/detail/loan covers, and personal reading workflows into the cohesive **v2.0.0** Student Reading Platform while preserving strict `school_id` isolation, KVKK defaults, and legacy-PC performance constraints.

## [1.2.0] - 2026-12-20

Modern Academic Library UI/UX overhaul across the staff shell, librarian screens, and student experience.

### Changed

- **Modern Academic Library Design System & AppShell (PR #28):** Warm Ivory default light theme & Reading Room Anthracite dark theme with WCAG AA contrast, zero-CDN `tabular-nums` typography, zero-dependency inline monochrome SVG icon set (`Icons.tsx`), full-height `240px` grouped staff sidebar (`Günlük İşlem`, `Koleksiyon`, `Yönetim`), top-bar global `BarcodeLookupBar` with anchored result popover, single-row mobile header with `Hesap` menu, and refreshed `LoginPage` (preserving `v1.0.1` `.barcode-light-lock` protection and zero legacy-PC CSS violations).
- **Librarian Screens Overhaul & Complete Turkish Audit Labels (PR #29):** State-driven 2-step Circulation Desk with Selected Student Banner and non-truncating camera inputs, compact single-row Students table with viewport-clamped `İşlemler` (`⋯`) menu, zero-network typographic Dewey spine badges (`000`–`900`) in Catalog, empty states with **Dolaşım Masasına Git** CTA in Loans/Reservations, 3-tab Reports (`Genel Bakış`, `Gecikmeler`, `Dönem Sonu İlişik Kesme`), 2-column Settings & Backup layout, and 100% Turkish mapping for all emitted `audit_logs` action keys (including `AUTH_LOGIN`).

### Added

- **Editorial Student Experience & Visual QA Suite (PR #30):** Lightweight **Kişisel Kitaplık Özeti** strip, Dewey-spine discovery card grid and type filter pills, `O(1)` due-date countdown/overdue pills (`Bugün son gün`, `X gün kaldı`, `Gecikti`), physical-ratio Digital Library Card with Academic Navy editorial header and preserved `#FFFFFF` Code 128 quiet zone in both normal view and **Okutma Modu**, `>= 56px` safe-area mobile bottom navigation, and expanded Playwright visual/overflow regression suite at `1366×768` and `375×812` in both themes.

## [1.1.0] - 2026-12-20

Phase 4 school automation & LAN TLS release.

### Added

- **Bulk Student Excel Import & Class-Filtered Card PDF (PR #24):** Preview → transactional Commit flow with strict 4-column KVKK allowlist (`Okul No`, `Ad`, `Soyad`, `Sınıf / Şube`), safe grade promotion preserving active loans and existing library cards, auto-issuance of `frb_card_` tokens for new students, and class/section-filtered A4 2×4 student card PDFs.
- **Offline Camera Barcode Scanner & Optional LAN HTTPS/TLS Profile (PR #25):** Client-side Code 128 + EAN-13/EAN-8 camera scanner (`BarcodeDetector` + lazy-loaded `@zxing/library` ~5 fps fallback) integrated into Circulation Desk, Catalog, and Quick Lookup alongside USB HID support; optional `--with-tls` offline OpenSSL CA/SAN setup (`https://<LAN_IP>:8443`) for mobile LAN camera access.
- **End-of-Term Clearance Report & Student Password Reset (PR #26):** Class-filtered end-of-term clearance UI and formula-safe `.xlsx` export, librarian/admin one-time student password reset & account activation, and self-service `Parola Değiştir` modal with full Turkish audit labels.

### Security

- Strict student-only role guard on staff password reset/activation, CSPRNG one-time temporary password generation, automatic refresh-token revocation on password change/reset, and `Cache-Control: no-store` on credential responses.
- Strict 4-column KVKK allowlist on bulk student Excel import and formula-injection neutralization on clearance `.xlsx` export.
- Optional offline OpenSSL CA/SAN LAN HTTPS/TLS profile (`--with-tls`) for secure camera access on isolated school networks.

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
