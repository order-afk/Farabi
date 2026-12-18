import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { PDFDocument } from "pdf-lib";
import type pg from "pg";
import { readSheet } from "read-excel-file/node";
import writeXlsxFile, { type Row } from "write-excel-file/node";
import { MEB_TRANSFER_HEADERS } from "@farabi/shared";
import { buildApp } from "../../app";
import { loadConfig, type ApiConfig } from "../../config";
import {
  auditLogs,
  catalogRecords,
  copies,
  createDbClient,
  libraryUnits,
  memberships,
  schoolMaterials,
  schools,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { hashPassword } from "../auth/crypto";
import { sanitizeExcelFormulaCell } from "../meb-transfer/service";

const TEST_ACCESS_SECRET = "test-jwt-access-secret-minimum-32-characters!!";
const TEST_REFRESH_SECRET = "test-jwt-refresh-secret-minimum-32-characters!!";
const SEED_PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";
const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function buildMultipartPayload(
  filename: string,
  contentType: string,
  content: Buffer,
): { payload: Buffer; boundary: string } {
  const boundary = `----FarabiTestBoundary${Date.now()}`;
  const header = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
      `Content-Type: ${contentType}\r\n\r\n`,
    "utf8",
  );
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  return {
    payload: Buffer.concat([header, content, footer]),
    boundary,
  };
}

