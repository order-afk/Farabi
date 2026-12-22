import { readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type pg from "pg";

/** The production image keeps this folder at the same relative path. */
const MIGRATIONS_DIR = fileURLToPath(
  new URL("../../../../database/migrations", import.meta.url),
);

/**
 * Migrations this version was built with that the database does not have yet. Databases whose
 * migrations are not recorded (local development, CI) cannot be checked and return none.
 */
export async function findPendingMigrations(
  pool: pg.Pool,
  migrationsDir = MIGRATIONS_DIR,
): Promise<string[]> {
  const tracked = await pool.query<{ found: boolean }>(
    "SELECT to_regclass('public.schema_migrations') IS NOT NULL AS found",
  );
  if (!tracked.rows[0]?.found) {
    return [];
  }
  const applied = await pool.query<{ filename: string }>(
    "SELECT filename FROM public.schema_migrations",
  );
  const appliedNames = new Set(applied.rows.map((row) => row.filename));
  return (await readdir(migrationsDir))
    .filter((file) => file.endsWith(".sql") && !appliedNames.has(file))
    .sort();
}
