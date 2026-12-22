import { setTimeout as sleep } from "node:timers/promises";
import type { FarabiDatabase } from "./client";

type DbTransaction = Parameters<Parameters<FarabiDatabase["transaction"]>[0]>[0];

const MAX_ATTEMPTS = 3;
const MAX_PAUSE_MS = 50;

/** Looks through the wrappers around a driver error for one of the given SQLSTATE codes. */
export function hasPgErrorCode(err: unknown, codes: readonly string[]): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  if (
    "code" in err &&
    typeof err.code === "string" &&
    codes.includes(err.code)
  ) {
    return true;
  }
  return "cause" in err && hasPgErrorCode(err.cause, codes);
}

/**
 * `db.transaction`, repeated when PostgreSQL ends it to resolve a deadlock (40P01). Nothing of the
 * failed attempt remains in the database, but `work` runs again from the start: it must change
 * nothing outside the transaction. After three attempts the error is passed on.
 */
export async function transactionWithDeadlockRetry<T>(
  db: FarabiDatabase,
  work: (tx: DbTransaction) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await db.transaction(work);
    } catch (err) {
      if (attempt === MAX_ATTEMPTS || !hasPgErrorCode(err, ["40P01"])) {
        throw err;
      }
      // Random, so that two requests that met once do not meet again.
      await sleep(Math.random() * MAX_PAUSE_MS * attempt);
    }
  }
}
