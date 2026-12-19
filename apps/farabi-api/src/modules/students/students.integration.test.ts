import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { PDFDocument } from "pdf-lib";
import type pg from "pg";
import {
  parseBarcode,
  type IssuedCardResponse,
  type MyLibraryCardResponse,
  type PaginatedStudentsResponse,
  type StudentDetailDto,
  type StudentProfileResponse,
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

describe("Student Registry, Library Card Lifecycle, Self-Card & Card PDF Integration (PostgreSQL 16)", () => {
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
  let teacherUserId: string;
  let schoolBLibrarianUserId: string;
  let testMaterialAId: string;
  let testCatalogAId: string;
  let testCopyAId: string;
  let testCopyAssetNumber: string;

  const createdStudentIdsA: string[] = [];
  const createdStudentIdsB: string[] = [];
  const issuedRawTokens: string[] = [];

  const suffix = String(Date.now()).slice(-6);
  const teacherUsername = `synthetic.teacher.stu.${suffix}`;
  const schoolBUsername = `synthetic.lib.b.stu.${suffix}`;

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

    // Authenticate School A seeded accounts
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

    const [unitA] = await db
      .select({ id: libraryUnits.id })
      .from(libraryUnits)
      .where(
        and(
          eq(libraryUnits.schoolId, schoolAId),
          eq(libraryUnits.isActive, true),
        ),
      )
      .limit(1);
    expect(unitA).toBeDefined();
    unitAId = unitA!.id;

    // Create synthetic copy in School A for checkout/active-loan tests
    testCopyAssetNumber = `STU-TEST-${suffix}`;
    const [catalog] = await db
      .insert(catalogRecords)
      .values({
        title: `Sentetik Öğrenci Test Kitabı ${suffix}`,
        author: "Sentetik Yazar",
        materialType: "book",
        language: "tr",
      })
      .returning({ id: catalogRecords.id });
    testCatalogAId = catalog!.id;

    const [material] = await db
      .insert(schoolMaterials)
      .values({
        schoolId: schoolAId,
        catalogRecordId: testCatalogAId,
        isLoanable: true,
      })
      .returning({ id: schoolMaterials.id });
    testMaterialAId = material!.id;

    const [copy] = await db
      .insert(copies)
      .values({
        schoolId: schoolAId,
        schoolMaterialId: testMaterialAId,
        unitId: unitAId,
        assetNumber: testCopyAssetNumber,
        loanStatus: "available",
        condition: "good",
      })
      .returning({ id: copies.id });
    testCopyAId = copy!.id;

    // Create synthetic teacher in School A
    const passwordHash = await hashPassword(SEED_PASSWORD);
    const [teacherUser] = await db
      .insert(users)
      .values({
        username: teacherUsername,
        passwordHash,
        fullName: "Sentetik Öğretmen (Test)",
        isActive: true,
      })
      .returning({ id: users.id });
    teacherUserId = teacherUser!.id;

    await db.insert(memberships).values({
      schoolId: schoolAId,
      userId: teacherUserId,
      role: "teacher",
      isActive: true,
    });
    teacherTokenA = await loginAs(teacherUsername);

    // Create isolated School B + librarian
    const [schoolB] = await db
      .insert(schools)
      .values({
        code: `TEST-B-STU-${suffix}`,
        name: `Test Okul B ${suffix}`,
        city: "Düzce",
        district: "Merkez",
      })
      .returning({ id: schools.id });
    schoolBId = schoolB!.id;

    const [libBUser] = await db
      .insert(users)
      .values({
        username: schoolBUsername,
        passwordHash,
        fullName: "Sentetik Kütüphaneci B (Test)",
        isActive: true,
      })
      .returning({ id: users.id });
    schoolBLibrarianUserId = libBUser!.id;

    await db.insert(memberships).values({
      schoolId: schoolBId,
      userId: schoolBLibrarianUserId,
      role: "librarian",
      isActive: true,
    });
    librarianTokenB = await loginAs(schoolBUsername);
  });

  afterAll(async () => {
    try {
      const allStudentIds = [...createdStudentIdsA, ...createdStudentIdsB];

      if (allStudentIds.length > 0) {
        await db
          .delete(loans)
          .where(inArray(loans.studentId, allStudentIds));
        await db
          .delete(libraryCards)
          .where(inArray(libraryCards.studentId, allStudentIds));
      }

      if (testCopyAId) {
        await db.delete(loans).where(eq(loans.copyId, testCopyAId));
        await db.delete(copies).where(eq(copies.id, testCopyAId));
      }
      if (testMaterialAId) {
        await db
          .delete(schoolMaterials)
          .where(eq(schoolMaterials.id, testMaterialAId));
      }
      if (testCatalogAId) {
        await db
          .delete(catalogRecords)
          .where(eq(catalogRecords.id, testCatalogAId));
      }

      if (createdStudentIdsA.length > 0) {
        await db
          .delete(auditLogs)
          .where(
            and(
              eq(auditLogs.schoolId, schoolAId),
              inArray(auditLogs.action, [
                "STUDENT_CREATED",
                "STUDENT_UPDATED",
                "LIBRARY_CARD_ISSUED",
                "LIBRARY_CARD_REVOKED",
                "STUDENT_CARDS_PDF_GENERATED",
              ]),
            ),
          );
        await db
          .delete(students)
          .where(inArray(students.id, createdStudentIdsA));
      }

      if (schoolBId) {
        await db.delete(auditLogs).where(eq(auditLogs.schoolId, schoolBId));
        await db
          .delete(libraryCards)
          .where(eq(libraryCards.schoolId, schoolBId));
        await db.delete(students).where(eq(students.schoolId, schoolBId));
        await db
          .delete(refreshTokens)
          .where(eq(refreshTokens.schoolId, schoolBId));
        await db.delete(memberships).where(eq(memberships.schoolId, schoolBId));
        await db.delete(schools).where(eq(schools.id, schoolBId));
      }

      if (teacherUserId) {
        await db
          .delete(refreshTokens)
          .where(eq(refreshTokens.userId, teacherUserId));
        await db
          .delete(memberships)
          .where(eq(memberships.userId, teacherUserId));
        await db.delete(users).where(eq(users.id, teacherUserId));
      }
      if (schoolBLibrarianUserId) {
        await db.delete(users).where(eq(users.id, schoolBLibrarianUserId));
      }
    } finally {
      await app.close();
      await pool.end();
    }
  });

  it("supports student CRUD, enforces duplicate schoolNumber 409, and blocks deactivating a student with active loans", async () => {
    const schoolNumber = `T-${suffix}-01`;

    // Create student
    const createRes = await app.inject({
      method: "POST",
      url: "/api/v1/students",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        schoolNumber,
        fullName: "Şeyma Güneş İpek",
        grade: "10",
        section: "A",
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json<StudentDetailDto>();
    createdStudentIdsA.push(created.id);
    expect(created.schoolNumber).toBe(schoolNumber);
    expect(created.fullName).toBe("Şeyma Güneş İpek");
    expect(created.activeCard).toBeNull();
    expect(created.activeLoanCount).toBe(0);

    // Duplicate schoolNumber in same school -> 409
    const dupRes = await app.inject({
      method: "POST",
      url: "/api/v1/students",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        schoolNumber,
        fullName: "İkinci Sentetik",
        grade: "10",
        section: "B",
      },
    });
    expect(dupRes.statusCode).toBe(409);
    expect(dupRes.json<{ error: { code: string } }>().error.code).toBe(
      "STUDENT_NUMBER_EXISTS",
    );

    // Search with ILIKE special chars does not fail or leak
    const listRes = await app.inject({
      method: "GET",
      url: `/api/v1/students?q=${encodeURIComponent("Şeyma")}&grade=10&limit=25`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json<PaginatedStudentsResponse>();
    expect(listBody.items.some((s) => s.id === created.id)).toBe(true);
    expect(listBody.meta.limit).toBe(25);

    const escapeTestRes = await app.inject({
      method: "GET",
      url: `/api/v1/students?q=${encodeURIComponent("%_%")}`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(escapeTestRes.statusCode).toBe(200);
    expect(escapeTestRes.json<PaginatedStudentsResponse>().items).toHaveLength(
      0,
    );

    // Issue Card #1 and checkout book so student has an active loan
    const issueRes = await app.inject({
      method: "POST",
      url: `/api/v1/students/${created.id}/cards/issue`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(issueRes.statusCode).toBe(201);
    expect(issueRes.headers["cache-control"]).toBe("no-store");
    const issued1 = issueRes.json<IssuedCardResponse>();
    issuedRawTokens.push(issued1.cardToken);
    expect(parseBarcode(issued1.cardToken).kind).toBe("STUDENT_CARD");

    const checkoutRes = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/checkout",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        studentCardCode: issued1.cardToken,
        assetNumber: testCopyAssetNumber,
      },
    });
    expect(checkoutRes.statusCode).toBe(201);

    // Attempt to deactivate while active loan exists -> 409 STUDENT_HAS_ACTIVE_LOANS
    const deactivateBlockedRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/students/${created.id}`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: { isActive: false },
    });
    expect(deactivateBlockedRes.statusCode).toBe(409);
    expect(
      deactivateBlockedRes.json<{ error: { code: string } }>().error.code,
    ).toBe("STUDENT_HAS_ACTIVE_LOANS");

    // Verify list endpoint never leaks raw card token
    const listWithCardRes = await app.inject({
      method: "GET",
      url: `/api/v1/students?q=${encodeURIComponent(schoolNumber)}`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(listWithCardRes.statusCode).toBe(200);
    const listWithCardText = listWithCardRes.body;
    expect(listWithCardText).not.toContain(issued1.cardToken);
    const listedStudent =
      listWithCardRes.json<PaginatedStudentsResponse>().items[0]!;
    expect(listedStudent.activeCard?.maskedToken).toBe(
      `••••${issued1.cardToken.slice(-4)}`,
    );
    expect(listedStudent.activeLoanCount).toBe(1);

    // Return copy and update + deactivate cleanly
    const returnRes = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/return",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: { assetNumber: testCopyAssetNumber },
    });
    expect(returnRes.statusCode).toBe(200);

    const updateRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/students/${created.id}`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: { grade: "11", section: "B", isActive: false },
    });
    expect(updateRes.statusCode).toBe(200);
    const updated = updateRes.json<StudentDetailDto>();
    expect(updated.grade).toBe("11");
    expect(updated.section).toBe("B");
    expect(updated.isActive).toBe(false);

    // Issuing a card for an inactive student -> 409 STUDENT_INACTIVE
    const inactiveIssueRes = await app.inject({
      method: "POST",
      url: `/api/v1/students/${created.id}/cards/issue`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(inactiveIssueRes.statusCode).toBe(409);
    expect(
      inactiveIssueRes.json<{ error: { code: string } }>().error.code,
    ).toBe("STUDENT_INACTIVE");
  });

  it("atomically rotates cards, handles concurrent issuance safely, and enforces immediate revocation", async () => {
    const createRes = await app.inject({
      method: "POST",
      url: "/api/v1/students",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        schoolNumber: `T-${suffix}-02`,
        fullName: "Deniz Karaca",
        grade: "9",
        section: "C",
      },
    });
    expect(createRes.statusCode).toBe(201);
    const student = createRes.json<StudentDetailDto>();
    createdStudentIdsA.push(student.id);

    // Issue Card #1 -> works on /barcode/lookup
    const issue1Res = await app.inject({
      method: "POST",
      url: `/api/v1/students/${student.id}/cards/issue`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(issue1Res.statusCode).toBe(201);
    const card1 = issue1Res.json<IssuedCardResponse>();
    issuedRawTokens.push(card1.cardToken);

    const lookup1Res = await app.inject({
      method: "GET",
      url: `/api/v1/barcode/lookup?code=${encodeURIComponent(card1.cardToken)}`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(lookup1Res.statusCode).toBe(200);
    expect(lookup1Res.json<{ kind: string }>().kind).toBe("STUDENT_CARD");

    // Issue Card #2 -> atomically revokes Card #1
    const issue2Res = await app.inject({
      method: "POST",
      url: `/api/v1/students/${student.id}/cards/issue`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(issue2Res.statusCode).toBe(201);
    const card2 = issue2Res.json<IssuedCardResponse>();
    issuedRawTokens.push(card2.cardToken);
    expect(card2.cardToken).not.toBe(card1.cardToken);

    // Card #1 must immediately fail with 403 CARD_REVOKED
    const lookup1RevokedRes = await app.inject({
      method: "GET",
      url: `/api/v1/barcode/lookup?code=${encodeURIComponent(card1.cardToken)}`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(lookup1RevokedRes.statusCode).toBe(403);
    expect(
      lookup1RevokedRes.json<{ error: { code: string } }>().error.code,
    ).toBe("CARD_REVOKED");

    // Card #2 succeeds
    const lookup2Res = await app.inject({
      method: "GET",
      url: `/api/v1/barcode/lookup?code=${encodeURIComponent(card2.cardToken)}`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(lookup2Res.statusCode).toBe(200);

    // Concurrent issuance via Promise.all must leave strictly 1 active card
    const concurrentResults = await Promise.all([
      app.inject({
        method: "POST",
        url: `/api/v1/students/${student.id}/cards/issue`,
        headers: { authorization: `Bearer ${librarianTokenA}` },
      }),
      app.inject({
        method: "POST",
        url: `/api/v1/students/${student.id}/cards/issue`,
        headers: { authorization: `Bearer ${librarianTokenA}` },
      }),
      app.inject({
        method: "POST",
        url: `/api/v1/students/${student.id}/cards/issue`,
        headers: { authorization: `Bearer ${librarianTokenA}` },
      }),
    ]);
    for (const res of concurrentResults) {
      expect(res.statusCode).toBe(201);
      issuedRawTokens.push(res.json<IssuedCardResponse>().cardToken);
    }

    const activeCardsInDb = await db
      .select({
        id: libraryCards.id,
        cardToken: libraryCards.cardToken,
      })
      .from(libraryCards)
      .where(
        and(
          eq(libraryCards.schoolId, schoolAId),
          eq(libraryCards.studentId, student.id),
          eq(libraryCards.status, "active"),
        ),
      );
    expect(activeCardsInDb).toHaveLength(1);
    const winningCard = activeCardsInDb[0]!;

    // Explicit revoke -> 200, immediate 403 CARD_REVOKED on barcode lookup
    const revokeRes = await app.inject({
      method: "POST",
      url: `/api/v1/students/${student.id}/cards/${winningCard.id}/revoke`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: { reason: "Kart kaybedildi" },
    });
    expect(revokeRes.statusCode).toBe(200);

    const lookupRevokedRes = await app.inject({
      method: "GET",
      url: `/api/v1/barcode/lookup?code=${encodeURIComponent(winningCard.cardToken)}`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(lookupRevokedRes.statusCode).toBe(403);
    expect(
      lookupRevokedRes.json<{ error: { code: string } }>().error.code,
    ).toBe("CARD_REVOKED");

    // Second revoke -> 409 CARD_ALREADY_REVOKED
    const revokeAgainRes = await app.inject({
      method: "POST",
      url: `/api/v1/students/${student.id}/cards/${winningCard.id}/revoke`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(revokeAgainRes.statusCode).toBe(409);
    expect(
      revokeAgainRes.json<{ error: { code: string } }>().error.code,
    ).toBe("CARD_ALREADY_REVOKED");

    // Profile history masks all tokens
    const profileRes = await app.inject({
      method: "GET",
      url: `/api/v1/students/${student.id}`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(profileRes.statusCode).toBe(200);
    const profile = profileRes.json<StudentProfileResponse>();
    expect(profile.activeCard).toBeNull();
    expect(profile.cards.length).toBeGreaterThanOrEqual(5);
    for (const token of issuedRawTokens) {
      expect(profileRes.body).not.toContain(token);
    }
  });

  it("serves GET /api/v1/me/library-card strictly to student role with Cache-Control: no-store", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/me/library-card",
      headers: { authorization: `Bearer ${studentTokenA}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    const body = res.json<MyLibraryCardResponse>();
    expect(body.status).toBe("active");
    if (body.status === "active") {
      expect(body.student.schoolNumber).toBe("SYN-0901");
      expect(parseBarcode(body.cardToken).kind).toBe("STUDENT_CARD");
      expect(body.cardToken).toBe("frb_card_synthetic_pilot_card_0001_alfa");
    }

    // Strictly 403 for librarian, teacher, student_assistant
    for (const token of [librarianTokenA, teacherTokenA, assistantTokenA]) {
      const denied = await app.inject({
        method: "GET",
        url: "/api/v1/me/library-card",
        headers: { authorization: `Bearer ${token}` },
      });
      expect(denied.statusCode).toBe(403);
    }
  });

  it("auto-revokes active cards on student deactivation and blocks active cardToken in GET /api/v1/me/library-card", async () => {
    const regUsername = `synthetic.deact.stu.${suffix}`;
    const passwordHash = await hashPassword(SEED_PASSWORD);
    const [regUser] = await db
      .insert(users)
      .values({
        username: regUsername,
        passwordHash,
        fullName: "Pasife Alınacak Sentetik Öğrenci",
        isActive: true,
      })
      .returning({ id: users.id });
    const regUserId = regUser!.id;

    let regStudentId: string | undefined;
    try {
      await db.insert(memberships).values({
        schoolId: schoolAId,
        userId: regUserId,
        role: "student",
        isActive: true,
      });

      const [regStudent] = await db
        .insert(students)
        .values({
          schoolId: schoolAId,
          userId: regUserId,
          schoolNumber: `T-${suffix}-DEACT`,
          firstName: "Sentetik",
          lastName: "Pasif",
          grade: "10",
          section: "D",
          isActive: true,
        })
        .returning({ id: students.id });
      regStudentId = regStudent!.id;

      const issueRes = await app.inject({
        method: "POST",
        url: `/api/v1/students/${regStudentId}/cards/issue`,
        headers: { authorization: `Bearer ${librarianTokenA}` },
      });
      expect(issueRes.statusCode).toBe(201);
      const issued = issueRes.json<IssuedCardResponse>();
      issuedRawTokens.push(issued.cardToken);

      const regStudentToken = await loginAs(regUsername);

      // Deactivate student via PATCH /api/v1/students/:id
      const deactivateRes = await app.inject({
        method: "PATCH",
        url: `/api/v1/students/${regStudentId}`,
        headers: { authorization: `Bearer ${librarianTokenA}` },
        payload: { isActive: false },
      });
      expect(deactivateRes.statusCode).toBe(200);
      expect(deactivateRes.json<StudentDetailDto>().activeCard).toBeNull();

      // Previous card must immediately fail /api/v1/barcode/lookup with 403 CARD_REVOKED
      const lookupRes = await app.inject({
        method: "GET",
        url: `/api/v1/barcode/lookup?code=${encodeURIComponent(issued.cardToken)}`,
        headers: { authorization: `Bearer ${librarianTokenA}` },
      });
      expect(lookupRes.statusCode).toBe(403);
      expect(lookupRes.json<{ error: { code: string } }>().error.code).toBe(
        "CARD_REVOKED",
      );

      // GET /api/v1/me/library-card must NOT return status "active" or any cardToken
      const selfCardRes = await app.inject({
        method: "GET",
        url: "/api/v1/me/library-card",
        headers: { authorization: `Bearer ${regStudentToken}` },
      });
      expect(selfCardRes.statusCode).toBe(200);
      const selfCard = selfCardRes.json<MyLibraryCardResponse>();
      expect(selfCard.status).not.toBe("active");
      expect("cardToken" in selfCard).toBe(false);
    } finally {
      if (regStudentId) {
        await db
          .delete(libraryCards)
          .where(eq(libraryCards.studentId, regStudentId));
        await db.delete(students).where(eq(students.id, regStudentId));
      }
      await db
        .delete(refreshTokens)
        .where(eq(refreshTokens.userId, regUserId));
      await db.delete(memberships).where(eq(memberships.userId, regUserId));
      await db.delete(users).where(eq(users.id, regUserId));
    }
  });

  it("generates printable A4 student card PDF with Turkish UTF-8 glyphs and enforces tenant isolation", async () => {
    const createRes = await app.inject({
      method: "POST",
      url: "/api/v1/students",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        schoolNumber: `T-${suffix}-PDF`,
        fullName: "Çağla Şimşek İğde",
        grade: "12",
        section: "D",
      },
    });
    expect(createRes.statusCode).toBe(201);
    const studentA = createRes.json<StudentDetailDto>();
    createdStudentIdsA.push(studentA.id);

    const issueRes = await app.inject({
      method: "POST",
      url: `/api/v1/students/${studentA.id}/cards/issue`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(issueRes.statusCode).toBe(201);
    issuedRawTokens.push(issueRes.json<IssuedCardResponse>().cardToken);

    const pdfRes = await app.inject({
      method: "POST",
      url: "/api/v1/students/cards/pdf",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: { studentIds: [studentA.id] },
    });
    expect(pdfRes.statusCode).toBe(200);
    expect(pdfRes.headers["content-type"]).toBe("application/pdf");
    expect(String(pdfRes.headers["content-disposition"])).toMatch(
      /farabi-ogrenci-kartlari-\d{4}-\d{2}-\d{2}\.pdf/,
    );
    expect(pdfRes.rawPayload.subarray(0, 5).toString("ascii")).toBe("%PDF-");

    const loadedPdf = await PDFDocument.load(pdfRes.rawPayload);
    expect(loadedPdf.getPageCount()).toBe(1);

    // School B creates a student + card; School A cannot generate PDF for School B's studentId
    const createBRes = await app.inject({
      method: "POST",
      url: "/api/v1/students",
      headers: { authorization: `Bearer ${librarianTokenB}` },
      payload: {
        schoolNumber: `TB-${suffix}-01`,
        fullName: "Okul B Sentetik Öğrenci",
        grade: "9",
        section: "A",
      },
    });
    expect(createBRes.statusCode).toBe(201);
    const studentB = createBRes.json<StudentDetailDto>();
    createdStudentIdsB.push(studentB.id);

    const issueBRes = await app.inject({
      method: "POST",
      url: `/api/v1/students/${studentB.id}/cards/issue`,
      headers: { authorization: `Bearer ${librarianTokenB}` },
    });
    expect(issueBRes.statusCode).toBe(201);
    const cardB = issueBRes.json<IssuedCardResponse>();

    const crossPdfRes = await app.inject({
      method: "POST",
      url: "/api/v1/students/cards/pdf",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: { studentIds: [studentB.id] },
    });
    expect(crossPdfRes.statusCode).toBe(404);

    // Multi-tenant isolation: School B gets 404 on School A student & card routes
    const crossGetRes = await app.inject({
      method: "GET",
      url: `/api/v1/students/${studentA.id}`,
      headers: { authorization: `Bearer ${librarianTokenB}` },
    });
    expect(crossGetRes.statusCode).toBe(404);

    const crossPatchRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/students/${studentA.id}`,
      headers: { authorization: `Bearer ${librarianTokenB}` },
      payload: { grade: "9" },
    });
    expect(crossPatchRes.statusCode).toBe(404);

    const crossIssueRes = await app.inject({
      method: "POST",
      url: `/api/v1/students/${studentA.id}/cards/issue`,
      headers: { authorization: `Bearer ${librarianTokenB}` },
    });
    expect(crossIssueRes.statusCode).toBe(404);

    const crossRevokeRes = await app.inject({
      method: "POST",
      url: `/api/v1/students/${studentB.id}/cards/${cardB.card.id}/revoke`,
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(crossRevokeRes.statusCode).toBe(404);
  });

  it("enforces staff-only RBAC (403 for student_assistant, student, teacher) on all /api/v1/students* endpoints", async () => {
    const targetId = createdStudentIdsA[0]!;
    const endpoints: Array<{
      method: "GET" | "POST" | "PATCH";
      url: string;
      payload?: Record<string, unknown>;
    }> = [
      { method: "GET", url: "/api/v1/students" },
      {
        method: "POST",
        url: "/api/v1/students",
        payload: {
          schoolNumber: `RBAC-${suffix}`,
          fullName: "Yetkisiz Deneme",
          grade: "9",
          section: "A",
        },
      },
      { method: "GET", url: `/api/v1/students/${targetId}` },
      {
        method: "PATCH",
        url: `/api/v1/students/${targetId}`,
        payload: { grade: "10" },
      },
      { method: "POST", url: `/api/v1/students/${targetId}/cards/issue` },
      {
        method: "POST",
        url: `/api/v1/students/${targetId}/cards/11111111-1111-4111-8111-111111111111/revoke`,
      },
      { method: "POST", url: "/api/v1/students/cards/pdf", payload: {} },
    ];

    for (const token of [assistantTokenA, studentTokenA, teacherTokenA]) {
      for (const ep of endpoints) {
        const res = await app.inject({
          method: ep.method,
          url: ep.url,
          headers: { authorization: `Bearer ${token}` },
          payload: ep.payload,
        });
        expect(res.statusCode).toBe(403);
      }
    }
  });

  it("stores zero raw card tokens or student PII in audit_logs metadata", async () => {
    const logs = await db
      .select({
        action: auditLogs.action,
        metadataJson: auditLogs.metadataJson,
      })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.schoolId, schoolAId),
          inArray(auditLogs.action, [
            "STUDENT_CREATED",
            "STUDENT_UPDATED",
            "LIBRARY_CARD_ISSUED",
            "LIBRARY_CARD_REVOKED",
            "STUDENT_CARDS_PDF_GENERATED",
          ]),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(50);

    expect(logs.length).toBeGreaterThanOrEqual(5);
    const serialized = JSON.stringify(logs);

    for (const token of issuedRawTokens) {
      expect(serialized).not.toContain(token);
    }
    expect(serialized).not.toContain("Şeyma Güneş İpek");
    expect(serialized).not.toContain("Deniz Karaca");
    expect(serialized).not.toContain("Çağla Şimşek İğde");
    expect(serialized).not.toContain("frb_card_");
  });
});
