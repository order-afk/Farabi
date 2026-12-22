import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { buildApp } from "../../app";
import { loadConfig, type ApiConfig } from "../../config";
import {
  auditLogs,
  createDbClient,
  refreshTokens,
  type FarabiDatabase,
} from "../../db/index";
import { hashRefreshToken, REFRESH_RETRY_WINDOW_MS } from "./crypto";
import { REFRESH_COOKIE_NAME, REFRESH_COOKIE_PATH } from "./routes";

const TEST_ACCESS_SECRET = "test-jwt-access-secret-minimum-32-characters!!";
const TEST_REFRESH_SECRET = "test-jwt-refresh-secret-minimum-32-characters!!";
const SEED_PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";

function extractRefreshCookieValue(setCookieHeader: string | string[] | undefined): {
  value: string;
  rawHeader: string;
} {
  const headers = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const target = headers.find((header) =>
    header.startsWith(`${REFRESH_COOKIE_NAME}=`),
  );
  if (!target) {
    throw new Error(`Expected ${REFRESH_COOKIE_NAME} Set-Cookie header.`);
  }
  const firstPart = target.split(";")[0] ?? "";
  const eqIdx = firstPart.indexOf("=");
  return {
    value: decodeURIComponent(firstPart.slice(eqIdx + 1)),
    rawHeader: target,
  };
}

describe("config validation (fail-fast)", () => {
  it("throws when required env vars are missing or secrets are < 32 chars", () => {
    expect(() => loadConfig({})).toThrow(/Invalid FARABİ API environment/);

    expect(() =>
      loadConfig({
        NODE_ENV: "test",
        DATABASE_URL: "postgres://localhost:5432/farabi",
        JWT_ACCESS_SECRET: "too-short",
        JWT_REFRESH_SECRET: TEST_REFRESH_SECRET,
        CORS_ORIGINS: "http://localhost:5173",
        API_PORT: "3000",
      }),
    ).toThrow(/JWT_ACCESS_SECRET/);
  });

  it("throws when JWT_ACCESS_SECRET and JWT_REFRESH_SECRET are identical", () => {
    expect(() =>
      loadConfig({
        NODE_ENV: "test",
        DATABASE_URL: "postgres://localhost:5432/farabi",
        JWT_ACCESS_SECRET: TEST_ACCESS_SECRET,
        JWT_REFRESH_SECRET: TEST_ACCESS_SECRET,
        CORS_ORIGINS: "http://localhost:5173",
        API_PORT: "3000",
      }),
    ).toThrow(/JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct/);
  });
});

