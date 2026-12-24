#!/usr/bin/env bash
set -euo pipefail

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "ERROR: DATABASE_URL environment variable is required." >&2
  exit 1
fi

DUMP_FILE="/tmp/farabi_ci.dump"
RESTORE_DB_NAME="farabi_restore_check"

# Derive maintenance (postgres) and restore database URLs from DATABASE_URL using Node's URL parser.
ADMIN_DATABASE_URL="$(node -e 'const u = new URL(process.env.DATABASE_URL); u.pathname = "/postgres"; console.log(u.toString());')"
RESTORE_DATABASE_URL="$(node -e 'const u = new URL(process.env.DATABASE_URL); u.pathname = "/" + process.argv[1]; console.log(u.toString());' "$RESTORE_DB_NAME")"

cleanup() {
  rm -f "$DUMP_FILE"
  psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS ${RESTORE_DB_NAME} WITH (FORCE);" >/dev/null 2>&1 || true
}
trap cleanup EXIT

snapshot_counts() {
  local target_url="$1"
  psql "$target_url" -v ON_ERROR_STOP=1 -AtF '|' <<'SQL'
SELECT 'schools', count(*) FROM schools
UNION ALL SELECT 'library_units', count(*) FROM library_units
UNION ALL SELECT 'users', count(*) FROM users
UNION ALL SELECT 'memberships', count(*) FROM memberships
UNION ALL SELECT 'students', count(*) FROM students
UNION ALL SELECT 'library_cards', count(*) FROM library_cards
UNION ALL SELECT 'catalog_records', count(*) FROM catalog_records
UNION ALL SELECT 'school_materials', count(*) FROM school_materials
UNION ALL SELECT 'copies', count(*) FROM copies
UNION ALL SELECT 'loans', count(*) FROM loans
UNION ALL SELECT 'reservations', count(*) FROM reservations
UNION ALL SELECT 'damage_reports', count(*) FROM damage_reports
UNION ALL SELECT 'inventory_sessions', count(*) FROM inventory_sessions
UNION ALL SELECT 'inventory_scans', count(*) FROM inventory_scans
UNION ALL SELECT 'cover_backfill_jobs', count(*) FROM cover_backfill_jobs
UNION ALL SELECT 'audit_logs', count(*) FROM audit_logs
UNION ALL SELECT 'refresh_tokens', count(*) FROM refresh_tokens
ORDER BY 1;
SQL
}

