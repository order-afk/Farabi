import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { readSheet } from "read-excel-file/node";
import {
  OVERDUE_REPORT_HEADERS,
  SCHOOL_BACKUP_SCHEMA_VERSION,
  auditFeedResponseSchema,
  reportsOverviewResponseSchema,
  schoolPolicyResponseSchema,
} from "@farabi/shared";
import { buildApp } from "../../app";
import { loadConfig, type ApiConfig } from "../../config";
import {
  auditLogs,
  catalogRecords,
  copies,
  createDbClient,
  libraryCards,
  libraryUnits,
  loans,
  memberships,
  refreshTokens,
  reservations,
  schoolMaterials,
  schools,
  students,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { hashPassword } from "../auth/crypto";

const TEST_ACCESS_SECRET = "test-jwt-access-secret-minimum-32-characters!!";
const TEST_REFRESH_SECRET = "test-jwt-refresh-secret-minimum-32-characters!!";
const TEST_PASSWORD = "FarabiReportsTest2026!";
const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

describe("Reports, Policy, Audit Feed & Safe Backup Snapshot Integration (PostgreSQL 16)", () => {
  let app: FastifyInstance;
  let db: FarabiDatabase;
  let pool: pg.Pool;
  let config: ApiConfig;

  const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  let schoolAId: string;
  let schoolBId: string;
  let unitAId: string;
  let unitBId: string;

  const createdUserIds: string[] = [];
  const createdCatalogIds: string[] = [];

  let adminTokenA: string;
  let librarianTokenA: string;
  let assistantTokenA: string;
  let studentTokenA: string;
  let teacherTokenA: string;
  let adminTokenB: string;

  let studentA1Id: string;
  let studentA2Id: string;
  let studentB1Id: string;
  let materialA1Id: string;
  let materialA2Id: string;
  let copyA1Id: string;
  let copyA2Id: string;
  let copyA3Id: string;
  let copyA4Id: string;
  let copyB1Id: string;
  let cardTokenA1: string;

  async function loginAs(username: string): Promise<string> {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username, password: TEST_PASSWORD },
    });
    expect(res.statusCode).toBe(200);
    return res.json<{ accessToken: string }>().accessToken;
  }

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
      AUTH_RATE_LIMIT_MAX: "200",
      AUTH_RATE_LIMIT_WINDOW_MS: "60000",
    });

    const client = createDbClient(config.databaseUrl);
    db = client.db;
    pool = client.pool;

    app = await buildApp({ config, db, pool, logger: false });
    await app.ready();

    const passwordHash = await hashPassword(TEST_PASSWORD);

    // Use isolated synthetic schools so parallel integration suites never conflict.
    const [schoolA] = await db
      .insert(schools)
      .values({
        code: `RPT-A-${suffix}`,
        name: `Sentetik Rapor Okulu A ${suffix}`,
        city: "Düzce",
        district: "Merkez",
        settingsJson: {
          loanDays: 15,
          maxStudentLoans: 3,
          maxTeacherLoans: 5,
          maxRenewals: 1,
          reservationHoldHours: 48,
          maxExcelImportRows: 500,
          defaultAssetPrefix: "RPTA",
        },
      })
      .returning({ id: schools.id });
    schoolAId = schoolA!.id;

    const [schoolB] = await db
      .insert(schools)
      .values({
        code: `RPT-B-${suffix}`,
        name: `Sentetik Rapor Okulu B ${suffix}`,
        city: "Düzce",
        district: "Akçakoca",
        settingsJson: {
          loanDays: 15,
          maxStudentLoans: 3,
          maxTeacherLoans: 5,
          maxRenewals: 1,
          reservationHoldHours: 48,
          maxExcelImportRows: 500,
          defaultAssetPrefix: "RPTB",
        },
      })
      .returning({ id: schools.id });
    schoolBId = schoolB!.id;

    const [unitA] = await db
      .insert(libraryUnits)
      .values({ schoolId: schoolAId, name: "Ana Salon A", unitType: "main" })
      .returning({ id: libraryUnits.id });
    unitAId = unitA!.id;

    const [unitB] = await db
      .insert(libraryUnits)
      .values({ schoolId: schoolBId, name: "Ana Salon B", unitType: "main" })
      .returning({ id: libraryUnits.id });
    unitBId = unitB!.id;

    async function createUser(
      schoolId: string,
      role: "school_admin" | "librarian" | "student_assistant" | "student" | "teacher",
      label: string,
    ): Promise<{ id: string; username: string }> {
      const username = `rpt.${label}.${suffix}`;
      const [user] = await db
        .insert(users)
        .values({
          username,
          passwordHash,
          fullName: `Sentetik ${label}`,
          isActive: true,
        })
        .returning({ id: users.id });
      createdUserIds.push(user!.id);

      await db.insert(memberships).values({
        schoolId,
        userId: user!.id,
        role,
        isActive: true,
      });

      return { id: user!.id, username };
    }

    const adminUserA = await createUser(schoolAId, "school_admin", "admin-a");
    const libUserA = await createUser(schoolAId, "librarian", "lib-a");
    const astUserA = await createUser(schoolAId, "student_assistant", "ast-a");
    const stuUserA = await createUser(schoolAId, "student", "stu-a");
    const tchUserA = await createUser(schoolAId, "teacher", "tch-a");
    const adminUserB = await createUser(schoolBId, "school_admin", "admin-b");

    adminTokenA = await loginAs(adminUserA.username);
    librarianTokenA = await loginAs(libUserA.username);
    assistantTokenA = await loginAs(astUserA.username);
    studentTokenA = await loginAs(stuUserA.username);
    teacherTokenA = await loginAs(tchUserA.username);
    adminTokenB = await loginAs(adminUserB.username);

    // Create students in School A (including leading-whitespace formula payload for Excel neutralization test)
    const [sA1] = await db
      .insert(students)
      .values({
        schoolId: schoolAId,
        userId: stuUserA.id,
        schoolNumber: "RPTA-101",
        firstName: "Sentetik",
        lastName: " =1+1",
        grade: "9",
        section: "A",
        isActive: true,
      })
      .returning({ id: students.id });
    studentA1Id = sA1!.id;

    const [sA2] = await db
      .insert(students)
      .values({
        schoolId: schoolAId,
        schoolNumber: "RPTA-102",
        firstName: "Sentetikİki",
        lastName: "Deneme",
        grade: "10",
        section: "B",
        isActive: true,
      })
      .returning({ id: students.id });
    studentA2Id = sA2!.id;

    // Inactive student should NOT be counted in activeStudents
    await db.insert(students).values({
      schoolId: schoolAId,
      schoolNumber: "RPTA-199",
      firstName: "Pasif",
      lastName: "Öğrenci",
      grade: "12",
      section: "C",
      isActive: false,
    });

    const [sB1] = await db
      .insert(students)
      .values({
        schoolId: schoolBId,
        schoolNumber: "RPTB-999",
        firstName: "OkulB",
        lastName: "GizliOgrenci",
        grade: "11",
        section: "D",
        isActive: true,
      })
      .returning({ id: students.id });
    studentB1Id = sB1!.id;

    // Active library card token (must NEVER appear in JSON backup snapshot)
    cardTokenA1 = `frb_card_secret_test_${suffix.replace(/[^a-zA-Z0-9]/g, "")}`;
    await db.insert(libraryCards).values({
      schoolId: schoolAId,
      studentId: studentA1Id,
      cardToken: cardTokenA1,
      status: "active",
    });

    // Materials & copies in School A
    const [cat1] = await db
      .insert(catalogRecords)
      .values({
        isbn: "9789750800108",
        title: ` =SUM(1,2) Eser A1 ${suffix}`,
        author: "Yazar Bir",
        materialType: "book",
        language: "tr",
      })
      .returning({ id: catalogRecords.id });
    createdCatalogIds.push(cat1!.id);

    const [cat2] = await db
      .insert(catalogRecords)
      .values({
        isbn: "9789750800115",
        title: `İkinci Eser A2 ${suffix}`,
        author: "Yazar İki",
        materialType: "book",
        language: "tr",
      })
      .returning({ id: catalogRecords.id });
    createdCatalogIds.push(cat2!.id);

    const [catB] = await db
      .insert(catalogRecords)
      .values({
        isbn: "9789750800122",
        title: `Okul B Gizli Eser ${suffix}`,
        author: "Okul B Yazar",
        materialType: "book",
        language: "tr",
      })
      .returning({ id: catalogRecords.id });
    createdCatalogIds.push(catB!.id);

    const [matA1] = await db
      .insert(schoolMaterials)
      .values({ schoolId: schoolAId, catalogRecordId: cat1!.id, isLoanable: true })
      .returning({ id: schoolMaterials.id });
    materialA1Id = matA1!.id;

    const [matA2] = await db
      .insert(schoolMaterials)
      .values({ schoolId: schoolAId, catalogRecordId: cat2!.id, isLoanable: true })
      .returning({ id: schoolMaterials.id });
    materialA2Id = matA2!.id;

    const [matB] = await db
      .insert(schoolMaterials)
      .values({ schoolId: schoolBId, catalogRecordId: catB!.id, isLoanable: true })
      .returning({ id: schoolMaterials.id });

    const [cA1] = await db
      .insert(copies)
      .values({
        schoolId: schoolAId,
        schoolMaterialId: materialA1Id,
        unitId: unitAId,
        assetNumber: "RPTA-001",
        loanStatus: "loaned",
        condition: "good",
      })
      .returning({ id: copies.id });
    copyA1Id = cA1!.id;

    const [cA2] = await db
      .insert(copies)
      .values({
        schoolId: schoolAId,
        schoolMaterialId: materialA1Id,
        unitId: unitAId,
        assetNumber: "RPTA-002",
        loanStatus: "available",
        condition: "good",
      })
      .returning({ id: copies.id });
    copyA2Id = cA2!.id;

    const [cA3] = await db
      .insert(copies)
      .values({
        schoolId: schoolAId,
        schoolMaterialId: materialA2Id,
        unitId: unitAId,
        assetNumber: "RPTA-003",
        loanStatus: "reserved",
        condition: "damaged",
      })
      .returning({ id: copies.id });
    copyA3Id = cA3!.id;

    const [cA4] = await db
      .insert(copies)
      .values({
        schoolId: schoolAId,
        schoolMaterialId: materialA2Id,
        unitId: unitAId,
        assetNumber: "RPTA-004",
        loanStatus: "available",
        condition: "good",
      })
      .returning({ id: copies.id });
    copyA4Id = cA4!.id;

    const [cB1] = await db
      .insert(copies)
      .values({
        schoolId: schoolBId,
        schoolMaterialId: matB!.id,
        unitId: unitBId,
        assetNumber: "RPTB-001",
        loanStatus: "loaned",
        condition: "good",
      })
      .returning({ id: copies.id });
    copyB1Id = cB1!.id;

    const nowMs = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;

    // School A loans:
    // 1. Overdue active loan on copyA1 (materialA1) loaned 25 days ago, due 10 days ago
    await db.insert(loans).values({
      schoolId: schoolAId,
      copyId: copyA1Id,
      studentId: studentA1Id,
      checkedOutBy: adminUserA.id,
      academicYear: "2026-2027",
      loanedAt: new Date(nowMs - 25 * dayMs),
      dueAt: new Date(nowMs - 10 * dayMs),
      renewalCount: 0,
    });

    // 2. Returned loan on copyA2 (materialA1) loaned 40 days ago, returned 20 days ago -> materialA1 has 2 loans
    await db.insert(loans).values({
      schoolId: schoolAId,
      copyId: copyA2Id,
      studentId: studentA2Id,
      checkedOutBy: adminUserA.id,
      returnedTo: libUserA.id,
      academicYear: "2026-2027",
      loanedAt: new Date(nowMs - 40 * dayMs),
      dueAt: new Date(nowMs - 25 * dayMs),
      returnedAt: new Date(nowMs - 20 * dayMs),
      renewalCount: 0,
    });

    // 3. Returned loan on copyA3 (materialA2) loaned 10 days ago, returned 2 days ago -> materialA2 has 1 loan
    await db.insert(loans).values({
      schoolId: schoolAId,
      copyId: copyA3Id,
      studentId: studentA2Id,
      checkedOutBy: adminUserA.id,
      returnedTo: libUserA.id,
      academicYear: "2026-2027",
      loanedAt: new Date(nowMs - 10 * dayMs),
      dueAt: new Date(nowMs + 5 * dayMs),
      returnedAt: new Date(nowMs - 2 * dayMs),
      renewalCount: 0,
    });

    // School B overdue loan (must NEVER leak into School A reports or backup!)
    await db.insert(loans).values({
      schoolId: schoolBId,
      copyId: copyB1Id,
      studentId: studentB1Id,
      checkedOutBy: adminUserB.id,
      academicYear: "2026-2027",
      loanedAt: new Date(nowMs - 30 * dayMs),
      dueAt: new Date(nowMs - 15 * dayMs),
      renewalCount: 0,
    });

    // Reservations in School A
    await db.insert(reservations).values([
      {
        schoolId: schoolAId,
        schoolMaterialId: materialA2Id,
        studentId: studentA1Id,
        assignedCopyId: copyA3Id,
        queuePosition: 1,
        status: "ready",
        expiresAt: new Date(nowMs + 2 * dayMs),
      },
      {
        schoolId: schoolAId,
        schoolMaterialId: materialA1Id,
        studentId: studentA2Id,
        queuePosition: 2,
        status: "waiting",
      },
    ]);
  });

  afterAll(async () => {
    const testSchoolIds = [schoolAId, schoolBId].filter(Boolean);
    if (testSchoolIds.length > 0) {
      await db.delete(auditLogs).where(inArray(auditLogs.schoolId, testSchoolIds));
      await db
        .delete(reservations)
        .where(inArray(reservations.schoolId, testSchoolIds));
      await db.delete(loans).where(inArray(loans.schoolId, testSchoolIds));
      await db
        .delete(libraryCards)
        .where(inArray(libraryCards.schoolId, testSchoolIds));
      await db.delete(students).where(inArray(students.schoolId, testSchoolIds));
      await db.delete(copies).where(inArray(copies.schoolId, testSchoolIds));
      await db
        .delete(schoolMaterials)
        .where(inArray(schoolMaterials.schoolId, testSchoolIds));
      await db
        .delete(libraryUnits)
        .where(inArray(libraryUnits.schoolId, testSchoolIds));
      await db
        .delete(memberships)
        .where(inArray(memberships.schoolId, testSchoolIds));
      await db
        .delete(refreshTokens)
        .where(inArray(refreshTokens.schoolId, testSchoolIds));
      await db.delete(schools).where(inArray(schools.id, testSchoolIds));
    }

    if (createdCatalogIds.length > 0) {
      await db
        .delete(catalogRecords)
        .where(inArray(catalogRecords.id, createdCatalogIds));
    }
    if (createdUserIds.length > 0) {
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }

    await app.close();
    await pool.end();
  });

  it("1. returns accurate tenant-isolated metrics, 6-month trend, top materials, and RBAC on GET /api/v1/reports/overview", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/reports/overview?period=90d",
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });

    expect(res.statusCode).toBe(200);
    const data = reportsOverviewResponseSchema.parse(res.json());

    expect(data.summary.totalMaterials).toBe(2);
    expect(data.summary.totalCopies).toBe(4);
    expect(data.summary.availableCopies).toBe(2);
    expect(data.summary.loanedCopies).toBe(1);
    expect(data.summary.reservedCopies).toBe(1);
    expect(data.summary.damagedOrRepairCopies).toBe(1);
    expect(data.summary.activeStudents).toBe(2);
    expect(data.summary.activeLoans).toBe(1);
    expect(data.summary.overdueLoans).toBe(1);
    expect(data.summary.waitingReservations).toBe(1);
    expect(data.summary.readyReservations).toBe(1);
    expect(data.summary.loansInPeriod).toBe(3);
    expect(data.summary.returnsInPeriod).toBe(2);

    expect(data.monthlyTrend).toHaveLength(6);
    const trendLoanSum = data.monthlyTrend.reduce(
      (sum, m) => sum + m.checkoutCount,
      0,
    );
    expect(trendLoanSum).toBe(3);

    expect(data.topMaterials).toHaveLength(2);
    expect(data.topMaterials[0]?.schoolMaterialId).toBe(materialA1Id);
    expect(data.topMaterials[0]?.loanCount).toBe(2);
    expect(data.topMaterials[0]?.availableCopies).toBe(1);
    expect(data.topMaterials[0]?.totalCopies).toBe(2);
    expect(data.topMaterials[1]?.schoolMaterialId).toBe(materialA2Id);
    expect(data.topMaterials[1]?.loanCount).toBe(1);

    // Strict tenant isolation: School B overdue loan (RPTB-001) never appears in School A
    expect(data.overdueItems).toHaveLength(1);
    expect(data.overdueItems[0]?.assetNumber).toBe("RPTA-001");
    expect(data.overdueItems[0]?.overdueDays).toBeGreaterThanOrEqual(9);

    // Restricted roles get 403
    for (const token of [assistantTokenA, studentTokenA, teacherTokenA]) {
      const denied = await app.inject({
        method: "GET",
        url: "/api/v1/reports/overview",
        headers: { authorization: `Bearer ${token}` },
      });
      expect(denied.statusCode).toBe(403);
    }
  });

  it("2. exports overdue Excel workbook with Turkish headers, formula-injection neutralization, no-store, and count-only audit log", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/reports/overdue/export",
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain(XLSX_MIME);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["content-disposition"]).toMatch(
      /attachment; filename="farabi-gecikmis-oduncler-\d{4}-\d{2}-\d{2}\.xlsx"/,
    );

    const sheetRows = await readSheet(res.rawPayload);
    expect(sheetRows.length).toBe(2);
    expect(sheetRows[0]).toEqual([...OVERDUE_REPORT_HEADERS]);

    const dataRow = sheetRows[1]!;
    expect(dataRow[0]).toBe("RPTA-101");
    // Leading-whitespace formula injection must be neutralized with leading single quote.
    expect(String(dataRow[3])).toBe(`' =SUM(1,2) Eser A1 ${suffix}`);
    expect(dataRow[4]).toBe("RPTA-001");
    expect(Number(dataRow[7])).toBeGreaterThanOrEqual(9);

    const [audit] = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.schoolId, schoolAId),
          eq(auditLogs.action, "OVERDUE_REPORT_EXPORTED"),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);

    expect(audit).toBeDefined();
    expect(audit?.metadataJson).toEqual({ rowCount: 1 });
    expect(JSON.stringify(audit?.metadataJson)).not.toContain("RPTA-101");

    // Restricted roles get 403
    for (const token of [assistantTokenA, studentTokenA, teacherTokenA]) {
      const denied = await app.inject({
        method: "GET",
        url: "/api/v1/reports/overdue/export",
        headers: { authorization: `Bearer ${token}` },
      });
      expect(denied.statusCode).toBe(403);
    }
  });

  it("3. enforces school_admin RBAC on PATCH /ops/policy and propagates updated loanPeriodDays to checkout", async () => {
    // Librarian can read policy
    const getRes = await app.inject({
      method: "GET",
      url: "/api/v1/ops/policy",
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(getRes.statusCode).toBe(200);
    const initial = schoolPolicyResponseSchema.parse(getRes.json());
    expect(initial.policy.loanPeriodDays).toBe(15);
    expect(initial.policy.maxActiveLoans).toBe(3);

    // Non-admin roles get 403 on PATCH /ops/policy
    for (const token of [
      librarianTokenA,
      assistantTokenA,
      studentTokenA,
      teacherTokenA,
    ]) {
      const denied = await app.inject({
        method: "PATCH",
        url: "/api/v1/ops/policy",
        headers: { authorization: `Bearer ${token}` },
        payload: { loanPeriodDays: 21 },
      });
      expect(denied.statusCode).toBe(403);
    }

    // school_admin updates loanPeriodDays and maxActiveLoans
    const patchRes = await app.inject({
      method: "PATCH",
      url: "/api/v1/ops/policy",
      headers: { authorization: `Bearer ${adminTokenA}` },
      payload: { loanPeriodDays: 21, maxActiveLoans: 4 },
    });
    expect(patchRes.statusCode).toBe(200);
    const updated = schoolPolicyResponseSchema.parse(patchRes.json());
    expect(updated.policy.loanPeriodDays).toBe(21);
    expect(updated.policy.maxActiveLoans).toBe(4);

    // Unrelated settings_json keys must remain intact
    const [schoolRow] = await db
      .select({ settingsJson: schools.settingsJson })
      .from(schools)
      .where(eq(schools.id, schoolAId))
      .limit(1);
    const settingsObj = schoolRow?.settingsJson as unknown as Record<string, unknown>;
    expect(settingsObj.defaultAssetPrefix).toBe("RPTA");
    expect(settingsObj.maxTeacherLoans).toBe(5);

    // Subsequent checkout immediately respects the updated 21-day loan period
    const checkoutRes = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/checkout",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        studentId: studentA2Id,
        copyId: copyA4Id,
      },
    });
    expect(checkoutRes.statusCode).toBe(201);
    const loan = checkoutRes.json<{ loan: { loanedAt: string; dueAt: string } }>()
      .loan;
    const durationDays = Math.round(
      (new Date(loan.dueAt).getTime() - new Date(loan.loanedAt).getTime()) /
        (24 * 60 * 60 * 1000),
    );
    expect(durationDays).toBe(21);

    // School B policy must remain untouched
    const schoolBPolicyRes = await app.inject({
      method: "GET",
      url: "/api/v1/ops/policy",
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(schoolBPolicyRes.statusCode).toBe(200);
    expect(
      schoolPolicyResponseSchema.parse(schoolBPolicyRes.json()).policy
        .loanPeriodDays,
    ).toBe(15);
  });

  it("4. downloads tenant-scoped KVKK-safe JSON backup snapshot for school_admin only", async () => {
    // Non-admin roles get 403
    for (const token of [
      librarianTokenA,
      assistantTokenA,
      studentTokenA,
      teacherTokenA,
    ]) {
      const denied = await app.inject({
        method: "GET",
        url: "/api/v1/ops/backup/snapshot",
        headers: { authorization: `Bearer ${token}` },
      });
      expect(denied.statusCode).toBe(403);
    }

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/ops/backup/snapshot",
      headers: { authorization: `Bearer ${adminTokenA}` },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("application/json");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["content-disposition"]).toMatch(
      /attachment; filename="farabi-okul-yedek-\d{4}-\d{2}-\d{2}\.json"/,
    );

    const rawText = res.body;

    // Forbidden credential/token field names and raw secret values must never appear
    expect(rawText).not.toContain("passwordHash");
    expect(rawText).not.toContain("password_hash");
    expect(rawText).not.toContain("refreshToken");
    expect(rawText).not.toContain("refresh_token");
    expect(rawText).not.toContain("cardToken");
    expect(rawText).not.toContain("card_token");
    expect(rawText).not.toContain(cardTokenA1);

    // Tenant isolation: School B data must never appear
    expect(rawText).not.toContain("RPTB-999");
    expect(rawText).not.toContain("RPTB-001");
    expect(rawText).not.toContain("GizliOgrenci");

    const parsed = JSON.parse(rawText) as {
      schemaVersion: string;
      school: { id: string };
      units: unknown[];
      materials: unknown[];
      copies: unknown[];
      students: unknown[];
      loans: unknown[];
      reservations: unknown[];
    };

    expect(parsed.schemaVersion).toBe(SCHOOL_BACKUP_SCHEMA_VERSION);
    expect(parsed.school.id).toBe(schoolAId);
    expect(parsed.units).toHaveLength(1);
    expect(parsed.materials).toHaveLength(2);
    expect(parsed.copies).toHaveLength(4);
    expect(parsed.students).toHaveLength(3);
    expect(parsed.loans.length).toBeGreaterThanOrEqual(3);
    expect(parsed.reservations).toHaveLength(2);

    const [audit] = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.schoolId, schoolAId),
          eq(auditLogs.action, "SCHOOL_BACKUP_EXPORTED"),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);
    expect(audit).toBeDefined();
  });

  it("5. returns tenant-scoped safe audit feed for school_admin/librarian and blocks restricted roles", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/ops/audit-logs?limit=20",
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });

    expect(res.statusCode).toBe(200);
    const feed = auditFeedResponseSchema.parse(res.json());
    expect(feed.items.length).toBeGreaterThanOrEqual(3);

    const actions = feed.items.map((item) => item.action);
    expect(actions).toContain("OVERDUE_REPORT_EXPORTED");
    expect(actions).toContain("SCHOOL_POLICY_UPDATED");
    expect(actions).toContain("SCHOOL_BACKUP_EXPORTED");

    // Ensure no raw metadataJson or student secrets are leaked
    const serialized = JSON.stringify(feed);
    expect(serialized).not.toContain("metadataJson");
    expect(serialized).not.toContain("RPTA-101");
    expect(serialized).not.toContain(cardTokenA1);

    // School B must not see School A's audit events
    const resB = await app.inject({
      method: "GET",
      url: "/api/v1/ops/audit-logs?limit=20",
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(resB.statusCode).toBe(200);
    const feedB = auditFeedResponseSchema.parse(resB.json());
    expect(
      feedB.items.some((item) => item.action === "SCHOOL_POLICY_UPDATED"),
    ).toBe(false);

    // Restricted roles get 403
    for (const token of [assistantTokenA, studentTokenA, teacherTokenA]) {
      const denied = await app.inject({
        method: "GET",
        url: "/api/v1/ops/audit-logs",
        headers: { authorization: `Bearer ${token}` },
      });
      expect(denied.statusCode).toBe(403);
    }
  });
});
