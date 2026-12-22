import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import type {
  LoanDetailDto,
  PaginatedLoansResponse,
  UserRole,
} from "@farabi/shared";
import { buildApp } from "../../app";
import { loadConfig } from "../../config";
import {
  auditLogs,
  catalogRecords,
  copies,
  createDbClient,
  libraryUnits,
  loans,
  memberships,
  readingEntries,
  refreshTokens,
  reservations,
  schoolMaterials,
  schools,
  students,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { hashPassword } from "../auth/crypto";

const PASSWORD = "FarabiKayip2026!";

describe("Closing a loan as lost (PostgreSQL 16)", () => {
  let app: FastifyInstance;
  let db: FarabiDatabase;
  let pool: pg.Pool;
  let passwordHash: string;
  let schoolId: string;
  let otherSchoolId: string;
  let unitId: string;
  let librarian: { id: string; token: string };

  const suffix = randomBytes(4).toString("hex");
  const catalogIds: string[] = [];
  const userIds: string[] = [];
  let sequence = 0;

  function nextLabel(): string {
    sequence += 1;
    return `${suffix}-${sequence}`.toUpperCase();
  }

  function request(
    token: string | null,
    method: "GET" | "POST" | "PATCH",
    url: string,
    payload?: Record<string, unknown>,
  ) {
    return app.inject({
      method,
      url,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      payload,
    });
  }

  function closeAsLost(
    loanId: string,
    payload: Record<string, unknown> = {},
    token: string | null = librarian.token,
  ) {
    return request(
      token,
      "POST",
      `/api/v1/circulation/loans/${loanId}/lost`,
      payload,
    );
  }

  async function createUser(
    role: UserRole,
    options: { inSchoolId?: string; mustChangePassword?: boolean } = {},
  ) {
    const username = `lost.${nextLabel().toLowerCase()}`;
    const [user] = await db
      .insert(users)
      .values({
        username,
        passwordHash,
        fullName: "Sentetik Kullanıcı",
        mustChangePassword: options.mustChangePassword ?? false,
      })
      .returning({ id: users.id });
    userIds.push(user!.id);
    await db.insert(memberships).values({
      schoolId: options.inSchoolId ?? schoolId,
      userId: user!.id,
      role,
    });
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username, password: PASSWORD },
    });
    expect(login.statusCode).toBe(200);
    return {
      id: user!.id,
      token: login.json<{ accessToken: string }>().accessToken,
    };
  }

  async function createStudent(
    options: { userId?: string; section?: string } = {},
  ) {
    const [student] = await db
      .insert(students)
      .values({
        schoolId,
        schoolNumber: `K-${nextLabel()}`,
        firstName: "Sentetik",
        lastName: "Öğrenci",
        grade: "9",
        section: options.section ?? "A",
        userId: options.userId ?? null,
      })
      .returning({ id: students.id });
    return student!.id;
  }

  /** A title with one copy, lent to the student through the API. */
  async function lendCopy(studentId: string) {
    const [catalog] = await db
      .insert(catalogRecords)
      .values({ title: `Sentetik Kayıp ${nextLabel()}`, author: "Sentetik Yazar" })
      .returning({ id: catalogRecords.id });
    catalogIds.push(catalog!.id);
    const [material] = await db
      .insert(schoolMaterials)
      .values({ schoolId, catalogRecordId: catalog!.id })
      .returning({ id: schoolMaterials.id });
    const [copy] = await db
      .insert(copies)
      .values({
        schoolId,
        schoolMaterialId: material!.id,
        unitId,
        assetNumber: `K-${nextLabel()}`,
      })
      .returning({ id: copies.id, assetNumber: copies.assetNumber });
    const lent = await request(
      librarian.token,
      "POST",
      "/api/v1/circulation/checkout",
      { copyId: copy!.id, studentId },
    );
    expect(lent.statusCode).toBe(201);
    return {
      loanId: lent.json<{ loan: LoanDetailDto }>().loan.id,
      copyId: copy!.id,
      assetNumber: copy!.assetNumber,
      materialId: material!.id,
    };
  }

  async function queueUp(materialId: string, studentId: string) {
    const [row] = await db
      .insert(reservations)
      .values({
        schoolId,
        schoolMaterialId: materialId,
        studentId,
        queuePosition: 1,
      })
      .returning({ id: reservations.id });
    return row!.id;
  }

  async function stateOf(loan: { loanId: string; copyId: string }) {
    const [row] = await db
      .select({
        returnedAt: loans.returnedAt,
        lostAt: loans.lostAt,
        returnedTo: loans.returnedTo,
        copyStatus: copies.loanStatus,
      })
      .from(loans)
      .innerJoin(copies, eq(copies.id, loans.copyId))
      .where(eq(loans.id, loan.loanId));
    return row!;
  }

  function lostAudits(loanId: string) {
    return db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.schoolId, schoolId),
          eq(auditLogs.entityId, loanId),
          eq(auditLogs.action, "LOAN_LOST"),
        ),
      );
  }

  async function expectStillOpen(loan: { loanId: string; copyId: string }) {
    expect(await stateOf(loan)).toEqual({
      returnedAt: null,
      lostAt: null,
      returnedTo: null,
      copyStatus: "loaned",
    });
    expect(await lostAudits(loan.loanId)).toEqual([]);
  }

  async function listed(status: string, assetNumber: string) {
    const res = await request(
      librarian.token,
      "GET",
      `/api/v1/circulation/loans?status=${status}&q=${assetNumber}`,
    );
    expect(res.statusCode).toBe(200);
    return res.json<PaginatedLoansResponse>().items;
  }

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: "test",
      DATABASE_URL: process.env.DATABASE_URL,
      JWT_ACCESS_SECRET: "test-jwt-access-secret-minimum-32-characters!!",
      JWT_REFRESH_SECRET: "test-jwt-refresh-secret-minimum-32-characters!!",
      CORS_ORIGINS: "http://localhost:5173",
      API_PORT: "3000",
      AUTH_RATE_LIMIT_MAX: "500",
    });
    const client = createDbClient(config.databaseUrl);
    db = client.db;
    pool = client.pool;
    app = await buildApp({ config, db, pool, logger: false });
    passwordHash = await hashPassword(PASSWORD);

    const inserted = await db
      .insert(schools)
      .values(
        ["A", "B"].map((label) => ({
          code: `LOST-${label}-${suffix}`,
          name: `Sentetik Kayıp Okulu ${label}`,
          city: "Düzce",
          district: "Merkez",
        })),
      )
      .returning({ id: schools.id });
    schoolId = inserted[0]!.id;
    otherSchoolId = inserted[1]!.id;
    const [unit] = await db
      .insert(libraryUnits)
      .values({ schoolId, name: "Ana Kütüphane" })
      .returning({ id: libraryUnits.id });
    unitId = unit!.id;
    librarian = await createUser("librarian");
  });

  afterAll(async () => {
    const schoolIds = [schoolId, otherSchoolId];
    try {
      await app.close();
      for (const table of [
        auditLogs,
        readingEntries,
        reservations,
        loans,
        copies,
        schoolMaterials,
        libraryUnits,
        students,
        refreshTokens,
        memberships,
      ]) {
        await db.delete(table).where(inArray(table.schoolId, schoolIds));
      }
      await db
        .delete(catalogRecords)
        .where(inArray(catalogRecords.id, catalogIds));
      await db.delete(users).where(inArray(users.id, userIds));
      await db.delete(schools).where(inArray(schools.id, schoolIds));
    } finally {
      await pool.end();
    }
  });

  it("closes the loan, marks the copy lost, records it and leaves the queue waiting", async () => {
    const loan = await lendCopy(await createStudent());
    const reservationId = await queueUp(loan.materialId, await createStudent());

    const res = await closeAsLost(loan.loanId, {
      notes: "  Öğrenci serviste unutmuş.  ",
    });

    expect(res.statusCode).toBe(200);
    const body = res.json<{ loan: LoanDetailDto; copy: unknown }>();
    expect(body.loan).toMatchObject({
      id: loan.loanId,
      status: "lost",
      isOverdue: false,
      overdueDays: 0,
    });
    expect(body.loan.lostAt).toBe(body.loan.returnedAt);
    expect(body.copy).toMatchObject({ id: loan.copyId, loanStatus: "lost" });

    const state = await stateOf(loan);
    expect(state.copyStatus).toBe("lost");
    expect(state.lostAt).toBeInstanceOf(Date);
    expect(state.returnedAt).toEqual(state.lostAt);
    expect(state.returnedTo).toBe(librarian.id);

    const audits = await lostAudits(loan.loanId);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorUserId: librarian.id,
      entityType: "loan",
      metadataJson: {
        copyId: loan.copyId,
        assetNumber: loan.assetNumber,
        notes: "Öğrenci serviste unutmuş.",
      },
    });

    const [reservation] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.id, reservationId));
    expect(reservation).toMatchObject({
      status: "waiting",
      assignedCopyId: null,
      expiresAt: null,
    });
  });

  it("closes an overdue loan and lets the student borrow again", async () => {
    const student = await createStudent();
    const loan = await lendCopy(student);
    await db
      .update(loans)
      .set({
        loanedAt: new Date(Date.now() - 40 * 86_400_000),
        dueAt: new Date(Date.now() - 10 * 86_400_000),
      })
      .where(eq(loans.id, loan.loanId));

    expect((await closeAsLost(loan.loanId)).statusCode).toBe(200);

    // Checkout is refused while the student has an overdue loan.
    await lendCopy(student);
  });

  it("lists the loan under lost and all, not under active, overdue or returned", async () => {
    const loan = await lendCopy(await createStudent());
    expect((await closeAsLost(loan.loanId)).statusCode).toBe(200);

    for (const status of ["active", "overdue", "returned"]) {
      expect(await listed(status, loan.assetNumber), status).toEqual([]);
    }
    for (const status of ["lost", "all"]) {
      const items = await listed(status, loan.assetNumber);
      expect(items.map((item) => [item.id, item.status])).toEqual([
        [loan.loanId, "lost"],
      ]);
    }
  });

  it("refuses to close, return or renew a loan that is already closed", async () => {
    const lost = await lendCopy(await createStudent());
    expect((await closeAsLost(lost.loanId)).statusCode).toBe(200);
    const before = await stateOf(lost);

    const again = await closeAsLost(lost.loanId);
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({
      error: { code: "LOAN_ALREADY_CLOSED" },
    });
    const returned = await request(
      librarian.token,
      "POST",
      "/api/v1/circulation/return",
      { copyId: lost.copyId },
    );
    expect(returned.statusCode).toBe(409);
    const renewed = await request(
      librarian.token,
      "POST",
      `/api/v1/circulation/loans/${lost.loanId}/renew`,
      {},
    );
    expect(renewed.statusCode).toBe(409);
    expect(renewed.json<{ error: { message: string } }>().error.message).toBe(
      "Kapatılmış bir ödünç kaydının süresi uzatılamaz.",
    );
    expect(await stateOf(lost)).toEqual(before);
    expect(await lostAudits(lost.loanId)).toHaveLength(1);

    // A book that came back is not lost, whoever has it now.
    const back = await lendCopy(await createStudent());
    await request(librarian.token, "POST", "/api/v1/circulation/return", {
      copyId: back.copyId,
    });
    expect((await closeAsLost(back.loanId)).statusCode).toBe(409);
    expect(await stateOf(back)).toMatchObject({
      lostAt: null,
      copyStatus: "available",
    });
  });

  it("lets only one of two simultaneous requests close the loan", async () => {
    for (let round = 0; round < 8; round += 1) {
      const loan = await lendCopy(await createStudent());
      const twice = await Promise.all([
        closeAsLost(loan.loanId),
        closeAsLost(loan.loanId),
      ]);
      expect(twice.map((res) => res.statusCode).sort()).toEqual([200, 409]);
      expect(await lostAudits(loan.loanId)).toHaveLength(1);

      const other = await lendCopy(await createStudent());
      const [lost, returned] = await Promise.all([
        closeAsLost(other.loanId),
        request(librarian.token, "POST", "/api/v1/circulation/return", {
          copyId: other.copyId,
        }),
      ]);
      expect([lost.statusCode, returned.statusCode].sort()).toEqual([200, 409]);
      const state = await stateOf(other);
      expect(state.copyStatus).toBe(
        lost.statusCode === 200 ? "lost" : "available",
      );
      expect(state.lostAt !== null).toBe(lost.statusCode === 200);
    }
  });

  it("is refused to everyone but the school's own librarians and administrators", async () => {
    const studentUser = await createUser("student");
    // Not even the borrower may do it.
    const loan = await lendCopy(await createStudent({ userId: studentUser.id }));

    for (const [who, token, status] of [
      ["nobody", null, 401],
      ["the borrower", studentUser.token, 403],
      ["a student assistant", (await createUser("student_assistant")).token, 403],
      ["a teacher", (await createUser("teacher")).token, 403],
      [
        "another school's librarian",
        (await createUser("librarian", { inSchoolId: otherSchoolId })).token,
        404,
      ],
    ] as const) {
      const res = await closeAsLost(loan.loanId, {}, token);
      expect(res.statusCode, who).toBe(status);
    }

    const locked = await closeAsLost(
      loan.loanId,
      {},
      (await createUser("librarian", { mustChangePassword: true })).token,
    );
    expect(locked.statusCode).toBe(403);
    expect(locked.json()).toMatchObject({
      error: { code: "PASSWORD_CHANGE_REQUIRED" },
    });
    await expectStillOpen(loan);

    const admin = await createUser("school_admin");
    expect((await closeAsLost(loan.loanId, {}, admin.token)).statusCode).toBe(200);
  });

  it("answers 404 for an unknown loan and 400 for a malformed id", async () => {
    expect((await closeAsLost(randomUUID())).statusCode).toBe(404);
    expect((await closeAsLost("kayip")).statusCode).toBe(400);
  });

  it("does not store a number that may be a national ID or a phone number", async () => {
    const loan = await lendCopy(await createStudent());
    for (const notes of [
      "Velisi 12345678901 numaralı kişi",
      "Tel: 0 555 555 55 55",
      "x".repeat(501),
    ]) {
      const res = await closeAsLost(loan.loanId, { notes });
      expect(res.statusCode, notes).toBe(400);
    }
    await expectStillOpen(loan);

    // An ISBN and a date are fine.
    const ok = await closeAsLost(loan.loanId, {
      notes: "ISBN 9789750718533, 21.12.2026 tarihinde bildirildi",
    });
    expect(ok.statusCode).toBe(200);
  });

  it("keeps the note out of the audit feed", async () => {
    const loan = await lendCopy(await createStudent());
    const note = `Gizli not ${nextLabel()}`;
    expect((await closeAsLost(loan.loanId, { notes: note })).statusCode).toBe(200);

    const admin = await createUser("school_admin");
    const feed = await request(admin.token, "GET", "/api/v1/ops/audit-logs?limit=20");
    expect(feed.statusCode).toBe(200);
    expect(feed.body).toContain("Ödünç Kayıp Olarak Kapatıldı");
    expect(feed.body).not.toContain(note);
  });

  it("offers a copy that is found again to the queue and keeps the loan lost", async () => {
    const loan = await lendCopy(await createStudent());
    const reservationId = await queueUp(loan.materialId, await createStudent());
    expect((await closeAsLost(loan.loanId)).statusCode).toBe(200);

    const restored = await request(
      librarian.token,
      "PATCH",
      `/api/v1/copies/${loan.copyId}`,
      { loanStatus: "available" },
    );

    expect(restored.statusCode).toBe(200);
    expect(restored.json()).toMatchObject({ loanStatus: "reserved" });
    const [reservation] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.id, reservationId));
    expect(reservation).toMatchObject({
      status: "ready",
      assignedCopyId: loan.copyId,
    });
    expect((await stateOf(loan)).lostAt).toBeInstanceOf(Date);
  });

  it("does not count a lost book as returned or read", async () => {
    const reader = await createUser("student");
    // A class of its own, so only this student decides whether it shows up.
    const student = await createStudent({ userId: reader.id, section: "Z" });
    const admin = await createUser("school_admin");

    async function figures() {
      const overview = await request(
        admin.token,
        "GET",
        "/api/v1/reports/overview?period=all",
      );
      const monthly = await request(
        admin.token,
        "GET",
        "/api/v1/reports/monthly-readers",
      );
      const dashboard = await request(
        reader.token,
        "GET",
        "/api/v1/reading/dashboard",
      );
      for (const res of [overview, monthly, dashboard]) {
        expect(res.statusCode, res.body).toBe(200);
      }
      const { summary, monthlyTrend } = overview.json<{
        summary: { activeLoans: number; returnsInPeriod: number };
        monthlyTrend: { returnCount: number }[];
      }>();
      const months = monthly.json<{
        totalReturnedBooks: number;
        topStudents: { schoolNumber: string }[];
        topClasses: { section: string }[];
      }>();
      const reading = dashboard.json<{
        recentlyReturnedPrompts: unknown[];
        topActiveClassThisMonth: { completedLoans: number } | null;
      }>();
      return {
        active: summary.activeLoans,
        returns: summary.returnsInPeriod,
        trend: monthlyTrend.reduce((sum, month) => sum + month.returnCount, 0),
        monthTotal: months.totalReturnedBooks,
        ranked: months.topStudents.length,
        rankedClasses: months.topClasses.length,
        prompts: reading.recentlyReturnedPrompts.length,
        topClass: reading.topActiveClassThisMonth?.completedLoans ?? 0,
      };
    }

    const lost = await lendCopy(student);
    const before = await figures();
    expect((await closeAsLost(lost.loanId)).statusCode).toBe(200);
    expect(await figures()).toEqual({ ...before, active: before.active - 1 });

    // The same figures do move for a book that came back.
    const back = await lendCopy(student);
    await request(librarian.token, "POST", "/api/v1/circulation/return", {
      copyId: back.copyId,
    });
    expect(await figures()).toMatchObject({
      returns: before.returns + 1,
      trend: before.trend + 1,
      monthTotal: before.monthTotal + 1,
      prompts: before.prompts + 1,
    });
  });
});
