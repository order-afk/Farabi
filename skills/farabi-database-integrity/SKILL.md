---
name: farabi-database-integrity
description: Multi-tenant composite FK checklist, numbered SQL migration parity with Drizzle schema, safe rollback/idempotency, and mandatory transaction rules for FARABI mutations.
---

# FARABİ Database Integrity

Apply this checklist to any schema, migration, query, or multi-step write change. For partial unique indexes, `SELECT ... FOR UPDATE`, soft-deletes, and API error envelopes, see `skills/api-database/SKILL.md`.

## 1. Multi-Tenant Composite Foreign Keys
- Require `school_id` (`NOT NULL`) on every school-scoped table.
- Enforce cross-table tenant integrity at the DB layer with composite foreign keys `(school_id, ref_id) REFERENCES parent(school_id, id)` (and matching unique constraint/index on `(school_id, id)` on the parent table) so a row in School A can never reference a record in School B.
- Scope every `SELECT`, `UPDATE`, and `DELETE` by authenticated `school_id` — never trust client-supplied `school_id`.
- Confirm composite/leading `school_id` indexes cover new filter and join columns.

## 2. Migration Parity & Safety
- Keep numbered SQL migrations in `database/migrations/` strictly in parity with the Drizzle TypeScript schema (columns, nullability, defaults, FKs, partial unique indexes).
- Make migrations idempotent where practical (`IF NOT EXISTS`, guarded constraints/indexes) or clearly ordered and single-purpose.
- Never alter an already-applied migration; always add the next numbered migration file.
- Include explicit rollback/down instructions (comment block or companion note) for non-trivial schema or data migrations.
- Ban destructive drops (`DROP TABLE`, `DROP COLUMN`, `TRUNCATE`) without an explicit backup/archive note and soft-deprecation phase.
- Run new migrations against a clean PostgreSQL 16 database before merging (see `.github/workflows/db-migration-ci.yml`).

## 3. Mandatory Transactions & Rollback Checks
- Wrap every multi-step mutation in `db.transaction(async (tx) => { ... })`:
  - Circulation (checkout, return, renewal, reserve claim)
  - Copy state/condition/damage updates + history writes
  - Batch/Excel imports and bulk inventory scans
  - Any entity write paired with an `audit_logs` insert
- Never mix `db` (outer pool) and `tx` handles inside a transaction block.
- Let errors throw so PostgreSQL rolls back atomically; verify partial writes cannot persist on failure (unique violation, constraint error, mid-batch validation error).
- Re-check conflict mapping (`409 Conflict` / `422 Unprocessable Entity`) inside catch blocks without swallowing unexpected DB errors.
