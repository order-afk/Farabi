import argon2 from "argon2";
import { eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
  refreshTokens,
  schoolMaterials,
  schools,
  students,
  users,
} from "../../db/index";

const TEST_ACCESS_SECRET = "test-jwt-access-secret-minimum-32-characters!!";
const TEST_REFRESH_SECRET = "test-jwt-refresh-secret-minimum-32-characters!!";
const TEST_PASSWORD = "SyntheticTestPassword2026!";

// Minimal valid 1x1 PNG (68 bytes)
const TINY_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("v2.1-b: Tenant-scoped Book Covers, Copy Donor Attribution & Monthly Readers Report", () => {
  const hasDb = Boolean(process.env.DATABASE_URL);
  const runSuffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

  let app: FastifyInstance;
  let db: ReturnType<typeof createDbClient>["db"];
  let pool: ReturnType<typeof createDbClient>["pool"];

  let schoolAId = "";
  let schoolBId = "";
  let adminAUserId = "";
  let adminBUserId = "";
  let studentA1UserId = "";
  let studentA1Id = "";
  let studentA2Id = "";
  let unitAId = "";
  let catalogRecordId = "";
  let materialAId = "";
  let materialBId = "";
  let copyA1Id = "";
  let copyA2Id = "";
  let adminAToken = "";
  let adminBToken = "";
  let studentAToken = "";

  const createdUserIds: string[] = [];
  const createdSchoolIds: string[] = [];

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
    if (!hasDb) return;
    const databaseUrl = process.env.DATABASE_URL!.trim();
    const config = loadConfig({
      NODE_ENV: "test",
      DATABASE_URL: databaseUrl,
      JWT_ACCESS_SECRET: TEST_ACCESS_SECRET,
      JWT_REFRESH_SECRET: TEST_REFRESH_SECRET,
      CORS_ORIGINS: "http://localhost:5173",
      API_PORT: "3000",
    });
    const client = createDbClient(databaseUrl);
    db = client.db;
    pool = client.pool;
    app = await buildApp({ config, db });
    await app.ready();

    const passwordHash = await argon2.hash(TEST_PASSWORD, {
      type: argon2.argon2id,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });

    const [schoolA] = await db
      .insert(schools)
      .values({
        code: `SYN-V21B-A-${runSuffix}`,
        name: "Sentetik Farabi Lisesi A",
        city: "Düzce",
        district: "Merkez",
      })
      .returning({ id: schools.id });
    const [schoolB] = await db
      .insert(schools)
      .values({
        code: `SYN-V21B-B-${runSuffix}`,
        name: "Sentetik Farabi Lisesi B",
        city: "Düzce",
        district: "Akçakoca",
      })
      .returning({ id: schools.id });

    schoolAId = schoolA!.id;
    schoolBId = schoolB!.id;
    createdSchoolIds.push(schoolAId, schoolBId);

    const adminAUsername = `syn.v21b.admin.a.${runSuffix}`;
    const adminBUsername = `syn.v21b.admin.b.${runSuffix}`;
    const studentAUsername = `syn.v21b.student.a.${runSuffix}`;

    const [uAdminA] = await db
      .insert(users)
      .values({
        username: adminAUsername,
        passwordHash,
        fullName: "Sentetik Yönetici A",
      })
      .returning({ id: users.id });
    const [uAdminB] = await db
      .insert(users)
      .values({
        username: adminBUsername,
        passwordHash,
        fullName: "Sentetik Yönetici B",
      })
      .returning({ id: users.id });
    const [uStudentA] = await db
      .insert(users)
      .values({
        username: studentAUsername,
        passwordHash,
        fullName: "Sentetik Öğrenci Bir",
      })
      .returning({ id: users.id });

    adminAUserId = uAdminA!.id;
    adminBUserId = uAdminB!.id;
    studentA1UserId = uStudentA!.id;
    createdUserIds.push(adminAUserId, adminBUserId, studentA1UserId);

    await db.insert(memberships).values([
      { schoolId: schoolAId, userId: adminAUserId, role: "school_admin" },
      { schoolId: schoolBId, userId: adminBUserId, role: "school_admin" },
      { schoolId: schoolAId, userId: studentA1UserId, role: "student" },
    ]);

    const [st1] = await db
      .insert(students)
      .values({
        schoolId: schoolAId,
        userId: studentA1UserId,
        schoolNumber: `9101`,
        firstName: "Sentetik",
        lastName: "Öğrenci Bir",
        grade: "10",
        section: "A",
      })
      .returning({ id: students.id });
    const [st2] = await db
      .insert(students)
      .values({
        schoolId: schoolAId,
        schoolNumber: `9102`,
        firstName: "Sentetik",
        lastName: "Öğrenci İki",
        grade: "10",
        section: "A",
      })
      .returning({ id: students.id });
    studentA1Id = st1!.id;
    studentA2Id = st2!.id;

    const [unitA] = await db
      .insert(libraryUnits)
      .values({
        schoolId: schoolAId,
        name: "Ana Kütüphane",
        unitType: "main",
      })
      .returning({ id: libraryUnits.id });
    unitAId = unitA!.id;

    const [cat] = await db
      .insert(catalogRecords)
      .values({
        title: "Sentetik Test Romanı",
        author: "Sentetik Yazar",
        deweyCode: "813",
        materialType: "book",
      })
      .returning({ id: catalogRecords.id });
    catalogRecordId = cat!.id;

    // Both schools share the same bibliographic catalogRecordId
    const [matA] = await db
      .insert(schoolMaterials)
      .values({ schoolId: schoolAId, catalogRecordId, isLoanable: true })
      .returning({ id: schoolMaterials.id });
    const [matB] = await db
      .insert(schoolMaterials)
      .values({ schoolId: schoolBId, catalogRecordId, isLoanable: true })
      .returning({ id: schoolMaterials.id });
    materialAId = matA!.id;
    materialBId = matB!.id;

    const [c1] = await db
      .insert(copies)
      .values({
        schoolId: schoolAId,
        schoolMaterialId: materialAId,
        unitId: unitAId,
        assetNumber: "V21B-0001",
      })
      .returning({ id: copies.id });
    const [c2] = await db
      .insert(copies)
      .values({
        schoolId: schoolAId,
        schoolMaterialId: materialAId,
        unitId: unitAId,
        assetNumber: "V21B-0002",
      })
      .returning({ id: copies.id });
    copyA1Id = c1!.id;
    copyA2Id = c2!.id;

    // Seed verified returned loans in current month & previous month
    const now = new Date();
    const curStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 2, 10, 0, 0),
    );
    const curReturned = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 5, 10, 0, 0),
    );
    const curDue = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 15, 10, 0, 0),
    );
    await db.insert(loans).values([
      {
        schoolId: schoolAId,
        copyId: copyA1Id,
        studentId: studentA1Id,
        checkedOutBy: adminAUserId,
        returnedTo: adminAUserId,
        academicYear: "2026-2027",
        loanedAt: curStart,
        dueAt: curDue,
        returnedAt: curReturned,
      },
      {
        schoolId: schoolAId,
        copyId: copyA2Id,
        studentId: studentA1Id,
        checkedOutBy: adminAUserId,
        returnedTo: adminAUserId,
        academicYear: "2026-2027",
        loanedAt: curStart,
        dueAt: curDue,
        returnedAt: curReturned,
      },
      {
        schoolId: schoolAId,
        copyId: copyA1Id,
        studentId: studentA2Id,
        checkedOutBy: adminAUserId,
        returnedTo: adminAUserId,
        academicYear: "2026-2027",
        loanedAt: new Date(curStart.getTime() + 2 * 86400000),
        dueAt: new Date(curDue.getTime() + 2 * 86400000),
        returnedAt: new Date(curReturned.getTime() + 2 * 86400000),
      },
    ]);

    adminAToken = await loginAs(adminAUsername);
    adminBToken = await loginAs(adminBUsername);
    studentAToken = await loginAs(studentAUsername);
  });

  afterAll(async () => {
    if (!hasDb || !db) return;
    if (createdSchoolIds.length > 0) {
      await db.delete(auditLogs).where(inArray(auditLogs.schoolId, createdSchoolIds));
      await db.delete(loans).where(inArray(loans.schoolId, createdSchoolIds));
      await db.delete(copies).where(inArray(copies.schoolId, createdSchoolIds));
      await db
        .delete(schoolMaterials)
        .where(inArray(schoolMaterials.schoolId, createdSchoolIds));
      await db
        .delete(libraryUnits)
        .where(inArray(libraryUnits.schoolId, createdSchoolIds));
      await db.delete(students).where(inArray(students.schoolId, createdSchoolIds));
      await db
        .delete(refreshTokens)
        .where(inArray(refreshTokens.schoolId, createdSchoolIds));
      await db
        .delete(memberships)
        .where(inArray(memberships.schoolId, createdSchoolIds));
      await db.delete(schools).where(inArray(schools.id, createdSchoolIds));
    }
    if (catalogRecordId) {
      await db
        .delete(catalogRecords)
        .where(eq(catalogRecords.id, catalogRecordId));
    }
    if (createdUserIds.length > 0) {
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    if (app) await app.close();
    if (pool) await pool.end();
  });

  it("uploads tenant-scoped PNG cover, rejects SVG/malformed base64/oversized, enforces RBAC & tenant isolation", async () => {
    if (!hasDb) return;

    // Student cannot upload cover
    const studentRes = await app.inject({
      method: "PUT",
      url: `/api/v1/inventory/materials/${materialAId}/cover`,
      headers: { authorization: `Bearer ${studentAToken}` },
      payload: { dataUrl: TINY_PNG_DATA_URL },
    });
    expect(studentRes.statusCode).toBe(403);

    // Reject SVG
    const svgRes = await app.inject({
      method: "PUT",
      url: `/api/v1/inventory/materials/${materialAId}/cover`,
      headers: { authorization: `Bearer ${adminAToken}` },
      payload: {
        dataUrl: `data:image/svg+xml;base64,${Buffer.from("<svg/>").toString("base64")}`,
      },
    });
    expect(svgRes.statusCode).toBe(400);

    // Reject malformed base64 padding (e.g. AB=C)
    const badPadRes = await app.inject({
      method: "PUT",
      url: `/api/v1/inventory/materials/${materialAId}/cover`,
      headers: { authorization: `Bearer ${adminAToken}` },
      payload: {
        dataUrl: "data:image/png;base64,iVBORw0KGgo=AAAA",
      },
    });
    expect(badPadRes.statusCode).toBe(400);

    // Reject oversized (>180 KB)
    const oversizedBuf = Buffer.alloc(185 * 1024, 0x41);
    oversizedBuf[0] = 0x89;
    oversizedBuf[1] = 0x50;
    oversizedBuf[2] = 0x4e;
    oversizedBuf[3] = 0x47;
    oversizedBuf[4] = 0x0d;
    oversizedBuf[5] = 0x0a;
    oversizedBuf[6] = 0x1a;
    oversizedBuf[7] = 0x0a;
    const bigRes = await app.inject({
      method: "PUT",
      url: `/api/v1/inventory/materials/${materialAId}/cover`,
      headers: { authorization: `Bearer ${adminAToken}` },
      payload: {
        dataUrl: `data:image/png;base64,${oversizedBuf.toString("base64")}`,
      },
    });
    expect(bigRes.statusCode).toBe(400);

    // School A uploads valid PNG cover
    const okRes = await app.inject({
      method: "PUT",
      url: `/api/v1/inventory/materials/${materialAId}/cover`,
      headers: { authorization: `Bearer ${adminAToken}` },
      payload: { dataUrl: TINY_PNG_DATA_URL },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json()).toEqual({
      hasCover: true,
      coverVersion: expect.stringMatching(/^[0-9a-f]{32}$/),
    });

    // School B sharing the same catalogRecordId MUST NOT see School A's cover
    const matBRes = await app.inject({
      method: "GET",
      url: `/api/v1/materials/${materialBId}`,
      headers: { authorization: `Bearer ${adminBToken}` },
    });
    expect(matBRes.statusCode).toBe(200);
    expect(matBRes.json()).toMatchObject({ hasCover: false, coverVersion: null });

    // School B cannot overwrite School A's material cover
    const crossRes = await app.inject({
      method: "PUT",
      url: `/api/v1/inventory/materials/${materialAId}/cover`,
      headers: { authorization: `Bearer ${adminBToken}` },
      payload: { dataUrl: TINY_PNG_DATA_URL },
    });
    expect(crossRes.statusCode).toBe(404);

    // Audit log must NOT contain base64 image payload
    const logs = await db
      .select({ action: auditLogs.action, metadataJson: auditLogs.metadataJson })
      .from(auditLogs)
      .where(eq(auditLogs.schoolId, schoolAId));
    const coverLog = logs.find((l) => l.action === "MATERIAL_COVER_UPDATED");
    expect(coverLog).toBeTruthy();
    expect(JSON.stringify(coverLog!.metadataJson)).not.toContain("data:image/");

    // School A removes cover
    const delRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/inventory/materials/${materialAId}/cover`,
      headers: { authorization: `Bearer ${adminAToken}` },
    });
    expect(delRes.statusCode).toBe(200);
    expect(delRes.json()).toEqual({ hasCover: false, coverVersion: null });
  });

  it("persists copy donorNote and returns accurate monthly readers report + valid A4 PDF + non-PII student dashboard badge", async () => {
    if (!hasDb) return;

    // Create donated copy with donorNote
    const createCopyRes = await app.inject({
      method: "POST",
      url: "/api/v1/copies",
      headers: { authorization: `Bearer ${adminAToken}` },
      payload: {
        schoolMaterialId: materialAId,
        unitId: unitAId,
        assetNumber: "V21B-DON1",
        donorNote: "10-A sınıfından anonim bağış",
      },
    });
    expect(createCopyRes.statusCode).toBe(201);
    expect(createCopyRes.json<{ donorNote: string | null }>().donorNote).toBe(
      "10-A sınıfından anonim bağış",
    );

    const now = new Date();
    const curMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;

    // Monthly readers JSON report
    const reportRes = await app.inject({
      method: "GET",
      url: `/api/v1/reports/monthly-readers?month=${curMonth}`,
      headers: { authorization: `Bearer ${adminAToken}` },
    });
    expect(reportRes.statusCode).toBe(200);
    const report = reportRes.json<{
      totalReturnedBooks: number;
      activeReadersCount: number;
      topStudents: Array<{ studentId: string; returnedBooksCount: number }>;
      topClasses: Array<{ grade: string; section: string; returnedBooksCount: number }>;
    }>();
    expect(report.totalReturnedBooks).toBe(3);
    expect(report.activeReadersCount).toBe(2);
    expect(report.topStudents[0]?.studentId).toBe(studentA1Id);
    expect(report.topStudents[0]?.returnedBooksCount).toBe(2);
    expect(report.topClasses[0]?.grade).toBe("10");
    expect(report.topClasses[0]?.section).toBe("A");
    expect(report.topClasses[0]?.returnedBooksCount).toBe(3);

    // Monthly readers PDF export
    const pdfRes = await app.inject({
      method: "GET",
      url: `/api/v1/reports/monthly-readers/pdf?month=${curMonth}`,
      headers: { authorization: `Bearer ${adminAToken}` },
    });
    expect(pdfRes.statusCode).toBe(200);
    expect(pdfRes.headers["content-type"]).toBe("application/pdf");
    const parsedPdf = await PDFDocument.load(pdfRes.rawPayload);
    expect(parsedPdf.getPageCount()).toBe(1);

    // Student dashboard exposes KVKK-safe aggregated topActiveClassThisMonth only
    const dashRes = await app.inject({
      method: "GET",
      url: "/api/v1/reading/dashboard",
      headers: { authorization: `Bearer ${studentAToken}` },
    });
    expect(dashRes.statusCode).toBe(200);
    const dash = dashRes.json<{
      topActiveClassThisMonth: {
        grade: string;
        section: string | null;
        completedLoans: number;
      } | null;
    }>();
    expect(dash.topActiveClassThisMonth).toEqual({
      grade: "10",
      section: "A",
      completedLoans: 3,
    });
  });
});
