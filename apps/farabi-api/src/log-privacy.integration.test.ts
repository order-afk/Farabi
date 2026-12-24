import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { buildApp } from "./app";
import { loadConfig } from "./config";
import {
  auditLogs,
  createDbClient,
  libraryCards,
  memberships,
  refreshTokens,
  schools,
  students,
  users,
  type FarabiDatabase,
} from "./db/index";
import { hashPassword } from "./modules/auth/crypto";

const PASSWORD = "FarabiLogTest2026!";

describe("Log privacy (PostgreSQL 16)", () => {
  let app: FastifyInstance;
  let db: FarabiDatabase;
  let pool: pg.Pool;
  let schoolId: string;
  let userId: string;
  let teacherId: string | undefined;
  let token: string;
  let logLines: string[] = [];

  const suffix = randomBytes(4).toString("hex");
  const cardToken = `frb_card_${randomBytes(24).toString("base64url")}`;
  // Letters only, so the values survive URL encoding and are easy to search for.
  const student = {
    schoolNumber: `LOGNO${suffix}`,
    firstName: "Gizliad",
    lastName: "Saklisoyad",
  };
  const conflicting = {
    schoolNumber: `CAKISMA${suffix}`,
    firstName: "Cakisanad",
    lastName: "Cakisansoyad",
  };
  const username = `log.lib.${suffix}`;

  function logText(): string {
    return logLines.join("");
  }

  function expectNoPersonalData(): void {
    const text = logText();
    for (const secret of [
      "frb_card_",
      cardToken.slice("frb_card_".length),
      ...Object.values(student),
      ...Object.values(conflicting),
    ]) {
      expect(text).not.toContain(secret);
    }
  }

  function authorized() {
    return { authorization: `Bearer ${token}` };
  }

  function commitImport() {
    return app.inject({
      method: "POST",
      url: "/api/v1/students/import/commit",
      headers: authorized(),
      payload: {
        issueCardsForNew: true,
        rows: [{ ...conflicting, gradeSection: "9/A" }],
      },
    });
  }

  async function waitUntilBlockedOnLock(): Promise<void> {
    for (let i = 0; i < 100; i += 1) {
      const { rows } = await pool.query<{ waiting: number }>(
        `SELECT count(*)::int AS waiting FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'
           AND query ILIKE 'insert into "students"%'`,
      );
      if ((rows[0]?.waiting ?? 0) > 0) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error("The import never waited on the conflicting row");
  }

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: "production",
      DATABASE_URL: process.env.DATABASE_URL,
      JWT_ACCESS_SECRET: "test-jwt-access-secret-minimum-32-characters!!",
      JWT_REFRESH_SECRET: "test-jwt-refresh-secret-minimum-32-characters!!",
      CORS_ORIGINS: "http://localhost:5173",
      API_PORT: "3000",
      BOOK_METADATA_ONLINE: "false",
    });
    const client = createDbClient(config.databaseUrl);
    db = client.db;
    pool = client.pool;
    app = await buildApp({
      config,
      db,
      pool,
      logStream: { write: (line) => logLines.push(line) },
    });
    // A real driver error on a statement whose parameters hold a student's name.
    app.get("/api/v1/test/db-error", async () => {
      await db.insert(students).values({
        ...student,
        schoolId: "00000000-0000-4000-8000-000000000000",
        grade: "9",
        section: "A",
      });
    });
    app.get("/api/v1/test/message-error", async () => {
      throw new TypeError(`Cannot encode ${student.firstName}`);
    });

    const [school] = await db
      .insert(schools)
      .values({
        code: `LOG-${suffix}`,
        name: "Sentetik Günlük Okulu",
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
        fullName: "Sentetik Kütüphaneci",
      })
      .returning({ id: users.id });
    userId = user!.id;
    await db.insert(memberships).values({ schoolId, userId, role: "librarian" });
    const [insertedStudent] = await db
      .insert(students)
      .values({ ...student, schoolId, grade: "9", section: "A" })
      .returning({ id: students.id });
    await db
      .insert(libraryCards)
      .values({ schoolId, studentId: insertedStudent!.id, cardToken });

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username, password: PASSWORD },
    });
    expect(login.statusCode).toBe(200);
    token = login.json<{ accessToken: string }>().accessToken;
  });

  beforeEach(() => {
    logLines = [];
  });

  afterAll(async () => {
    try {
      await app.close();
      await db.delete(auditLogs).where(eq(auditLogs.schoolId, schoolId));
      await db.delete(libraryCards).where(eq(libraryCards.schoolId, schoolId));
      await db.delete(students).where(eq(students.schoolId, schoolId));
      await db.delete(refreshTokens).where(eq(refreshTokens.schoolId, schoolId));
      await db.delete(memberships).where(eq(memberships.schoolId, schoolId));
      for (const id of [userId, teacherId]) {
        if (id) await db.delete(users).where(eq(users.id, id));
      }
      await db.delete(schools).where(eq(schools.id, schoolId));
    } finally {
      await pool.end();
    }
  });

  it("logs nothing personal during a card scan, a student search and an import conflict", async () => {
    const scan = await app.inject({
      method: "POST",
      url: "/api/v1/barcode/lookup",
      headers: authorized(),
      payload: { code: cardToken },
    });
    expect(scan.statusCode).toBe(200);
    expect(scan.json()).toMatchObject({
      kind: "STUDENT_CARD",
      student: { schoolNumber: student.schoolNumber },
    });

    for (const q of [student.firstName, student.lastName, student.schoolNumber]) {
      const search = await app.inject({
        method: "GET",
        url: `/api/v1/students?q=${q}`,
        headers: authorized(),
      });
      expect(search.statusCode).toBe(200);
      expect(search.json<{ items: unknown[] }>().items).toHaveLength(1);

      const loanSearch = await app.inject({
        method: "GET",
        url: `/api/v1/circulation/loans?q=${q}`,
        headers: authorized(),
      });
      expect(loanSearch.statusCode).toBe(200);

      const teacherSearch = await app.inject({
        method: "GET",
        url: `/api/v1/circulation/teachers?q=${q}`,
        headers: authorized(),
      });
      expect(teacherSearch.statusCode).toBe(200);
    }

    // Another import holds the same school number uncommitted, then commits first.
    const rival = await pool.connect();
    try {
      await rival.query("BEGIN");
      await rival.query(
        `INSERT INTO students (school_id, school_number, first_name, last_name, grade, section)
         VALUES ($1, $2, $3, $4, '9', 'A')`,
        [
          schoolId,
          conflicting.schoolNumber,
          conflicting.firstName,
          conflicting.lastName,
        ],
      );
      const pendingImport = commitImport();
      await waitUntilBlockedOnLock();
      await rival.query("COMMIT");

      const conflict = await pendingImport;
      expect(conflict.statusCode).toBe(409);
      expect(conflict.json()).toMatchObject({
        error: { code: "STUDENT_IMPORT_CONFLICT" },
      });
      expect(conflict.body).not.toContain(conflicting.schoolNumber);
    } finally {
      rival.release();
    }

    // Retrying after the conflict sees the other import's row and succeeds.
    const retry = await commitImport();
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toMatchObject({ createdCount: 0, unchangedCount: 1 });

    expect(logText()).toContain('"url":"/api/v1/barcode/lookup"');
    expect(logText()).toContain('"url":"/api/v1/students"');
    expect(logText()).toContain('"url":"/api/v1/circulation/teachers"');
    expect(logText()).toContain('"url":"/api/v1/students/import/commit"');
    expectNoPersonalData();
  });

  it("keeps the note of a lost loan out of the logs, whether it is accepted or not", async () => {
    for (const notes of [student.lastName, `${student.lastName} 12345678901`]) {
      const res = await app.inject({
        method: "POST",
        url: `/api/v1/circulation/loans/${randomUUID()}/lost`,
        headers: authorized(),
        payload: { notes },
      });
      expect([400, 404]).toContain(res.statusCode);
    }
    expect(logText()).toContain("/lost");
    expect(logText()).not.toContain("12345678901");
    expectNoPersonalData();
  });

  it("logs neither the name, the username nor a temporary password of a teacher", async () => {
    const payload = {
      fullName: `${student.firstName} ${student.lastName}`,
      username: `gizli.ogretmen.${suffix}`,
    };
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/teachers",
      headers: authorized(),
      payload,
    });
    expect(created.statusCode).toBe(201);
    const { teacher, temporaryPassword } = created.json<{
      teacher: { userId: string };
      temporaryPassword: string;
    }>();
    teacherId = teacher.userId;
    const reset = await app.inject({
      method: "POST",
      url: `/api/v1/teachers/${teacherId}/reset-password`,
      headers: authorized(),
    });
    expect(reset.statusCode).toBe(200);
    const secrets = [
      payload.username,
      temporaryPassword,
      reset.json<{ temporaryPassword: string }>().temporaryPassword,
    ];
    for (const [method, url, body, status] of [
      ["POST", "/api/v1/teachers", payload, 409],
      ["POST", "/api/v1/teachers", { ...payload, username: "12345678901" }, 400],
      ["GET", `/api/v1/teachers?q=${payload.username}`, undefined, 200],
      ["PATCH", `/api/v1/teachers/${teacherId}`, { isActive: false }, 200],
      ["POST", `/api/v1/teachers/${teacherId}/reset-password`, undefined, 409],
    ] as const) {
      const res = await app.inject({ method, url, headers: authorized(), payload: body });
      expect(res.statusCode).toBe(status);
    }

    expect(logText()).toContain('"url":"/api/v1/teachers"');
    for (const secret of [...secrets, "12345678901"]) {
      expect(logText()).not.toContain(secret);
    }
    expectNoPersonalData();

    const audit = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityId, teacherId));
    expect(audit).toHaveLength(3);
    const feed = await app.inject({
      method: "GET",
      url: "/api/v1/ops/audit-logs?limit=20",
      headers: authorized(),
    });
    expect(feed.body).toContain("Öğretmen Parola Sıfırlama");
    for (const secret of [student.firstName, ...secrets]) {
      expect(JSON.stringify(audit)).not.toContain(secret);
      expect(feed.body).not.toContain(secret);
    }
  });

  it("does not log which book a student looks up or keeps at home", async () => {
    const isbn = "9780306406157";
    const lookup = await app.inject({
      method: "POST",
      url: "/api/v1/reading/isbn-lookup",
      headers: authorized(),
      payload: { isbn },
    });
    expect(lookup.statusCode).toBe(200);
    for (const customIsbn of [isbn, "9780306406150"]) {
      await app.inject({
        method: "POST",
        url: "/api/v1/reading/entries",
        headers: authorized(),
        payload: { customTitle: "Gizlikitap", customIsbn },
      });
    }
    expect(logText()).toContain('"url":"/api/v1/reading/isbn-lookup"');
    for (const secret of [isbn, "9780306406150", "Gizlikitap"]) {
      expect(logText()).not.toContain(secret);
    }
  });

  it("no longer accepts card tokens in the lookup URL", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/barcode/lookup?code=${cardToken}`,
      headers: authorized(),
    });
    expect(res.statusCode).toBe(404);
    expectNoPersonalData();
  });

  it("masks a card token that ends up in a URL path", async () => {
    await app.inject({ method: "GET", url: `/api/v1/kart/${cardToken}` });
    expect(logText()).toContain('"url":"/api/v1/kart/[REDACTED]"');
    expectNoPersonalData();
  });

  it("logs an unexpected database error by its code, without the query or its values", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/test/db-error" });
    expect(res.statusCode).toBe(500);

    const entry = logLines
      .map((line) => JSON.parse(line) as { msg: string; err?: unknown })
      .find((line) => line.msg === "Unhandled API error");
    expect(entry?.err).toMatchObject({ code: "23503" });
    expect(JSON.stringify(entry)).not.toMatch(/insert into|params|Key \(/i);
    expectNoPersonalData();
  });

  it("logs where a non-database error happened, without its message", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/test/message-error",
    });
    expect(res.statusCode).toBe(500);
    expect(logText()).toContain("TypeError");
    expect(logText()).toContain("log-privacy.integration.test.ts");
    expectNoPersonalData();
  });
});
