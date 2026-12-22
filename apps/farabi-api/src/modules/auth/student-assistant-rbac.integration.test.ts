import { randomBytes, randomUUID } from "node:crypto";
import { STUDENT_CARD_PREFIX } from "@farabi/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../app";
import { loadConfig } from "../../config";
import {
  catalogRecords,
  copies,
  createDbClient,
  libraryCards,
  libraryUnits,
  memberships,
  reservations,
  schoolMaterials,
  schools,
  students,
  users,
  type FarabiDatabase,
} from "../../db/index";

const SEED_PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";

/** Everything a duty student may call. Extending this list is a security decision. */
const ALLOWED_FOR_ASSISTANT = [
  "GET /api/v1/auth/me",
  "POST /api/v1/auth/change-password",
  "POST /api/v1/barcode/lookup",
  "POST /api/v1/circulation/checkout",
  "POST /api/v1/circulation/return",
];

/** Routes that need no login at all, so no role can be refused. */
const PUBLIC_ROUTES = [
  "GET /health",
  "POST /api/v1/auth/login",
  "POST /api/v1/auth/logout",
  "POST /api/v1/auth/refresh",
  "GET /api/v1/kiosk/:schoolCode/overview",
  "GET /api/v1/kiosk/:schoolCode/search",
  "GET /api/v1/kiosk/:schoolCode/materials/:materialId/cover",
];

