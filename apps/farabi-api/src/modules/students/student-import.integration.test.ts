import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { PDFDocument } from "pdf-lib";
import type pg from "pg";
import { readSheet } from "read-excel-file/node";
import writeXlsxFile, { type Row } from "write-excel-file/node";
import {
  STUDENT_IMPORT_HEADERS,
  type StudentImportCommitResponse,
  type StudentImportPreviewResponse,
} from "@farabi/shared";
import { buildApp } from "../../app";
import { loadConfig, type ApiConfig } from "../../config";
import {
  auditLogs,
  createDbClient,
  libraryCards,
  memberships,
  schools,
  students,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { hashPassword } from "../auth/crypto";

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
  const boundary = `----FarabiStuImpBoundary${Date.now()}`;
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

async function buildXlsxBuffer(
  headers: readonly string[],
  dataRows: readonly (readonly string[])[],
): Promise<Buffer> {
  const headerRow: Row = headers.map((h) => ({ value: h, type: String }));
  const rows: Row[] = dataRows.map((r) =>
    r.map((cell) => ({ value: cell, type: String })),
  );
  return writeXlsxFile([headerRow, ...rows], {
    sheet: "Öğrenci Listesi",
  }).toBuffer();
}

describe("Student Bulk Excel Import & Class-Filtered Card PDF Integration (PostgreSQL 16)", () => {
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
  let schoolBUserId: string;

  const suffix = String(Date.now()).slice(-6);
  const schoolBUsername = `synthetic.lib.b.imp.${suffix}`;

  const createdSchoolNumbersA: string[] = [];
  const createdSchoolNumbersB: string[] = [];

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

    // Create isolated School B tenant
    const [schoolB] = await db
      .insert(schools)
      .values({
        code: `TST-IMP-B-${suffix}`,
        name: `Test Okul B ${suffix}`,
        city: "Düzce",
        district: "Merkez",
      })
      .returning({ id: schools.id });
    schoolBId = schoolB!.id;

    const passwordHash = await hashPassword(SEED_PASSWORD);
    const [userB] = await db
      .insert(users)
      .values({
        username: schoolBUsername,
        fullName: "Sentetik Görevli B",
        passwordHash,
      })
      .returning({ id: users.id });
    schoolBUserId = userB!.id;

    await db.insert(memberships).values({
      schoolId: schoolBId,
      userId: schoolBUserId,
      role: "librarian",
      isActive: true,
    });

    librarianTokenB = await loginAs(schoolBUsername);
  });

  afterAll(async () => {
    if (createdSchoolNumbersA.length > 0) {
      const stuRows = await db
        .select({ id: students.id })
        .from(students)
        .where(
          and(
            eq(students.schoolId, schoolAId),
            inArray(students.schoolNumber, createdSchoolNumbersA),
          ),
        );
      const stuIds = stuRows.map((r) => r.id);
      if (stuIds.length > 0) {
        await db
          .delete(libraryCards)
          .where(
            and(
              eq(libraryCards.schoolId, schoolAId),
              inArray(libraryCards.studentId, stuIds),
            ),
          );
        await db
          .delete(students)
          .where(
            and(
              eq(students.schoolId, schoolAId),
              inArray(students.id, stuIds),
            ),
          );
      }
    }

    if (schoolBId) {
      const stuRowsB = await db
        .select({ id: students.id })
        .from(students)
        .where(eq(students.schoolId, schoolBId));
      const stuIdsB = stuRowsB.map((r) => r.id);
      if (stuIdsB.length > 0) {
        await db
          .delete(libraryCards)
          .where(
            and(
              eq(libraryCards.schoolId, schoolBId),
              inArray(libraryCards.studentId, stuIdsB),
            ),
          );
        await db.delete(students).where(eq(students.schoolId, schoolBId));
      }
      await db.delete(auditLogs).where(eq(auditLogs.schoolId, schoolBId));
      await db.delete(memberships).where(eq(memberships.schoolId, schoolBId));
      await db.delete(schools).where(eq(schools.id, schoolBId));
    }
    if (schoolBUserId) {
      await db.delete(users).where(eq(users.id, schoolBUserId));
    }

    await app?.close();
    await pool?.end();
  });

  it("enforces RBAC: student_assistant and student receive 403 on import endpoints and GET cards PDF", async () => {
    for (const token of [assistantTokenA, studentTokenA]) {
      const tpl = await app.inject({
        method: "GET",
        url: "/api/v1/students/import/template",
        headers: { authorization: `Bearer ${token}` },
      });
      expect(tpl.statusCode).toBe(403);

      const commit = await app.inject({
        method: "POST",
        url: "/api/v1/students/import/commit",
        headers: { authorization: `Bearer ${token}` },
        payload: {
          rows: [
            {
              schoolNumber: `RBAC-${suffix}`,
              firstName: "Örnek",
              lastName: "Öğrenci",
              gradeSection: "9/A",
            },
          ],
        },
      });
      expect(commit.statusCode).toBe(403);

      const pdf = await app.inject({
        method: "GET",
        url: "/api/v1/students/cards/pdf?gradeSection=9/A",
        headers: { authorization: `Bearer ${token}` },
      });
      expect(pdf.statusCode).toBe(403);
    }
  });

  it("downloads a valid 4-column .xlsx template with 1 synthetic example row", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/students/import/template",
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain(XLSX_MIME);
    expect(res.headers["content-disposition"]).toContain(".xlsx");

    const rows = await readSheet(res.rawPayload);
    expect(rows.length).toBe(2);
    expect(rows[0]?.map(String)).toEqual([...STUDENT_IMPORT_HEADERS]);
    expect(rows[1]?.map(String)).toEqual(["1001", "Örnek", "Öğrenci", "9/A"]);
  });

  it("rejects Excel files containing extra columns with 400 KVKK error and zero DB writes", async () => {
    const extraNum = `EXTRA-${suffix}`;
    const buffer = await buildXlsxBuffer(
      [...STUDENT_IMPORT_HEADERS, "Ozel Bilgi"],
      [[extraNum, "Deneme", "Öğrenci", "9/A", "Yasakli"]],
    );

    const { payload, boundary } = buildMultipartPayload(
      "extra-col.xlsx",
      XLSX_MIME,
      buffer,
    );

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/students/import/preview",
      headers: {
        authorization: `Bearer ${librarianTokenA}`,
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload,
    });

    expect(res.statusCode).toBe(400);
    const body = res.json<{ error: { code: string; message: string } }>();
    expect(body.error.code).toBe("KVKK_DISALLOWED_COLUMNS");
    expect(body.error.message).toContain("KVKK");

    const found = await db
      .select({ id: students.id })
      .from(students)
      .where(
        and(
          eq(students.schoolId, schoolAId),
          eq(students.schoolNumber, extraNum),
        ),
      );
    expect(found).toHaveLength(0);
  });

  it("previews and commits new students with auto-issued cards, safely promotes existing students without rotating active card, and logs non-PII audit entry", async () => {
    const existingNum = `IMP-EX-${suffix}`;
    const newNum1 = `IMP-N1-${suffix}`;
    const newNum2 = `IMP-N2-${suffix}`;
    const uniquePromoClass = `10/Z${suffix.slice(-2)}`;
    createdSchoolNumbersA.push(existingNum, newNum1, newNum2);
    createdSchoolNumbersB.push(existingNum);

    // 1. Seed an existing student in School A (9/A) with an active library card
    const createRes = await app.inject({
      method: "POST",
      url: "/api/v1/students",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        schoolNumber: existingNum,
        fullName: "Mevcut Öğrenci",
        grade: "9",
        section: "A",
      },
    });
    expect(createRes.statusCode).toBe(201);
    const existingStudentId = createRes.json<{ id: string }>().id;

    const issueRes = await app.inject({
      method: "POST",
      url: `/api/v1/students/${existingStudentId}/cards/issue`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(issueRes.statusCode).toBe(201);
    const originalCardToken = issueRes.json<{ cardToken: string }>().cardToken;

    // 2. Preview Excel with: 1 grade promotion (9/A -> uniquePromoClass), 2 new, 1 duplicate in-file
    const buffer = await buildXlsxBuffer(STUDENT_IMPORT_HEADERS, [
      [existingNum, "Mevcut", "Öğrenci", uniquePromoClass],
      [newNum1, "Yeni", "Öğrenci Bir", uniquePromoClass],
      [newNum2, "İkinci", "Öğrenci", "11/B"],
      [newNum1, "Tekrar", "Satır", "11/B"],
    ]);

    const { payload, boundary } = buildMultipartPayload(
      "students.xlsx",
      XLSX_MIME,
      buffer,
    );

    const previewRes = await app.inject({
      method: "POST",
      url: "/api/v1/students/import/preview",
      headers: {
        authorization: `Bearer ${librarianTokenA}`,
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload,
    });
    expect(previewRes.statusCode).toBe(200);
    const preview = previewRes.json<StudentImportPreviewResponse>();
    expect(preview.totalRows).toBe(4);
    expect(preview.updateCount).toBe(1);
    expect(preview.createCount).toBe(2);
    expect(preview.invalidCount).toBe(1);

    const promotedRow = preview.rows.find((r) => r.schoolNumber === existingNum);
    expect(promotedRow?.status).toBe("update");
    expect(promotedRow?.previousGradeSection).toBe("9/A");
    expect(promotedRow?.gradeSection).toBe(uniquePromoClass);

    const dupRow = preview.rows.find((r) => r.rowNumber === 5);
    expect(dupRow?.status).toBe("invalid");
    expect(dupRow?.messages.join(" ")).toContain("mükerrer");

    // 3. Commit actionable rows with issueCardsForNew=true
    const commitRes = await app.inject({
      method: "POST",
      url: "/api/v1/students/import/commit",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        issueCardsForNew: true,
        rows: preview.rows
          .filter((r) => r.status === "create" || r.status === "update")
          .map((r) => ({
            schoolNumber: r.schoolNumber,
            firstName: r.firstName,
            lastName: r.lastName,
            gradeSection: r.gradeSection,
          })),
      },
    });
    expect(commitRes.statusCode).toBe(200);
    const commitResult = commitRes.json<StudentImportCommitResponse>();
    expect(commitResult.createdCount).toBe(2);
    expect(commitResult.updatedCount).toBe(1);
    expect(commitResult.cardsIssuedCount).toBe(2);

    // 4. Verify promoted student kept active status AND exact original active card token
    const [existingCardAfter] = await db
      .select({
        cardToken: libraryCards.cardToken,
        status: libraryCards.status,
      })
      .from(libraryCards)
      .where(
        and(
          eq(libraryCards.schoolId, schoolAId),
          eq(libraryCards.studentId, existingStudentId),
          eq(libraryCards.status, "active"),
        ),
      );
    expect(existingCardAfter?.cardToken).toBe(originalCardToken);

    // 5. Verify School B tenant isolation: School B has zero rows with existingNum
    const schoolBCheck = await app.inject({
      method: "GET",
      url: `/api/v1/students?q=${encodeURIComponent(existingNum)}`,
      headers: { authorization: `Bearer ${librarianTokenB}` },
    });
    expect(schoolBCheck.statusCode).toBe(200);
    expect(schoolBCheck.json<{ items: unknown[] }>().items).toHaveLength(0);

    // 6. Verify non-PII audit_logs entry
    const [latestAudit] = await db
      .select({
        action: auditLogs.action,
        metadataJson: auditLogs.metadataJson,
      })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.schoolId, schoolAId),
          eq(auditLogs.action, "STUDENT_BULK_IMPORT"),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);

    expect(latestAudit).toBeDefined();
    const metaText = JSON.stringify(latestAudit?.metadataJson ?? {});
    expect(metaText).not.toContain(existingNum);
    expect(metaText).not.toContain(newNum1);
    expect(metaText).not.toContain("Mevcut");
    expect(metaText).toContain('"createdCount":2');
    expect(metaText).toContain('"updatedCount":1');
    expect(metaText).toContain('"cardsIssuedCount":2');

    // 7. Verify class-filtered bulk card PDF returns valid PDF for uniquePromoClass
    const pdfRes = await app.inject({
      method: "GET",
      url: `/api/v1/students/cards/pdf?gradeSection=${encodeURIComponent(uniquePromoClass)}`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(pdfRes.statusCode).toBe(200);
    expect(pdfRes.headers["content-type"]).toContain("application/pdf");
    expect(pdfRes.rawPayload.subarray(0, 5).toString("utf8")).toBe("%PDF-");
    const pdfDoc = await PDFDocument.load(pdfRes.rawPayload);
    expect(pdfDoc.getPageCount()).toBe(1);

    // 8. Verify nonexistent/empty class returns 400 with Turkish message
    const emptyPdfRes = await app.inject({
      method: "GET",
      url: "/api/v1/students/cards/pdf?gradeSection=99/ZZ",
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(emptyPdfRes.statusCode).toBe(400);
    expect(emptyPdfRes.json<{ error: { message: string } }>().error.message).toContain(
      "aktif kütüphane kartı bulunamadı",
    );
  });
});
