import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import type { UserRole } from "@farabi/shared";
import { buildApp } from "../../app";
import { loadConfig } from "../../config";
import {
  auditLogs,
  catalogRecords,
  copies,
  createDbClient,
  libraryCards,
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
import { REFRESH_COOKIE_NAME } from "../auth/routes";

const PASSWORD = "FarabiDeactivate2026!";

interface TestStudent {
  id: string;
  userId: string;
  username: string;
}

describe("Student deactivation (PostgreSQL 16)", () => {
  let app: FastifyInstance;
  let db: FarabiDatabase;
  let pool: pg.Pool;
  let passwordHash: string;
  let schoolId: string;
  let otherSchoolId: string;
  let unitId: string;
  let librarian: { userId: string; token: string };

  const suffix = randomBytes(4).toString("hex");
  const userIds: string[] = [];
  const catalogIds: string[] = [];
  let sequence = 0;

  function nextLabel(): string {
    sequence += 1;
    return `${suffix}.${sequence}`;
  }

  async function login(username: string, schoolCode?: string) {
    return app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username, password: PASSWORD, schoolCode },
    });
  }

  async function createUser(
    role: UserRole,
    inSchoolId = schoolId,
  ): Promise<{ userId: string; username: string }> {
    const username = `deact.${nextLabel()}`;
    const [user] = await db
      .insert(users)
      .values({ username, passwordHash, fullName: "Sentetik Kullanıcı" })
      .returning({ id: users.id });
    userIds.push(user!.id);
    await db
      .insert(memberships)
      .values({ schoolId: inSchoolId, userId: user!.id, role });
    return { userId: user!.id, username };
  }

  async function createStudent(
    options: { role?: UserRole; isActive?: boolean } = {},
  ): Promise<TestStudent> {
    const { userId, username } = await createUser(options.role ?? "student");
    const [student] = await db
      .insert(students)
      .values({
        schoolId,
        userId,
        schoolNumber: `D-${nextLabel()}`,
        firstName: "Sentetik",
        lastName: "Öğrenci",
        grade: "9",
        section: "A",
        isActive: options.isActive ?? true,
      })
      .returning({ id: students.id });
    return { id: student!.id, userId, username };
  }

  async function createCopy(): Promise<{ copyId: string; materialId: string }> {
    const [catalog] = await db
      .insert(catalogRecords)
      .values({ title: `Sentetik Kitap ${nextLabel()}` })
      .returning({ id: catalogRecords.id });
    catalogIds.push(catalog!.id);
    const [material] = await db
      .insert(schoolMaterials)
      .values({ schoolId, catalogRecordId: catalog!.id, isLoanable: true })
      .returning({ id: schoolMaterials.id });
    const [copy] = await db
      .insert(copies)
      .values({
        schoolId,
        schoolMaterialId: material!.id,
        unitId,
        assetNumber: `DEACT-${nextLabel()}`.toUpperCase(),
      })
      .returning({ id: copies.id });
    return { copyId: copy!.id, materialId: material!.id };
  }

  async function staffRequest(
    method: "POST" | "PATCH",
    url: string,
    payload: Record<string, unknown>,
  ) {
    return app.inject({
      method,
      url,
      headers: { authorization: `Bearer ${librarian.token}` },
      payload,
    });
  }

  function setActive(student: TestStudent, isActive: boolean) {
    return staffRequest("PATCH", `/api/v1/students/${student.id}`, { isActive });
  }

  async function checkout(copyId: string, student: TestStudent) {
    const res = await staffRequest("POST", "/api/v1/circulation/checkout", {
      copyId,
      studentId: student.id,
    });
    expect(res.statusCode).toBe(201);
    return res.json<{ loan: { id: string } }>().loan.id;
  }

  async function returnCopy(copyId: string) {
    const res = await staffRequest("POST", "/api/v1/circulation/return", {
      copyId,
    });
    expect(res.statusCode).toBe(200);
  }

  async function reserve(materialId: string, student: TestStudent) {
    const res = await staffRequest("POST", "/api/v1/reservations", {
      schoolMaterialId: materialId,
      studentId: student.id,
    });
    expect(res.statusCode).toBe(201);
  }

  async function reservationOf(materialId: string, student: TestStudent) {
    const [row] = await db
      .select({
        status: reservations.status,
        assignedCopyId: reservations.assignedCopyId,
      })
      .from(reservations)
      .where(
        and(
          eq(reservations.schoolMaterialId, materialId),
          eq(reservations.studentId, student.id),
        ),
      );
    return row;
  }

  async function copyStatus(copyId: string) {
    const [row] = await db
      .select({ loanStatus: copies.loanStatus })
      .from(copies)
      .where(eq(copies.id, copyId));
    return row?.loanStatus;
  }

  async function openSessions(student: TestStudent): Promise<number> {
    const rows = await db
      .select({ id: refreshTokens.id })
      .from(refreshTokens)
      .where(
        and(
          eq(refreshTokens.userId, student.userId),
          isNull(refreshTokens.revokedAt),
        ),
      );
    return rows.length;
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

    const insertedSchools = await db
      .insert(schools)
      .values(
        ["A", "B"].map((label) => ({
          code: `DEACT-${label}-${suffix}`,
          name: `Sentetik Pasifleştirme Okulu ${label}`,
          city: "Düzce",
          district: "Merkez",
        })),
      )
      .returning({ id: schools.id });
    schoolId = insertedSchools[0]!.id;
    otherSchoolId = insertedSchools[1]!.id;
    const [unit] = await db
      .insert(libraryUnits)
      .values({ schoolId, name: "Ana Kütüphane" })
      .returning({ id: libraryUnits.id });
    unitId = unit!.id;
  });

  beforeEach(async () => {
    const user = await createUser("librarian");
    const res = await login(user.username);
    expect(res.statusCode).toBe(200);
    librarian = {
      userId: user.userId,
      token: res.json<{ accessToken: string }>().accessToken,
    };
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
        libraryCards,
        copies,
        schoolMaterials,
        libraryUnits,
        students,
        refreshTokens,
        memberships,
      ]) {
        await db.delete(table).where(inArray(table.schoolId, schoolIds));
      }
      await db.delete(catalogRecords).where(inArray(catalogRecords.id, catalogIds));
      await db.delete(users).where(inArray(users.id, userIds));
      await db.delete(schools).where(inArray(schools.id, schoolIds));
    } finally {
      await pool.end();
    }
  });

  it("answers 401 to the student's access token, refresh token and new logins, and revokes the card", async () => {
    const student = await createStudent();
    const issued = await staffRequest(
      "POST",
      `/api/v1/students/${student.id}/cards/issue`,
      {},
    );
    expect(issued.statusCode).toBe(201);
    const session = await login(student.username);
    expect(session.statusCode).toBe(200);
    const accessToken = session.json<{ accessToken: string }>().accessToken;
    const refreshToken = session.cookies.find(
      (c) => c.name === REFRESH_COOKIE_NAME,
    )!.value;

    const res = await setActive(student, false);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ isActive: false, activeCard: null });

    const me = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(me.statusCode).toBe(401);

    expect(await openSessions(student)).toBe(0);
    const refresh = await app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      cookies: { [REFRESH_COOKIE_NAME]: refreshToken },
    });
    expect(refresh.statusCode).toBe(401);

    const newLogin = await login(student.username);
    expect(newLogin.statusCode).toBe(401);
    expect(newLogin.json()).toMatchObject({
      error: { code: "INVALID_CREDENTIALS" },
    });

    const [card] = await db
      .select({ status: libraryCards.status, revokedBy: libraryCards.revokedBy })
      .from(libraryCards)
      .where(eq(libraryCards.studentId, student.id));
    expect(card).toEqual({ status: "revoked", revokedBy: librarian.userId });
    const [user] = await db
      .select({ isActive: users.isActive })
      .from(users)
      .where(eq(users.id, student.userId));
    expect(user?.isActive).toBe(false);
  });

  it("cancels open reservations and hands a held copy to the next active student", async () => {
    const [borrower, leaving, next] = [
      await createStudent(),
      await createStudent(),
      await createStudent(),
    ];
    const held = await createCopy();
    const queued = await createCopy();
    await checkout(held.copyId, borrower);
    await checkout(queued.copyId, borrower);
    await reserve(held.materialId, leaving);
    await reserve(held.materialId, next);
    await reserve(queued.materialId, leaving);
    await returnCopy(held.copyId);
    expect(await reservationOf(held.materialId, leaving)).toEqual({
      status: "ready",
      assignedCopyId: held.copyId,
    });

    expect((await setActive(leaving, false)).statusCode).toBe(200);

    expect((await reservationOf(held.materialId, leaving))?.status).toBe("cancelled");
    expect((await reservationOf(queued.materialId, leaving))?.status).toBe("cancelled");
    expect(await reservationOf(held.materialId, next)).toEqual({
      status: "ready",
      assignedCopyId: held.copyId,
    });
    expect(await copyStatus(held.copyId)).toBe("reserved");
  });

  it("puts a held copy back on the shelf when nobody else is waiting", async () => {
    const [borrower, leaving] = [await createStudent(), await createStudent()];
    const { copyId, materialId } = await createCopy();
    await checkout(copyId, borrower);
    await reserve(materialId, leaving);
    await returnCopy(copyId);
    expect(await copyStatus(copyId)).toBe("reserved");

    expect((await setActive(leaving, false)).statusCode).toBe(200);
    expect(await copyStatus(copyId)).toBe("available");
  });

  it("skips an inactive student at the head of the queue when a title is returned", async () => {
    const [borrower, inactive, next] = [
      await createStudent(),
      await createStudent(),
      await createStudent(),
    ];
    const { copyId, materialId } = await createCopy();
    await checkout(copyId, borrower);
    await reserve(materialId, inactive);
    await reserve(materialId, next);
    // A reservation left open by a deactivation that predates automatic cancellation.
    await db
      .update(students)
      .set({ isActive: false })
      .where(eq(students.id, inactive.id));

    await returnCopy(copyId);

    expect((await reservationOf(materialId, inactive))?.status).toBe("waiting");
    expect(await reservationOf(materialId, next)).toEqual({
      status: "ready",
      assignedCopyId: copyId,
    });
  });

  it("does not let an inactive student's leftover reservation block a renewal", async () => {
    const [borrower, inactive] = [await createStudent(), await createStudent()];
    const { copyId, materialId } = await createCopy();
    const loanId = await checkout(copyId, borrower);
    await reserve(materialId, inactive);
    await db
      .update(students)
      .set({ isActive: false })
      .where(eq(students.id, inactive.id));

    const renewal = await staffRequest(
      "POST",
      `/api/v1/circulation/loans/${loanId}/renew`,
      {},
    );
    expect(renewal.statusCode).toBe(200);
  });

  it("keeps the queue consistent when the title is returned during the deactivation", async () => {
    const [borrower, leaving, next] = [
      await createStudent(),
      await createStudent(),
      await createStudent(),
    ];
    const { copyId, materialId } = await createCopy();
    await checkout(copyId, borrower);
    await reserve(materialId, leaving);
    await reserve(materialId, next);

    const [deactivation] = await Promise.all([
      setActive(leaving, false),
      returnCopy(copyId),
    ]);
    expect(deactivation.statusCode).toBe(200);

    expect((await reservationOf(materialId, leaving))?.status).toBe("cancelled");
    expect(await reservationOf(materialId, next)).toEqual({
      status: "ready",
      assignedCopyId: copyId,
    });
    expect(await copyStatus(copyId)).toBe("reserved");
  });

  it("finishes a deactivation that was done before logins were closed automatically", async () => {
    const student = await createStudent({ isActive: false });
    expect((await login(student.username)).statusCode).toBe(200);
    expect((await setActive(student, false)).statusCode).toBe(200);
    expect((await login(student.username)).statusCode).toBe(401);
  });

  it("lets a reactivated student sign in again without reviving old sessions", async () => {
    const student = await createStudent();
    await login(student.username);
    await setActive(student, false);
    expect((await setActive(student, true)).statusCode).toBe(200);

    expect(await openSessions(student)).toBe(0);
    expect((await login(student.username)).statusCode).toBe(200);
  });

  it("leaves the same person's account at another school untouched", async () => {
    const student = await createStudent();
    await db.insert(memberships).values({
      schoolId: otherSchoolId,
      userId: student.userId,
      role: "teacher",
    });
    const otherSession = await login(student.username, `DEACT-B-${suffix}`);
    expect(otherSession.statusCode).toBe(200);

    expect((await setActive(student, false)).statusCode).toBe(200);

    expect((await login(student.username, `DEACT-A-${suffix}`)).statusCode).toBe(401);
    expect((await login(student.username, `DEACT-B-${suffix}`)).statusCode).toBe(200);
    const me = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: {
        authorization: `Bearer ${otherSession.json<{ accessToken: string }>().accessToken}`,
      },
    });
    expect(me.statusCode).toBe(200);
  });

  it("refuses, changing nothing, when the student record is linked to a staff account", async () => {
    const student = await createStudent({ role: "school_admin" });
    await staffRequest("POST", `/api/v1/students/${student.id}/cards/issue`, {});

    const res = await setActive(student, false);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      error: { code: "STUDENT_LINKED_TO_STAFF" },
    });

    const [row] = await db
      .select({ isActive: students.isActive, card: libraryCards.status })
      .from(students)
      .innerJoin(libraryCards, eq(libraryCards.studentId, students.id))
      .where(eq(students.id, student.id));
    expect(row).toEqual({ isActive: true, card: "active" });
    expect((await login(student.username)).statusCode).toBe(200);
  });
});
