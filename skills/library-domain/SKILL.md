---
name: library-domain
description: Library business rules, Material vs. Copy separation, MEB default loan policies, reservations, damage tracking, MEB 6-column Excel import/export, and role permissions for FARABİ.
---

# Library Domain Rules & MEB Alignment

This skill governs all bibliographic, circulation, reservation, inventory, and role-permission business logic in **FARABİ**.

## 1. Material ≠ Copy (Non-Negotiable Separation)
- **`catalog_records`:** Shared bibliographic metadata (ISBN-13, title, author, publisher, publication year, edition count, Dewey classification).
- **`school_materials`:** School-scoped catalog link (`school_id`, `catalog_record_id`, `is_loanable`, shelf/category metadata).
- **`copies`:** Physical book instances (`copy_id`, `school_id`, `school_material_id`, `asset_number`, `loan_status`, `condition`, `deleted_at`).
- **Rule:** Never merge `catalog_records` or `school_materials` with `copies`. Circulation (`loans`), reservations fulfillment, inventory audits, and damage reports **always** operate on `copy_id`.

## 2. Official MEB Default Rules (`schools.settings_json`)
Store per-school configurable defaults in `schools.settings_json` with these MEB baseline values:
- **Loan duration:** `15` days (`loan_duration_days: 15`).
- **Active loan limits:**
  - `student`: max `3` active loans (`max_loans_student: 3`).
  - `teacher`: max `5` active loans (`max_loans_teacher: 5`).
  - Both limits come from `schools.settings_json` (`maxStudentLoans`, `maxTeacherLoans`); a `school_admin` changes them in Ayarlar. A loan has either `student_id` or, for a teacher, `borrower_user_id`, never both.
- **Lending to teachers:** Only `school_admin` and `librarian` lend to teachers or see the teacher list (`403` for `student_assistant`). The teacher must be an active member of the same school. Teachers follow the same overdue, same-title and reserved-copy rules as students, but have no library card and no reservations.
- **Teacher accounts:** `school_admin` and `librarian` create, deactivate and reactivate them (`/api/v1/teachers`). The temporary password is returned once. Deactivation is refused while the teacher has open loans, ends all sessions at the school and cancels the reservations of a student record that shares the login. A password reset (active teachers only, `409` for accounts with a staff role at any school) sets `must_change_password` and updates the user row before it revokes the sessions. Deactivation locks students, then the `memberships` row that lending locks too.
- **Non-loanable items:** Reference works (encyclopedias, dictionaries) and periodicals (`is_loanable = false`) cannot be checked out; return a clear Turkish validation message (`tr-TR`).
- **Academic tracking:** Every loan records `academic_year` (e.g., `"2026-2027"`) and `renewal_count` (default `0`, bounded by `max_renewals` in `schools.settings_json`).

## 3. Copy Status vs. Physical Condition
Keep availability and physical condition strictly separate:
- **`loan_status`:** `available` | `loaned` | `reserved` | `lost` | `withdrawn` (circulation state).
- **`condition`:** `good` | `damaged` | `under_repair` (physical state).
- **`damage_reports`:** Log condition transitions, reporter user ID, `copy_id`, notes, and timestamp whenever a book is flagged as `damaged` or sent `under_repair`. Copies `under_repair` or `lost` cannot be loaned.
- **Lost while on loan:** Staff close the loan as lost (`POST /api/v1/circulation/loans/:id/lost`): the loan ends with `lost_at`, the copy becomes `lost` and the reservation queue does not move. Restoring the copy later ("Bulundu" on the title page) offers it to the queue; the loan stays lost.

## 4. Material-Level FIFO Reservations
- **`reservations`:** Queued at the `school_material_id` level (not `copy_id`), ordered strictly FIFO by `created_at` (`status`: `waiting` | `ready` | `fulfilled` | `cancelled` | `expired`).
- When any copy of a reserved `school_material_id` is returned in `good` condition, notify/assign the oldest `waiting` reservation (`ready`) and hold it for the configured pickup window before advancing the queue.

## 5. MEB 6-Column Excel Import/Export Bridge
- **Exact column order & headers:**
  `ISBN | Demirbaş | Basım yılı | Başlık | Basım sayısı | Yayınevi`
- **Hard constraints:**
  - Maximum **500 rows** per import file.
  - **Mandatory preview step:** Parse and validate rows in a dry-run preview endpoint before committing to PostgreSQL. Report row-level errors in Turkish (`tr-TR`).
  - **Auto-generated asset code:** If `Demirbaş` (`asset_number`) is blank on a row, generate a deterministic/unique alphanumeric `asset_number` scoped to `school_id` during import.
  - Export must produce the exact same 6-column structure for MEB reporting compatibility.

## 6. Roles & Permissions
- **`school_admin`:** Full school configuration (`settings_json`), user/role management, reports, and catalog/circulation operations.
- **`librarian`:** Catalog management, MEB Excel import/export, checkout/return, reservations, damage reports, inventory audits, and label printing.
- **`student_assistant`:** Library club duty student (*Nöbetçi Öğrenci*) with **restricted** permissions: allowed to perform checkout, return, and inventory scans only; forbidden from deleting copies, editing `settings_json`, importing/exporting Excel, or managing user accounts.
- **`teacher`:** Self-service catalog search, reservations, and up to 5 active loans.
- **`student`:** Self-service catalog search, reservations, digital student card (`card_token`), and up to 3 active loans.