describe("MEB 6-Column Excel Bridge & Offline Label PDF Integration (PostgreSQL 16)", () => {
  let app: FastifyInstance;
  let db: FarabiDatabase;
  let pool: pg.Pool;
  let config: ApiConfig;

  let librarianTokenA: string;
  let assistantTokenA: string;
  let studentTokenA: string;
  let teacherTokenA: string;
  let librarianTokenB: string;

  let schoolAId: string;
  let schoolBId: string;
  let unitAId: string;
  let unitBId: string;
  let schoolBCopyId: string;
  let createdMaterialIdsA: string[] = [];

  const suffix = String(Date.now()).slice(-6);
  const teacherUsername = `synthetic.teacher.trf.${suffix}`;
  const schoolBUsername = `synthetic.lib.b.trf.${suffix}`;

  async function loginAs(
    username: string,
    password = SEED_PASSWORD,
  ): Promise<string> {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username, password },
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

    // Authenticate School A seeded users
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

    const unitsRes = await app.inject({
      method: "GET",
      url: "/api/v1/units",
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(unitsRes.statusCode).toBe(200);
    unitAId = unitsRes.json<{ items: Array<{ id: string }> }>().items[0]!.id;

    // Create a synthetic teacher in School A for RBAC verification
    const pwHash = await hashPassword(SEED_PASSWORD);
    const [teacherUser] = await db
      .insert(users)
      .values({
        username: teacherUsername,
        passwordHash: pwHash,
        fullName: "Sentetik Öğretmen",
        isActive: true,
      })
      .returning({ id: users.id });

    await db.insert(memberships).values({
      schoolId: schoolAId,
      userId: teacherUser!.id,
      role: "teacher",
      isActive: true,
    });
    teacherTokenA = await loginAs(teacherUsername);

    // Create isolated synthetic School B with a book and copy
    const [schoolB] = await db
      .insert(schools)
      .values({
        code: `TRFB${suffix}`,
        name: "Sentetik Transfer Okul B",
        city: "Düzce",
        district: "Merkez",
      })
      .returning({ id: schools.id });
    schoolBId = schoolB!.id;

    const [unitB] = await db
      .insert(libraryUnits)
      .values({
        schoolId: schoolBId,
        name: "Okul B Ana Birim",
        unitType: "main",
        isActive: true,
      })
      .returning({ id: libraryUnits.id });
    unitBId = unitB!.id;

    const [userB] = await db
      .insert(users)
      .values({
        username: schoolBUsername,
        passwordHash: pwHash,
        fullName: "Sentetik Kütüphaneci B",
        isActive: true,
      })
      .returning({ id: users.id });

    await db.insert(memberships).values({
      schoolId: schoolBId,
      userId: userB!.id,
      role: "librarian",
      isActive: true,
    });
    librarianTokenB = await loginAs(schoolBUsername);

    const [catB] = await db
      .insert(catalogRecords)
      .values({
        isbn: "9789750719387",
        title: `OKUL_B_GIZLI_${suffix}`,
        author: "Gizli Yazar B",
        publisher: "Okul B Yayınevi",
        publicationYear: 2023,
        materialType: "book",
        language: "tr",
      })
      .returning({ id: catalogRecords.id });

    const [matB] = await db
      .insert(schoolMaterials)
      .values({
        schoolId: schoolBId,
        catalogRecordId: catB!.id,
        isLoanable: true,
      })
      .returning({ id: schoolMaterials.id });

    const [copyB] = await db
      .insert(copies)
      .values({
        schoolId: schoolBId,
        schoolMaterialId: matB!.id,
        unitId: unitBId,
        assetNumber: `B-TRF-${suffix}`,
        loanStatus: "available",
        condition: "good",
      })
      .returning({ id: copies.id });
    schoolBCopyId = copyB!.id;
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it("enforces strict RBAC (403) for student, teacher, and student_assistant", async () => {
    const dummyXlsx = await writeXlsxFile(
      [MEB_TRANSFER_HEADERS.map((h) => ({ value: h, type: String }))],
      { sheet: "MEB" },
    ).toBuffer();

    for (const token of [studentTokenA, teacherTokenA, assistantTokenA]) {
      const mp = buildMultipartPayload("test.xlsx", XLSX_MIME, dummyXlsx);
      const previewRes = await app.inject({
        method: "POST",
        url: "/api/v1/meb/import/preview",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": `multipart/form-data; boundary=${mp.boundary}`,
        },
        payload: mp.payload,
      });
      expect(previewRes.statusCode).toBe(403);

      const commitRes = await app.inject({
        method: "POST",
        url: "/api/v1/meb/import/commit",
        headers: { authorization: `Bearer ${token}` },
        payload: {
          unitId: unitAId,
          rows: [{ title: "Yetkisiz", author: "Test" }],
        },
      });
      expect(commitRes.statusCode).toBe(403);

      const exportRes = await app.inject({
        method: "GET",
        url: "/api/v1/meb/export",
        headers: { authorization: `Bearer ${token}` },
      });
      expect(exportRes.statusCode).toBe(403);

      const labelsRes = await app.inject({
        method: "POST",
        url: "/api/v1/labels/pdf",
        headers: { authorization: `Bearer ${token}` },
        payload: {},
      });
      expect(labelsRes.statusCode).toBe(403);
    }
  });

  it("rejects non-.xlsx uploads with 400 INVALID_FILE_TYPE", async () => {
    const mp = buildMultipartPayload(
      "notes.csv",
      "text/csv",
      Buffer.from("a,b\n1,2\n", "utf8"),
    );
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/meb/import/preview",
      headers: {
        authorization: `Bearer ${librarianTokenA}`,
        "content-type": `multipart/form-data; boundary=${mp.boundary}`,
      },
      payload: mp.payload,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ error: { code: string } }>().error.code).toBe(
      "INVALID_FILE_TYPE",
    );
  });

  it("previews, commits with Material!=Copy dedup & auto-gen asset, exports safely, and generates Turkish UTF-8 label PDF", async () => {
    const sharedTitle = `Çalışkan Öğretmen ${suffix}`;
    const sharedAuthor = "Ömer Çağlar Şimşek";
    const sharedIsbn = "0-306-40615-2"; // ISBN-10 -> normalized 9780306406157
    const formulaTitle = `=CMD('${suffix}')`;

    const sheetRows: Row[] = [
      MEB_TRANSFER_HEADERS.map((h) => ({ value: h, type: String })),
      // Valid row 1 (explicit asset code)
      [
        { value: `TRF-${suffix}-1`, type: String },
        { value: sharedIsbn, type: String },
        { value: sharedTitle, type: String },
        { value: sharedAuthor, type: String },
        { value: "İnkılap Kitabevi", type: String },
        { value: 2024, type: Number },
      ],
      // Valid row 2 (same book, blank Demirbaş No -> auto-generated)
      [
        { value: "", type: String },
        { value: "9780306406157", type: String },
        { value: sharedTitle, type: String },
        { value: sharedAuthor, type: String },
        { value: "İnkılap Kitabevi", type: String },
        { value: 2024, type: Number },
      ],
      // Valid row 3 (formula-injection payload in title to test export neutralization)
      [
        { value: `TRF-${suffix}-F`, type: String },
        { value: "", type: String },
        { value: formulaTitle, type: String },
        { value: "Güvenlik Testi", type: String },
        { value: "+Yayınevi", type: String },
        { value: 2025, type: Number },
      ],
      // Invalid row 4 (missing required author & bad ISBN)
      [
        { value: `TRF-${suffix}-BAD`, type: String },
        { value: "9780306406158", type: String },
        { value: "Hatalı Kayıt", type: String },
        { value: "", type: String },
        { value: "Deneme", type: String },
        { value: 2020, type: Number },
      ],
    ];

    const xlsxBuffer = await writeXlsxFile(sheetRows, {
      sheet: "MEB Envanter",
    }).toBuffer();

    const copiesBefore = await db
      .select({ id: copies.id })
      .from(copies)
      .where(and(eq(copies.schoolId, schoolAId), eq(copies.unitId, unitAId)));

    // 1. Dry-run preview must NOT mutate database
    const mp = buildMultipartPayload("meb-test.xlsx", XLSX_MIME, xlsxBuffer);
    const previewRes = await app.inject({
      method: "POST",
      url: "/api/v1/meb/import/preview",
      headers: {
        authorization: `Bearer ${librarianTokenA}`,
        "content-type": `multipart/form-data; boundary=${mp.boundary}`,
      },
      payload: mp.payload,
    });
    expect(previewRes.statusCode).toBe(200);
    const preview = previewRes.json<{
      totalRows: number;
      validRows: number;
      warningRows: number;
      errorRows: number;
      rows: Array<{
        status: string;
        assetNumber: string | null;
        isbn: string | null;
        title: string;
        author: string;
        publisher: string | null;
        publicationYear: number | null;
      }>;
    }>();

    expect(preview.totalRows).toBe(4);
    expect(preview.validRows).toBe(3);
    expect(preview.warningRows).toBe(0);
    expect(preview.errorRows).toBe(1);

    const copiesAfterPreview = await db
      .select({ id: copies.id })
      .from(copies)
      .where(and(eq(copies.schoolId, schoolAId), eq(copies.unitId, unitAId)));
    expect(copiesAfterPreview.length).toBe(copiesBefore.length);

    // 2. Commit valid rows
    const validRows = preview.rows
      .filter((r) => r.status === "valid")
      .map((r) => ({
        assetNumber: r.assetNumber ?? undefined,
        isbn: r.isbn ?? undefined,
        title: r.title,
        author: r.author,
        publisher: r.publisher ?? undefined,
        publicationYear: r.publicationYear ?? undefined,
      }));

    const commitRes = await app.inject({
      method: "POST",
      url: "/api/v1/meb/import/commit",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        unitId: unitAId,
        rows: validRows,
        skipDuplicates: true,
      },
    });
    expect(commitRes.statusCode).toBe(201);
    const commitBody = commitRes.json<{
      createdMaterials: number;
      reusedMaterials: number;
      createdCopies: number;
      skippedRows: number;
    }>();

    expect(commitBody).toEqual({
      createdMaterials: 2, // sharedTitle (deduped) + formulaTitle
      reusedMaterials: 1, // 2nd copy of sharedTitle reused material
      createdCopies: 3,
      skippedRows: 0,
    });

    // Verify Material != Copy & auto-generated asset number in PostgreSQL
    const importedMaterials = await db
      .select({
        id: schoolMaterials.id,
        title: catalogRecords.title,
      })
      .from(schoolMaterials)
      .innerJoin(
        catalogRecords,
        eq(catalogRecords.id, schoolMaterials.catalogRecordId),
      )
      .where(
        and(
          eq(schoolMaterials.schoolId, schoolAId),
          eq(catalogRecords.title, sharedTitle),
        ),
      );
    expect(importedMaterials.length).toBe(1);
    createdMaterialIdsA = importedMaterials.map((m) => m.id);

    const sharedCopies = await db
      .select({ id: copies.id, assetNumber: copies.assetNumber })
      .from(copies)
      .where(
        and(
          eq(copies.schoolId, schoolAId),
          eq(copies.schoolMaterialId, importedMaterials[0]!.id),
        ),
      );
    expect(sharedCopies.length).toBe(2);
    expect(sharedCopies.some((c) => c.assetNumber === `TRF-${suffix}-1`)).toBe(
      true,
    );
    expect(
      sharedCopies.some((c) => c.assetNumber !== `TRF-${suffix}-1`),
    ).toBe(true);

    // Verify audit_logs recorded MEB_EXCEL_IMPORT
    const [importAudit] = await db
      .select({ action: auditLogs.action, metadataJson: auditLogs.metadataJson })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.schoolId, schoolAId),
          eq(auditLogs.action, "MEB_EXCEL_IMPORT"),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);
    expect(importAudit?.action).toBe("MEB_EXCEL_IMPORT");
    expect(importAudit?.metadataJson.createdCopies).toBe(3);

    // 3. Export MEB Excel -> verify headers, Turkish round-trip, tenant isolation, formula neutralization
    const exportRes = await app.inject({
      method: "GET",
      url: "/api/v1/meb/export",
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(exportRes.statusCode).toBe(200);
    expect(exportRes.headers["content-type"]).toContain(XLSX_MIME);
    expect(exportRes.headers["content-disposition"]).toMatch(
      /attachment; filename="farabi-meb-envanter-\d{4}-\d{2}-\d{2}\.xlsx"/,
    );

    const exportedRows = await readSheet(exportRes.rawPayload);
    expect(exportedRows[0]).toEqual([...MEB_TRANSFER_HEADERS]);

    const titleCells = exportedRows.slice(1).map((r) => String(r[2] ?? ""));
    expect(titleCells).toContain(sharedTitle);
    expect(titleCells).not.toContain(`OKUL_B_GIZLI_${suffix}`);

    // Verify formula-injection payload was neutralized with leading single quote
    const formulaRow = exportedRows
      .slice(1)
      .find((r) => String(r[0] ?? "") === `TRF-${suffix}-F`);
    expect(formulaRow).toBeDefined();
    expect(String(formulaRow![2])).toBe(`'${formulaTitle}`);
    expect(String(formulaRow![4])).toBe("'+Yayınevi");
    expect(sanitizeExcelFormulaCell(" =1+1")).toBe("' =1+1");
    expect(sanitizeExcelFormulaCell("\n+1+1")).toBe("'\n+1+1");

    // 4. Generate Turkish UTF-8 Barcode & Spine Label PDF for School A material
    const pdfRes = await app.inject({
      method: "POST",
      url: "/api/v1/labels/pdf",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        schoolMaterialId: createdMaterialIdsA[0],
        layout: "a4_3x8",
        includeSpineLabel: true,
      },
    });
    expect(pdfRes.statusCode).toBe(200);
    expect(pdfRes.headers["content-type"]).toContain("application/pdf");
    expect(pdfRes.headers["content-disposition"]).toMatch(
      /attachment; filename="farabi-etiketler-\d{4}-\d{2}-\d{2}\.pdf"/,
    );
    expect(pdfRes.rawPayload.subarray(0, 5).toString("ascii")).toBe("%PDF-");

    const parsedPdf = await PDFDocument.load(pdfRes.rawPayload);
    expect(parsedPdf.getPageCount()).toBeGreaterThanOrEqual(1);

    // 5. Tenant isolation: School A CANNOT generate labels for School B's copy
    const crossTenantPdfRes = await app.inject({
      method: "POST",
      url: "/api/v1/labels/pdf",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: { copyIds: [schoolBCopyId] },
    });
    expect(crossTenantPdfRes.statusCode).toBe(404);

    // Sanity check School B still can generate its own label PDF
    const ownPdfResB = await app.inject({
      method: "POST",
      url: "/api/v1/labels/pdf",
      headers: { authorization: `Bearer ${librarianTokenB}` },
      payload: { copyIds: [schoolBCopyId], layout: "a4_2x7" },
    });
    expect(ownPdfResB.statusCode).toBe(200);
  });
});
