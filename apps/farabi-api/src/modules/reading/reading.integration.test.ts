import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { buildApp } from "../../app";
import { loadConfig, type ApiConfig } from "../../config";
import {
  copies,
  createDbClient,
  libraryUnits,
  memberships,
  readingEntries,
  readingGoals,
  readingJournals,
  readingProgressLogs,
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

describe("Reading Hub, Private Journals & Goals Integration (PostgreSQL 16)", () => {
  let app: FastifyInstance;
  let db: FarabiDatabase;
  let pool: pg.Pool;
  let config: ApiConfig;

  let studentAToken: string;
  let studentBToken: string;
  let librarianTokenA: string;
  let otherSchoolUserToken: string;

  let schoolAId: string;
  let schoolBId: string;
  let studentAUserId: string;
  let studentBUserId: string;
  let otherSchoolUserId: string;
  let studentARecordId: string;
  let unitAId: string;
  let testMaterialId: string;
  let testCopyAsset: string;

  const suffix = String(Date.now()).slice(-6);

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
    studentAToken = await loginAs("synthetic.student");

    const meLib = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    schoolAId = meLib.json<{ user: { schoolId: string } }>().user.schoolId;

    const meStuA = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: `Bearer ${studentAToken}` },
    });
    studentAUserId = meStuA.json<{ user: { id: string } }>().user.id;

    const [stuARow] = await db
      .select({ id: students.id })
      .from(students)
      .where(
        and(eq(students.schoolId, schoolAId), eq(students.userId, studentAUserId)),
      )
      .limit(1);
    expect(stuARow).toBeTruthy();
    studentARecordId = stuARow!.id;

    const unitsRes = await app.inject({
      method: "GET",
      url: "/api/v1/units",
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    unitAId = unitsRes.json<{ items: Array<{ id: string }> }>().items[0]!.id;

    // Create synthetic Student B in same school A
    const passwordHash = await hashPassword(SEED_PASSWORD);
    const [stuBUser] = await db
      .insert(users)
      .values({
        username: `reading.student.b.${suffix}`,
        passwordHash,
        fullName: "Sentetik Okuma Öğrencisi B",
        isActive: true,
      })
      .returning({ id: users.id });
    studentBUserId = stuBUser!.id;

    await db.insert(memberships).values({
      schoolId: schoolAId,
      userId: studentBUserId,
      role: "student",
      isActive: true,
    });
    studentBToken = await loginAs(`reading.student.b.${suffix}`);

    // Create synthetic School B + student user for cross-tenant isolation
    const [schoolB] = await db
      .insert(schools)
      .values({
        code: `FRB-READ-B-${suffix}`,
        name: "Sentetik Okuma Okulu B",
        city: "Düzce",
        district: "Merkez",
      })
      .returning({ id: schools.id });
    schoolBId = schoolB!.id;

    const [otherUser] = await db
      .insert(users)
      .values({
        username: `reading.other.school.${suffix}`,
        passwordHash,
        fullName: "Sentetik Diğer Okul Öğrencisi",
        isActive: true,
      })
      .returning({ id: users.id });
    otherSchoolUserId = otherUser!.id;

    await db.insert(memberships).values({
      schoolId: schoolBId,
      userId: otherSchoolUserId,
      role: "student",
      isActive: true,
    });
    otherSchoolUserToken = await loginAs(`reading.other.school.${suffix}`);

    // Create a test material with pageCount=232 and 1 available copy
    const matRes = await app.inject({
      method: "POST",
      url: "/api/v1/materials",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        title: `Sentetik Okuma Test Kitabı ${suffix}`,
        author: "Sentetik Yazar",
        materialType: "book",
        pageCount: 232,
      },
    });
    expect(matRes.statusCode).toBe(201);
    const mat = matRes.json<{ schoolMaterialId: string; pageCount: number }>();
    expect(mat.pageCount).toBe(232);
    testMaterialId = mat.schoolMaterialId;

    testCopyAsset = `RD${suffix}01`;
    const copyRes = await app.inject({
      method: "POST",
      url: "/api/v1/copies",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        schoolMaterialId: testMaterialId,
        unitId: unitAId,
        assetNumber: testCopyAsset,
      },
    });
    expect(copyRes.statusCode).toBe(201);
  });

  afterAll(async () => {
    try {
      await db
        .delete(readingJournals)
        .where(eq(readingJournals.userId, studentAUserId));
      await db
        .delete(readingProgressLogs)
        .where(eq(readingProgressLogs.userId, studentAUserId));
      await db
        .delete(readingEntries)
        .where(eq(readingEntries.userId, studentAUserId));
      await db
        .delete(readingGoals)
        .where(eq(readingGoals.userId, studentAUserId));
      await db
        .delete(memberships)
        .where(eq(memberships.userId, studentBUserId));
      await db
        .delete(memberships)
        .where(eq(memberships.userId, otherSchoolUserId));
      await db.delete(users).where(eq(users.id, studentBUserId));
      await db.delete(users).where(eq(users.id, otherSchoolUserId));
      await db.delete(libraryUnits).where(eq(libraryUnits.schoolId, schoolBId));
      await db.delete(schools).where(eq(schools.id, schoolBId));
      await db
        .delete(copies)
        .where(
          and(
            eq(copies.schoolId, schoolAId),
            eq(copies.assetNumber, testCopyAsset),
          ),
        );
      await db
        .delete(schoolMaterials)
        .where(eq(schoolMaterials.id, testMaterialId));
    } catch {
      // Best-effort cleanup
    }
    await app.close();
  });

  it("supports personal book entry, progress delta logging, private journal, goal & owner-only privacy", async () => {
    // 1. Set 2026 annual goal = 25
    const goalRes = await app.inject({
      method: "PUT",
      url: "/api/v1/reading/goals/2026",
      headers: { authorization: `Bearer ${studentAToken}` },
      payload: { targetBooks: 25 },
    });
    expect(goalRes.statusCode).toBe(200);
    expect(goalRes.json<{ targetBooks: number }>().targetBooks).toBe(25);

    // 2. Add a personal (off-catalog) book
    const createRes = await app.inject({
      method: "POST",
      url: "/api/v1/reading/entries",
      headers: { authorization: `Bearer ${studentAToken}` },
      payload: {
        customTitle: "Muhteşem Gatsby",
        customAuthor: "F. Scott Fitzgerald",
        customIsbn: "9780743273565",
        shelf: "currently_reading",
        totalPages: 232,
        currentPage: 0,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const entry = createRes.json<{ id: string; progressPercent: number }>();
    expect(entry.progressPercent).toBe(0);

    // 3. Update progress to page 190 -> 82%
    const patchRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/reading/entries/${entry.id}`,
      headers: { authorization: `Bearer ${studentAToken}` },
      payload: { currentPage: 190 },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json<{ progressPercent: number }>().progressPercent).toBe(
      82,
    );

    // 4. Reject currentPage > totalPages
    const badPageRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/reading/entries/${entry.id}`,
      headers: { authorization: `Bearer ${studentAToken}` },
      payload: { currentPage: 250 },
    });
    expect(badPageRes.statusCode).toBe(400);

    // 5. Add a private journal quote
    const journalRes = await app.inject({
      method: "POST",
      url: `/api/v1/reading/entries/${entry.id}/journals`,
      headers: { authorization: `Bearer ${studentAToken}` },
      payload: {
        entryType: "quote",
        pageNumber: 190,
        content: "Yeşil ışık umudu simgeliyor.",
      },
    });
    expect(journalRes.statusCode).toBe(201);
    const journalId = journalRes.json<{ id: string }>().id;

    // 6. Verify STRICT OWNER-ONLY PRIVACY (Student B, Librarian, Other School ALL get 404)
    for (const otherToken of [
      studentBToken,
      librarianTokenA,
      otherSchoolUserToken,
    ]) {
      const readJournals = await app.inject({
        method: "GET",
        url: `/api/v1/reading/entries/${entry.id}/journals`,
        headers: { authorization: `Bearer ${otherToken}` },
      });
      expect(readJournals.statusCode).toBe(404);

      const patchEntry = await app.inject({
        method: "PATCH",
        url: `/api/v1/reading/entries/${entry.id}`,
        headers: { authorization: `Bearer ${otherToken}` },
        payload: { rating: 1 },
      });
      expect(patchEntry.statusCode).toBe(404);

      const delJournal = await app.inject({
        method: "DELETE",
        url: `/api/v1/reading/journals/${journalId}`,
        headers: { authorization: `Bearer ${otherToken}` },
      });
      expect(delJournal.statusCode).toBe(404);
    }

    // 7. Verify dashboard stats reflect 190 pages and 1 journal
    const dashRes = await app.inject({
      method: "GET",
      url: "/api/v1/reading/dashboard?year=2026",
      headers: { authorization: `Bearer ${studentAToken}` },
    });
    expect(dashRes.statusCode).toBe(200);
    const dash = dashRes.json<{
      statsThisMonth: { pagesRead: number; booksFinished: number };
      statsAllTime: { totalPagesRead: number; totalJournalEntries: number };
      goal: { targetBooks: number; completedBooksThisYear: number } | null;
    }>();
    expect(dash.statsThisMonth.pagesRead).toBeGreaterThanOrEqual(190);
    expect(dash.statsAllTime.totalJournalEntries).toBeGreaterThanOrEqual(1);
    expect(dash.goal?.targetBooks).toBe(25);

    // 8. Mark as read with 5 stars -> advances currentPage to 232 & increments goal progress
    const finishRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/reading/entries/${entry.id}`,
      headers: { authorization: `Bearer ${studentAToken}` },
      payload: { shelf: "read", rating: 5 },
    });
    expect(finishRes.statusCode).toBe(200);
    expect(finishRes.json<{ currentPage: number; rating: number }>().currentPage).toBe(232);
    expect(finishRes.json<{ currentPage: number; rating: number }>().rating).toBe(5);
  });

  it("auto-syncs checked out library book to student's currently_reading shelf", async () => {
    const checkoutRes = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/checkout",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        assetNumber: testCopyAsset,
        studentId: studentARecordId,
      },
    });
    expect(checkoutRes.statusCode).toBe(201);
    const loanId = checkoutRes.json<{ loan: { id: string } }>().loan.id;

    const entriesRes = await app.inject({
      method: "GET",
      url: "/api/v1/reading/entries?shelf=currently_reading",
      headers: { authorization: `Bearer ${studentAToken}` },
    });
    expect(entriesRes.statusCode).toBe(200);
    const items = entriesRes.json<{
      items: Array<{ schoolMaterialId: string | null; effectiveTotalPages: number | null }>;
    }>().items;
    const synced = items.find((i) => i.schoolMaterialId === testMaterialId);
    expect(synced).toBeTruthy();
    expect(synced?.effectiveTotalPages).toBe(232);

    // Return copy cleanly so DB remains tidy
    const returnRes = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/return",
      headers: { authorization: `Bearer ${librarianTokenA}` },
      payload: {
        assetNumber: testCopyAsset,
        condition: "good",
      },
    });
    expect(returnRes.statusCode).toBe(200);
    expect(loanId).toBeTruthy();
  });

  it("validates ISBN checksum and allows owner to edit personal book metadata", async () => {
    const badIsbnRes = await app.inject({
      method: "POST",
      url: "/api/v1/reading/entries",
      headers: { authorization: `Bearer ${studentAToken}` },
      payload: {
        customTitle: "Hatalı ISBN Kitabı",
        customAuthor: "Sentetik Yazar",
        customIsbn: "1234567890",
        shelf: "want_to_read",
        totalPages: 120,
      },
    });
    expect(badIsbnRes.statusCode).toBe(400);

    const createRes = await app.inject({
      method: "POST",
      url: "/api/v1/reading/entries",
      headers: { authorization: `Bearer ${studentAToken}` },
      payload: {
        customTitle: "İlk Başlık",
        customAuthor: "İlk Yazar",
        customIsbn: "9780743273565",
        shelf: "want_to_read",
        totalPages: 200,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const createdId = createRes.json<{ id: string }>().id;

    const editRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/reading/entries/${createdId}`,
      headers: { authorization: `Bearer ${studentAToken}` },
      payload: {
        customTitle: "Güncellenmiş Başlık",
        customAuthor: "Güncellenmiş Yazar",
        customIsbn: "0-306-40615-2",
        totalPages: 245,
      },
    });
    expect(editRes.statusCode).toBe(200);
    const edited = editRes.json<{
      title: string;
      author: string;
      isbn: string;
      totalPages: number;
    }>();
    expect(edited.title).toBe("Güncellenmiş Başlık");
    expect(edited.author).toBe("Güncellenmiş Yazar");
    expect(edited.isbn).toBe("9780306406157");
    expect(edited.totalPages).toBe(245);
  });
});
