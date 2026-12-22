import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../app";
import { loadConfig } from "../../config";
import {
  auditLogs,
  createDbClient,
  memberships,
  refreshTokens,
  schools,
  students,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { hashPassword } from "./crypto";
import { REFRESH_COOKIE_NAME } from "./routes";

const PASSWORD = "FarabiGecici2026!";
const CHOSEN_PASSWORD = "SentetikSecilen2026!";

/** All that works before the password is changed; refresh and logout need no access token. */
const OPEN_WITH_TEMPORARY_PASSWORD = [
  "GET /api/v1/auth/me",
  "POST /api/v1/auth/change-password",
  "GET /health",
  "POST /api/v1/auth/login",
  "POST /api/v1/auth/logout",
  "POST /api/v1/auth/refresh",
  "GET /api/v1/kiosk/:schoolCode/overview",
  "GET /api/v1/kiosk/:schoolCode/search",
  "GET /api/v1/kiosk/:schoolCode/materials/:materialId/cover",
];

describe("Temporary passwords must be changed (PostgreSQL 16)", () => {
  let app: FastifyInstance;
  let db: FarabiDatabase;
  let pool: pg.Pool;
  let schoolId = "";
  let librarianToken = "";
  const registeredRoutes: string[] = [];
  const suffix = randomUUID().slice(0, 8);

  async function createUser(
    role: "librarian" | "student" | "student_assistant",
    mustChangePassword = false,
  ) {
    const username = `gecici.${role}.${randomUUID().slice(0, 8)}`;
    const [user] = await db
      .insert(users)
      .values({
        username,
        passwordHash: await hashPassword(PASSWORD),
        fullName: "Sentetik Geçici",
        mustChangePassword,
      })
      .returning({ id: users.id });
    await db.insert(memberships).values({ schoolId, userId: user!.id, role });
    return { id: user!.id, username };
  }

  async function createStudent(userId: string | null) {
    const [student] = await db
      .insert(students)
      .values({
        schoolId,
        userId,
        schoolNumber: `GEC-${randomUUID().slice(0, 8)}`,
        firstName: "Sentetik",
        lastName: "Öğrenci",
        grade: "10",
        section: "A",
      })
      .returning({ id: students.id });
    return student!.id;
  }

  async function login(username: string, password = PASSWORD) {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username, password },
    });
    const body = res.json<{
      accessToken: string;
      user?: { mustChangePassword: boolean };
    }>();
    return {
      status: res.statusCode,
      token: body.accessToken,
      mustChange: body.user?.mustChangePassword,
      cookie:
        res.cookies.find((c) => c.name === REFRESH_COOKIE_NAME)?.value ?? "",
    };
  }

  async function call(token: string, route: string, payload?: object) {
    const [method, url] = route.split(" ") as ["GET" | "POST", string];
    const res = await app.inject({
      method,
      url,
      headers: { authorization: `Bearer ${token}` },
      ...(payload ? { payload } : {}),
    });
    const body = res.body
      ? res.json<{
          accessToken?: string;
          error?: { code: string };
          user?: { mustChangePassword: boolean };
        }>()
      : {};
    return { status: res.statusCode, code: body.error?.code, body };
  }

  async function resetPassword(studentId: string) {
    const res = await app.inject({
      method: "POST",
      url: `/api/v1/students/${studentId}/reset-password`,
      headers: { authorization: `Bearer ${librarianToken}` },
    });
    expect(res.statusCode).toBe(200);
    return res.json<{ username: string; temporaryPassword: string }>();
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
      JWT_REFRESH_SECRET: "test-jwt-refresh-secret-minimum-32-characters!!",
      CORS_ORIGINS: "http://localhost:5173",
      API_PORT: "3000",
      AUTH_RATE_LIMIT_MAX: "500",
      AUTH_RATE_LIMIT_WINDOW_MS: "60000",
    });
    ({ db, pool } = createDbClient(config.databaseUrl));
    app = await buildApp({
      config,
      db,
      pool,
      logger: false,
      onRoute: ({ method, url }) => {
        for (const verb of [method].flat()) {
          if (verb !== "HEAD" && verb !== "OPTIONS") {
            registeredRoutes.push(`${verb} ${url}`);
          }
        }
      },
    });
    const [school] = await db
      .insert(schools)
      .values({
        code: `GEC-${suffix}`.toUpperCase(),
        name: "Sentetik Geçici Parola Okulu",
        city: "Düzce",
        district: "Merkez",
      })
      .returning({ id: schools.id });
    schoolId = school!.id;
    const librarian = await createUser("librarian");
    librarianToken = (await login(librarian.username)).token;
  });

  afterAll(async () => {
    const members = await db
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(eq(memberships.schoolId, schoolId));
    await db.delete(auditLogs).where(eq(auditLogs.schoolId, schoolId));
    await db.delete(students).where(eq(students.schoolId, schoolId));
    await db.delete(refreshTokens).where(eq(refreshTokens.schoolId, schoolId));
    await db.delete(memberships).where(eq(memberships.schoolId, schoolId));
    await db.delete(schools).where(eq(schools.id, schoolId));
    await db.delete(users).where(
      inArray(
        users.id,
        members.map((m) => m.userId),
      ),
    );
    await app.close();
    await pool.end();
  });

  it("marks a new account and a staff reset, but no other login", async () => {
    expect((await login((await createUser("student")).username)).mustChange).toBe(
      false,
    );

    const created = await resetPassword(await createStudent(null));
    const firstLogin = await login(created.username, created.temporaryPassword);
    expect(firstLogin).toMatchObject({ status: 200, mustChange: true });

    const existing = await createUser("student");
    const reset = await resetPassword(await createStudent(existing.id));
    expect(await login(reset.username, reset.temporaryPassword)).toMatchObject({
      status: 200,
      mustChange: true,
    });
  });

  it.each(["student", "student_assistant", "librarian"] as const)(
    "refuses a %s on every route except the account ones",
    async (role) => {
      const user = await createUser(role, true);
      const { token } = await login(user.username);
      const open = new Set(OPEN_WITH_TEMPORARY_PASSWORD);
      expect(registeredRoutes).toEqual(
        expect.arrayContaining(OPEN_WITH_TEMPORARY_PASSWORD),
      );
      expect(registeredRoutes.length).toBeGreaterThan(open.size + 30);

      const notRefused: string[] = [];
      for (const route of registeredRoutes) {
        if (open.has(route)) continue;
        const res = await call(
          token,
          route.replace(/:\w+/g, randomUUID()),
          route.startsWith("GET ") ? undefined : {},
        );
        if (res.status !== 403 || res.code !== "PASSWORD_CHANGE_REQUIRED") {
          notRefused.push(`${route} -> ${res.status} ${res.code}`);
        }
      }
      expect(notRefused).toEqual([]);

      const me = await call(token, "GET /api/v1/auth/me");
      expect(me.status).toBe(200);
      expect(me.body.user?.mustChangePassword).toBe(true);
    },
  );

  it("keeps the lock through a refresh and still allows logging out", async () => {
    const user = await createUser("student", true);
    const { cookie } = await login(user.username);
    const refreshed = await app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      cookies: { [REFRESH_COOKIE_NAME]: cookie },
    });
    expect(refreshed.statusCode).toBe(200);
    const body = refreshed.json<{
      accessToken: string;
      user: { mustChangePassword: boolean };
    }>();
    expect(body.user.mustChangePassword).toBe(true);
    expect((await call(body.accessToken, "GET /api/v1/units")).code).toBe(
      "PASSWORD_CHANGE_REQUIRED",
    );
    const logout = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      cookies: {
        [REFRESH_COOKIE_NAME]:
          refreshed.cookies.find((c) => c.name === REFRESH_COOKIE_NAME)!.value,
      },
    });
    expect(logout.statusCode).toBe(204);
  });

  it("opens the account once a different password is chosen", async () => {
    const { username, temporaryPassword } = await resetPassword(
      await createStudent(null),
    );
    const { token } = await login(username, temporaryPassword);
    expect((await call(token, "GET /api/v1/reading/social/status")).code).toBe(
      "PASSWORD_CHANGE_REQUIRED",
    );

    const same = await call(token, "POST /api/v1/auth/change-password", {
      currentPassword: temporaryPassword,
      newPassword: temporaryPassword,
    });
    expect(same.status).toBe(400);
    expect((await login(username, temporaryPassword)).mustChange).toBe(true);

    const changed = await call(token, "POST /api/v1/auth/change-password", {
      currentPassword: temporaryPassword,
      newPassword: CHOSEN_PASSWORD,
    });
    expect(changed.status).toBe(200);
    expect(changed.body.user?.mustChangePassword).toBe(false);
    const status = await call(changed.body.accessToken!, "GET /api/v1/reading/social/status");
    expect(status.status).toBe(200);

    expect((await login(username, temporaryPassword)).status).toBe(401);
    expect(await login(username, CHOSEN_PASSWORD)).toMatchObject({
      status: 200,
      mustChange: false,
    });
  });

  it("gives a duty student exactly the desk routes back after the change", async () => {
    const user = await createUser("student_assistant", true);
    const { token } = await login(user.username);
    const changed = await call(token, "POST /api/v1/auth/change-password", {
      currentPassword: PASSWORD,
      newPassword: CHOSEN_PASSWORD,
    });
    expect(changed.status).toBe(200);
    const next = changed.body.accessToken!;
    // Validation, not permission, is what stops an empty scan.
    expect((await call(next, "POST /api/v1/barcode/lookup", {})).status).toBe(400);
    expect((await call(next, "GET /api/v1/units")).code).toBe("FORBIDDEN");
  });

  it("locks a session that was already open when staff reset the password", async () => {
    const user = await createUser("student");
    const studentId = await createStudent(user.id);
    const { token } = await login(user.username);
    expect((await call(token, "GET /api/v1/reading/social/status")).status).toBe(
      200,
    );
    await resetPassword(studentId);
    expect((await call(token, "GET /api/v1/reading/social/status")).code).toBe(
      "PASSWORD_CHANGE_REQUIRED",
    );
  });

  it("does not let a password change overwrite a reset that happened meanwhile", async () => {
    const user = await createUser("student");
    const { token } = await login(user.username);
    const resetHash = await hashPassword("SentetikSifirlama2026!");

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "UPDATE users SET password_hash = $1, must_change_password = true WHERE id = $2",
        [resetHash, user.id],
      );
      // Reads the old password, then has to wait for the reset above.
      const change = call(token, "POST /api/v1/auth/change-password", {
        currentPassword: PASSWORD,
        newPassword: CHOSEN_PASSWORD,
      });
      await expect
        .poll(
          async () =>
            (
              await pool.query(
                "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE 'update \"users\"%'",
              )
            ).rowCount,
          { timeout: 5_000 },
        )
        .toBe(1);
      await client.query("COMMIT");
      expect((await change).code).toBe("INVALID_CURRENT_PASSWORD");
    } finally {
      client.release();
    }

    const [row] = await db
      .select({ hash: users.passwordHash, flag: users.mustChangePassword })
      .from(users)
      .where(eq(users.id, user.id));
    expect(row).toEqual({ hash: resetHash, flag: true });
  });
});
