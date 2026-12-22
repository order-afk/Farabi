import { randomUUID } from "node:crypto";
import { and, count, eq, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../app";
import { loadConfig } from "../../config";
import {
  auditLogs,
  createDbClient,
  memberships,
  refreshTokens,
  schools,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { hashPassword, hashRefreshToken } from "./crypto";
import { REFRESH_COOKIE_NAME } from "./routes";

const PASSWORD = "FarabiGrace2026!";
const REFRESH_SECRET = "test-jwt-refresh-secret-minimum-32-characters!!";
const GRACE_MS = 15_000;

describe("Refresh retry window (PostgreSQL 16)", () => {
  let app: FastifyInstance;
  let db: FarabiDatabase;
  let pool: pg.Pool;
  let userId = "";
  let schoolId = "";
  const username = `grace.${randomUUID().slice(0, 8)}`;

  function cookieOf(res: { cookies: Array<{ name: string; value: string }> }) {
    return res.cookies.find((c) => c.name === REFRESH_COOKIE_NAME)?.value ?? "";
  }

  async function login() {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username, password: PASSWORD },
    });
    expect(res.statusCode).toBe(200);
    return cookieOf(res);
  }

  async function refresh(token: string) {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      cookies: { [REFRESH_COOKIE_NAME]: token },
    });
    return {
      status: res.statusCode,
      token: cookieOf(res),
      code: res.json<{ error?: { code: string } }>().error?.code,
    };
  }

  async function logout(token: string) {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      cookies: { [REFRESH_COOKIE_NAME]: token },
    });
    expect(res.statusCode).toBe(204);
  }

  /** Makes the rotation of `token` look `ms` older. */
  async function ageRotation(token: string, ms: number) {
    await db
      .update(refreshTokens)
      .set({ revokedAt: new Date(Date.now() - ms) })
      .where(eq(refreshTokens.tokenHash, hashRefreshToken(token, REFRESH_SECRET)));
  }

  async function countTokens(activeOnly: boolean) {
    const [row] = await db
      .select({ n: count() })
      .from(refreshTokens)
      .where(
        and(
          eq(refreshTokens.userId, userId),
          activeOnly ? isNull(refreshTokens.revokedAt) : undefined,
        ),
      );
    return row!.n;
  }

  async function countAudit(action: string) {
    const [row] = await db
      .select({ n: count() })
      .from(auditLogs)
      .where(and(eq(auditLogs.actorUserId, userId), eq(auditLogs.action, action)));
    return row!.n;
  }

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL?.trim();
    if (!databaseUrl) {
      throw new Error("DATABASE_URL is required to run integration tests.");
    }
    const config = loadConfig({
      NODE_ENV: "test",
      DATABASE_URL: databaseUrl,
      JWT_ACCESS_SECRET: "test-jwt-access-secret-minimum-32-characters!!",
      JWT_REFRESH_SECRET: REFRESH_SECRET,
      CORS_ORIGINS: "http://localhost:5173",
      API_PORT: "3000",
      AUTH_RATE_LIMIT_MAX: "500",
      AUTH_RATE_LIMIT_WINDOW_MS: "60000",
    });
    ({ db, pool } = createDbClient(config.databaseUrl));
    app = await buildApp({ config, db, pool, logger: false });

    const [school] = await db
      .insert(schools)
      .values({
        code: username.toUpperCase(),
        name: "Sentetik Yenileme Okulu",
        city: "Düzce",
        district: "Merkez",
      })
      .returning({ id: schools.id });
    schoolId = school!.id;
    const [user] = await db
      .insert(users)
      .values({
        username,
        passwordHash: await hashPassword(PASSWORD),
        fullName: "Sentetik Yenileme",
      })
      .returning({ id: users.id });
    userId = user!.id;
    await db.insert(memberships).values({ schoolId, userId, role: "librarian" });
  });

  beforeEach(async () => {
    await db.delete(refreshTokens).where(eq(refreshTokens.userId, userId));
    await db.delete(auditLogs).where(eq(auditLogs.actorUserId, userId));
  });

  afterAll(async () => {
    await db.delete(auditLogs).where(eq(auditLogs.actorUserId, userId));
    await db.delete(refreshTokens).where(eq(refreshTokens.userId, userId));
    await db.delete(memberships).where(eq(memberships.userId, userId));
    await db.delete(users).where(eq(users.id, userId));
    await db.delete(schools).where(eq(schools.id, schoolId));
    await app.close();
    await pool.end();
  });

  it("answers a retry of the previous token with the same successor", async () => {
    const first = await login();
    const lostAnswer = await refresh(first);
    expect(lostAnswer.status).toBe(200);

    const retry = await refresh(first);
    expect(retry.status).toBe(200);
    expect(retry.token).toBe(lostAnswer.token);

    // The session goes on normally from there.
    const next = await refresh(retry.token);
    expect(next.status).toBe(200);
    expect(next.token).not.toBe(retry.token);
    expect(await countAudit("AUTH_REFRESH_REUSE_DETECTED")).toBe(0);
    expect(await countAudit("AUTH_REFRESH_RETRIED")).toBe(1);
  });

  it("gives any number of simultaneous retries one and the same token", async () => {
    const first = await login();
    const answers = await Promise.all(
      Array.from({ length: 8 }, () => refresh(first)),
    );
    expect(answers.map((a) => a.status)).toEqual(Array(8).fill(200));
    expect(new Set(answers.map((a) => a.token)).size).toBe(1);
    // The login token and its one successor; retries add nothing.
    expect(await countTokens(false)).toBe(2);
    expect(await countTokens(true)).toBe(1);
  });

  it("does not extend the window with each retry", async () => {
    const first = await login();
    await refresh(first);
    await ageRotation(first, GRACE_MS - 3_000);
    expect((await refresh(first)).status).toBe(200);
    await ageRotation(first, GRACE_MS + 1_000);
    expect((await refresh(first)).status).toBe(401);
  });

  it("ends every session when the previous token is replayed after the window", async () => {
    const otherDevice = await login();
    const first = await login();
    const second = await refresh(first);
    await ageRotation(first, GRACE_MS + 1_000);

    const replay = await refresh(first);
    expect(replay.status).toBe(401);
    expect(replay.code).toBe("REFRESH_TOKEN_REUSED");
    expect(replay.token).toBe("");
    expect(await countTokens(true)).toBe(0);
    expect(await countAudit("AUTH_REFRESH_REUSE_DETECTED")).toBe(1);
    expect((await refresh(second.token)).status).toBe(401);
    expect((await refresh(otherDevice)).status).toBe(401);
  });

  it("ends every session when an older token is replayed, even within the window", async () => {
    const first = await login();
    const second = await refresh(first);
    const third = await refresh(second.token);
    expect(third.status).toBe(200);

    const replay = await refresh(first);
    expect(replay.status).toBe(401);
    expect(replay.code).toBe("REFRESH_TOKEN_REUSED");
    expect(await countTokens(true)).toBe(0);
    expect((await refresh(third.token)).status).toBe(401);
  });

  it("does not bring back a session that was logged out", async () => {
    const first = await login();
    const second = await refresh(first);
    await logout(second.token);
    expect((await refresh(first)).status).toBe(401);
    expect((await refresh(second.token)).status).toBe(401);
  });

  it("logging out with the previous token also closes its successor", async () => {
    const first = await login();
    const second = await refresh(first);
    // The browser never received `second`, so this is the cookie it logs out with.
    await logout(first);
    expect(await countTokens(true)).toBe(0);
    expect((await refresh(first)).status).toBe(401);
    expect((await refresh(second.token)).status).toBe(401);
  });

  it("gives no retry to a token that was revoked rather than rotated", async () => {
    const first = await login();
    await logout(first);
    const replay = await refresh(first);
    expect(replay.status).toBe(401);
    expect(replay.code).toBe("REFRESH_TOKEN_REUSED");
  });

  it("refuses a retry once the account has been closed", async () => {
    const first = await login();
    await refresh(first);
    await db.update(users).set({ isActive: false }).where(eq(users.id, userId));
    try {
      expect((await refresh(first)).status).toBe(401);
      expect(await countTokens(true)).toBe(0);
    } finally {
      await db.update(users).set({ isActive: true }).where(eq(users.id, userId));
    }
  });
});
