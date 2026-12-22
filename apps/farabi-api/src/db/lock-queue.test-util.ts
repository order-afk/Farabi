import type pg from "pg";
import { expect, vi } from "vitest";

/**
 * Waits until exactly `expected` connections are held up by a lock of `holder`, directly or behind
 * another waiter. Other test files use the same database, so their locks must not count.
 */
export async function waitForLockQueue(
  pool: pg.Pool,
  holder: pg.PoolClient,
  expected = 1,
): Promise<void> {
  const { rows } = await holder.query<{ pid: number }>(
    "SELECT pg_backend_pid() AS pid",
  );
  await vi.waitFor(
    async () => {
      const queue = await pool.query(
        `WITH RECURSIVE queue(pid) AS (
           SELECT $1::int
           UNION
           SELECT a.pid FROM pg_stat_activity a JOIN queue q
             ON q.pid = ANY (pg_blocking_pids(a.pid))
         ) SELECT pid FROM queue WHERE pid <> $1`,
        [rows[0]!.pid],
      );
      expect(queue.rows).toHaveLength(expected);
    },
    { timeout: 5000, interval: 20 },
  );
}