echo "==> [1/5] Applying SQL migrations in lexical order..."
shopt -s nullglob
mapfile -t MIGRATIONS < <(LC_ALL=C printf '%s\n' database/migrations/*.sql | sort)
if [[ ${#MIGRATIONS[@]} -eq 0 ]]; then
  echo "ERROR: No migration files found in database/migrations/*.sql" >&2
  exit 1
fi

for migration in "${MIGRATIONS[@]}"; do
  echo "  -> Applying ${migration}"
  # In a transaction, as scripts/ops/migrate-db.sh applies them on a school server.
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction -f "$migration" >/dev/null
done

echo "==> [2/5] Checking for Drizzle schema drift..."
pnpm --filter @farabi/api exec drizzle-kit generate
DRIFT_STATUS="$(git status --porcelain database/migrations)"
if [[ -n "$DRIFT_STATUS" ]]; then
  echo "ERROR: Drizzle schema drift detected in database/migrations:" >&2
  echo "$DRIFT_STATUS" >&2
  exit 1
fi
echo "  -> Zero Drizzle drift verified."

echo "==> [3/5] Running seed twice and verifying idempotency..."
pnpm --filter @farabi/api db:seed
COUNTS_RUN_1="$(snapshot_counts "$DATABASE_URL")"

pnpm --filter @farabi/api db:seed
COUNTS_RUN_2="$(snapshot_counts "$DATABASE_URL")"

if [[ "$COUNTS_RUN_1" != "$COUNTS_RUN_2" ]]; then
  echo "ERROR: Seed script is not idempotent!" >&2
  echo "--- After Run 1 ---" >&2
  echo "$COUNTS_RUN_1" >&2
  echo "--- After Run 2 ---" >&2
  echo "$COUNTS_RUN_2" >&2
  exit 1
fi

COPIES_COUNT="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT count(*) FROM copies;")"
if [[ "$COPIES_COUNT" -le 0 ]]; then
  echo "ERROR: Expected seeded copies > 0, got ${COPIES_COUNT}" >&2
  exit 1
fi
echo "  -> Seed idempotency verified (copies=${COPIES_COUNT})."

echo "==> [4/5] Asserting KVKK, tenant isolation (M1), asset_number uppercase (M2), and double-loan invariants..."
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;

-- 4a. KVKK guard: zero forbidden national ID columns in public schema
DO $$
DECLARE
  v_forbidden_cols text;
BEGIN
  SELECT string_agg(table_name || '.' || column_name, ', ')
  INTO v_forbidden_cols
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND column_name ~* '(tc_kimlik|tckn|national_id|identity_no)';

  IF v_forbidden_cols IS NOT NULL THEN
    RAISE EXCEPTION 'KVKK violation: forbidden column(s) found: %', v_forbidden_cols;
  END IF;
END $$;

-- 4b. M1: cross-school loan insert must fail with 23503 (foreign_key_violation)
DO $$
DECLARE
  v_school_b_id uuid;
  v_copy_id uuid;
  v_student_id uuid;
  v_user_id uuid;
  v_caught boolean := false;
BEGIN
  INSERT INTO schools (code, name, city, district)
  VALUES ('CI-TENANT-B', 'Sentetik Okul B (CI)', 'Düzce', 'Merkez')
  RETURNING id INTO v_school_b_id;

  SELECT id INTO v_copy_id FROM copies LIMIT 1;
  SELECT id INTO v_student_id FROM students LIMIT 1;
  SELECT id INTO v_user_id FROM users LIMIT 1;

  BEGIN
    INSERT INTO loans (school_id, copy_id, student_id, checked_out_by, academic_year, due_at)
    VALUES (v_school_b_id, v_copy_id, v_student_id, v_user_id, '2026-2027', now() + interval '15 days');
  EXCEPTION
    WHEN SQLSTATE '23503' THEN
      v_caught := true;
  END;

  IF NOT v_caught THEN
    RAISE EXCEPTION 'M1 invariant failed: cross-school loan insert did not raise 23503';
  END IF;
END $$;

-- 4c. M2: lowercase copies.asset_number insert must fail with 23514 (check_violation)
DO $$
DECLARE
  v_school_id uuid;
  v_material_id uuid;
  v_unit_id uuid;
  v_caught boolean := false;
BEGIN
  SELECT school_id, school_material_id, unit_id
  INTO v_school_id, v_material_id, v_unit_id
  FROM copies
  LIMIT 1;

  BEGIN
    INSERT INTO copies (school_id, school_material_id, unit_id, asset_number)
    VALUES (v_school_id, v_material_id, v_unit_id, 'frb-lowercase-ci-001');
  EXCEPTION
    WHEN SQLSTATE '23514' THEN
      v_caught := true;
  END;

  IF NOT v_caught THEN
    RAISE EXCEPTION 'M2 invariant failed: lowercase asset_number insert did not raise 23514';
  END IF;
END $$;

-- 4d. Double-loan guard: two active loans for the same copy_id must fail with 23505 (unique_violation)
DO $$
DECLARE
  v_school_id uuid;
  v_copy_id uuid;
  v_student_id uuid;
  v_user_id uuid;
  v_caught boolean := false;
BEGIN
  SELECT school_id, id INTO v_school_id, v_copy_id FROM copies LIMIT 1;
  SELECT id INTO v_student_id FROM students WHERE school_id = v_school_id LIMIT 1;
  SELECT id INTO v_user_id FROM users LIMIT 1;

  INSERT INTO loans (school_id, copy_id, student_id, checked_out_by, academic_year, due_at)
  VALUES (v_school_id, v_copy_id, v_student_id, v_user_id, '2026-2027', now() + interval '15 days');

  BEGIN
    INSERT INTO loans (school_id, copy_id, student_id, checked_out_by, academic_year, due_at)
    VALUES (v_school_id, v_copy_id, v_student_id, v_user_id, '2026-2027', now() + interval '15 days');
  EXCEPTION
    WHEN SQLSTATE '23505' THEN
      v_caught := true;
  END;

  IF NOT v_caught THEN
    RAISE EXCEPTION 'Double-loan invariant failed: duplicate active loan did not raise 23505';
  END IF;
END $$;

-- 4e. Shelf links across schools must fail with 23503 (foreign_key_violation)
DO $$
DECLARE
  v_school_a_id uuid;
  v_unit_a_id uuid;
  v_copy_a_id uuid;
  v_school_b_id uuid;
  v_unit_b_id uuid;
  v_shelf_b_id uuid;
  v_caught integer := 0;
BEGIN
  SELECT school_id, unit_id, id INTO v_school_a_id, v_unit_a_id, v_copy_a_id FROM copies LIMIT 1;

  INSERT INTO schools (code, name, city, district)
  VALUES ('CI-SHELF-B', 'Sentetik Raf Okulu B (CI)', 'Düzce', 'Merkez')
  RETURNING id INTO v_school_b_id;
  INSERT INTO library_units (school_id, name)
  VALUES (v_school_b_id, 'Birim B') RETURNING id INTO v_unit_b_id;
  INSERT INTO shelf_locations (school_id, library_unit_id, code)
  VALUES (v_school_b_id, v_unit_b_id, 'B1') RETURNING id INTO v_shelf_b_id;

  BEGIN
    UPDATE copies SET shelf_location_id = v_shelf_b_id WHERE id = v_copy_a_id;
  EXCEPTION
    WHEN SQLSTATE '23503' THEN
      v_caught := v_caught + 1;
  END;

  BEGIN
    INSERT INTO shelf_locations (school_id, library_unit_id, code)
    VALUES (v_school_b_id, v_unit_a_id, 'B2');
  EXCEPTION
    WHEN SQLSTATE '23503' THEN
      v_caught := v_caught + 1;
  END;

  IF v_caught <> 2 THEN
    RAISE EXCEPTION 'Shelf isolation failed: % of 2 cross-school shelf writes raised 23503', v_caught;
  END IF;
END $$;

-- 4f. A loan marked lost but still open must fail with 23514 (check_violation)
DO $$
DECLARE
  v_loan_id uuid;
  v_caught boolean := false;
BEGIN
  SELECT id INTO STRICT v_loan_id FROM loans WHERE returned_at IS NULL LIMIT 1;

  BEGIN
    UPDATE loans SET lost_at = now() WHERE id = v_loan_id;
  EXCEPTION
    WHEN SQLSTATE '23514' THEN
      v_caught := true;
  END;

  IF NOT v_caught THEN
    RAISE EXCEPTION 'Lost-loan invariant failed: an open loan with lost_at did not raise 23514';
  END IF;
END $$;

ROLLBACK;
SQL
echo "  -> All DB security & domain invariants verified."

echo "==> [5/5] Verifying pg_dump and pg_restore integrity..."
pg_dump --format=custom --file="$DUMP_FILE" "$DATABASE_URL"

psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS ${RESTORE_DB_NAME} WITH (FORCE);" >/dev/null
psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 -c "CREATE DATABASE ${RESTORE_DB_NAME};" >/dev/null

pg_restore --no-owner --no-privileges --dbname="$RESTORE_DATABASE_URL" "$DUMP_FILE"

COUNTS_SOURCE="$(snapshot_counts "$DATABASE_URL")"
COUNTS_RESTORED="$(snapshot_counts "$RESTORE_DATABASE_URL")"

if [[ "$COUNTS_SOURCE" != "$COUNTS_RESTORED" ]]; then
  echo "ERROR: Restored database row counts do not match source database!" >&2
  echo "--- Source ---" >&2
  echo "$COUNTS_SOURCE" >&2
  echo "--- Restored ---" >&2
  echo "$COUNTS_RESTORED" >&2
  exit 1
fi
echo "  -> Backup & restore integrity verified across all core tables."
echo "ALL DATABASE CI CHECKS PASSED."
