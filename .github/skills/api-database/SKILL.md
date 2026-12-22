---
name: api-database
description: Fastify API conventions, Drizzle ORM schema design, PostgreSQL 16 partial indexes, row locking, mandatory school_id tenant isolation, soft-deletes, and audit logging.
---

# API, Drizzle Schema & PostgreSQL 16 Guidelines

This skill defines backend and database engineering standards for `apps/farabi-api`, `database/`, and shared contracts in `packages/farabi-shared`.

## 1. Core Stack & Contracts
- **Backend:** Fastify + TypeScript + Drizzle ORM + PostgreSQL 16 (`pg`).
- **Validation:** All request params, query strings, bodies, and response payloads must use **Zod** schemas defined in `packages/farabi-shared` and validated before handler execution.
- **API Prefix & Health:**
  - Prefix all business endpoints with `/api/v1/`.
  - Expose `GET /health` returning `{ status: "ok", db: "connected" }` (verifying PostgreSQL connectivity) for Docker and LAN monitoring.

## 2. Strict Tenant Isolation (`school_id`)
- Every school-scoped table **must** include `school_id` (`NOT NULL`, foreign key to `schools.id`).
- Never accept `school_id` blindly from request body/query for authorization. Always derive `school_id` from the verified JWT/auth context on the request.
- **Future District Search:** Any cross-school or district-level catalog query may return **anonymized availability counts only** (`school_name`, `available_count`), never student PII, borrower names, or internal copy histories.

## 3. Asset Numbers & Active Loan Uniqueness
- **`asset_number`:** Store as alphanumeric `TEXT` (not integer). Enforce uniqueness with a PostgreSQL **partial unique index**:
  ```sql
  CREATE UNIQUE INDEX copies_school_asset_active_uidx
  ON copies (school_id, asset_number)
  WHERE deleted_at IS NULL;
  ```
- **Active Loan Protection:** Prevent double-lending at the database level with a partial unique index on `loans`:
  ```sql
  CREATE UNIQUE INDEX loans_active_copy_uidx
  ON loans (copy_id)
  WHERE returned_at IS NULL;
  ```

## 4. Transactional Row Locking (`SELECT ... FOR UPDATE`)
- Checkout, return, and renewal endpoints must execute inside a single PostgreSQL transaction. Open it with `transactionWithDeadlockRetry(db, …)` wherever copies, titles or reservations are locked; the callback may run again, so it must change nothing outside the transaction.
- `loans.returned_at` means "closed", not "returned": a lost loan has it too, together with `lost_at`. Test `returned_at IS NULL` for open loans, and use `loanWasReturned` to count returned or read books.
- Lock the target `copies` row using `SELECT ... FOR UPDATE` (`.for("update")` in Drizzle) before checking `loan_status`, `condition`, and active loan counts.
- Return HTTP `409 Conflict` when a copy is already loaned or locked in an incompatible state, and `422 Unprocessable Entity` when business rules (e.g., 4th book limit, non-loanable item) are violated.

## 5. Soft-Delete Semantics & Audit Logs
- **No Hard Deletes on History:** `students` and `copies` must never be physically deleted. Use `is_active = false` and/or `deleted_at` timestamps.
- **Mandatory `audit_logs`:** Every mutating circulation, catalog, student, or settings action must insert an `audit_logs` record (`school_id`, `actor_user_id`, `action`, `entity_type`, `entity_id`, `metadata_json`, `created_at`) **inside the same database transaction**.

## 6. Pagination & Standard Error Envelope
- **Server-Side Pagination:** All list/search endpoints must paginate on the server using `page` / `limit` (or cursor), with **`limit <= 100`** enforced by Zod.
- **Text Search:** Compare titles, names and other Turkish text with `searchMatches()` (`farabi_search_key()` in SQL; `studentMatches()` for students), never with bare `ILIKE` or `lower()`: those depend on the operating system's locale, and on Alpine `IŞIK` does not match `ışık`. When a search spans joined tables, look up the matching ids of each table in its own subquery, as `listLoans()` does: an `OR` across tables uses no index and computes the keys again for every joined row.
- **No Images in Lists:** Never select `cover_data_url` for a list. Send `coverFields(coverVersion)`; the image has its own cacheable endpoint (`sendCover()`).
- **Standard Error Envelope:** Return consistent JSON errors:
  ```json
  {
    "error": {
      "code": "COPY_ALREADY_LOANED",
      "message": "Bu kitap nüshası şu anda başka bir kullanıcıya ödünç verilmiş.",
      "details": {}
    }
  }
  ```
  - `code`: stable machine-readable string.
  - `message`: clear Turkish (`tr-TR`) user-facing message.
  - `details`: optional structured context (never stack traces or sensitive tokens in production).
