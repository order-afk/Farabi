import { describe, expect, it } from "vitest";
import type { FarabiDatabase } from "./client";
import { transactionWithDeadlockRetry } from "./transaction";

/** Fails with each given error in turn, then succeeds. Wrapped as Drizzle wraps a driver error. */
function databaseFailingWith(codes: string[]) {
  const calls = { count: 0 };
  const db = {
    transaction: async () => {
      const code = codes[calls.count];
      calls.count += 1;
      if (code) {
        throw new Error("Failed query", {
          cause: Object.assign(new Error("driver"), { code }),
        });
      }
      return "done";
    },
  } as unknown as FarabiDatabase;
  return { db, calls };
}

const run = (db: FarabiDatabase) =>
  transactionWithDeadlockRetry(db, async () => "done");

describe("transactionWithDeadlockRetry", () => {
  it("succeeds on the third attempt after two deadlocks", async () => {
    const { db, calls } = databaseFailingWith(["40P01", "40P01"]);
    await expect(run(db)).resolves.toBe("done");
    expect(calls.count).toBe(3);
  });

  it("gives up after three deadlocks and passes the error on", async () => {
    const { db, calls } = databaseFailingWith(["40P01", "40P01", "40P01"]);
    await expect(run(db)).rejects.toMatchObject({ cause: { code: "40P01" } });
    expect(calls.count).toBe(3);
  });

  it.each(["23505", "23503", "55P03"])("does not repeat after %s", async (code) => {
    const { db, calls } = databaseFailingWith([code]);
    await expect(run(db)).rejects.toMatchObject({ cause: { code } });
    expect(calls.count).toBe(1);
  });
});
