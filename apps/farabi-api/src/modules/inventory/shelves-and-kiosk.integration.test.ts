import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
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
  shelfLocations,
  students,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { hashPassword } from "../auth/crypto";

const TEST_ACCESS_SECRET = "test-jwt-access-secret-minimum-32-characters!!";
const TEST_REFRESH_SECRET = "test-jwt-refresh-secret-minimum-32-characters!!";
const TEST_PASSWORD = "ShelfKioskTestPassword!2026";

describe("Physical Shelves, Vector QR Sticker PDF & KVKK-Safe Kiosk (PG16 integration)", () => {
  let app: FastifyInstance;
  let db: FarabiDatabase;
  let pool: pg.Pool;
  let config: ApiConfig;

  let schoolAId = "";
  let schoolBId = "";
  let unitAId = "";
  let unitBId = "";
  let adminAUserId = "";
  let adminBUserId = "";
  let studentAId = "";
  let catalogRecordId = "";
  let materialAId = "";
  let copyAId = "";
  let shelfB2Id = "";

  let adminAToken = "";
  let adminBToken = "";

  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const schoolACode = `SHF-A-${suffix}`;
  const schoolBCode = `SHF-B-${suffix}`;
  const assetNumberA = `SHFA-${String(Math.floor(Math.random() * 900000) + 100000)}`;
  const donorSecret = "Ogrenci Gizli Bagisci Adi Test";

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL?.trim();
    if (!databaseUrl) {
      throw new Error("DATABASE_URL is required for integration tests.");
    }

    config = loadConfig({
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

    const passwordHash = await hashPassword(TEST_PASSWORD);

    const [schoolA] = await db
      .insert(schools)
      .values({
        code: schoolACode,
        name: "Raf Test Okulu A",
        city: "Düzce",
        district: "Merkez",
        kioskEnabled: true,
      })
      .returning();
    schoolAId = schoolA!.id;

    const [schoolB] = await db
      .insert(schools)
      .values({
        code: schoolBCode,
        name: "Raf Test Okulu B",
        city: "Düzce",
        district: "Merkez",
        kioskEnabled: true,
      })
      .returning();
    schoolBId = schoolB!.id;

    const [unitA] = await db
      .insert(libraryUnits)
      .values({ schoolId: schoolAId, name: "Ana Kütüphane", unitType: "main" })
      .returning();
    unitAId = unitA!.id;

    const [unitB] = await db
      .insert(libraryUnits)
      .values({ schoolId: schoolBId, name: "B Birimi", unitType: "main" })
      .returning();
    unitBId = unitB!.id;

    const [adminA] = await db
      .insert(users)
      .values({
        username: `shf_admin_a_${suffix}`,
        passwordHash,
        fullName: "Admin A",
      })
      .returning();
    adminAUserId = adminA!.id;

    const [adminB] = await db
      .insert(users)
      .values({
        username: `shf_admin_b_${suffix}`,
        passwordHash,
        fullName: "Admin B",
      })
      .returning();
    adminBUserId = adminB!.id;

    await db.insert(memberships).values([
      { schoolId: schoolAId, userId: adminAUserId, role: "school_admin" },
      { schoolId: schoolBId, userId: adminBUserId, role: "school_admin" },
    ]);

    const [studentA] = await db
      .insert(students)
      .values({
        schoolId: schoolAId,
        schoolNumber: `99${String(Math.floor(Math.random() * 9000) + 1000)}`,
        firstName: "Sentetik",
        lastName: "Ogrenci",
        grade: "10",
        section: "A",
      })
      .returning();
    studentAId = studentA!.id;

    const [cat] = await db
      .insert(catalogRecords)
      .values({
        isbn: "9789750719387",
        title: `Raf Kiosk Test Kitabı ${suffix}`,
        author: "Sentetik Yazar",
        deweyCode: "813.01",
        materialType: "book",
        language: "tr",
      })
      .returning();
    catalogRecordId = cat!.id;

    const [matA] = await db
      .insert(schoolMaterials)
      .values({
        schoolId: schoolAId,
        catalogRecordId,
        isLoanable: true,
      })
      .returning();
    materialAId = matA!.id;

    const loginA = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: {
        schoolCode: schoolACode,
        username: `shf_admin_a_${suffix}`,
        password: TEST_PASSWORD,
      },
    });
    expect(loginA.statusCode).toBe(200);
    adminAToken = (loginA.json() as { accessToken: string }).accessToken;

    const loginB = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: {
        schoolCode: schoolBCode,
        username: `shf_admin_b_${suffix}`,
        password: TEST_PASSWORD,
      },
    });
    expect(loginB.statusCode).toBe(200);
    adminBToken = (loginB.json() as { accessToken: string }).accessToken;
  });

  afterAll(async () => {
    try {
      const schoolIds = [schoolAId, schoolBId].filter(Boolean);
      const userIds = [adminAUserId, adminBUserId].filter(Boolean);
      if (schoolIds.length > 0) {
        await db.delete(auditLogs).where(inArray(auditLogs.schoolId, schoolIds));
        await db.delete(loans).where(inArray(loans.schoolId, schoolIds));
        await db.delete(copies).where(inArray(copies.schoolId, schoolIds));
        await db
          .delete(shelfLocations)
          .where(inArray(shelfLocations.schoolId, schoolIds));
        await db
          .delete(schoolMaterials)
          .where(inArray(schoolMaterials.schoolId, schoolIds));
        await db.delete(students).where(inArray(students.schoolId, schoolIds));
        await db
          .delete(libraryUnits)
          .where(inArray(libraryUnits.schoolId, schoolIds));
        await db
          .delete(refreshTokens)
          .where(inArray(refreshTokens.schoolId, schoolIds));
        await db
          .delete(memberships)
          .where(inArray(memberships.schoolId, schoolIds));
        await db.delete(schools).where(inArray(schools.id, schoolIds));
      }
      if (catalogRecordId) {
        await db
          .delete(catalogRecords)
          .where(eq(catalogRecords.id, catalogRecordId));
      }
      if (userIds.length > 0) {
        await db.delete(users).where(inArray(users.id, userIds));
      }
    } finally {
      if (app) await app.close();
      if (pool) await pool.end();
    }
  });

  it("creates D&R shelf batch grid A1..B2 idempotently", async () => {
    const first = await app.inject({
      method: "POST",
      url: "/api/v1/inventory/shelves/batch-grid",
      headers: { authorization: `Bearer ${adminAToken}` },
      payload: {
        libraryUnitId: unitAId,
        startRow: "A",
        endRow: "B",
        startCol: 1,
        endCol: 2,
      },
    });
    expect(first.statusCode).toBe(201);
    const firstBody = first.json() as {
      createdCount: number;
      skippedCount: number;
      shelves: Array<{ id: string; code: string }>;
    };
    expect(firstBody.createdCount).toBe(4);
    expect(firstBody.skippedCount).toBe(0);
    shelfB2Id = firstBody.shelves.find((s) => s.code === "B2")?.id ?? "";
    expect(shelfB2Id).toBeTruthy();

    // Idempotent re-run creates 0 and skips 4
    const second = await app.inject({
      method: "POST",
      url: "/api/v1/inventory/shelves/batch-grid",
      headers: { authorization: `Bearer ${adminAToken}` },
      payload: {
        libraryUnitId: unitAId,
        startRow: "A",
        endRow: "B",
        startCol: 1,
        endCol: 2,
      },
    });
    expect(second.statusCode).toBe(201);
    const secondBody = second.json() as {
      createdCount: number;
      skippedCount: number;
    };
    expect(secondBody.createdCount).toBe(0);
    expect(secondBody.skippedCount).toBe(4);
  });

  it("enforces tenant isolation on shelf assignment", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/inventory/shelves",
      headers: { authorization: `Bearer ${adminBToken}` },
      payload: { libraryUnitId: unitAId, code: "Z9" },
    });
    expect(res.statusCode).toBe(404);

    // School B cannot see School A shelves
    const listB = await app.inject({
      method: "GET",
      url: "/api/v1/inventory/shelves",
      headers: { authorization: `Bearer ${adminBToken}` },
    });
    expect(listB.statusCode).toBe(200);
    expect((listB.json() as { items: unknown[] }).items).toHaveLength(0);
  });

  it("assigns copy to shelf B2 and returns shelfLocation on circulation return", async () => {
    const createCopyRes = await app.inject({
      method: "POST",
      url: "/api/v1/copies",
      headers: { authorization: `Bearer ${adminAToken}` },
      payload: {
        schoolMaterialId: materialAId,
        unitId: unitAId,
        shelfLocationId: shelfB2Id,
        assetNumber: assetNumberA,
        donorNote: donorSecret,
      },
    });
    expect(createCopyRes.statusCode).toBe(201);
    const copyDto = createCopyRes.json() as {
      id: string;
      shelfLocation: { id: string; code: string; unitName: string } | null;
    };
    copyAId = copyDto.id;
    expect(copyDto.shelfLocation?.code).toBe("B2");

    // Checkout & Return -> return response MUST include shelfLocation.code === "B2"
    const checkoutRes = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/checkout",
      headers: { authorization: `Bearer ${adminAToken}` },
      payload: { studentId: studentAId, copyId: copyAId },
    });
    expect(checkoutRes.statusCode).toBe(201);

    const returnRes = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/return",
      headers: { authorization: `Bearer ${adminAToken}` },
      payload: { assetNumber: assetNumberA },
    });
    expect(returnRes.statusCode).toBe(200);
    const returnBody = returnRes.json() as {
      copy: { shelfLocation: { code: string; unitName: string } | null };
    };
    expect(returnBody.copy.shelfLocation?.code).toBe("B2");
    expect(returnBody.copy.shelfLocation?.unitName).toBe("Ana Kütüphane");
  });

  it("generates a valid offline A4 vector QR shelf sticker PDF", async () => {
    const pdfRes = await app.inject({
      method: "GET",
      url: `/api/v1/inventory/shelves/stickers-pdf?unitId=${unitAId}`,
      headers: { authorization: `Bearer ${adminAToken}` },
    });
    expect(pdfRes.statusCode).toBe(200);
    expect(pdfRes.headers["content-type"]).toContain("application/pdf");
    expect(pdfRes.rawPayload.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  });

  it("serves public KVKK-safe kiosk overview & search with zero PII and zero donorNote", async () => {
    const overviewRes = await app.inject({
      method: "GET",
      url: `/api/v1/kiosk/${schoolACode}/overview`,
    });
    expect(overviewRes.statusCode).toBe(200);
    const overview = overviewRes.json() as {
      schoolCode: string;
      shelves: Array<{ code: string }>;
      totalActiveMaterials: number;
    };
    expect(overview.schoolCode).toBe(schoolACode);
    expect(overview.shelves.some((s) => s.code === "B2")).toBe(true);
    expect(overview.totalActiveMaterials).toBe(1);

    const searchRes = await app.inject({
      method: "GET",
      url: `/api/v1/kiosk/${schoolACode}/search?shelf=B2`,
    });
    expect(searchRes.statusCode).toBe(200);
    const rawJson = searchRes.body;
    // Strict zero-PII & zero-donorNote assertions
    expect(rawJson).not.toContain(donorSecret);
    expect(rawJson).not.toContain("donorNote");
    expect(rawJson).not.toContain("Sentetik Ogrenci");
    expect(rawJson).not.toContain("studentId");

    const searchBody = searchRes.json() as {
      items: Array<{
        materialId: string;
        availableCopies: number;
        shelves: Array<{ code: string }>;
      }>;
    };
    expect(searchBody.items).toHaveLength(1);
    expect(searchBody.items[0]?.availableCopies).toBe(1);
    expect(searchBody.items[0]?.shelves[0]?.code).toBe("B2");

    // Cross-school isolation: School B kiosk must NOT see School A book
    const crossSearch = await app.inject({
      method: "GET",
      url: `/api/v1/kiosk/${schoolBCode}/search?shelf=B2`,
    });
    expect(crossSearch.statusCode).toBe(200);
    expect((crossSearch.json() as { items: unknown[] }).items).toHaveLength(0);
  });

  it("refuses NUL bytes anywhere in a public kiosk URL with 400", async () => {
    const kiosk = `/api/v1/kiosk/${schoolACode}`;
    for (const url of [
      "/api/v1/kiosk/%00/overview",
      `${kiosk}%00/overview`,
      `${kiosk}%00/search`,
      `${kiosk}/search?q=%00`,
      `${kiosk}/search?q=kitap%00`,
      `${kiosk}/search?shelf=B2%00`,
      `${kiosk}/materials/%00/cover`,
    ]) {
      const res = await app.inject({ method: "GET", url });
      expect(res.statusCode, url).toBe(400);
      expect(res.json(), url).toMatchObject({
        error: { code: "VALIDATION_ERROR" },
      });
    }

    // An escaped percent sign followed by zeros is ordinary text.
    const harmless = await app.inject({
      method: "GET",
      url: `${kiosk}/search?q=%2500`,
    });
    expect(harmless.statusCode).toBe(200);
  });

  it("disables public kiosk cleanly when kioskEnabled is turned off", async () => {
    const patchOff = await app.inject({
      method: "PATCH",
      url: "/api/v1/ops/policy",
      headers: { authorization: `Bearer ${adminAToken}` },
      payload: { kioskEnabled: false },
    });
    expect(patchOff.statusCode).toBe(200);

    const overviewOff = await app.inject({
      method: "GET",
      url: `/api/v1/kiosk/${schoolACode}/overview`,
    });
    expect(overviewOff.statusCode).toBe(404);

    const searchOff = await app.inject({
      method: "GET",
      url: `/api/v1/kiosk/${schoolACode}/search?shelf=B2`,
    });
    expect(searchOff.statusCode).toBe(404);

    // Restore
    const patchOn = await app.inject({
      method: "PATCH",
      url: "/api/v1/ops/policy",
      headers: { authorization: `Bearer ${adminAToken}` },
      payload: { kioskEnabled: true },
    });
    expect(patchOn.statusCode).toBe(200);

    // Confirm omitted kioskEnabled preserved on partial PATCH
    const partialPatch = await app.inject({
      method: "PATCH",
      url: "/api/v1/ops/policy",
      headers: { authorization: `Bearer ${adminAToken}` },
      payload: { loanPeriodDays: 21 },
    });
    expect(partialPatch.statusCode).toBe(200);
    expect(
      (partialPatch.json() as { policy: { kioskEnabled: boolean } }).policy
        .kioskEnabled,
    ).toBe(true);

    // Ensure unit B variable is referenced cleanly
    expect(unitBId).toBeTruthy();

    // Ensure audit logs recorded shelf actions
    const logs = await db
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.schoolId, schoolAId),
          inArray(auditLogs.action, [
            "SHELF_BATCH_CREATED",
            "SHELF_STICKERS_PDF_GENERATED",
          ]),
        ),
      );
    expect(logs.length).toBeGreaterThanOrEqual(2);
  });
});
