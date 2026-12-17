import pg from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "./schema";

export type FarabiDatabase = NodePgDatabase<typeof schema>;

let activePool: pg.Pool | null = null;
let activeDb: FarabiDatabase | null = null;

/**
 * Creates a new PostgreSQL connection pool and typed Drizzle ORM instance.
 */
export function createDbClient(connectionString = process.env.DATABASE_URL): {
  pool: pg.Pool;
  db: FarabiDatabase;
} {
  if (!connectionString || connectionString.trim().length === 0) {
    throw new Error(
      "DATABASE_URL environment variable is required to connect to PostgreSQL 16.",
    );
  }

  const pool = new pg.Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });

  const db = drizzle(pool, { schema });
  return { pool, db };
}

/**
 * Returns the process-wide singleton Drizzle database client, initializing it on first call.
 */
export function getDb(): FarabiDatabase {
  if (!activeDb) {
    const client = createDbClient();
    activePool = client.pool;
    activeDb = client.db;
  }
  return activeDb;
}

/**
 * Returns the process-wide singleton pg.Pool instance, initializing it on first call.
 */
export function getPool(): pg.Pool {
  if (!activePool) {
    getDb();
  }
  if (!activePool) {
    throw new Error("Failed to initialize PostgreSQL connection pool.");
  }
  return activePool;
}

/**
 * Gracefully drains and closes the singleton PostgreSQL pool.
 */
export async function closeDb(): Promise<void> {
  if (activePool) {
    const poolToClose = activePool;
    activePool = null;
    activeDb = null;
    await poolToClose.end();
  }
}