describe("student_assistant least privilege (PostgreSQL 16)", () => {
  let app: FastifyInstance;
  let db: FarabiDatabase;
  let pool: pg.Pool;

  const registeredRoutes: string[] = [];
  const suffix = randomUUID().slice(0, 8).toUpperCase();

  let schoolId = "";
  let otherSchoolId = "";
  let unitId = "";
  let otherUnitId = "";
  let assistantToken = "";
  let librarianToken = "";
  let assetSeq = 0;

  async function createSchool(label: string) {
    const [school] = await db
      .insert(schools)
      .values({
        code: `AST-${label}-${suffix}`,
        name: `Sentetik Nöbet Okulu ${label} ${suffix}`,
        city: "Düzce",
        district: "Merkez",
      })
      .returning({ id: schools.id });
    const [unit] = await db
      .insert(libraryUnits)
      .values({ schoolId: school!.id, name: "Ana Kütüphane", unitType: "main" })
      .returning({ id: libraryUnits.id });
    return { id: school!.id, unitId: unit!.id };
  }

  async function createStaff(role: "librarian" | "student_assistant") {
    const [seeded] = await db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.username, "synthetic.librarian"))
      .limit(1);
    const username = `ast.${role}.${suffix.toLowerCase()}`;
    const [user] = await db
      .insert(users)
      .values({
        username,
        passwordHash: seeded!.passwordHash,
        fullName: "Sentetik Personel",
      })
      .returning({ id: users.id });
    await db.insert(memberships).values({ schoolId, userId: user!.id, role });
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username, password: SEED_PASSWORD },
    });
    expect(res.statusCode).toBe(200);
    return res.json<{ accessToken: string }>().accessToken;
  }

  async function createStudent(firstName: string) {
    const cardToken = `${STUDENT_CARD_PREFIX}${randomBytes(24).toString("base64url")}`;
    const [student] = await db
      .insert(students)
      .values({
        schoolId,
        schoolNumber: `AST-${firstName}-${suffix}`,
        firstName,
        lastName: "Sentetik",
        grade: "10",
        section: "C",
      })
      .returning({ id: students.id, schoolNumber: students.schoolNumber });
    await db
      .insert(libraryCards)
      .values({ schoolId, studentId: student!.id, cardToken });
    return { ...student!, cardToken };
  }

  async function createCopy(target?: { schoolId: string; unitId: string }) {
    const owner = target ?? { schoolId, unitId };
    assetSeq += 1;
    const [record] = await db
      .insert(catalogRecords)
      .values({
        title: `Nöbet Kitabı ${assetSeq}`,
        author: "Sentetik Yazar",
        materialType: "book",
        language: "tr",
      })
      .returning({ id: catalogRecords.id });
    const [material] = await db
      .insert(schoolMaterials)
      .values({ schoolId: owner.schoolId, catalogRecordId: record!.id })
      .returning({ id: schoolMaterials.id });
    const [copy] = await db
      .insert(copies)
      .values({
        schoolId: owner.schoolId,
        schoolMaterialId: material!.id,
        unitId: owner.unitId,
        assetNumber: `AST-${suffix}-${assetSeq}`,
        notes: "Kütüphaneciye özel not",
        donorNote: "Sentetik Bağışçı",
      })
      .returning({ id: copies.id, assetNumber: copies.assetNumber });
    return { ...copy!, schoolMaterialId: material!.id };
  }

  function post(url: string, payload: object, token = assistantToken) {
    return app.inject({
      method: "POST",
      url,
      payload,
      headers: { authorization: `Bearer ${token}` },
    });
  }

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL?.trim();
    if (!databaseUrl) {
      throw new Error("DATABASE_URL is required to run integration tests.");
    }
    const config = loadConfig({
      NODE_ENV: "test",
      DATABASE_URL: databaseUrl,
      JWT_ACCESS_SECRET: "test-jwt-access-secret-minimum-32-characters!!",
      JWT_REFRESH_SECRET: "test-jwt-refresh-secret-minimum-32-characters!!",
      CORS_ORIGINS: "http://localhost:5173",
      API_PORT: "3000",
      AUTH_RATE_LIMIT_MAX: "200",
      AUTH_RATE_LIMIT_WINDOW_MS: "60000",
    });
    const client = createDbClient(config.databaseUrl);
    db = client.db;
    pool = client.pool;
    app = await buildApp({
      config,
      db,
      pool,
      logger: false,
      onRoute: ({ method, url }) => {
        for (const verb of [method].flat()) {
          // HEAD twins of GET routes and CORS preflights carry no data of their own.
          if (verb !== "HEAD" && verb !== "OPTIONS") {
            registeredRoutes.push(`${verb} ${url}`);
          }
        }
      },
    });

    const school = await createSchool("A");
    schoolId = school.id;
    unitId = school.unitId;
    const otherSchool = await createSchool("B");
    otherSchoolId = otherSchool.id;
    otherUnitId = otherSchool.unitId;
    assistantToken = await createStaff("student_assistant");
    librarianToken = await createStaff("librarian");
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it("returns 403 on every registered route outside checkout, return, scan and own account", async () => {
    // Guards against the walk passing because it saw nothing.
    expect(registeredRoutes).toEqual(
      expect.arrayContaining([
        ...ALLOWED_FOR_ASSISTANT,
        ...PUBLIC_ROUTES,
        "GET /api/v1/circulation/loans",
        "POST /api/v1/circulation/loans/:id/renew",
        "GET /api/v1/reservations",
        "POST /api/v1/reservations",
        "DELETE /api/v1/reservations/:id",
        "GET /api/v1/copies",
        "GET /api/v1/materials/:id",
      ]),
    );

    const open = new Set([...ALLOWED_FOR_ASSISTANT, ...PUBLIC_ROUTES]);
    const notForbidden: string[] = [];
    for (const route of registeredRoutes) {
      if (open.has(route)) continue;
      const [method, url] = route.split(" ") as ["GET" | "POST", string];
      const res = await app.inject({
        method,
        url: url.replace(/:\w+/g, randomUUID()),
        headers: { authorization: `Bearer ${assistantToken}` },
        ...(method === "GET" ? {} : { payload: {} }),
      });
      if (res.statusCode !== 403) {
        notForbidden.push(`${route} -> ${res.statusCode}`);
      }
    }
    expect(notForbidden).toEqual([]);
  });

  it("keeps the assistant's own account endpoint working", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: `Bearer ${assistantToken}` },
    });
    expect(res.statusCode).toBe(200);
  });

  it("scans a copy without donorNote, librarian notes or bookkeeping fields", async () => {
    const copy = await createCopy();
    const res = await post("/api/v1/barcode/lookup", { code: copy.assetNumber });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      kind: "ASSET_CODE",
      normalizedCode: copy.assetNumber,
      copy: {
        id: copy.id,
        schoolMaterialId: copy.schoolMaterialId,
        unitName: "Ana Kütüphane",
        shelfLocation: null,
        assetNumber: copy.assetNumber,
        loanStatus: "available",
        condition: "good",
        materialTitle: expect.stringContaining("Nöbet Kitabı") as string,
        materialAuthor: "Sentetik Yazar",
        materialIsbn: null,
        materialType: "book",
        isLoanable: true,
      },
    });

    // Library staff still see the full record.
    const staffRes = await post(
      "/api/v1/barcode/lookup",
      { code: copy.assetNumber },
      librarianToken,
    );
    expect(staffRes.json()).toMatchObject({
      copy: { donorNote: "Sentetik Bağışçı", notes: "Kütüphaneciye özel not" },
    });
  });

  it("does not reveal another school's copy to a scan", async () => {
    const foreign = await createCopy({
      schoolId: otherSchoolId,
      unitId: otherUnitId,
    });
    const res = await post("/api/v1/barcode/lookup", {
      code: foreign.assetNumber,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ kind: "ASSET_CODE", copy: null });
  });

  it("scans a student card and gets only what checkout needs", async () => {
    const student = await createStudent("Kart");
    const res = await post("/api/v1/barcode/lookup", {
      code: student.cardToken,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      kind: "STUDENT_CARD",
      student: {
        id: student.id,
        schoolNumber: student.schoolNumber,
        fullName: "Kart Sentetik",
        isActive: true,
      },
    });
  });

  it("checks out to the scanned student and names only that student", async () => {
    const student = await createStudent("Odunc");
    const copy = await createCopy();
    const res = await post("/api/v1/circulation/checkout", {
      studentId: student.id,
      assetNumber: copy.assetNumber,
    });
    expect(res.statusCode).toBe(201);
    const { loan } = res.json<{ loan: Record<string, unknown> }>();
    expect(loan).toMatchObject({
      assetNumber: copy.assetNumber,
      studentId: student.id,
      studentFullName: "Odunc Sentetik",
      studentSchoolNumber: student.schoolNumber,
      status: "active",
    });
    for (const field of [
      "studentGrade",
      "studentSection",
      "checkedOutBy",
      "returnedTo",
    ]) {
      expect(loan).not.toHaveProperty(field);
    }
  });

  it("returns a copy without revealing who had it or who is next in the queue", async () => {
    const borrower = await createStudent("Alan");
    const waiting = await createStudent("Bekleyen");
    const copy = await createCopy();
    const checkout = await post("/api/v1/circulation/checkout", {
      studentId: borrower.id,
      assetNumber: copy.assetNumber,
    });
    expect(checkout.statusCode).toBe(201);
    await db.insert(reservations).values({
      schoolId,
      schoolMaterialId: copy.schoolMaterialId,
      studentId: waiting.id,
      queuePosition: 1,
    });

    const res = await post("/api/v1/circulation/return", {
      assetNumber: copy.assetNumber,
      condition: "good",
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{
      loan: Record<string, unknown>;
      copy: Record<string, unknown>;
      promotedReservation: unknown;
    }>();
    // The desk still learns that the book must be set aside, not shelved.
    expect(body.copy.loanStatus).toBe("reserved");
    expect(body.promotedReservation).toBeNull();
    expect(body.loan).toMatchObject({
      assetNumber: copy.assetNumber,
      status: "returned",
    });
    for (const secret of [
      borrower.id,
      borrower.schoolNumber,
      "Alan Sentetik",
      waiting.id,
      waiting.schoolNumber,
      "Bekleyen Sentetik",
    ]) {
      expect(res.body).not.toContain(secret);
    }

    // The FIFO queue itself moved on as usual.
    const [reservation] = await db
      .select({ status: reservations.status })
      .from(reservations)
      .where(
        and(
          eq(reservations.schoolId, schoolId),
          eq(reservations.studentId, waiting.id),
        ),
      );
    expect(reservation?.status).toBe("ready");
  });
});