describe("Fastify 5 Auth & RBAC integration against PostgreSQL 16", () => {
  let app: FastifyInstance;
  let db: FarabiDatabase;
  let pool: pg.Pool;
  let config: ApiConfig;

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL?.trim();
    if (!databaseUrl) {
      throw new Error(
        "DATABASE_URL is required to run PostgreSQL 16 API integration tests.",
      );
    }

    config = loadConfig({
      NODE_ENV: "test",
      DATABASE_URL: databaseUrl,
      JWT_ACCESS_SECRET: TEST_ACCESS_SECRET,
      JWT_REFRESH_SECRET: TEST_REFRESH_SECRET,
      CORS_ORIGINS: "http://localhost:5173,http://127.0.0.1:5173",
      API_PORT: "3000",
      AUTH_RATE_LIMIT_MAX: "100",
      AUTH_RATE_LIMIT_WINDOW_MS: "60000",
    });

    const client = createDbClient(config.databaseUrl);
    db = client.db;
    pool = client.pool;
    app = await buildApp({ config, db, pool, logger: false });
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    if (pool) {
      await pool.end();
    }
  });

  it("GET /health returns 200 { status: 'ok', db: 'up' }", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/health",
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok", db: "up" });
  });

  it("rejects invalid password and unknown username with generic 401 INVALID_CREDENTIALS", async () => {
    const wrongPassRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: {
        username: "synthetic.librarian",
        password: "WrongPassword999!",
      },
    });

    expect(wrongPassRes.statusCode).toBe(401);
    expect(wrongPassRes.json()).toEqual({
      error: {
        code: "INVALID_CREDENTIALS",
        message: "Kullanıcı adı veya şifre hatalı.",
      },
    });

    const unknownUserRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: {
        username: "nonexistent.synthetic.user",
        password: "WrongPassword999!",
      },
    });

    expect(unknownUserRes.statusCode).toBe(401);
    expect(unknownUserRes.json()).toEqual({
      error: {
        code: "INVALID_CREDENTIALS",
        message: "Kullanıcı adı veya şifre hatalı.",
      },
    });
  });

  it("logs in librarian, sets HttpOnly cookie, stores SHA-256 hash & audit_logs, and resolves /api/v1/auth/me", async () => {
    const loginRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: {
        username: "synthetic.librarian",
        password: SEED_PASSWORD,
      },
    });

    expect(loginRes.statusCode).toBe(200);
    const body = loginRes.json() as {
      accessToken: string;
      user: {
        id: string;
        username: string;
        schoolId: string;
        schoolName: string;
        role: string;
      };
    };

    expect(typeof body.accessToken).toBe("string");
    expect(body.user.username).toBe("synthetic.librarian");
    expect(body.user.schoolName).toBe("Farabi Anadolu Lisesi");
    expect(body.user.role).toBe("librarian");

    const { value: rawRefreshCookie, rawHeader } = extractRefreshCookieValue(
      loginRes.headers["set-cookie"],
    );
    expect(rawRefreshCookie.length).toBeGreaterThanOrEqual(40);
    expect(rawHeader).toContain("HttpOnly");
    expect(rawHeader).toContain("SameSite=Lax");
    expect(rawHeader).toContain(`Path=${REFRESH_COOKIE_PATH}`);

    // Confirm raw token is never stored in DB; only the SHA-256 hash exists.
    const expectedHash = hashRefreshToken(
      rawRefreshCookie,
      TEST_REFRESH_SECRET,
    );
    expect(expectedHash).toMatch(/^[a-f0-9]{64}$/);

    const storedRows = await db
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, expectedHash))
      .limit(1);
    expect(storedRows.length).toBe(1);
    expect(storedRows[0]?.revokedAt).toBeNull();

    const rawRows = await db
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, rawRefreshCookie))
      .limit(1);
    expect(rawRows.length).toBe(0);

    // Confirm AUTH_LOGIN audit log entry exists with zero PII/secrets.
    const recentLogs = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.schoolId, body.user.schoolId),
          eq(auditLogs.actorUserId, body.user.id),
          eq(auditLogs.action, "AUTH_LOGIN"),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);
    expect(recentLogs[0]?.action).toBe("AUTH_LOGIN");
    const serializedMeta = JSON.stringify(recentLogs[0]?.metadataJson ?? {});
    expect(serializedMeta).not.toContain(SEED_PASSWORD);
    expect(serializedMeta).not.toContain(rawRefreshCookie);
    expect(serializedMeta).not.toContain(body.accessToken);

    // Verify GET /api/v1/auth/me with Bearer JWT
    const meRes = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: {
        authorization: `Bearer ${body.accessToken}`,
      },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json()).toEqual({ user: body.user });

    // Missing Bearer JWT must fail 401
    const unauthMeRes = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
    });
    expect(unauthMeRes.statusCode).toBe(401);
  });

  it("rotates refresh tokens and revokes all active tokens upon reuse detection", async () => {
    const loginRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: {
        username: "synthetic.librarian",
        password: SEED_PASSWORD,
      },
    });
    expect(loginRes.statusCode).toBe(200);
    const loginUser = (
      loginRes.json() as { user: { id: string; schoolId: string } }
    ).user;
    const token1 = extractRefreshCookieValue(
      loginRes.headers["set-cookie"],
    ).value;

    // 1. Valid refresh rotates token1 -> token2
    const refresh1Res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      cookies: {
        [REFRESH_COOKIE_NAME]: token1,
      },
    });
    expect(refresh1Res.statusCode).toBe(200);
    const token2 = extractRefreshCookieValue(
      refresh1Res.headers["set-cookie"],
    ).value;
    expect(token2).not.toBe(token1);

    // 2. Replay already-rotated token1 after the retry window -> triggers reuse detection (401 + revokes token2!)
    await db
      .update(refreshTokens)
      .set({ revokedAt: new Date(Date.now() - REFRESH_RETRY_WINDOW_MS - 1_000) })
      .where(
        eq(refreshTokens.tokenHash, hashRefreshToken(token1, TEST_REFRESH_SECRET)),
      );
    const replayRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      cookies: {
        [REFRESH_COOKIE_NAME]: token1,
      },
    });
    expect(replayRes.statusCode).toBe(401);
    expect(
      (replayRes.json() as { error: { code: string } }).error.code,
    ).toBe("REFRESH_TOKEN_REUSED");

    // Verify AUTH_REFRESH_REUSE_DETECTED audit log was recorded
    const logs = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.schoolId, loginUser.schoolId),
          eq(auditLogs.actorUserId, loginUser.id),
          eq(auditLogs.action, "AUTH_REFRESH_REUSE_DETECTED"),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);
    expect(logs[0]?.action).toBe("AUTH_REFRESH_REUSE_DETECTED");

    // 3. token2 must now also be revoked and unusable!
    const token2AfterReuseRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      cookies: {
        [REFRESH_COOKIE_NAME]: token2,
      },
    });
    expect(token2AfterReuseRes.statusCode).toBe(401);
  });

  it("revokes refresh token, clears cookie, and logs AUTH_LOGOUT on logout", async () => {
    const loginRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: {
        username: "synthetic.school.admin",
        password: SEED_PASSWORD,
      },
    });
    expect(loginRes.statusCode).toBe(200);
    const adminUser = (
      loginRes.json() as { user: { id: string; schoolId: string } }
    ).user;
    const refreshCookie = extractRefreshCookieValue(
      loginRes.headers["set-cookie"],
    ).value;

    const logoutRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      cookies: {
        [REFRESH_COOKIE_NAME]: refreshCookie,
      },
    });
    expect(logoutRes.statusCode).toBe(204);

    const logs = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.schoolId, adminUser.schoolId),
          eq(auditLogs.actorUserId, adminUser.id),
          eq(auditLogs.action, "AUTH_LOGOUT"),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);
    expect(logs[0]?.action).toBe("AUTH_LOGOUT");

    const postLogoutRefresh = await app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      cookies: {
        [REFRESH_COOKIE_NAME]: refreshCookie,
      },
    });
    expect(postLogoutRefresh.statusCode).toBe(401);
  });

  it("enforces backend RBAC on GET /api/v1/admin/ping (librarian -> 200, student -> 403, student_assistant -> 403)", async () => {
    const librarianLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: {
        username: "synthetic.librarian",
        password: SEED_PASSWORD,
      },
    });
    expect(librarianLogin.statusCode).toBe(200);
    const librarianToken = (
      librarianLogin.json() as { accessToken: string }
    ).accessToken;

    const librarianPing = await app.inject({
      method: "GET",
      url: "/api/v1/admin/ping",
      headers: {
        authorization: `Bearer ${librarianToken}`,
      },
    });
    expect(librarianPing.statusCode).toBe(200);
    expect(librarianPing.json()).toMatchObject({
      status: "ok",
      role: "librarian",
    });

    const studentLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: {
        username: "synthetic.student",
        password: SEED_PASSWORD,
      },
    });
    expect(studentLogin.statusCode).toBe(200);
    const studentToken = (
      studentLogin.json() as { accessToken: string }
    ).accessToken;

    const studentPing = await app.inject({
      method: "GET",
      url: "/api/v1/admin/ping",
      headers: {
        authorization: `Bearer ${studentToken}`,
      },
    });
    expect(studentPing.statusCode).toBe(403);
    expect(studentPing.json()).toEqual({
      error: {
        code: "FORBIDDEN",
        message: "Bu işlem için yetkiniz bulunmamaktadır.",
      },
    });

    const assistantLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: {
        username: "synthetic.student.assistant",
        password: SEED_PASSWORD,
      },
    });
    expect(assistantLogin.statusCode).toBe(200);
    const assistantToken = (
      assistantLogin.json() as { accessToken: string }
    ).accessToken;

    const assistantPing = await app.inject({
      method: "GET",
      url: "/api/v1/admin/ping",
      headers: {
        authorization: `Bearer ${assistantToken}`,
      },
    });
    expect(assistantPing.statusCode).toBe(403);
  });

  it("does not force Secure cookie from spoofed x-forwarded-proto when trustProxy is false", async () => {
    const prodConfig = loadConfig({
      NODE_ENV: "production",
      DATABASE_URL: config.databaseUrl,
      JWT_ACCESS_SECRET: TEST_ACCESS_SECRET,
      JWT_REFRESH_SECRET: TEST_REFRESH_SECRET,
      CORS_ORIGINS: "http://localhost:5173",
      API_PORT: "3000",
      TRUST_PROXY: "false",
      AUTH_RATE_LIMIT_MAX: "100",
      AUTH_RATE_LIMIT_WINDOW_MS: "60000",
    });

    const prodApp = await buildApp({
      config: prodConfig,
      db,
      pool,
      logger: false,
    });

    try {
      const loginRes = await prodApp.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: {
          "x-forwarded-proto": "https",
        },
        payload: {
          username: "synthetic.librarian",
          password: SEED_PASSWORD,
        },
      });

      expect(loginRes.statusCode).toBe(200);
      const { rawHeader } = extractRefreshCookieValue(
        loginRes.headers["set-cookie"],
      );
      expect(rawHeader).not.toContain("Secure");
    } finally {
      await prodApp.close();
    }
  });
});
