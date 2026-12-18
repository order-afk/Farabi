import { randomBytes, randomUUID } from "node:crypto";
import { MEB_DEFAULT_SETTINGS, STUDENT_CARD_PREFIX } from "@farabi/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
  reservations,
  schoolMaterials,
  schools,
  students,
  users,
  type FarabiDatabase,
} from "../../db/index";

const TEST_ACCESS_SECRET = "test-jwt-access-secret-minimum-32-characters!!";
const TEST_REFRESH_SECRET = "test-jwt-refresh-secret-minimum-32-characters!!";
const SEED_PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";

function generateSyntheticCardToken(): string {
  return `${STUDENT_CARD_PREFIX}${randomBytes(24).toString("base64url")}`;
}

describe("Circulation & FIFO Reservation Engine against PostgreSQL 16", () => {
  let app: FastifyInstance;
  let db: FarabiDatabase;
  let pool: pg.Pool;
  let config: ApiConfig;

  const runSuffix = randomUUID().slice(0, 8).toUpperCase();

  let schoolAId = "";
  let schoolBId = "";
  let unitAId = "";

  let tokenLibrarianA = "";
  let tokenAssistantA = "";
  let tokenStudent1A = "";
  let tokenStudent2A = "";
  let tokenLibrarianB = "";

  let student1AId = "";
  let student2AId = "";
  let student3AId = "";
  let student4AId = "";
  let student1BId = "";

  let student1ACard = "";
  let student2ACard = "";
  let student3ACard = "";
  let revokedStudent4ACard = "";

  let assetSeq = 1;

  async function loginAs(username: string): Promise<string> {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: {
        username,
        password: SEED_PASSWORD,
      },
    });
    expect(res.statusCode).toBe(200);
    return (res.json() as { accessToken: string }).accessToken;
  }

  async function createSyntheticMaterialWithCopies(opts: {
    schoolId: string;
    unitId: string;
    title: string;
    materialType?: "book" | "reference" | "periodical";
    isLoanable?: boolean;
    copyCount: number;
  }): Promise<{
    schoolMaterialId: string;
    createdCopies: Array<{ id: string; assetNumber: string }>;
  }> {
    const materialType = opts.materialType ?? "book";
    const isLoanable =
      opts.isLoanable ??
      (materialType !== "reference" && materialType !== "periodical");

    const [cat] = await db
      .insert(catalogRecords)
      .values({
        title: opts.title,
        author: "Sentetik Test Yazarı",
        publisher: "Sentetik Yayınları",
        publicationYear: 2024,
        editionNumber: 1,
        materialType,
        language: "tr",
      })
      .returning({ id: catalogRecords.id });

    const [mat] = await db
      .insert(schoolMaterials)
      .values({
        schoolId: opts.schoolId,
        catalogRecordId: cat!.id,
        isLoanable,
      })
      .returning({ id: schoolMaterials.id });

    const createdCopies: Array<{ id: string; assetNumber: string }> = [];
    for (let i = 0; i < opts.copyCount; i += 1) {
      const assetNumber = `C6A-${runSuffix}-${String(assetSeq).padStart(4, "0")}`;
      assetSeq += 1;
      const [cp] = await db
        .insert(copies)
        .values({
          schoolId: opts.schoolId,
          schoolMaterialId: mat!.id,
          unitId: opts.unitId,
          assetNumber,
          loanStatus: "available",
          condition: "good",
        })
        .returning({ id: copies.id, assetNumber: copies.assetNumber });
      createdCopies.push(cp!);
    }

    return {
      schoolMaterialId: mat!.id,
      createdCopies,
    };
  }

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL?.trim();
    if (!databaseUrl) {
      throw new Error(
        "DATABASE_URL is required to run PostgreSQL 16 circulation integration tests.",
      );
    }

    config = loadConfig({
      NODE_ENV: "test",
      DATABASE_URL: databaseUrl,
      JWT_ACCESS_SECRET: TEST_ACCESS_SECRET,
      JWT_REFRESH_SECRET: TEST_REFRESH_SECRET,
      CORS_ORIGINS: "http://localhost:5173",
      API_PORT: "3000",
      AUTH_RATE_LIMIT_MAX: "500",
      AUTH_RATE_LIMIT_WINDOW_MS: "60000",
    });

    const client = createDbClient(config.databaseUrl);
    db = client.db;
    pool = client.pool;
    app = await buildApp({ config, db, pool, logger: false });

    // Reuse the seeded Argon2id hash so test setup avoids repeated slow KDF invocations.
    const seededUsers = await db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.username, "synthetic.librarian"))
      .limit(1);

    const passwordHash = seededUsers[0]?.passwordHash;
    if (!passwordHash) {
      throw new Error(
        "Expected seeded synthetic.librarian user in database before running integration tests.",
      );
    }

    const [schoolA] = await db
      .insert(schools)
      .values({
        code: `C6A-A-${runSuffix}`,
        name: `Sentetik Farabi Test Lisesi A (${runSuffix})`,
        city: "Düzce",
        district: "Merkez",
        settingsJson: {
          ...MEB_DEFAULT_SETTINGS,
          maxStudentLoans: 3,
          loanDays: 14,
          maxRenewals: 1,
          reservationHoldHours: 48,
        },
      })
      .returning({ id: schools.id });
    schoolAId = schoolA!.id;

    const [schoolB] = await db
      .insert(schools)
      .values({
        code: `C6A-B-${runSuffix}`,
        name: `Sentetik Akçakoca Test Lisesi B (${runSuffix})`,
        city: "Düzce",
        district: "Akçakoca",
        settingsJson: MEB_DEFAULT_SETTINGS,
      })
      .returning({ id: schools.id });
    schoolBId = schoolB!.id;

    const [unitA] = await db
      .insert(libraryUnits)
      .values({
        schoolId: schoolAId,
        name: "Ana Kütüphane A",
        unitType: "main",
      })
      .returning({ id: libraryUnits.id });
    unitAId = unitA!.id;

    await db.insert(libraryUnits).values({
      schoolId: schoolBId,
      name: "Ana Kütüphane B",
      unitType: "main",
    });

    const lowerSuffix = runSuffix.toLowerCase();
    const usernames = {
      librarianA: `c6a.lib.a.${lowerSuffix}`,
      assistantA: `c6a.ast.a.${lowerSuffix}`,
      student1A: `c6a.stu1.a.${lowerSuffix}`,
      student2A: `c6a.stu2.a.${lowerSuffix}`,
      student3A: `c6a.stu3.a.${lowerSuffix}`,
      librarianB: `c6a.lib.b.${lowerSuffix}`,
    };

    const insertedUsers = await db
      .insert(users)
      .values([
        {
          username: usernames.librarianA,
          passwordHash,
          fullName: "Sentetik Kütüphaneci A",
        },
        {
          username: usernames.assistantA,
          passwordHash,
          fullName: "Sentetik Nöbetçi Öğrenci A",
        },
        {
          username: usernames.student1A,
          passwordHash,
          fullName: "Deniz Yılmaz",
        },
        {
          username: usernames.student2A,
          passwordHash,
          fullName: "Ece Kaya",
        },
        {
          username: usernames.student3A,
          passwordHash,
          fullName: "Mert Çelik",
        },
        {
          username: usernames.librarianB,
          passwordHash,
          fullName: "Sentetik Kütüphaneci B",
        },
      ])
      .returning({ id: users.id, username: users.username });

    const userIdByName = new Map(
      insertedUsers.map((u) => [u.username, u.id]),
    );

    await db.insert(memberships).values([
      {
        schoolId: schoolAId,
        userId: userIdByName.get(usernames.librarianA)!,
        role: "librarian",
      },
      {
        schoolId: schoolAId,
        userId: userIdByName.get(usernames.assistantA)!,
        role: "student_assistant",
      },
      {
        schoolId: schoolAId,
        userId: userIdByName.get(usernames.student1A)!,
        role: "student",
      },
      {
        schoolId: schoolAId,
        userId: userIdByName.get(usernames.student2A)!,
        role: "student",
      },
      {
        schoolId: schoolAId,
        userId: userIdByName.get(usernames.student3A)!,
        role: "student",
      },
      {
        schoolId: schoolBId,
        userId: userIdByName.get(usernames.librarianB)!,
        role: "librarian",
      },
    ]);

    const insertedStudentsA = await db
      .insert(students)
      .values([
        {
          schoolId: schoolAId,
          userId: userIdByName.get(usernames.student1A)!,
          schoolNumber: "1001",
          firstName: "Deniz",
          lastName: "Yılmaz",
          grade: "10",
          section: "A",
        },
        {
          schoolId: schoolAId,
          userId: userIdByName.get(usernames.student2A)!,
          schoolNumber: "1002",
          firstName: "Ece",
          lastName: "Kaya",
          grade: "10",
          section: "B",
        },
        {
          schoolId: schoolAId,
          userId: userIdByName.get(usernames.student3A)!,
          schoolNumber: "1003",
          firstName: "Mert",
          lastName: "Çelik",
          grade: "11",
          section: "A",
        },
        {
          schoolId: schoolAId,
          schoolNumber: "1004",
          firstName: "Zeynep",
          lastName: "Arslan",
          grade: "9",
          section: "C",
        },
      ])
      .returning({ id: students.id, schoolNumber: students.schoolNumber });

    student1AId = insertedStudentsA.find((s) => s.schoolNumber === "1001")!.id;
    student2AId = insertedStudentsA.find((s) => s.schoolNumber === "1002")!.id;
    student3AId = insertedStudentsA.find((s) => s.schoolNumber === "1003")!.id;
    student4AId = insertedStudentsA.find((s) => s.schoolNumber === "1004")!.id;

    const [stuB] = await db
      .insert(students)
      .values({
        schoolId: schoolBId,
        schoolNumber: "2001",
        firstName: "Bora",
        lastName: "Şahin",
        grade: "10",
        section: "A",
      })
      .returning({ id: students.id });
    student1BId = stuB!.id;

    student1ACard = generateSyntheticCardToken();
    student2ACard = generateSyntheticCardToken();
    student3ACard = generateSyntheticCardToken();
    revokedStudent4ACard = generateSyntheticCardToken();

    await db.insert(libraryCards).values([
      {
        schoolId: schoolAId,
        studentId: student1AId,
        cardToken: student1ACard,
        status: "active",
      },
      {
        schoolId: schoolAId,
        studentId: student2AId,
        cardToken: student2ACard,
        status: "active",
      },
      {
        schoolId: schoolAId,
        studentId: student3AId,
        cardToken: student3ACard,
        status: "active",
      },
      {
        schoolId: schoolAId,
        studentId: student4AId,
        cardToken: revokedStudent4ACard,
        status: "revoked",
        revokedAt: new Date(),
      },
    ]);

    tokenLibrarianA = await loginAs(usernames.librarianA);
    tokenAssistantA = await loginAs(usernames.assistantA);
    tokenStudent1A = await loginAs(usernames.student1A);
    tokenStudent2A = await loginAs(usernames.student2A);
    tokenLibrarianB = await loginAs(usernames.librarianB);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    if (pool) {
      await pool.end();
    }
  });

  it("1. executes 2-scan checkout + return happy path, logs audit_logs, blocks duplicate material & overdue checkouts, and computes dynamic overdueDays", async () => {
    const { createdCopies } = await createSyntheticMaterialWithCopies({
      schoolId: schoolAId,
      unitId: unitAId,
      title: "Çalıkuşu",
      copyCount: 2,
    });
    const copy1 = createdCopies[0]!;
    const copy2 = createdCopies[1]!;

    // 2-scan checkout by student_assistant using studentCardCode + lowercase assetNumber
    const checkoutRes = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/checkout",
      headers: { authorization: `Bearer ${tokenAssistantA}` },
      payload: {
        studentCardCode: ` ${student1ACard}\n`,
        assetNumber: copy1.assetNumber.toLowerCase(),
        notes: "Nöbetçi masa teslimi",
      },
    });
    expect(checkoutRes.statusCode).toBe(201);
    const checkoutBody = checkoutRes.json() as {
      loan: {
        id: string;
        copyId: string;
        assetNumber: string;
        studentId: string;
        status: string;
        isOverdue: boolean;
        overdueDays: number;
      };
      fulfilledReservationId: string | null;
    };
    expect(checkoutBody.loan.copyId).toBe(copy1.id);
    expect(checkoutBody.loan.assetNumber).toBe(copy1.assetNumber);
    expect(checkoutBody.loan.studentId).toBe(student1AId);
    expect(checkoutBody.loan.status).toBe("active");
    expect(checkoutBody.loan.isOverdue).toBe(false);
    expect(checkoutBody.loan.overdueDays).toBe(0);
    expect(checkoutBody.fulfilledReservationId).toBeNull();

    // Student cannot check out a second copy of the same school_material_id
    const dupMaterialRes = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/checkout",
      headers: { authorization: `Bearer ${tokenLibrarianA}` },
      payload: {
        studentId: student1AId,
        copyId: copy2.id,
      },
    });
    expect(dupMaterialRes.statusCode).toBe(409);
    expect(
      (dupMaterialRes.json() as { error: { code: string } }).error.code,
    ).toBe("STUDENT_ALREADY_HAS_MATERIAL");

    // Simulate overdue loan by shifting loaned_at and due_at into the past
    const twentyDaysAgo = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000);
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    await db
      .update(loans)
      .set({
        loanedAt: twentyDaysAgo,
        dueAt: threeDaysAgo,
      })
      .where(eq(loans.id, checkoutBody.loan.id));

    // Dynamic overdue detection in GET /api/v1/circulation/loans?status=overdue
    const overdueListRes = await app.inject({
      method: "GET",
      url: `/api/v1/circulation/loans?status=overdue&q=${encodeURIComponent("Çalıkuşu")}`,
      headers: { authorization: `Bearer ${tokenLibrarianA}` },
    });
    expect(overdueListRes.statusCode).toBe(200);
    const overdueList = overdueListRes.json() as {
      items: Array<{
        id: string;
        status: string;
        isOverdue: boolean;
        overdueDays: number;
      }>;
    };
    const foundOverdue = overdueList.items.find(
      (item) => item.id === checkoutBody.loan.id,
    );
    expect(foundOverdue).toBeDefined();
    expect(foundOverdue?.status).toBe("overdue");
    expect(foundOverdue?.isOverdue).toBe(true);
    expect(foundOverdue?.overdueDays).toBeGreaterThanOrEqual(3);

    // Checkout of another material is blocked while student has an overdue active loan
    const otherBook = await createSyntheticMaterialWithCopies({
      schoolId: schoolAId,
      unitId: unitAId,
      title: "Yaban",
      copyCount: 1,
    });
    const overdueBlockedCheckout = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/checkout",
      headers: { authorization: `Bearer ${tokenLibrarianA}` },
      payload: {
        studentId: student1AId,
        copyId: otherBook.createdCopies[0]!.id,
      },
    });
    expect(overdueBlockedCheckout.statusCode).toBe(409);
    expect(
      (overdueBlockedCheckout.json() as { error: { code: string } }).error.code,
    ).toBe("STUDENT_HAS_OVERDUE_LOAN");

    // Return the copy via assetNumber
    const returnRes = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/return",
      headers: { authorization: `Bearer ${tokenAssistantA}` },
      payload: {
        assetNumber: copy1.assetNumber,
        condition: "good",
      },
    });
    expect(returnRes.statusCode).toBe(200);
    const returnBody = returnRes.json() as {
      loan: { status: string; returnedAt: string | null; isOverdue: boolean };
      copy: { loanStatus: string; condition: string };
      promotedReservation: unknown;
    };
    expect(returnBody.loan.status).toBe("returned");
    expect(returnBody.loan.returnedAt).not.toBeNull();
    expect(returnBody.loan.isOverdue).toBe(false);
    expect(returnBody.copy.loanStatus).toBe("available");
    expect(returnBody.promotedReservation).toBeNull();

    // Returning an already-returned copy must fail 409 COPY_NOT_LOANED
    const secondReturnRes = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/return",
      headers: { authorization: `Bearer ${tokenLibrarianA}` },
      payload: {
        copyId: copy1.id,
      },
    });
    expect(secondReturnRes.statusCode).toBe(409);
    expect(
      (secondReturnRes.json() as { error: { code: string } }).error.code,
    ).toBe("COPY_NOT_LOANED");

    // Verify LOAN_CHECKOUT and LOAN_RETURN audit_logs exist for this loan
    const checkoutAudit = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.schoolId, schoolAId),
          eq(auditLogs.entityId, checkoutBody.loan.id),
          eq(auditLogs.action, "LOAN_CHECKOUT"),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);
    expect(checkoutAudit.length).toBe(1);

    const returnAudit = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.schoolId, schoolAId),
          eq(auditLogs.entityId, checkoutBody.loan.id),
          eq(auditLogs.action, "LOAN_RETURN"),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);
    expect(returnAudit.length).toBe(1);
  });

  it("2. serializes double-checkout race on the exact same physical copy via FOR UPDATE (one 201, one 409)", async () => {
    const { createdCopies } = await createSyntheticMaterialWithCopies({
      schoolId: schoolAId,
      unitId: unitAId,
      title: "İnce Memed",
      copyCount: 1,
    });
    const contestedCopy = createdCopies[0]!;

    const [res1, res2] = await Promise.all([
      app.inject({
        method: "POST",
        url: "/api/v1/circulation/checkout",
        headers: { authorization: `Bearer ${tokenLibrarianA}` },
        payload: {
          studentId: student1AId,
          copyId: contestedCopy.id,
        },
      }),
      app.inject({
        method: "POST",
        url: "/api/v1/circulation/checkout",
        headers: { authorization: `Bearer ${tokenLibrarianA}` },
        payload: {
          studentId: student2AId,
          copyId: contestedCopy.id,
        },
      }),
    ]);

    const statuses = [res1.statusCode, res2.statusCode].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const rejected = res1.statusCode === 409 ? res1 : res2;
    expect((rejected.json() as { error: { code: string } }).error.code).toBe(
      "COPY_ALREADY_LOANED",
    );

    const activeLoansForCopy = await db
      .select()
      .from(loans)
      .where(
        and(
          eq(loans.schoolId, schoolAId),
          eq(loans.copyId, contestedCopy.id),
          isNull(loans.returnedAt),
        ),
      );
    expect(activeLoansForCopy.length).toBe(1);

    // Clean up active loan so student loan slots remain free for subsequent tests
    await app.inject({
      method: "POST",
      url: "/api/v1/circulation/return",
      headers: { authorization: `Bearer ${tokenLibrarianA}` },
      payload: { copyId: contestedCopy.id },
    });
  });

  it("3. serializes max active loans race for the same student via student row FOR UPDATE (one 201, one 409 MAX_ACTIVE_LOANS_EXCEEDED)", async () => {
    const books = await Promise.all([
      createSyntheticMaterialWithCopies({
        schoolId: schoolAId,
        unitId: unitAId,
        title: "Saatleri Ayarlama Enstitüsü",
        copyCount: 1,
      }),
      createSyntheticMaterialWithCopies({
        schoolId: schoolAId,
        unitId: unitAId,
        title: "Huzur",
        copyCount: 1,
      }),
      createSyntheticMaterialWithCopies({
        schoolId: schoolAId,
        unitId: unitAId,
        title: "Kürk Mantolu Madonna",
        copyCount: 1,
      }),
      createSyntheticMaterialWithCopies({
        schoolId: schoolAId,
        unitId: unitAId,
        title: "Tutunamayanlar",
        copyCount: 1,
      }),
    ]);

    // Check out maxActiveLoans - 1 (2 of 3) books sequentially to student3A
    for (const book of [books[0]!, books[1]!]) {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/circulation/checkout",
        headers: { authorization: `Bearer ${tokenLibrarianA}` },
        payload: {
          studentId: student3AId,
          copyId: book.createdCopies[0]!.id,
        },
      });
      expect(res.statusCode).toBe(201);
    }

    // Attempt two concurrent checkouts on two distinct available copies for student3A
    const [raceRes1, raceRes2] = await Promise.all([
      app.inject({
        method: "POST",
        url: "/api/v1/circulation/checkout",
        headers: { authorization: `Bearer ${tokenLibrarianA}` },
        payload: {
          studentId: student3AId,
          copyId: books[2]!.createdCopies[0]!.id,
        },
      }),
      app.inject({
        method: "POST",
        url: "/api/v1/circulation/checkout",
        headers: { authorization: `Bearer ${tokenLibrarianA}` },
        payload: {
          studentId: student3AId,
          copyId: books[3]!.createdCopies[0]!.id,
        },
      }),
    ]);

    const statuses = [raceRes1.statusCode, raceRes2.statusCode].sort(
      (a, b) => a - b,
    );
    expect(statuses).toEqual([201, 409]);

    const loser = raceRes1.statusCode === 409 ? raceRes1 : raceRes2;
    expect((loser.json() as { error: { code: string } }).error.code).toBe(
      "MAX_ACTIVE_LOANS_EXCEEDED",
    );

    const winnerCopyId =
      raceRes1.statusCode === 201
        ? books[2]!.createdCopies[0]!.id
        : books[3]!.createdCopies[0]!.id;

    const activeForStudent = await db
      .select()
      .from(loans)
      .where(
        and(
          eq(loans.schoolId, schoolAId),
          eq(loans.studentId, student3AId),
          isNull(loans.returnedAt),
        ),
      );
    expect(activeForStudent.length).toBe(3);

    // Return all 3 copies to keep student3A clean
    for (const copyId of [
      books[0]!.createdCopies[0]!.id,
      books[1]!.createdCopies[0]!.id,
      winnerCopyId,
    ]) {
      const ret = await app.inject({
        method: "POST",
        url: "/api/v1/circulation/return",
        headers: { authorization: `Bearer ${tokenLibrarianA}` },
        payload: { copyId },
      });
      expect(ret.statusCode).toBe(200);
    }
  });

  it("4. rejects checkout and reservation of non-loanable reference/periodical materials with 422 MATERIAL_NOT_LOANABLE", async () => {
    const refMat = await createSyntheticMaterialWithCopies({
      schoolId: schoolAId,
      unitId: unitAId,
      title: "Türkçe Sözlük (Başvuru)",
      materialType: "reference",
      isLoanable: false,
      copyCount: 1,
    });

    const periodicalMat = await createSyntheticMaterialWithCopies({
      schoolId: schoolAId,
      unitId: unitAId,
      title: "Bilim ve Teknik Dergisi",
      materialType: "periodical",
      isLoanable: false,
      copyCount: 1,
    });

    const refCheckout = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/checkout",
      headers: { authorization: `Bearer ${tokenLibrarianA}` },
      payload: {
        studentId: student1AId,
        copyId: refMat.createdCopies[0]!.id,
      },
    });
    expect(refCheckout.statusCode).toBe(422);
    expect(
      (refCheckout.json() as { error: { code: string } }).error.code,
    ).toBe("MATERIAL_NOT_LOANABLE");

    const perCheckout = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/checkout",
      headers: { authorization: `Bearer ${tokenLibrarianA}` },
      payload: {
        studentId: student1AId,
        copyId: periodicalMat.createdCopies[0]!.id,
      },
    });
    expect(perCheckout.statusCode).toBe(422);
    expect(
      (perCheckout.json() as { error: { code: string } }).error.code,
    ).toBe("MATERIAL_NOT_LOANABLE");

    const refReserve = await app.inject({
      method: "POST",
      url: "/api/v1/reservations",
      headers: { authorization: `Bearer ${tokenStudent1A}` },
      payload: {
        schoolMaterialId: refMat.schoolMaterialId,
      },
    });
    expect(refReserve.statusCode).toBe(422);
    expect(
      (refReserve.json() as { error: { code: string } }).error.code,
    ).toBe("MATERIAL_NOT_LOANABLE");
  });

  it("5. manages full FIFO reservation lifecycle: shelf-availability block, return promotion, wrong-student block, cancellation promotion, fulfillment, and lazy hold expiration", async () => {
    const popularBook = await createSyntheticMaterialWithCopies({
      schoolId: schoolAId,
      unitId: unitAId,
      title: "Suç ve Ceza",
      copyCount: 1,
    });
    const soleCopy = popularBook.createdCopies[0]!;

    // Reserving while copy is available on shelf -> 409 COPY_AVAILABLE_ON_SHELF
    const shelfAvailRes = await app.inject({
      method: "POST",
      url: "/api/v1/reservations",
      headers: { authorization: `Bearer ${tokenStudent1A}` },
      payload: {
        schoolMaterialId: popularBook.schoolMaterialId,
      },
    });
    expect(shelfAvailRes.statusCode).toBe(409);
    expect(
      (shelfAvailRes.json() as { error: { code: string } }).error.code,
    ).toBe("COPY_AVAILABLE_ON_SHELF");

    // Loan the sole copy to Student 3
    const loanToStu3 = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/checkout",
      headers: { authorization: `Bearer ${tokenLibrarianA}` },
      payload: {
        studentId: student3AId,
        copyId: soleCopy.id,
      },
    });
    expect(loanToStu3.statusCode).toBe(201);

    // Student 1 and Student 2 reserve in FIFO order
    const res1Create = await app.inject({
      method: "POST",
      url: "/api/v1/reservations",
      headers: { authorization: `Bearer ${tokenStudent1A}` },
      payload: { schoolMaterialId: popularBook.schoolMaterialId },
    });
    expect(res1Create.statusCode).toBe(201);
    const res1Id = (
      res1Create.json() as { reservation: { id: string; status: string } }
    ).reservation.id;

    // Duplicate reservation by Student 1 -> 409 DUPLICATE_RESERVATION
    const dupRes = await app.inject({
      method: "POST",
      url: "/api/v1/reservations",
      headers: { authorization: `Bearer ${tokenStudent1A}` },
      payload: { schoolMaterialId: popularBook.schoolMaterialId },
    });
    expect(dupRes.statusCode).toBe(409);
    expect((dupRes.json() as { error: { code: string } }).error.code).toBe(
      "DUPLICATE_RESERVATION",
    );

    const res2Create = await app.inject({
      method: "POST",
      url: "/api/v1/reservations",
      headers: { authorization: `Bearer ${tokenStudent2A}` },
      payload: { schoolMaterialId: popularBook.schoolMaterialId },
    });
    expect(res2Create.statusCode).toBe(201);
    const res2Id = (
      res2Create.json() as { reservation: { id: string; status: string } }
    ).reservation.id;

    // Returning the copy promotes Student 1 to 'ready' and marks copy 'reserved'
    const retRes = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/return",
      headers: { authorization: `Bearer ${tokenLibrarianA}` },
      payload: { copyId: soleCopy.id },
    });
    expect(retRes.statusCode).toBe(200);
    const retBody = retRes.json() as {
      copy: { loanStatus: string };
      promotedReservation: {
        id: string;
        studentId: string;
        status: string;
        assignedCopyId: string | null;
        expiresAt: string | null;
      } | null;
    };
    expect(retBody.copy.loanStatus).toBe("reserved");
    expect(retBody.promotedReservation?.id).toBe(res1Id);
    expect(retBody.promotedReservation?.studentId).toBe(student1AId);
    expect(retBody.promotedReservation?.status).toBe("ready");
    expect(retBody.promotedReservation?.assignedCopyId).toBe(soleCopy.id);
    expect(retBody.promotedReservation?.expiresAt).not.toBeNull();

    // Student 2 trying to check out the reserved copy gets 409 COPY_RESERVED_FOR_ANOTHER
    const wrongStudentCheckout = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/checkout",
      headers: { authorization: `Bearer ${tokenLibrarianA}` },
      payload: {
        studentId: student2AId,
        copyId: soleCopy.id,
      },
    });
    expect(wrongStudentCheckout.statusCode).toBe(409);
    expect(
      (wrongStudentCheckout.json() as { error: { code: string } }).error.code,
    ).toBe("COPY_RESERVED_FOR_ANOTHER");

    // Student 1 cancels their 'ready' reservation -> automatically promotes Student 2 to 'ready'
    const cancelRes1 = await app.inject({
      method: "DELETE",
      url: `/api/v1/reservations/${res1Id}`,
      headers: { authorization: `Bearer ${tokenStudent1A}` },
    });
    expect(cancelRes1.statusCode).toBe(200);
    const cancelBody = cancelRes1.json() as {
      reservation: { id: string; status: string };
      promotedReservation: {
        id: string;
        studentId: string;
        status: string;
        assignedCopyId: string | null;
      } | null;
    };
    expect(cancelBody.reservation.status).toBe("cancelled");
    expect(cancelBody.promotedReservation?.id).toBe(res2Id);
    expect(cancelBody.promotedReservation?.studentId).toBe(student2AId);
    expect(cancelBody.promotedReservation?.status).toBe("ready");
    expect(cancelBody.promotedReservation?.assignedCopyId).toBe(soleCopy.id);

    // Student 2 checks out the copy -> reservation becomes 'fulfilled'
    const stu2Checkout = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/checkout",
      headers: { authorization: `Bearer ${tokenLibrarianA}` },
      payload: {
        studentId: student2AId,
        copyId: soleCopy.id,
      },
    });
    expect(stu2Checkout.statusCode).toBe(201);
    expect(
      (stu2Checkout.json() as { fulfilledReservationId: string | null })
        .fulfilledReservationId,
    ).toBe(res2Id);

    const [fulfilledRow] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.id, res2Id));
    expect(fulfilledRow?.status).toBe("fulfilled");

    // Test lazy hold expiration: Student 1 reserves while Student 2 has the book, Student 2 returns -> Student 1 'ready'
    const resForExpiry = await app.inject({
      method: "POST",
      url: "/api/v1/reservations",
      headers: { authorization: `Bearer ${tokenStudent1A}` },
      payload: { schoolMaterialId: popularBook.schoolMaterialId },
    });
    expect(resForExpiry.statusCode).toBe(201);
    const expiringResId = (
      resForExpiry.json() as { reservation: { id: string } }
    ).reservation.id;

    const returnFromStu2 = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/return",
      headers: { authorization: `Bearer ${tokenLibrarianA}` },
      payload: { copyId: soleCopy.id },
    });
    expect(returnFromStu2.statusCode).toBe(200);

    // Backdate expires_at into the past so Student 1's hold is expired
    await db
      .update(reservations)
      .set({ expiresAt: new Date(Date.now() - 2 * 60 * 60 * 1000) })
      .where(eq(reservations.id, expiringResId));

    // Student 3 attempts checkout -> stale hold is lazily expired and copy is checked out cleanly!
    const checkoutAfterExpiry = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/checkout",
      headers: { authorization: `Bearer ${tokenLibrarianA}` },
      payload: {
        studentId: student3AId,
        copyId: soleCopy.id,
      },
    });
    expect(checkoutAfterExpiry.statusCode).toBe(201);

    const [expiredRow] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.id, expiringResId));
    expect(expiredRow?.status).toBe("expired");

    // Cleanup loan
    await app.inject({
      method: "POST",
      url: "/api/v1/circulation/return",
      headers: { authorization: `Bearer ${tokenLibrarianA}` },
      payload: { copyId: soleCopy.id },
    });
  });

  it("6. enforces renewal guards: blocked by waiting reservation, succeeds when queue is empty, and blocked at maxRenewals", async () => {
    const book = await createSyntheticMaterialWithCopies({
      schoolId: schoolAId,
      unitId: unitAId,
      title: "Sefiller",
      copyCount: 1,
    });
    const copy = book.createdCopies[0]!;

    const checkoutRes = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/checkout",
      headers: { authorization: `Bearer ${tokenLibrarianA}` },
      payload: {
        studentId: student1AId,
        copyId: copy.id,
      },
    });
    expect(checkoutRes.statusCode).toBe(201);
    const initialLoan = (
      checkoutRes.json() as { loan: { id: string; dueAt: string } }
    ).loan;

    // Student 2 places a waiting reservation
    const waitRes = await app.inject({
      method: "POST",
      url: "/api/v1/reservations",
      headers: { authorization: `Bearer ${tokenStudent2A}` },
      payload: { schoolMaterialId: book.schoolMaterialId },
    });
    expect(waitRes.statusCode).toBe(201);
    const waitResId = (waitRes.json() as { reservation: { id: string } })
      .reservation.id;

    // Renewal must fail with 409 RENEWAL_BLOCKED_BY_RESERVATION
    const blockedRenew = await app.inject({
      method: "POST",
      url: `/api/v1/circulation/loans/${initialLoan.id}/renew`,
      headers: { authorization: `Bearer ${tokenStudent1A}` },
      payload: {},
    });
    expect(blockedRenew.statusCode).toBe(409);
    expect(
      (blockedRenew.json() as { error: { code: string } }).error.code,
    ).toBe("RENEWAL_BLOCKED_BY_RESERVATION");

    // Student 2 cancels reservation -> queue becomes empty
    const cancelWait = await app.inject({
      method: "DELETE",
      url: `/api/v1/reservations/${waitResId}`,
      headers: { authorization: `Bearer ${tokenStudent2A}` },
    });
    expect(cancelWait.statusCode).toBe(200);

    // Student 1 renews own active loan -> 200
    const okRenew = await app.inject({
      method: "POST",
      url: `/api/v1/circulation/loans/${initialLoan.id}/renew`,
      headers: { authorization: `Bearer ${tokenStudent1A}` },
      payload: { notes: "Bitirmek için ek süre" },
    });
    expect(okRenew.statusCode).toBe(200);
    const renewedLoan = (
      okRenew.json() as {
        loan: { id: string; renewalCount: number; dueAt: string };
      }
    ).loan;
    expect(renewedLoan.renewalCount).toBe(1);
    expect(new Date(renewedLoan.dueAt).getTime()).toBeGreaterThan(
      new Date(initialLoan.dueAt).getTime(),
    );

    // Second renewal must fail with 409 RENEWAL_LIMIT_REACHED (maxRenewals = 1)
    const limitRenew = await app.inject({
      method: "POST",
      url: `/api/v1/circulation/loans/${initialLoan.id}/renew`,
      headers: { authorization: `Bearer ${tokenLibrarianA}` },
      payload: {},
    });
    expect(limitRenew.statusCode).toBe(409);
    expect((limitRenew.json() as { error: { code: string } }).error.code).toBe(
      "RENEWAL_LIMIT_REACHED",
    );

    // Cleanup
    await app.inject({
      method: "POST",
      url: "/api/v1/circulation/return",
      headers: { authorization: `Bearer ${tokenLibrarianA}` },
      payload: { copyId: copy.id },
    });
  });

  it("7. enforces RBAC, student privacy isolation, cross-school tenant isolation (404), and 403 CARD_REVOKED", async () => {
    const schoolABook = await createSyntheticMaterialWithCopies({
      schoolId: schoolAId,
      unitId: unitAId,
      title: "Beyaz Diş",
      copyCount: 1,
    });
    const copyA = schoolABook.createdCopies[0]!;

    // Revoked student card -> 403 CARD_REVOKED
    const revokedCardCheckout = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/checkout",
      headers: { authorization: `Bearer ${tokenLibrarianA}` },
      payload: {
        studentCardCode: revokedStudent4ACard,
        copyId: copyA.id,
      },
    });
    expect(revokedCardCheckout.statusCode).toBe(403);
    expect(
      (revokedCardCheckout.json() as { error: { code: string } }).error.code,
    ).toBe("CARD_REVOKED");

    // Unknown student card -> 404 CARD_NOT_FOUND
    const unknownCardCheckout = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/checkout",
      headers: { authorization: `Bearer ${tokenLibrarianA}` },
      payload: {
        studentCardCode: generateSyntheticCardToken(),
        copyId: copyA.id,
      },
    });
    expect(unknownCardCheckout.statusCode).toBe(404);
    expect(
      (unknownCardCheckout.json() as { error: { code: string } }).error.code,
    ).toBe("CARD_NOT_FOUND");

    // Student role gets 403 on checkout and return
    const studentCheckoutAttempt = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/checkout",
      headers: { authorization: `Bearer ${tokenStudent1A}` },
      payload: {
        studentId: student1AId,
        copyId: copyA.id,
      },
    });
    expect(studentCheckoutAttempt.statusCode).toBe(403);

    // School B librarian cannot check out School A's copy (404)
    const crossTenantCheckout = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/checkout",
      headers: { authorization: `Bearer ${tokenLibrarianB}` },
      payload: {
        studentId: student1BId,
        copyId: copyA.id,
      },
    });
    expect(crossTenantCheckout.statusCode).toBe(404);

    // School A librarian checks out Copy A to Student 1, and Student 2 places a reservation
    const validCheckout = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/checkout",
      headers: { authorization: `Bearer ${tokenLibrarianA}` },
      payload: {
        studentId: student1AId,
        copyId: copyA.id,
      },
    });
    expect(validCheckout.statusCode).toBe(201);
    const loanAId = (validCheckout.json() as { loan: { id: string } }).loan.id;

    const studentReturnAttempt = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/return",
      headers: { authorization: `Bearer ${tokenStudent1A}` },
      payload: { copyId: copyA.id },
    });
    expect(studentReturnAttempt.statusCode).toBe(403);

    const resCreate = await app.inject({
      method: "POST",
      url: "/api/v1/reservations",
      headers: { authorization: `Bearer ${tokenStudent2A}` },
      payload: { schoolMaterialId: schoolABook.schoolMaterialId },
    });
    expect(resCreate.statusCode).toBe(201);
    const reservationAId = (
      resCreate.json() as { reservation: { id: string } }
    ).reservation.id;

    // Student 2 cannot renew Student 1's loan (403)
    const otherStudentRenew = await app.inject({
      method: "POST",
      url: `/api/v1/circulation/loans/${loanAId}/renew`,
      headers: { authorization: `Bearer ${tokenStudent2A}` },
      payload: {},
    });
    expect(otherStudentRenew.statusCode).toBe(403);

    // Student 1 cannot cancel Student 2's reservation (403)
    const otherStudentCancelRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/reservations/${reservationAId}`,
      headers: { authorization: `Bearer ${tokenStudent1A}` },
    });
    expect(otherStudentCancelRes.statusCode).toBe(403);

    // Student 2 querying loans with ?studentId=student1AId sees ONLY their own loans (ignores studentId param)
    const stu2LoansView = await app.inject({
      method: "GET",
      url: `/api/v1/circulation/loans?studentId=${student1AId}`,
      headers: { authorization: `Bearer ${tokenStudent2A}` },
    });
    expect(stu2LoansView.statusCode).toBe(200);
    const stu2LoansItems = (
      stu2LoansView.json() as { items: Array<{ studentId: string }> }
    ).items;
    expect(
      stu2LoansItems.every((item) => item.studentId === student2AId),
    ).toBe(true);
    expect(
      stu2LoansItems.some((item) => item.studentId === student1AId),
    ).toBe(false);

    // Student 1 querying reservations with ?studentId=student2AId sees ONLY their own reservations
    const stu1ReservationsView = await app.inject({
      method: "GET",
      url: `/api/v1/reservations?studentId=${student2AId}`,
      headers: { authorization: `Bearer ${tokenStudent1A}` },
    });
    expect(stu1ReservationsView.statusCode).toBe(200);
    const stu1ResItems = (
      stu1ReservationsView.json() as {
        items: Array<{ id: string; studentId: string }>;
      }
    ).items;
    expect(
      stu1ResItems.every((item) => item.studentId === student1AId),
    ).toBe(true);
    expect(stu1ResItems.some((item) => item.id === reservationAId)).toBe(false);

    // School B librarian gets 404 on return, renew, and cancel against School A entities
    const crossTenantReturn = await app.inject({
      method: "POST",
      url: "/api/v1/circulation/return",
      headers: { authorization: `Bearer ${tokenLibrarianB}` },
      payload: { copyId: copyA.id },
    });
    expect(crossTenantReturn.statusCode).toBe(404);

    const crossTenantRenew = await app.inject({
      method: "POST",
      url: `/api/v1/circulation/loans/${loanAId}/renew`,
      headers: { authorization: `Bearer ${tokenLibrarianB}` },
      payload: {},
    });
    expect(crossTenantRenew.statusCode).toBe(404);

    const crossTenantCancel = await app.inject({
      method: "DELETE",
      url: `/api/v1/reservations/${reservationAId}`,
      headers: { authorization: `Bearer ${tokenLibrarianB}` },
    });
    expect(crossTenantCancel.statusCode).toBe(404);

    // School B list endpoints never include School A loans or reservations
    const schoolBLoans = await app.inject({
      method: "GET",
      url: "/api/v1/circulation/loans",
      headers: { authorization: `Bearer ${tokenLibrarianB}` },
    });
    expect(schoolBLoans.statusCode).toBe(200);
    expect(
      (schoolBLoans.json() as { items: unknown[] }).items.length,
    ).toBe(0);
  });
});
