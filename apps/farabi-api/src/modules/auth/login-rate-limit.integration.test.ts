import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { buildApp } from "../../app";
import { loadConfig, type ApiConfig } from "../../config";
import {
  auditLogs,
  createDbClient,
  memberships,
  refreshTokens,
  schools,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { hashPassword } from "./crypto";
import { LOGIN_THROTTLE_FREE_FAILURES } from "./login-throttle";

const PASSWORD = "FarabiThrottle2026!";
const WRONG_PASSWORD = "YanlisParola2026!";
const NGINX_IP = "172.20.0.5";

describe("Login rate limiting behind the LAN reverse proxy (PostgreSQL 16)", () => {
  let db: FarabiDatabase;
  let pool: pg.Pool;
  let schoolId: string;
  const userIds: string[] = [];
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  const victim = `rl.victim.${suffix}`;
  const bystander = `rl.bystander.${suffix}`;

  function buildConfig(overrides: Record<string, string>): ApiConfig {
    return loadConfig({
      NODE_ENV: "test",
      DATABASE_URL: process.env.DATABASE_URL,
      JWT_ACCESS_SECRET: "test-jwt-access-secret-minimum-32-characters!!",
      JWT_REFRESH_SECRET: "test-jwt-refresh-secret-minimum-32-characters!!",
      CORS_ORIGINS: "http://localhost:5173",
      API_PORT: "3000",
      TRUST_PROXY: "true",
      AUTH_RATE_LIMIT_WINDOW_MS: "60000",
      ...overrides,
    });
  }

  async function withApp(
    overrides: Record<string, string>,
    run: (app: FastifyInstance) => Promise<void>,
  ): Promise<void> {
    const app = await buildApp({
      config: buildConfig(overrides),
      db,
      pool,
      logger: false,
    });
    try {
      await run(app);
    } finally {
      await app.close();
    }
  }

  function login(
    app: FastifyInstance,
    params: { username: string; password: string; forwardedFor: string },
  ) {
    return app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: NGINX_IP,
      headers: { "x-forwarded-for": params.forwardedFor },
      payload: { username: params.username, password: params.password },
    });
  }

  beforeAll(async () => {
    const client = createDbClient(process.env.DATABASE_URL);
    db = client.db;
    pool = client.pool;

    const [school] = await db
      .insert(schools)
      .values({
        code: `RL-${suffix}`,
        name: `Sentetik Giriş Sınırı Okulu ${suffix}`,
        city: "Düzce",
        district: "Merkez",
      })
      .returning({ id: schools.id });
    schoolId = school!.id;

    const passwordHash = await hashPassword(PASSWORD);
    for (const username of [victim, bystander]) {
      const [user] = await db
        .insert(users)
        .values({ username, passwordHash, fullName: "Sentetik Kullanıcı" })
        .returning({ id: users.id });
      userIds.push(user!.id);
      await db
        .insert(memberships)
        .values({ schoolId, userId: user!.id, role: "librarian" });
    }
  });

  afterAll(async () => {
    try {
      await db.delete(auditLogs).where(eq(auditLogs.schoolId, schoolId));
      await db.delete(refreshTokens).where(eq(refreshTokens.schoolId, schoolId));
      await db.delete(memberships).where(eq(memberships.schoolId, schoolId));
      await db.delete(users).where(inArray(users.id, userIds));
      await db.delete(schools).where(eq(schools.id, schoolId));
    } finally {
      await pool.end();
    }
  });

  it("returns 429 when one client rotates spoofed X-Forwarded-For values", async () => {
    await withApp({ AUTH_RATE_LIMIT_MAX: "3" }, async (app) => {
      const statuses: number[] = [];
      for (let i = 0; i < 6; i += 1) {
        const res = await login(app, {
          // A new username each time keeps the per-username limit out of play.
          username: `rl.unknown.${i}.${suffix}`,
          password: WRONG_PASSWORD,
          // The last entry is what the proxy saw; everything before it is client input.
          forwardedFor: `203.0.113.${i}, 192.168.1.50`,
        });
        statuses.push(res.statusCode);
      }
      expect(statuses).toEqual([401, 401, 401, 429, 429, 429]);
    });
  });

  it("still gives each real client behind the proxy its own per-IP allowance", async () => {
    await withApp({ AUTH_RATE_LIMIT_MAX: "1" }, async (app) => {
      for (const client of ["192.168.1.50", "192.168.1.51"]) {
        const res = await login(app, {
          username: bystander,
          password: PASSWORD,
          forwardedFor: client,
        });
        expect(res.statusCode).toBe(200);
      }
    });
  });

  it("blocks repeated failures on one username coming from different IPs", async () => {
    await withApp({ AUTH_RATE_LIMIT_MAX: "100" }, async (app) => {
      for (let i = 0; i < LOGIN_THROTTLE_FREE_FAILURES; i += 1) {
        const res = await login(app, {
          username: victim,
          password: WRONG_PASSWORD,
          forwardedFor: `192.168.1.${10 + i}`,
        });
        expect(res.statusCode).toBe(401);
      }

      // Even the correct password must wait, otherwise a guess would still be confirmed.
      const blocked = await login(app, {
        username: victim,
        password: PASSWORD,
        forwardedFor: "192.168.1.200",
      });
      expect(blocked.statusCode).toBe(429);
      expect(blocked.json()).toMatchObject({ error: { code: "RATE_LIMITED" } });
      expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);

      const other = await login(app, {
        username: bystander,
        password: PASSWORD,
        forwardedFor: "192.168.1.200",
      });
      expect(other.statusCode).toBe(200);
    });
  });

  it("throttles unknown usernames the same way, so 429 does not reveal which accounts exist", async () => {
    await withApp({ AUTH_RATE_LIMIT_MAX: "100" }, async (app) => {
      const statuses: number[] = [];
      for (let i = 0; i <= LOGIN_THROTTLE_FREE_FAILURES; i += 1) {
        const res = await login(app, {
          username: `rl.missing.${suffix}`,
          password: WRONG_PASSWORD,
          forwardedFor: `192.168.1.${10 + i}`,
        });
        statuses.push(res.statusCode);
      }
      expect(statuses.at(-2)).toBe(401);
      expect(statuses.at(-1)).toBe(429);
    });
  });

  it("does not let a parallel burst slip past the per-username limit", async () => {
    await withApp({ AUTH_RATE_LIMIT_MAX: "100" }, async (app) => {
      const responses = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          login(app, {
            username: victim,
            password: WRONG_PASSWORD,
            forwardedFor: `192.168.2.${i}`,
          }),
        ),
      );
      const verified = responses.filter((r) => r.statusCode === 401);
      expect(verified).toHaveLength(LOGIN_THROTTLE_FREE_FAILURES);
    });
  });

  it("does not penalise repeated successful logins", async () => {
    await withApp({ AUTH_RATE_LIMIT_MAX: "100" }, async (app) => {
      for (let i = 0; i < LOGIN_THROTTLE_FREE_FAILURES * 2; i += 1) {
        const res = await login(app, {
          username: bystander,
          password: PASSWORD,
          forwardedFor: "192.168.1.60",
        });
        expect(res.statusCode).toBe(200);
      }
    });
  });
});
