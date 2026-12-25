import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import {
  kioskOverviewDtoSchema,
  kioskSearchResponseSchema,
  kioskShelfResponseSchema,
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

    const shelf = kioskShelfResponseSchema.parse(searchRes.json());
    expect(shelf.shelfCode).toBe("B2");
    expect(shelf.available.items.map((item) => item.materialId)).toEqual([
      materialAId,
    ]);
    expect(shelf.onLoan).toEqual({ items: [], total: 0 });

    // Cross-school isolation: School B kiosk must NOT see School A book
    const crossSearch = await app.inject({
      method: "GET",
      url: `/api/v1/kiosk/${schoolBCode}/search?shelf=B2`,
    });
    expect(crossSearch.statusCode).toBe(200);
    expect(crossSearch.json()).toEqual({
      schoolCode: schoolBCode,
      shelfCode: "B2",
      available: { items: [], total: 0 },
      onLoan: { items: [], total: 0 },
    });
  });

  describe("shelf lookup split into available and on-loan copies", () => {
    const loanedDonor = "Odunc Nusha Bagiscisi Test";
    const titles = {
      onShelf: `Rafta Duran ${suffix}`,
      student: `Ogrencide Olan ${suffix}`,
      teacher: `Ogretmende Olan ${suffix}`,
      excluded: `Listelenmeyen ${suffix}`,
      reference: `Basvuru Kaynagi ${suffix}`,
      schoolB: `B Okulu Kitabi ${suffix}`,
    };
    const recordIds: string[] = [];
    let onShelfMaterialId = "";
    let studentMaterialId = "";
    let teacherMaterialId = "";
    let studentLoanId = "";
    let assetCounter = 0;

    async function addMaterial(
      schoolId: string,
      title: string,
      values: Partial<typeof schoolMaterials.$inferInsert> = {},
    ) {
      const [record] = await db
        .insert(catalogRecords)
        .values({ title, author: "Sentetik Yazar", materialType: "book" })
        .returning();
      recordIds.push(record!.id);
      const [material] = await db
        .insert(schoolMaterials)
        .values({ schoolId, catalogRecordId: record!.id, ...values })
        .returning();
      return material!.id;
    }

    async function addCopy(
      schoolMaterialId: string,
      values: Partial<typeof copies.$inferInsert> = {},
    ) {
      assetCounter += 1;
      const [copy] = await db
        .insert(copies)
        .values({
          schoolId: schoolAId,
          unitId: unitAId,
          shelfLocationId: shelfB2Id,
          schoolMaterialId,
          assetNumber: `SPLIT-${assetCounter}`,
          ...values,
        })
        .returning();
      return copy!.id;
    }

    async function addLoan(
      copyId: string,
      values: Partial<typeof loans.$inferInsert> = {},
    ) {
      const [loan] = await db
        .insert(loans)
        .values({
          schoolId: schoolAId,
          copyId,
          studentId: studentAId,
          checkedOutBy: adminAUserId,
          academicYear: "2026-2027",
          loanedAt: new Date("2027-01-01T09:00:00Z"),
          dueAt: new Date("2027-01-15T09:00:00Z"),
          ...values,
        })
        .returning();
      return loan!.id;
    }

    async function lookUp(query: string, schoolCode = schoolACode) {
      const res = await app.inject({
        method: "GET",
        url: `/api/v1/kiosk/${schoolCode}/search?${query}`,
      });
      expect(res.statusCode).toBe(200);
      return res;
    }

    beforeAll(async () => {
      onShelfMaterialId = await addMaterial(schoolAId, titles.onShelf);
      await addCopy(onShelfMaterialId, { donorNote: donorSecret });

      studentMaterialId = await addMaterial(schoolAId, titles.student);
      const studentCopyId = await addCopy(studentMaterialId, {
        loanStatus: "loaned",
        donorNote: loanedDonor,
        notes: "Gizli personel notu",
      });
      // An earlier, closed loan of the same copy must not show up.
      await addLoan(studentCopyId, {
        dueAt: new Date("2027-01-08T09:00:00Z"),
        returnedAt: new Date("2027-01-05T09:00:00Z"),
      });
      // 22:30 UTC is already the next day in Türkiye.
      studentLoanId = await addLoan(studentCopyId, {
        dueAt: new Date("2027-01-19T22:30:00Z"),
      });

      teacherMaterialId = await addMaterial(schoolAId, titles.teacher);
      await addLoan(await addCopy(teacherMaterialId, { loanStatus: "loaned" }), {
        studentId: null,
        borrowerUserId: adminAUserId,
        dueAt: new Date("2027-02-03T09:00:00Z"),
      });

      const excludedId = await addMaterial(schoolAId, titles.excluded);
      const lostCopyId = await addCopy(excludedId, { loanStatus: "lost" });
      await addLoan(lostCopyId, {
        returnedAt: new Date("2027-01-10T09:00:00Z"),
        lostAt: new Date("2027-01-10T09:00:00Z"),
      });
      await addCopy(excludedId, { loanStatus: "withdrawn" });
      await addCopy(excludedId, { loanStatus: "reserved" });
      await addCopy(excludedId, { condition: "damaged" });
      await addCopy(excludedId, { condition: "under_repair" });
      await addCopy(excludedId, { deletedAt: new Date() });
      await addLoan(
        await addCopy(excludedId, { loanStatus: "loaned", condition: "damaged" }),
      );
      // Belongs to no shelf.
      await addCopy(excludedId, { shelfLocationId: null });
      await addCopy(
        await addMaterial(schoolAId, titles.reference, { isLoanable: false }),
      );
      await addCopy(
        await addMaterial(schoolAId, titles.excluded, { deletedAt: new Date() }),
      );

      const [shelfB] = await db
        .insert(shelfLocations)
        .values({ schoolId: schoolBId, libraryUnitId: unitBId, code: "B2" })
        .returning();
      await addCopy(await addMaterial(schoolBId, titles.schoolB), {
        schoolId: schoolBId,
        unitId: unitBId,
        shelfLocationId: shelfB!.id,
      });
    });

    afterAll(async () => {
      await db.delete(loans).where(eq(loans.schoolId, schoolAId));
      const materialIds = (
        await db
          .select({ id: schoolMaterials.id })
          .from(schoolMaterials)
          .where(inArray(schoolMaterials.catalogRecordId, recordIds))
      ).map((row) => row.id);
      await db
        .delete(copies)
        .where(inArray(copies.schoolMaterialId, materialIds));
      await db
        .delete(schoolMaterials)
        .where(inArray(schoolMaterials.id, materialIds));
      await db
        .delete(catalogRecords)
        .where(inArray(catalogRecords.id, recordIds));
    });

    it("lists borrowable copies and copies on loan apart, soonest return first", async () => {
      const shelf = kioskShelfResponseSchema.parse(
        (await lookUp("shelf=b2")).json(),
      );
      expect(shelf.available.total).toBe(2);
      expect(
        shelf.available.items.map((item) => item.materialId).sort(),
      ).toEqual([materialAId, onShelfMaterialId].sort());
      expect(shelf.onLoan.total).toBe(2);
      expect(
        shelf.onLoan.items.map((item) => [item.materialId, item.dueDate]),
      ).toEqual([
        [studentMaterialId, "2027-01-20"],
        [teacherMaterialId, "2027-02-03"],
      ]);
    });

    it("leaves out lost, withdrawn, reserved, damaged, deleted, unshelved and reference copies", async () => {
      const { body } = await lookUp("shelf=B2");
      expect(body).not.toContain(titles.excluded);
      expect(body).not.toContain(titles.reference);
    });

    it("returns only book fields and the return date, never borrower, loan or donor data", async () => {
      const res = await lookUp("shelf=B2");
      const json = res.json<{
        available: { items: object[] };
        onLoan: { items: object[] };
      }>();
      const bookKeys = [
        "author",
        "coverVersion",
        "hasCover",
        "materialId",
        "shelfCode",
        "title",
      ];
      expect(Object.keys(json).sort()).toEqual([
        "available",
        "onLoan",
        "schoolCode",
        "shelfCode",
      ]);
      for (const item of json.available.items) {
        expect(Object.keys(item).sort()).toEqual(bookKeys);
      }
      for (const item of json.onLoan.items) {
        expect(Object.keys(item).sort()).toEqual([...bookKeys, "dueDate"].sort());
      }
      for (const secret of [
        donorSecret,
        loanedDonor,
        "Gizli personel notu",
        "Ogrenci\"",
        "Admin A",
        "SPLIT-",
        studentAId,
        adminAUserId,
        studentLoanId,
      ]) {
        expect(res.body).not.toContain(secret);
      }
    });

    it("keeps schools with the same shelf code apart", async () => {
      expect((await lookUp("shelf=B2")).body).not.toContain(titles.schoolB);
      const other = kioskShelfResponseSchema.parse(
        (await lookUp("shelf=B2", schoolBCode)).json(),
      );
      expect(other.available.items.map((item) => item.title)).toEqual([
        titles.schoolB,
      ]);
      expect(other.onLoan.total).toBe(0);
    });

    it("narrows both groups by the search text and reports totals beyond the limit", async () => {
      const found = kioskShelfResponseSchema.parse(
        (await lookUp(`shelf=B2&q=${encodeURIComponent(titles.student)}`)).json(),
      );
      expect(found.available.total).toBe(0);
      expect(found.onLoan.items.map((item) => item.title)).toEqual([
        titles.student,
      ]);

      const limited = kioskShelfResponseSchema.parse(
        (await lookUp("shelf=B2&limit=1")).json(),
      );
      expect(limited.available.items).toHaveLength(1);
      expect(limited.available.total).toBe(2);
      expect(limited.onLoan.items).toHaveLength(1);
      expect(limited.onLoan.total).toBe(2);
    });

    it("matches shelf-overview bookCount with shelf-detail total (available + onLoan)", async () => {
      const overviewRes = await app.inject({
        method: "GET",
        url: `/api/v1/kiosk/${schoolACode}/overview`,
      });
      expect(overviewRes.statusCode).toBe(200);
      const overview = kioskOverviewDtoSchema.parse(overviewRes.json());
      const shelfB2 = overview.shelves.find((s) => s.code === "B2");
      expect(shelfB2).toBeDefined();

      const shelf = kioskShelfResponseSchema.parse(
        (await lookUp("shelf=B2")).json(),
      );
      expect(shelfB2!.bookCount).toBe(shelf.available.total + shelf.onLoan.total);
      expect(shelfB2!.bookCount).toBe(4);
    });
  });

  describe("kiosk count consistency when lost and damaged copies exist", () => {
    const recordIds: string[] = [];
    const mixedTitle = `Karma Nusha Kitabi ${suffix}`;
    const onlyUnusableTitle = `Sadece Kayip Hasarli Kitap ${suffix}`;
    const lostOnlyAsset = `LOST-ONLY-${suffix}`;
    const damagedOnlyAsset = `DMG-ONLY-${suffix}`;
    let shelfA1Id = "";
    let mixedMaterialId = "";
    let onlyUnusableMaterialId = "";

    beforeAll(async () => {
      const [shelfA1] = await db
        .select({ id: shelfLocations.id })
        .from(shelfLocations)
        .where(
          and(
            eq(shelfLocations.schoolId, schoolAId),
            eq(shelfLocations.code, "A1"),
          ),
        )
        .limit(1);
      shelfA1Id = shelfA1!.id;

      const [mixedRecord] = await db
        .insert(catalogRecords)
        .values({
          title: mixedTitle,
          author: "Sentetik Yazar",
          materialType: "book",
        })
        .returning();
      recordIds.push(mixedRecord!.id);

      const [mixedMat] = await db
        .insert(schoolMaterials)
        .values({
          schoolId: schoolAId,
          catalogRecordId: mixedRecord!.id,
          isLoanable: true,
        })
        .returning();
      mixedMaterialId = mixedMat!.id;

      // 1 available (good), 1 loaned (good + open loan), 1 lost, 1 damaged (available), 1 under_repair, 1 loaned+damaged
      const [availCopy, loanedCopy, lostCopy, , , loanedDamagedCopy] = await db
        .insert(copies)
        .values([
          {
            schoolId: schoolAId,
            unitId: unitAId,
            shelfLocationId: shelfA1Id,
            schoolMaterialId: mixedMaterialId,
            assetNumber: `MIX-AVAIL-${suffix}`,
            loanStatus: "available",
            condition: "good",
          },
          {
            schoolId: schoolAId,
            unitId: unitAId,
            shelfLocationId: shelfA1Id,
            schoolMaterialId: mixedMaterialId,
            assetNumber: `MIX-LOAN-${suffix}`,
            loanStatus: "loaned",
            condition: "good",
          },
          {
            schoolId: schoolAId,
            unitId: unitAId,
            shelfLocationId: shelfA1Id,
            schoolMaterialId: mixedMaterialId,
            assetNumber: `MIX-LOST-${suffix}`,
            loanStatus: "lost",
            condition: "good",
          },
          {
            schoolId: schoolAId,
            unitId: unitAId,
            shelfLocationId: shelfA1Id,
            schoolMaterialId: mixedMaterialId,
            assetNumber: `MIX-DMG-${suffix}`,
            loanStatus: "available",
            condition: "damaged",
          },
          {
            schoolId: schoolAId,
            unitId: unitAId,
            shelfLocationId: shelfA1Id,
            schoolMaterialId: mixedMaterialId,
            assetNumber: `MIX-REP-${suffix}`,
            loanStatus: "available",
            condition: "under_repair",
          },
          {
            schoolId: schoolAId,
            unitId: unitAId,
            shelfLocationId: shelfA1Id,
            schoolMaterialId: mixedMaterialId,
            assetNumber: `MIX-LDMG-${suffix}`,
            loanStatus: "loaned",
            condition: "damaged",
          },
        ])
        .returning();
      expect(availCopy?.id).toBeTruthy();

      await db.insert(loans).values([
        {
          schoolId: schoolAId,
          copyId: loanedCopy!.id,
          studentId: studentAId,
          checkedOutBy: adminAUserId,
          academicYear: "2026-2027",
          loanedAt: new Date("2027-01-01T09:00:00Z"),
          dueAt: new Date("2027-01-20T09:00:00Z"),
        },
        {
          schoolId: schoolAId,
          copyId: lostCopy!.id,
          studentId: studentAId,
          checkedOutBy: adminAUserId,
          academicYear: "2026-2027",
          loanedAt: new Date("2027-01-01T09:00:00Z"),
          dueAt: new Date("2027-01-10T09:00:00Z"),
          returnedAt: new Date("2027-01-12T09:00:00Z"),
          lostAt: new Date("2027-01-12T09:00:00Z"),
        },
        {
          schoolId: schoolAId,
          copyId: loanedDamagedCopy!.id,
          studentId: studentAId,
          checkedOutBy: adminAUserId,
          academicYear: "2026-2027",
          loanedAt: new Date("2027-01-01T09:00:00Z"),
          dueAt: new Date("2027-01-22T09:00:00Z"),
        },
      ]);

      // A title whose ONLY copies are lost and damaged
      const [onlyRecord] = await db
        .insert(catalogRecords)
        .values({
          title: onlyUnusableTitle,
          author: "Sentetik Yazar",
          materialType: "book",
        })
        .returning();
      recordIds.push(onlyRecord!.id);

      const [onlyMat] = await db
        .insert(schoolMaterials)
        .values({
          schoolId: schoolAId,
          catalogRecordId: onlyRecord!.id,
          isLoanable: true,
        })
        .returning();
      onlyUnusableMaterialId = onlyMat!.id;

      await db.insert(copies).values([
        {
          schoolId: schoolAId,
          unitId: unitAId,
          shelfLocationId: shelfA1Id,
          schoolMaterialId: onlyUnusableMaterialId,
          assetNumber: lostOnlyAsset,
          loanStatus: "lost",
          condition: "good",
        },
        {
          schoolId: schoolAId,
          unitId: unitAId,
          shelfLocationId: shelfA1Id,
          schoolMaterialId: onlyUnusableMaterialId,
          assetNumber: damagedOnlyAsset,
          loanStatus: "available",
          condition: "damaged",
        },
      ]);
    });

    afterAll(async () => {
      const materialIds = [mixedMaterialId, onlyUnusableMaterialId].filter(
        Boolean,
      );
      if (materialIds.length > 0) {
        const copyRows = await db
          .select({ id: copies.id })
          .from(copies)
          .where(inArray(copies.schoolMaterialId, materialIds));
        const copyIds = copyRows.map((c) => c.id);
        if (copyIds.length > 0) {
          await db.delete(loans).where(inArray(loans.copyId, copyIds));
          await db.delete(copies).where(inArray(copies.id, copyIds));
        }
        await db
          .delete(schoolMaterials)
          .where(inArray(schoolMaterials.id, materialIds));
      }
      if (recordIds.length > 0) {
        await db
          .delete(catalogRecords)
          .where(inArray(catalogRecords.id, recordIds));
      }
    });

    it("reports identical totals across kiosk overview, general search, and shelf detail", async () => {
      const [overviewRes, searchMixedRes, shelfDetailRes] = await Promise.all([
        app.inject({
          method: "GET",
          url: `/api/v1/kiosk/${schoolACode}/overview`,
        }),
        app.inject({
          method: "GET",
          url: `/api/v1/kiosk/${schoolACode}/search?q=${encodeURIComponent(mixedTitle)}`,
        }),
        app.inject({
          method: "GET",
          url: `/api/v1/kiosk/${schoolACode}/search?shelf=A1`,
        }),
      ]);

      expect(overviewRes.statusCode).toBe(200);
      expect(searchMixedRes.statusCode).toBe(200);
      expect(shelfDetailRes.statusCode).toBe(200);

      const overview = kioskOverviewDtoSchema.parse(overviewRes.json());
      const searchMixed = kioskSearchResponseSchema.parse(searchMixedRes.json());
      const shelfDetail = kioskShelfResponseSchema.parse(shelfDetailRes.json());

      // Shelf detail: 1 available + 1 onLoan = 2 total (lost, damaged, under_repair excluded)
      expect(shelfDetail.available.total).toBe(1);
      expect(shelfDetail.onLoan.total).toBe(1);

      // Overview: shelf A1 bookCount === 2 (matches shelf detail total)
      const shelfA1 = overview.shelves.find((s) => s.code === "A1");
      expect(shelfA1?.bookCount).toBe(2);

      // General search: availableCopies === 1, totalCopies === 2, shelf A1 summary === 1/2
      expect(searchMixed.items).toHaveLength(1);
      const item = searchMixed.items[0]!;
      expect(item.materialId).toBe(mixedMaterialId);
      expect(item.availableCopies).toBe(1);
      expect(item.totalCopies).toBe(2);
      expect(item.shelves).toEqual([
        {
          code: "A1",
          label: null,
          unitName: "Ana Kütüphane",
          availableCount: 1,
          totalCount: 2,
        },
      ]);

      // Zero-PII & zero lost/damaged status exposure across all three responses
      for (const rawBody of [
        overviewRes.body,
        searchMixedRes.body,
        shelfDetailRes.body,
      ]) {
        expect(rawBody).not.toContain("Sentetik Ogrenci");
        expect(rawBody).not.toContain("studentId");
        expect(rawBody).not.toContain('"lost"');
        expect(rawBody).not.toContain('"damaged"');
        expect(rawBody).not.toContain('"under_repair"');
      }
    });

    it("does not inflate counts for a title whose only copies are lost or damaged", async () => {
      const searchRes = await app.inject({
        method: "GET",
        url: `/api/v1/kiosk/${schoolACode}/search?q=${encodeURIComponent(onlyUnusableTitle)}`,
      });
      expect(searchRes.statusCode).toBe(200);
      const parsed = kioskSearchResponseSchema.parse(searchRes.json());
      expect(parsed.items).toHaveLength(1);
      expect(parsed.items[0]!.materialId).toBe(onlyUnusableMaterialId);
      expect(parsed.items[0]!.availableCopies).toBe(0);
      expect(parsed.items[0]!.totalCopies).toBe(0);
      expect(parsed.items[0]!.shelves).toEqual([]);

      // Searching by the asset number of a lost or damaged copy must not match in kiosk
      for (const asset of [lostOnlyAsset, damagedOnlyAsset]) {
        const assetRes = await app.inject({
          method: "GET",
          url: `/api/v1/kiosk/${schoolACode}/search?q=${encodeURIComponent(asset)}`,
        });
        expect(assetRes.statusCode).toBe(200);
        const assetParsed = kioskSearchResponseSchema.parse(assetRes.json());
        expect(assetParsed.items).toHaveLength(0);
      }
    });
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
