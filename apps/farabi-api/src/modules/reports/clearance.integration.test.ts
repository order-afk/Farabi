import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { readSheet } from "read-excel-file/node";
import {
  CLEARANCE_REPORT_HEADERS,
  clearanceReportResponseSchema,
} from "@farabi/shared";
import { buildApp } from "../../app";
import { loadConfig, type ApiConfig } from "../../config";
import {
  auditLogs,
  catalogRecords,
  copies,
  createDbClient,
  libraryUnits,
  loans,
  memberships,
  refreshTokens,
  schoolMaterials,
  schools,
  students,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { hashPassword } from "../auth/crypto";

const TEST_ACCESS_SECRET = "test-jwt-access-secret-minimum-32-characters!!";
const TEST_REFRESH_SECRET = "test-jwt-refresh-secret-minimum-32-characters!!";
const TEST_PASSWORD = "FarabiClearanceTest2026!";
const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

describe("End-of-Term Clearance Report Integration (PostgreSQL 16)", () => {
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
  let adminTokenB: string;

  let studentA1PendingId: string;
  let studentA2ClearedId: string;
  let studentA3OtherClassId: string;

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

    const [schoolA] = await db
      .insert(schools)
      .values({
        code: `CLR-A-${suffix}`,
        name: `Sentetik İlişik Okulu A ${suffix}`,
        city: "Düzce",
        district: "Merkez",
      })
      .returning({ id: schools.id });
    schoolAId = schoolA!.id;

    const [schoolB] = await db
      .insert(schools)
      .values({
        code: `CLR-B-${suffix}`,
        name: `Sentetik İlişik Okulu B ${suffix}`,
        city: "Düzce",
        district: "Gölyaka",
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
      role: "school_admin" | "librarian" | "student_assistant" | "student",
      label: string,
    ): Promise<{ id: string; username: string }> {
      const username = `clr.${label}.${suffix}`;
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
    const adminUserB = await createUser(schoolBId, "school_admin", "admin-b");

    adminTokenA = await loginAs(adminUserA.username);
    librarianTokenA = await loginAs(libUserA.username);
    assistantTokenA = await loginAs(astUserA.username);
    studentTokenA = await loginAs(stuUserA.username);
    adminTokenB = await loginAs(adminUserB.username);

    // School A students: 1 pending in 9/A (with formula-like name to test escaping), 1 cleared in 9/A, 1 pending in 10/B
    const [stuA1] = await db
      .insert(students)
      .values({
        schoolId: schoolAId,
        userId: stuUserA.id,
        schoolNumber: "CLR-1001",
        firstName: "=Formula",
        lastName: "Ogrenci",
        grade: "9",
        section: "A",
        isActive: true,
      })
      .returning({ id: students.id });
    studentA1PendingId = stuA1!.id;

    const [stuA2] = await db
      .insert(students)
      .values({
        schoolId: schoolAId,
        schoolNumber: "CLR-1002",
        firstName: "Temiz",
        lastName: "Ogrenci",
        grade: "9",
        section: "A",
        isActive: true,
      })
      .returning({ id: students.id });
    studentA2ClearedId = stuA2!.id;

    const [stuA3] = await db
      .insert(students)
      .values({
        schoolId: schoolAId,
        schoolNumber: "CLR-2001",
        firstName: "Diger",
        lastName: "Sinif",
        grade: "10",
        section: "B",
        isActive: true,
      })
      .returning({ id: students.id });
    studentA3OtherClassId = stuA3!.id;

    // School B student (must never appear in School A clearance report)
    const [stuB1] = await db
      .insert(students)
      .values({
        schoolId: schoolBId,
        schoolNumber: "CLRB-9001",
        firstName: "Yabanci",
        lastName: "Okul",
        grade: "9",
        section: "A",
        isActive: true,
      })
      .returning({ id: students.id });

    const [cat1] = await db
      .insert(catalogRecords)
      .values({
        title: "Sentetik İlişik Kitabı 1",
        author: "Sentetik Yazar",
        materialType: "book",
        language: "tr",
      })
      .returning({ id: catalogRecords.id });
    createdCatalogIds.push(cat1!.id);

    const [matA] = await db
      .insert(schoolMaterials)
      .values({ schoolId: schoolAId, catalogRecordId: cat1!.id })
      .returning({ id: schoolMaterials.id });

    const [matB] = await db
      .insert(schoolMaterials)
      .values({ schoolId: schoolBId, catalogRecordId: cat1!.id })
      .returning({ id: schoolMaterials.id });

    const [copyA1] = await db
      .insert(copies)
      .values({
        schoolId: schoolAId,
        schoolMaterialId: matA!.id,
        unitId: unitAId,
        assetNumber: `CLRA-0001`,
        loanStatus: "loaned",
      })
      .returning({ id: copies.id });

    const [copyA2] = await db
      .insert(copies)
      .values({
        schoolId: schoolAId,
        schoolMaterialId: matA!.id,
        unitId: unitAId,
        assetNumber: `CLRA-0002`,
        loanStatus: "loaned",
      })
      .returning({ id: copies.id });

    const [copyB1] = await db
      .insert(copies)
      .values({
        schoolId: schoolBId,
        schoolMaterialId: matB!.id,
        unitId: unitBId,
        assetNumber: `CLRB-0001`,
        loanStatus: "loaned",
      })
      .returning({ id: copies.id });

    const now = new Date();
    const pastLoaned = new Date(now.getTime() - 25 * 24 * 60 * 60 * 1000);
    const pastDue = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000);
    const futureDue = new Date(now.getTime() + 10 * 24 * 60 * 60 * 1000);

    // Overdue loan for student A1
    await db.insert(loans).values({
      schoolId: schoolAId,
      copyId: copyA1!.id,
      studentId: studentA1PendingId,
      checkedOutBy: libUserA.id,
      academicYear: "2026-2027",
      loanedAt: pastLoaned,
      dueAt: pastDue,
    });

    // Non-overdue active loan for student A3
    await db.insert(loans).values({
      schoolId: schoolAId,
      copyId: copyA2!.id,
      studentId: studentA3OtherClassId,
      checkedOutBy: libUserA.id,
      academicYear: "2026-2027",
      loanedAt: now,
      dueAt: futureDue,
    });

    // School B active loan
    await db.insert(loans).values({
      schoolId: schoolBId,
      copyId: copyB1!.id,
      studentId: stuB1!.id,
      checkedOutBy: adminUserB.id,
      academicYear: "2026-2027",
      loanedAt: pastLoaned,
      dueAt: pastDue,
    });
  });

  afterAll(async () => {
    const testSchoolIds = [schoolAId, schoolBId].filter(Boolean);
    if (testSchoolIds.length > 0) {
      await db.delete(auditLogs).where(inArray(auditLogs.schoolId, testSchoolIds));
      await db.delete(loans).where(inArray(loans.schoolId, testSchoolIds));
      await db.delete(copies).where(inArray(copies.schoolId, testSchoolIds));
      await db
        .delete(schoolMaterials)
        .where(inArray(schoolMaterials.schoolId, testSchoolIds));
      await db.delete(students).where(inArray(students.schoolId, testSchoolIds));
      await db
        .delete(libraryUnits)
        .where(inArray(libraryUnits.schoolId, testSchoolIds));
      await db
        .delete(refreshTokens)
        .where(inArray(refreshTokens.schoolId, testSchoolIds));
      await db
        .delete(memberships)
        .where(inArray(memberships.schoolId, testSchoolIds));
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
    await app?.close();
    await pool?.end();
  });

  it("enforces RBAC: rejects student_assistant and student with 403, allows librarian and school_admin", async () => {
    for (const token of [assistantTokenA, studentTokenA]) {
      const listRes = await app.inject({
        method: "GET",
        url: "/api/v1/reports/clearance",
        headers: { authorization: `Bearer ${token}` },
      });
      expect(listRes.statusCode).toBe(403);

      const exportRes = await app.inject({
        method: "GET",
        url: "/api/v1/reports/clearance/export",
        headers: { authorization: `Bearer ${token}` },
      });
      expect(exportRes.statusCode).toBe(403);
    }

    for (const token of [librarianTokenA, adminTokenA]) {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/reports/clearance",
        headers: { authorization: `Bearer ${token}` },
      });
      expect(res.statusCode).toBe(200);
    }
  });

  it("enforces tenant isolation, gradeSection filtering, and onlyPending filtering", async () => {
    const allPendingRes = await app.inject({
      method: "GET",
      url: "/api/v1/reports/clearance",
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(allPendingRes.statusCode).toBe(200);
    const allPending = clearanceReportResponseSchema.parse(allPendingRes.json());

    expect(allPending.summary).toEqual({
      totalStudents: 3,
      clearedStudents: 1,
      pendingStudents: 2,
      totalActiveLoans: 2,
      totalOverdueLoans: 1,
    });
    expect(allPending.availableGradeSections).toEqual(["9/A", "10/B"]);
    expect(allPending.items.map((i) => i.schoolNumber)).toEqual([
      "CLR-1001",
      "CLR-2001",
    ]);

    // Filter by 9/A with onlyPending=false
    const classAllRes = await app.inject({
      method: "GET",
      url: "/api/v1/reports/clearance?gradeSection=9/A&onlyPending=false",
      headers: { authorization: `Bearer ${adminTokenA}` },
    });
    expect(classAllRes.statusCode).toBe(200);
    const classAll = clearanceReportResponseSchema.parse(classAllRes.json());
    expect(classAll.summary).toEqual({
      totalStudents: 2,
      clearedStudents: 1,
      pendingStudents: 1,
      totalActiveLoans: 1,
      totalOverdueLoans: 1,
    });
    expect(classAll.items.map((i) => i.studentId)).toEqual([
      studentA1PendingId,
      studentA2ClearedId,
    ]);
    expect(classAll.items[0]?.clearanceStatus).toBe("pending");
    expect(classAll.items[0]?.overdueLoanCount).toBe(1);
    expect(classAll.items[1]?.clearanceStatus).toBe("cleared");

    // School B only sees its own student
    const schoolBRes = await app.inject({
      method: "GET",
      url: "/api/v1/reports/clearance",
      headers: { authorization: `Bearer ${adminTokenB}` },
    });
    expect(schoolBRes.statusCode).toBe(200);
    const schoolBData = clearanceReportResponseSchema.parse(schoolBRes.json());
    expect(schoolBData.summary.totalStudents).toBe(1);
    expect(schoolBData.items[0]?.schoolNumber).toBe("CLRB-9001");
  });

  it("exports formula-safe .xlsx clearance report and logs non-PII aggregate audit entry", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/reports/clearance/export?gradeSection=9/A&onlyPending=true",
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe(XLSX_MIME);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(String(res.headers["content-disposition"])).toMatch(
      /^attachment; filename="farabi-ilisik-kesme-\d{4}-\d{2}-\d{2}\.xlsx"$/,
    );

    const rows = await readSheet(res.rawPayload, "İlişik Kesme");
    expect(rows[0]).toEqual([...CLEARANCE_REPORT_HEADERS]);
    expect(rows.length).toBe(2);
    // Verify leading '=' is escaped for Excel formula safety
    expect(rows[1]?.[1]).toBe("'=Formula Ogrenci");
    expect(rows[1]?.[3]).toBe("İlişiği Kesilemez");
    expect(rows[1]?.[4]).toBe(1);
    expect(rows[1]?.[5]).toBe(1);
    expect(String(rows[1]?.[6])).toContain("CLRA-0001");

    const [latestAudit] = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.schoolId, schoolAId),
          eq(auditLogs.action, "CLEARANCE_REPORT_EXPORTED"),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);

    expect(latestAudit).toBeDefined();
    const meta = latestAudit!.metadataJson;
    expect(meta).toEqual({
      hasGradeFilter: true,
      onlyPending: true,
      totalStudents: 2,
      pendingStudents: 1,
      totalActiveLoans: 1,
    });
    expect(JSON.stringify(meta)).not.toContain("CLR-1001");
    expect(JSON.stringify(meta)).not.toContain("Formula");
  });
});
