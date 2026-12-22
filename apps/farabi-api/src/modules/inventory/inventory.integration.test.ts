import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { buildApp } from "../../app";
import { loadConfig, type ApiConfig } from "../../config";
import {
  auditLogs,
  copies,
  createDbClient,
  libraryCards,
  libraryUnits,
  memberships,
  schoolMaterials,
  schools,
  students,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { hashPassword } from "../auth/crypto";

const TEST_ACCESS_SECRET = "test-jwt-access-secret-minimum-32-characters!!";
const TEST_REFRESH_SECRET = "test-jwt-refresh-secret-minimum-32-characters!!";
const SEED_PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";

describe("Inventory, Copies, Units & Barcode Lookup Integration (PostgreSQL 16)", () => {
  let app: FastifyInstance;
  let db: FarabiDatabase;
  let pool: pg.Pool;
  let config: ApiConfig;

  let librarianTokenA: string;
  let assistantTokenA: string;
  let studentTokenA: string;
  let librarianTokenB: string;

  let schoolAId: string;
  let schoolBId: string;
  let unitAId: string;
  let activeCardTokenA: string;
  let revokedCardTokenA: string;

  const suffix = String(Date.now()).slice(-6);

  async function loginAs(username: string, password = SEED_PASSWORD): Promise<string> {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username, password },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ accessToken: string }>();
    return body.accessToken;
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

    // 1. Authenticate seeded School A users
    librarianTokenA = await loginAs("synthetic.librarian");
    assistantTokenA = await loginAs("synthetic.student.assistant");
    studentTokenA = await loginAs("synthetic.student");

    const meRes = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(meRes.statusCode).toBe(200);
    schoolAId = meRes.json<{ user: { schoolId: string } }>().user.schoolId;

    // Fetch School A active unit
    const unitsRes = await app.inject({
      method: "GET",
      url: "/api/v1/units",
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(unitsRes.statusCode).toBe(200);
    const unitItems = unitsRes.json<{ items: Array<{ id: string }> }>().items;
    expect(unitItems.length).toBeGreaterThan(0);
    unitAId = unitItems[0]!.id;

    // Create synthetic student + active & revoked library cards in School A for barcode tests
    activeCardTokenA = `frb_card_active_${suffix}abcdef123456`;
    revokedCardTokenA = `frb_card_revoked_${suffix}abcdef123456`;

    const [studentActive] = await db
      .insert(students)
      .values({
        schoolId: schoolAId,
        schoolNumber: `TST-A-${suffix}`,
        firstName: "Sentetik",
        lastName: "Kartli",
        grade: "10",
        section: "A",
        isActive: true,
      })
      .returning();

    const [studentRevoked] = await db
      .insert(students)
      .values({
        schoolId: schoolAId,
        schoolNumber: `TST-R-${suffix}`,
        firstName: "Sentetik",
        lastName: "Iptal",
        grade: "11",
        section: "B",
        isActive: true,
      })
      .returning();

    await db.insert(libraryCards).values([
      {
        schoolId: schoolAId,
        studentId: studentActive!.id,
        cardToken: activeCardTokenA,
        status: "active",
      },
      {
        schoolId: schoolAId,
        studentId: studentRevoked!.id,
        cardToken: revokedCardTokenA,
        status: "revoked",
        revokedAt: new Date(),
      },
    ]);

    // 2. Create synthetic School B + librarian to verify strict multi-tenant isolation
    const [schoolB] = await db
      .insert(schools)
      .values({
        code: `TEST-SCH-B-${suffix}`,
        name: `Sentetik Okul B ${suffix}`,
        city: "Düzce",
        district: "Merkez",
      })
      .returning();
    schoolBId = schoolB!.id;

    await db.insert(libraryUnits).values({
      schoolId: schoolBId,
      name: "B Okulu Ana Kütüphane",
      unitType: "main",
      isActive: true,
    });

    const passwordHash = await hashPassword(SEED_PASSWORD);
    const [userB] = await db
      .insert(users)
      .values({
        username: `synthetic.librarian.b.${suffix}`,
        passwordHash,
        fullName: "Sentetik Kütüphaneci B",
        isActive: true,
      })
      .returning();

    await db.insert(memberships).values({
      schoolId: schoolBId,
      userId: userB!.id,
      role: "librarian",
      permissionsJson: {},
      isActive: true,
    });

    librarianTokenB = await loginAs(`synthetic.librarian.b.${suffix}`);
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it("enforces Material != Copy (2 copies under 1 material) and allows multiple editions with the same ISBN", async () => {
    const sharedIsbn = "9780306406157";

    const mat1Res = await app.inject({
      method: "POST",
      url: "/api/v1/materials",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        isbn: sharedIsbn,
        title: `Fizik 10 - 1. Baskı ${suffix}`,
        author: "Sentetik Yazar",
        editionNumber: 1,
        materialType: "book",
      },
    });
    expect(mat1Res.statusCode).toBe(201);
    const mat1 = mat1Res.json<{ schoolMaterialId: string; isLoanable: boolean }>();
    expect(mat1.isLoanable).toBe(true);

    const mat2Res = await app.inject({
      method: "POST",
      url: "/api/v1/materials",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        isbn: "0-306-40615-2", // ISBN-10 equivalent of 9780306406157
        title: `Fizik 10 - 2. Baskı ${suffix}`,
        author: "Sentetik Yazar",
        editionNumber: 2,
        materialType: "reference", // defaults isLoanable=false
      },
    });
    expect(mat2Res.statusCode).toBe(201);
    const mat2 = mat2Res.json<{ schoolMaterialId: string; isbn: string; isLoanable: boolean }>();
    expect(mat2.isbn).toBe(sharedIsbn);
    expect(mat2.isLoanable).toBe(false);

    // Add 2 distinct physical copies under mat1
    const copy1Res = await app.inject({
      method: "POST",
      url: "/api/v1/copies",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        schoolMaterialId: mat1.schoolMaterialId,
        unitId: unitAId,
        assetNumber: `man-${suffix}-a`,
      },
    });
    expect(copy1Res.statusCode).toBe(201);
    expect(copy1Res.json<{ assetNumber: string }>().assetNumber).toBe(
      `MAN-${suffix}-A`,
    );

    const copy2Res = await app.inject({
      method: "POST",
      url: "/api/v1/copies",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        schoolMaterialId: mat1.schoolMaterialId,
        unitId: unitAId,
        assetNumber: `man-${suffix}-b`,
      },
    });
    expect(copy2Res.statusCode).toBe(201);

    // Verify ISBN lookup returns both editions and mat1 has 2/2 copies
    const isbnLookup = await app.inject({
      method: "POST",
      url: "/api/v1/barcode/lookup",
      payload: { code: sharedIsbn },
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(isbnLookup.statusCode).toBe(200);
    const lookupBody = isbnLookup.json<{
      kind: string;
      materials: Array<{ schoolMaterialId: string; totalCopies: number }>;
    }>();
    expect(lookupBody.kind).toBe("ISBN_13");
    const foundMat1 = lookupBody.materials.find(
      (m) => m.schoolMaterialId === mat1.schoolMaterialId,
    );
    const foundMat2 = lookupBody.materials.find(
      (m) => m.schoolMaterialId === mat2.schoolMaterialId,
    );
    expect(foundMat1?.totalCopies).toBe(2);
    expect(foundMat2?.totalCopies).toBe(0);
  });

  it("auto-generates unique alphanumeric asset_number sequence without collisions", async () => {
    const matRes = await app.inject({
      method: "POST",
      url: "/api/v1/materials",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        title: `Otomatik Demirbaş Kitabı ${suffix}`,
        author: "Sentetik Yazar",
        materialType: "book",
      },
    });
    expect(matRes.statusCode).toBe(201);
    const { schoolMaterialId } = matRes.json<{ schoolMaterialId: string }>();

    const auto1Res = await app.inject({
      method: "POST",
      url: "/api/v1/copies",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        schoolMaterialId,
        unitId: unitAId,
        assetNumber: "",
      },
    });
    expect(auto1Res.statusCode).toBe(201);
    const auto1 = auto1Res.json<{ assetNumber: string }>().assetNumber;
    expect(auto1).toMatch(/^FRB-\d{6}$/);

    const auto2Res = await app.inject({
      method: "POST",
      url: "/api/v1/copies",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        schoolMaterialId,
        unitId: unitAId,
      },
    });
    expect(auto2Res.statusCode).toBe(201);
    const auto2 = auto2Res.json<{ assetNumber: string }>().assetNumber;
    expect(auto2).toMatch(/^FRB-\d{6}$/);
    expect(auto2).not.toBe(auto1);
  });

  it("blocks deleting material with active copies (409), allows soft-delete after copies are soft-deleted, and blocks manual loanStatus=loaned", async () => {
    const matRes = await app.inject({
      method: "POST",
      url: "/api/v1/materials",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        title: `Silme Testi Kitabı ${suffix}`,
        author: "Sentetik Yazar",
        materialType: "book",
      },
    });
    const { schoolMaterialId } = matRes.json<{ schoolMaterialId: string }>();

    const copyRes = await app.inject({
      method: "POST",
      url: "/api/v1/copies",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        schoolMaterialId,
        unitId: unitAId,
        assetNumber: `DEL-${suffix}-1`,
      },
    });
    const { id: copyId } = copyRes.json<{ id: string }>();

    // Disallow manual loanStatus = 'loaned'
    const manualLoanRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/copies/${copyId}`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: { loanStatus: "loaned" },
    });
    expect(manualLoanRes.statusCode).toBe(422);

    // Deleting material with active copy -> 409 MATERIAL_HAS_ACTIVE_COPIES
    const blockedDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/materials/${schoolMaterialId}`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(blockedDelete.statusCode).toBe(409);
    expect(blockedDelete.json<{ error: { code: string } }>().error.code).toBe(
      "MATERIAL_HAS_ACTIVE_COPIES",
    );

    // Soft-delete copy first
    const deleteCopyRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/copies/${copyId}`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(deleteCopyRes.statusCode).toBe(200);

    // Verify copy still exists in DB with deletedAt set (no hard delete)
    const [dbCopy] = await db
      .select({ deletedAt: copies.deletedAt })
      .from(copies)
      .where(and(eq(copies.id, copyId), eq(copies.schoolId, schoolAId)));
    expect(dbCopy?.deletedAt).not.toBeNull();

    // Now material soft-deletes cleanly
    const deleteMatRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/materials/${schoolMaterialId}`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(deleteMatRes.statusCode).toBe(200);

    // Verify audit log was written for MATERIAL_DELETED
    const logs = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.schoolId, schoolAId),
          eq(auditLogs.entityId, schoolMaterialId),
          eq(auditLogs.action, "MATERIAL_DELETED"),
        ),
      );
    expect(logs.length).toBeGreaterThanOrEqual(1);
  });

  it("enforces strict cross-school isolation between School A and School B", async () => {
    const matRes = await app.inject({
      method: "POST",
      url: "/api/v1/materials",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        title: `Okul A Gizli Kitabı ${suffix}`,
        author: "Sentetik Yazar",
        materialType: "book",
      },
    });
    const { schoolMaterialId } = matRes.json<{ schoolMaterialId: string }>();

    const assetCodeA = `ISO-${suffix}-1`;
    const copyRes = await app.inject({
      method: "POST",
      url: "/api/v1/copies",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        schoolMaterialId,
        unitId: unitAId,
        assetNumber: assetCodeA,
      },
    });
    const { id: copyId } = copyRes.json<{ id: string }>();

    // School B cannot read, update, or delete School A material/copy/unit
    const bReadMat = await app.inject({
      method: "GET",
      url: `/api/v1/materials/${schoolMaterialId}`,
      headers: { authorization: `Bearer ${librarianTokenB}` },
    });
    expect(bReadMat.statusCode).toBe(404);

    const bPatchUnit = await app.inject({
      method: "PATCH",
      url: `/api/v1/units/${unitAId}`,
      headers: { authorization: `Bearer ${librarianTokenB}` },
      payload: { name: "Ele Geçirilmiş Birim" },
    });
    expect(bPatchUnit.statusCode).toBe(404);

    const bDeleteCopy = await app.inject({
      method: "DELETE",
      url: `/api/v1/copies/${copyId}`,
      headers: { authorization: `Bearer ${librarianTokenB}` },
    });
    expect(bDeleteCopy.statusCode).toBe(404);

    // School B barcode lookup of School A asset code returns copy: null
    const bLookupAsset = await app.inject({
      method: "POST",
      url: "/api/v1/barcode/lookup",
      payload: { code: assetCodeA },
      headers: { authorization: `Bearer ${librarianTokenB}` },
    });
    expect(bLookupAsset.statusCode).toBe(200);
    expect(bLookupAsset.json<{ kind: string; copy: unknown }>().copy).toBeNull();

    // School B barcode lookup of School A student card returns 404 CARD_NOT_FOUND
    const bLookupCard = await app.inject({
      method: "POST",
      url: "/api/v1/barcode/lookup",
      payload: { code: activeCardTokenA },
      headers: { authorization: `Bearer ${librarianTokenB}` },
    });
    expect(bLookupCard.statusCode).toBe(404);
    expect(bLookupCard.json<{ error: { code: string } }>().error.code).toBe(
      "CARD_NOT_FOUND",
    );
  });

  it("handles active card, revoked card (403 CARD_REVOKED), and unknown barcodes cleanly", async () => {
    const activeRes = await app.inject({
      method: "POST",
      url: "/api/v1/barcode/lookup",
      payload: { code: activeCardTokenA },
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(activeRes.statusCode).toBe(200);
    const activeBody = activeRes.json<Record<string, unknown>>();
    expect(activeBody.kind).toBe("STUDENT_CARD");
    // Ensure raw card token is never echoed back
    expect(JSON.stringify(activeBody)).not.toContain(activeCardTokenA);

    const revokedRes = await app.inject({
      method: "POST",
      url: "/api/v1/barcode/lookup",
      payload: { code: revokedCardTokenA },
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(revokedRes.statusCode).toBe(403);
    expect(revokedRes.json<{ error: { code: string } }>().error.code).toBe(
      "CARD_REVOKED",
    );

    const badIsbnRes = await app.inject({
      method: "POST",
      url: "/api/v1/barcode/lookup",
      payload: { code: "9780306406158" },
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(badIsbnRes.statusCode).toBe(200);
    expect(badIsbnRes.json<{ kind: string }>().kind).toBe("UNKNOWN");
  });

  it("enforces RBAC for student and student_assistant roles", async () => {
    // Student can search catalog
    const studentCatalog = await app.inject({
      method: "GET",
      url: "/api/v1/catalog",
      headers: { authorization: `Bearer ${studentTokenA}` },
    });
    expect(studentCatalog.statusCode).toBe(200);
    const firstMaterialId = studentCatalog.json<{
      items: Array<{ schoolMaterialId: string }>;
    }>().items[0]?.schoolMaterialId;

    if (firstMaterialId) {
      const studentDetail = await app.inject({
        method: "GET",
        url: `/api/v1/materials/${firstMaterialId}`,
        headers: { authorization: `Bearer ${studentTokenA}` },
      });
      expect(studentDetail.statusCode).toBe(200);
      expect(
        studentDetail.json<{ copies?: unknown }>().copies,
      ).toBeUndefined();
    }

    // Student gets 403 on barcode lookup and mutations
    const studentBarcode = await app.inject({
      method: "POST",
      url: "/api/v1/barcode/lookup",
      payload: { code: "FRB-000001" },
      headers: { authorization: `Bearer ${studentTokenA}` },
    });
    expect(studentBarcode.statusCode).toBe(403);

    const studentCreateMat = await app.inject({
      method: "POST",
      url: "/api/v1/materials",
      headers: { authorization: `Bearer ${studentTokenA}` },
      payload: {
        title: "Yetkisiz Kitap",
        author: "Test",
        materialType: "book",
      },
    });
    expect(studentCreateMat.statusCode).toBe(403);

    // student_assistant can scan barcodes, but not browse units or copies
    const assistantUnits = await app.inject({
      method: "GET",
      url: "/api/v1/units",
      headers: { authorization: `Bearer ${assistantTokenA}` },
    });
    expect(assistantUnits.statusCode).toBe(403);

    const assistantCopies = await app.inject({
      method: "GET",
      url: "/api/v1/copies",
      headers: { authorization: `Bearer ${assistantTokenA}` },
    });
    expect(assistantCopies.statusCode).toBe(403);

    const assistantBarcode = await app.inject({
      method: "POST",
      url: "/api/v1/barcode/lookup",
      payload: { code: "FRB-000001" },
      headers: { authorization: `Bearer ${assistantTokenA}` },
    });
    expect(assistantBarcode.statusCode).toBe(200);

    // student_assistant gets 403 on create/update/delete mutations
    const assistantCreateUnit = await app.inject({
      method: "POST",
      url: "/api/v1/units",
      headers: { authorization: `Bearer ${assistantTokenA}` },
      payload: { name: "Yetkisiz Birim", unitType: "storage" },
    });
    expect(assistantCreateUnit.statusCode).toBe(403);

    const assistantCreateMat = await app.inject({
      method: "POST",
      url: "/api/v1/materials",
      headers: { authorization: `Bearer ${assistantTokenA}` },
      payload: {
        title: "Yetkisiz Asistan Kitabı",
        author: "Test",
        materialType: "book",
      },
    });
    expect(assistantCreateMat.statusCode).toBe(403);
  });

  it("triggers copy-on-write when editing a shared catalog_record_id across schools", async () => {
    const sharedTitle = `Ortak Katalog Eseri ${suffix}`;
    const sharedAuthor = "Ortak Sentetik Yazar";

    const createResA = await app.inject({
      method: "POST",
      url: "/api/v1/materials",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        title: sharedTitle,
        author: sharedAuthor,
        materialType: "book",
      },
    });
    expect(createResA.statusCode).toBe(201);
    const matA = createResA.json<{
      schoolMaterialId: string;
      catalogRecordId: string;
    }>();

    // Link School B directly to the same catalog_record_id to simulate a shared bibliographic record
    const [matB] = await db
      .insert(schoolMaterials)
      .values({
        schoolId: schoolBId,
        catalogRecordId: matA.catalogRecordId,
        isLoanable: true,
      })
      .returning({ id: schoolMaterials.id });
    expect(matB).toBeDefined();

    // School A updates title & author
    const updatedTitle = `Okul A Güncellenmiş Başlık ${suffix}`;
    const updatedAuthor = "Okul A Yeni Yazar";
    const patchResA = await app.inject({
      method: "PATCH",
      url: `/api/v1/materials/${matA.schoolMaterialId}`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        title: updatedTitle,
        author: updatedAuthor,
      },
    });
    expect(patchResA.statusCode).toBe(200);
    const patchedA = patchResA.json<{
      catalogRecordId: string;
      title: string;
      author: string;
    }>();
    expect(patchedA.title).toBe(updatedTitle);
    expect(patchedA.author).toBe(updatedAuthor);
    expect(patchedA.catalogRecordId).not.toBe(matA.catalogRecordId);

    // School B must still see the untouched original bibliographic record
    const readResB = await app.inject({
      method: "GET",
      url: `/api/v1/materials/${matB!.id}`,
      headers: { authorization: `Bearer ${librarianTokenB}` },
    });
    expect(readResB.statusCode).toBe(200);
    const readB = readResB.json<{
      catalogRecordId: string;
      title: string;
      author: string;
    }>();
    expect(readB.catalogRecordId).toBe(matA.catalogRecordId);
    expect(readB.title).toBe(sharedTitle);
    expect(readB.author).toBe(sharedAuthor);
  });

  it("blocks setting loanStatus='reserved' (422) and mutating an existing 'reserved' copy's loanStatus (409)", async () => {
    const matRes = await app.inject({
      method: "POST",
      url: "/api/v1/materials",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        title: `Rezerve Koruma Testi ${suffix}`,
        author: "Sentetik Yazar",
        materialType: "book",
      },
    });
    expect(matRes.statusCode).toBe(201);
    const { schoolMaterialId } = matRes.json<{ schoolMaterialId: string }>();

    const copyRes = await app.inject({
      method: "POST",
      url: "/api/v1/copies",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        schoolMaterialId,
        unitId: unitAId,
        assetNumber: `RSV-${suffix}-1`,
      },
    });
    expect(copyRes.statusCode).toBe(201);
    const { id: copyId } = copyRes.json<{ id: string }>();

    // Attempt to manually set loanStatus = "reserved" -> 422 INVALID_LOAN_STATUS_TRANSITION
    const setReservedRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/copies/${copyId}`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: { loanStatus: "reserved" },
    });
    expect(setReservedRes.statusCode).toBe(422);
    expect(setReservedRes.json<{ error: { code: string } }>().error.code).toBe(
      "INVALID_LOAN_STATUS_TRANSITION",
    );

    // Simulate reservation workflow placing copy into "reserved"
    await db
      .update(copies)
      .set({ loanStatus: "reserved" })
      .where(and(eq(copies.id, copyId), eq(copies.schoolId, schoolAId)));

    // Attempt to manually mutate an existing "reserved" copy's loanStatus -> 409 COPY_STATUS_LOCKED
    const mutateReservedRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/copies/${copyId}`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: { loanStatus: "available" },
    });
    expect(mutateReservedRes.statusCode).toBe(409);
    expect(mutateReservedRes.json<{ error: { code: string } }>().error.code).toBe(
      "COPY_STATUS_LOCKED",
    );
  });

  it("redacts rawCode to [GİZLENDİ] on 11-digit numeric strings and malformed card token prefixes", async () => {
    const elevenDigitRes = await app.inject({
      method: "POST",
      url: "/api/v1/barcode/lookup",
      payload: { code: "12345678901" },
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(elevenDigitRes.statusCode).toBe(200);
    const elevenDigitBody = elevenDigitRes.json<{ kind: string; rawCode: string }>();
    expect(elevenDigitBody.kind).toBe("UNKNOWN");
    expect(elevenDigitBody.rawCode).toBe("[GİZLENDİ]");

    const malformedFrbRes = await app.inject({
      method: "POST",
      url: "/api/v1/barcode/lookup",
      payload: { code: "frb_card_short" },
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(malformedFrbRes.statusCode).toBe(200);
    const malformedFrbBody = malformedFrbRes.json<{
      kind: string;
      rawCode: string;
    }>();
    expect(malformedFrbBody.kind).toBe("UNKNOWN");
    expect(malformedFrbBody.rawCode).toBe("[GİZLENDİ]");

    const malformedFcRes = await app.inject({
      method: "POST",
      url: "/api/v1/barcode/lookup",
      payload: { code: "fc-abc123" },
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(malformedFcRes.statusCode).toBe(200);
    const malformedFcBody = malformedFcRes.json<{
      kind: string;
      rawCode: string;
    }>();
    expect(malformedFcBody.kind).toBe("UNKNOWN");
    expect(malformedFcBody.rawCode).toBe("[GİZLENDİ]");
  });
});
