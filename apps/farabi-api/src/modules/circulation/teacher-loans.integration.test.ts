import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { readSheet } from "read-excel-file/node";
import type {
  LoanDetailDto,
  MonthlyReadersReportDto,
  PaginatedLoansResponse,
  PaginatedTeachersResponse,
  ReportsOverviewResponse,
  SchoolPolicyResponse,
  UserRole,
} from "@farabi/shared";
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
  readingEntries,
  refreshTokens,
  reservations,
  schoolMaterials,
  schools,
  students,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { hashPassword } from "../auth/crypto";
import { getSchoolPolicy } from "../ops/service";
import { resolveSchoolPolicy } from "./service";

const PASSWORD = "FarabiOgretmen2026!";
const DAY_MS = 24 * 60 * 60 * 1000;

describe("Loans to teachers (PostgreSQL 16)", () => {
  let app: FastifyInstance;
  let db: FarabiDatabase;
  let pool: pg.Pool;
  let passwordHash: string;
  /** Lends one book to a student, but two to a teacher. */
  let schoolId: string;
  let otherSchoolId: string;
  let librarian: { id: string; token: string };
  let otherLibrarian: { id: string; token: string };

  const suffix = randomBytes(4).toString("hex");
  const unitIds = new Map<string, string>();
  const catalogIds: string[] = [];
  const userIds: string[] = [];
  let sequence = 0;

  function nextLabel(): string {
    sequence += 1;
    return `${suffix}-${sequence}`.toUpperCase();
  }

  function request(
    token: string | null,
    method: "GET" | "POST",
    url: string,
    payload?: Record<string, unknown>,
  ) {
    return app.inject({
      method,
      url,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      payload,
    });
  }

  function checkout(
    payload: Record<string, unknown>,
    token: string | null = librarian.token,
  ) {
    return request(token, "POST", "/api/v1/circulation/checkout", payload);
  }

  async function createAccount(
    role: UserRole,
    options: {
      inSchoolId?: string;
      fullName?: string;
      userActive?: boolean;
      membershipActive?: boolean;
      mustChangePassword?: boolean;
    } = {},
  ) {
    const username = `ogr.${nextLabel().toLowerCase()}`;
    const [user] = await db
      .insert(users)
      .values({
        username,
        passwordHash,
        fullName: options.fullName ?? "Sentetik Öğretmen",
        isActive: options.userActive ?? true,
        mustChangePassword: options.mustChangePassword ?? false,
      })
      .returning({ id: users.id });
    userIds.push(user!.id);
    await db.insert(memberships).values({
      schoolId: options.inSchoolId ?? schoolId,
      userId: user!.id,
      role,
      isActive: options.membershipActive ?? true,
    });
    return { id: user!.id, username };
  }

  async function createSignedIn(
    role: UserRole,
    options: Parameters<typeof createAccount>[1] = {},
  ) {
    const { id, username } = await createAccount(role, options);
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username, password: PASSWORD },
    });
    expect(login.statusCode).toBe(200);
    return { id, token: login.json<{ accessToken: string }>().accessToken };
  }

  async function createStudent() {
    const [student] = await db
      .insert(students)
      .values({
        schoolId,
        schoolNumber: `T-${nextLabel()}`,
        firstName: "Sentetik",
        lastName: "Öğrenci",
        grade: "9",
        section: "A",
      })
      .returning({ id: students.id });
    return student!.id;
  }

  async function createCopies(count = 1, inSchoolId = schoolId) {
    const [catalog] = await db
      .insert(catalogRecords)
      .values({ title: `Sentetik Kitap ${nextLabel()}`, author: "Sentetik Yazar" })
      .returning({ id: catalogRecords.id });
    catalogIds.push(catalog!.id);
    const [material] = await db
      .insert(schoolMaterials)
      .values({ schoolId: inSchoolId, catalogRecordId: catalog!.id })
      .returning({ id: schoolMaterials.id });
    return db
      .insert(copies)
      .values(
        Array.from({ length: count }, () => ({
          schoolId: inSchoolId,
          schoolMaterialId: material!.id,
          unitId: unitIds.get(inSchoolId)!,
          assetNumber: `T-${nextLabel()}`,
        })),
      )
      .returning({
        id: copies.id,
        assetNumber: copies.assetNumber,
        materialId: copies.schoolMaterialId,
      });
  }

  async function createCopy() {
    return (await createCopies())[0]!;
  }

  async function lendTo(teacherUserId: string) {
    const copy = await createCopy();
    const res = await checkout({ copyId: copy.id, teacherUserId });
    expect(res.statusCode, res.body).toBe(201);
    return { loan: res.json<{ loan: LoanDetailDto }>().loan, copy };
  }

  async function makeOverdue(loanId: string) {
    await db
      .update(loans)
      .set({
        loanedAt: new Date(Date.now() - 20 * DAY_MS),
        dueAt: new Date(Date.now() - 5 * DAY_MS),
      })
      .where(eq(loans.id, loanId));
  }

  async function auditOf(loanId: string, action: string) {
    const rows = await db
      .select({ metadata: auditLogs.metadataJson, actor: auditLogs.actorUserId })
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, loanId), eq(auditLogs.action, action)));
    expect(rows).toHaveLength(1);
    return rows[0]!;
  }

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: "test",
      DATABASE_URL: process.env.DATABASE_URL,
      JWT_ACCESS_SECRET: "test-jwt-access-secret-minimum-32-characters!!",
      JWT_REFRESH_SECRET: "test-jwt-refresh-secret-minimum-32-characters!!",
      CORS_ORIGINS: "http://localhost:5173",
      API_PORT: "3000",
      AUTH_RATE_LIMIT_MAX: "200",
    });
    const client = createDbClient(config.databaseUrl);
    db = client.db;
    pool = client.pool;
    app = await buildApp({ config, db, pool, logger: false });
    passwordHash = await hashPassword(PASSWORD);

    const created = await db
      .insert(schools)
      .values([
        {
          code: `OGR-A-${suffix}`,
          name: "Sentetik Öğretmen Okulu A",
          city: "Düzce",
          district: "Merkez",
          settingsJson: {
            loanDays: 15,
            maxStudentLoans: 1,
            maxTeacherLoans: 2,
            maxRenewals: 1,
            reservationHoldHours: 48,
            maxExcelImportRows: 500,
            defaultAssetPrefix: "FRB",
          },
        },
        {
          code: `OGR-B-${suffix}`,
          name: "Sentetik Öğretmen Okulu B",
          city: "Düzce",
          district: "Merkez",
        },
      ])
      .returning({ id: schools.id });
    schoolId = created[0]!.id;
    otherSchoolId = created[1]!.id;
    for (const id of [schoolId, otherSchoolId]) {
      const [unit] = await db
        .insert(libraryUnits)
        .values({ schoolId: id, name: "Ana Kütüphane", unitType: "main" })
        .returning({ id: libraryUnits.id });
      unitIds.set(id, unit!.id);
    }
    librarian = await createSignedIn("librarian", {
      fullName: "Sentetik Kütüphaneci",
    });
    otherLibrarian = await createSignedIn("librarian", {
      inSchoolId: otherSchoolId,
      fullName: "Sentetik Kütüphaneci",
    });
  });

  afterAll(async () => {
    const schoolIds = [schoolId, otherSchoolId];
    try {
      await app.close();
      for (const table of [
        auditLogs,
        reservations,
        loans,
        readingEntries,
        copies,
        schoolMaterials,
        libraryUnits,
        students,
        refreshTokens,
        memberships,
      ]) {
        await db.delete(table).where(inArray(table.schoolId, schoolIds));
      }
      await db.delete(users).where(inArray(users.id, userIds));
      await db
        .delete(catalogRecords)
        .where(inArray(catalogRecords.id, catalogIds));
      await db.delete(schools).where(inArray(schools.id, schoolIds));
    } finally {
      await pool.end();
    }
  });

  describe("lending", () => {
    it("records the teacher as the borrower, and the teacher sees the loan", async () => {
      const teacher = await createSignedIn("teacher", {
        fullName: "Sentetik Işık Öğretmen",
      });
      const { loan, copy } = await lendTo(teacher.id);
      expect(loan).toMatchObject({
        copyId: copy.id,
        teacherUserId: teacher.id,
        teacherFullName: "Sentetik Işık Öğretmen",
        studentId: null,
        studentFullName: null,
        studentSchoolNumber: null,
        status: "active",
        checkedOutBy: librarian.id,
      });
      expect(Date.parse(loan.dueAt) - Date.parse(loan.loanedAt)).toBe(15 * DAY_MS);

      const [row] = await db.select().from(loans).where(eq(loans.id, loan.id));
      expect(row).toMatchObject({ borrowerUserId: teacher.id, studentId: null });
      const audit = await auditOf(loan.id, "LOAN_CHECKOUT");
      expect(audit.actor).toBe(librarian.id);
      expect(audit.metadata).toMatchObject({
        borrowerUserId: teacher.id,
        studentId: null,
        assetNumber: copy.assetNumber,
      });

      const own = await request(teacher.token, "GET", "/api/v1/circulation/loans");
      expect(own.json<PaginatedLoansResponse>().items.map((l) => l.id)).toEqual([
        loan.id,
      ]);
      const colleague = await createSignedIn("teacher");
      const others = await request(
        colleague.token,
        "GET",
        `/api/v1/circulation/loans?teacherUserId=${teacher.id}`,
      );
      expect(others.json<PaginatedLoansResponse>().items).toEqual([]);

      // Reading shelves belong to students' pages; a teacher gets no entry there.
      const shelf = await db
        .select()
        .from(readingEntries)
        .where(eq(readingEntries.userId, teacher.id));
      expect(shelf).toEqual([]);
    });

    it("uses the teachers' limit, not the students'", async () => {
      const teacher = await createAccount("teacher");
      await lendTo(teacher.id);
      await lendTo(teacher.id);
      const third = await checkout({
        copyId: (await createCopy()).id,
        teacherUserId: teacher.id,
      });
      expect(third.statusCode).toBe(409);
      expect(third.json()).toMatchObject({
        error: {
          code: "MAX_ACTIVE_LOANS_EXCEEDED",
          message: "Öğretmen aynı anda en fazla 2 kitap ödünç alabilir.",
        },
      });

      const studentId = await createStudent();
      const first = await checkout({ copyId: (await createCopy()).id, studentId });
      expect(first.statusCode).toBe(201);
      const second = await checkout({ copyId: (await createCopy()).id, studentId });
      expect(second.json()).toMatchObject({
        error: { message: "Öğrenci aynı anda en fazla 1 kitap ödünç alabilir." },
      });
    });

    it("lends five books when the school has not set a teachers' limit", async () => {
      await db
        .update(schools)
        .set({ settingsJson: {} as never })
        .where(eq(schools.id, otherSchoolId));
      const teacher = await createAccount("teacher", {
        inSchoolId: otherSchoolId,
      });
      const statuses: number[] = [];
      for (let i = 0; i < 6; i += 1) {
        const [copy] = await createCopies(1, otherSchoolId);
        const res = await checkout(
          { copyId: copy!.id, teacherUserId: teacher.id },
          otherLibrarian.token,
        );
        statuses.push(res.statusCode);
      }
      expect(statuses).toEqual([201, 201, 201, 201, 201, 409]);
    });

    it("follows the limit an administrator sets in the settings from the next loan on", async () => {
      const setLimit = (maxTeacherLoans: number, token = admin.token) =>
        app.inject({
          method: "PATCH",
          url: "/api/v1/ops/policy",
          headers: { authorization: `Bearer ${token}` },
          payload: { maxTeacherLoans },
        });
      const readLimits = async (token: string) => {
        const res = await request(token, "GET", "/api/v1/ops/policy");
        return res.json<SchoolPolicyResponse>().policy;
      };
      const admin = await createSignedIn("school_admin");
      const assistant = await createSignedIn("student_assistant");
      const teacher = await createAccount("teacher");
      const lend = async () =>
        checkout({ copyId: (await createCopy()).id, teacherUserId: teacher.id });
      const before = await readLimits(librarian.token);
      expect(before.maxTeacherLoans).toBe(2);
      expect((await readLimits(otherLibrarian.token)).maxTeacherLoans).toBe(5);

      for (const token of [librarian.token, assistant.token]) {
        expect((await setLimit(1, token)).statusCode).toBe(403);
      }
      for (const invalid of [0, 101, 2.5]) {
        expect((await setLimit(invalid)).statusCode).toBe(400);
      }
      expect(await readLimits(librarian.token)).toEqual(before);

      try {
        expect((await setLimit(3)).json<SchoolPolicyResponse>().policy).toEqual({
          ...before,
          maxTeacherLoans: 3,
        });
        expect([await lend(), await lend(), await lend()].map((r) => r.statusCode)).toEqual(
          [201, 201, 201],
        );
        expect((await lend()).json()).toMatchObject({
          error: { message: "Öğretmen aynı anda en fazla 3 kitap ödünç alabilir." },
        });

        // Lowering it takes no book back, but lends no more either.
        expect((await setLimit(1)).statusCode).toBe(200);
        expect((await lend()).json()).toMatchObject({
          error: { message: "Öğretmen aynı anda en fazla 1 kitap ödünç alabilir." },
        });
        expect((await readLimits(otherLibrarian.token)).maxTeacherLoans).toBe(5);
      } finally {
        await setLimit(2);
      }
    });

    it("lends as many books as the settings page shows, whatever is stored", async () => {
      const [school] = await db
        .insert(schools)
        .values({
          code: `OGR-C-${suffix}`,
          name: "Sentetik Öğretmen Okulu C",
          city: "Düzce",
          district: "Merkez",
        })
        .returning({ id: schools.id });
      try {
        for (const [stored, effective] of [
          [250, 100],
          [2.9, 2],
          [0, 5],
          ["7", 5],
        ]) {
          await db
            .update(schools)
            .set({ settingsJson: { maxTeacherLoans: stored } as never })
            .where(eq(schools.id, school!.id));
          const lending = await resolveSchoolPolicy(db, school!.id);
          expect(lending.maxTeacherLoans, String(stored)).toBe(effective);
          expect((await getSchoolPolicy(db, school!.id)).policy.maxTeacherLoans).toBe(
            effective,
          );
        }
      } finally {
        await db.delete(schools).where(eq(schools.id, school!.id));
      }
    });

    it("keeps the limit when several desks lend at the same moment", async () => {
      const teacher = await createAccount("teacher");
      const targets = await Promise.all(Array.from({ length: 5 }, createCopy));
      const results = await Promise.all(
        targets.map((copy) =>
          checkout({ copyId: copy.id, teacherUserId: teacher.id }),
        ),
      );
      expect(results.map((r) => r.statusCode).sort()).toEqual([
        201, 201, 409, 409, 409,
      ]);
    });

    it("refuses a teacher with an overdue book, and a second copy of the same title", async () => {
      const teacher = await createAccount("teacher");
      const [one, two] = await createCopies(2);
      const first = await checkout({ copyId: one!.id, teacherUserId: teacher.id });
      expect(first.statusCode).toBe(201);
      const sameTitle = await checkout({
        copyId: two!.id,
        teacherUserId: teacher.id,
      });
      expect(sameTitle.statusCode).toBe(409);
      expect(sameTitle.json()).toMatchObject({
        error: { code: "TEACHER_ALREADY_HAS_MATERIAL" },
      });

      await makeOverdue(first.json<{ loan: LoanDetailDto }>().loan.id);
      const overdue = await checkout({
        copyId: (await createCopy()).id,
        teacherUserId: teacher.id,
      });
      expect(overdue.statusCode).toBe(409);
      expect(overdue.json()).toMatchObject({
        error: { code: "TEACHER_HAS_OVERDUE_LOAN" },
      });
    });

    it("does not hand over a copy held for a student", async () => {
      const teacher = await createAccount("teacher");
      const copy = await createCopy();
      await db
        .update(copies)
        .set({ loanStatus: "reserved" })
        .where(eq(copies.id, copy.id));
      await db.insert(reservations).values({
        schoolId,
        schoolMaterialId: copy.materialId,
        studentId: await createStudent(),
        queuePosition: 1,
        status: "ready",
        assignedCopyId: copy.id,
        expiresAt: new Date(Date.now() + DAY_MS),
      });
      const res = await checkout({ copyId: copy.id, teacherUserId: teacher.id });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({
        error: { code: "COPY_RESERVED_FOR_ANOTHER" },
      });
    });

    it("accepts exactly one borrower", async () => {
      const copyId = (await createCopy()).id;
      const teacherUserId = (await createAccount("teacher")).id;
      for (const payload of [
        { copyId, teacherUserId, studentId: await createStudent() },
        { copyId, teacherUserId, schoolNumber: "SYN-0001" },
        { copyId, teacherUserId: "abc" },
        { copyId },
      ]) {
        const res = await checkout(payload);
        expect(res.statusCode, JSON.stringify(payload)).toBe(400);
        expect(res.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
      }
    });

    it("accepts only active teachers of the same school", async () => {
      const copyId = (await createCopy()).id;
      for (const [who, teacherUserId] of [
        ["nobody", randomUUID()],
        ["a librarian", librarian.id],
        ["a student", (await createAccount("student")).id],
        [
          "another school's teacher",
          (await createAccount("teacher", { inSchoolId: otherSchoolId })).id,
        ],
      ] as const) {
        const res = await checkout({ copyId, teacherUserId });
        expect(res.statusCode, who).toBe(404);
        expect(res.json()).toMatchObject({ error: { code: "TEACHER_NOT_FOUND" } });
      }
      for (const options of [{ userActive: false }, { membershipActive: false }]) {
        const { id } = await createAccount("teacher", options);
        const res = await checkout({ copyId, teacherUserId: id });
        expect(res.statusCode, JSON.stringify(options)).toBe(409);
        expect(res.json()).toMatchObject({ error: { code: "TEACHER_INACTIVE" } });
      }
      const [copy] = await db.select().from(copies).where(eq(copies.id, copyId));
      expect(copy!.loanStatus).toBe("available");
    });
  });

  describe("roles", () => {
    it("lets only librarians and administrators lend to teachers and look them up", async () => {
      const teacher = await createAccount("teacher");
      const callers: ReadonlyArray<readonly [string, string | null, number]> = [
        ["nobody", null, 401],
        ["a duty student", (await createSignedIn("student_assistant")).token, 403],
        ["a student", (await createSignedIn("student")).token, 403],
        ["a teacher", (await createSignedIn("teacher")).token, 403],
        [
          "a librarian with a temporary password",
          (await createSignedIn("librarian", { mustChangePassword: true })).token,
          403,
        ],
        ["an administrator", (await createSignedIn("school_admin")).token, 201],
      ];
      for (const [who, token, status] of callers) {
        const lent = await checkout(
          { copyId: (await createCopy()).id, teacherUserId: teacher.id },
          token,
        );
        expect(lent.statusCode, who).toBe(status);
        const list = await request(token, "GET", "/api/v1/circulation/teachers");
        expect(list.statusCode, who).toBe(status === 201 ? 200 : status);
      }
    });

    it("tells a duty student nothing about teachers, but lets them take a book back", async () => {
      const assistant = await createSignedIn("student_assistant");
      const teacher = await createAccount("teacher", { fullName: "Gizli Öğretmen" });
      const { copy } = await lendTo(teacher.id);

      // The same answer whether the id exists or not.
      const answers = await Promise.all(
        [teacher.id, randomUUID()].map(async (teacherUserId) => {
          const res = await checkout(
            { copyId: (await createCopy()).id, teacherUserId },
            assistant.token,
          );
          return [res.statusCode, res.json<{ error: unknown }>().error];
        }),
      );
      expect(answers[0]).toEqual(answers[1]);
      expect(answers[0]![0]).toBe(403);

      const returned = await request(
        assistant.token,
        "POST",
        "/api/v1/circulation/return",
        { copyId: copy.id },
      );
      expect(returned.statusCode).toBe(200);
      expect(returned.body).not.toContain("Gizli");
      expect(returned.body).not.toContain(teacher.id);

      const toStudent = await checkout(
        { copyId: copy.id, studentId: await createStudent() },
        assistant.token,
      );
      expect(toStudent.statusCode).toBe(201);
    });
  });

  describe("finding teachers", () => {
    it("searches active teachers of the own school by name, the Turkish way", async () => {
      const mark = `Zq${suffix}`;
      const isik = await createAccount("teacher", { fullName: `${mark} IŞIK` });
      const ilgaz = await createAccount("teacher", { fullName: `${mark} İlgaz` });
      await createAccount("teacher", {
        fullName: `${mark} Işık Kapalı`,
        userActive: false,
      });
      await createAccount("teacher", {
        fullName: `${mark} Işık Ayrılmış`,
        membershipActive: false,
      });
      await createAccount("librarian", { fullName: `${mark} Işık Kütüphane` });
      await createAccount("teacher", {
        fullName: `${mark} Işık Yabancı`,
        inSchoolId: otherSchoolId,
      });

      const find = async (query: string) =>
        (
          await request(
            librarian.token,
            "GET",
            `/api/v1/circulation/teachers?${query}`,
          )
        ).json<PaginatedTeachersResponse>();
      const q = (text: string) => `q=${encodeURIComponent(text)}`;

      expect((await find(q(`${mark} ışık`))).items).toEqual([
        { userId: isik.id, fullName: `${mark} IŞIK`, username: isik.username },
      ]);
      const all = await find(q(mark.toUpperCase()));
      expect(all.items.map((t) => t.userId).sort()).toEqual(
        [isik.id, ilgaz.id].sort(),
      );
      const page = await find(`${q(mark)}&limit=1&page=2`);
      expect(page.items).toHaveLength(1);
      expect(page.meta).toMatchObject({ total: 2, totalPages: 2 });
      expect((await find(q("%"))).items).toEqual([]);
    });
  });

  describe("after lending", () => {
    it("finds teachers' loans by name and by teacher, within the school", async () => {
      const name = `Şahin${suffix} Öğretmen`;
      const teacher = await createAccount("teacher", { fullName: name });
      const { loan } = await lendTo(teacher.id);
      for (const query of [
        `q=${encodeURIComponent(name.toLocaleUpperCase("tr-TR"))}`,
        `teacherUserId=${teacher.id}`,
      ]) {
        const url = `/api/v1/circulation/loans?${query}`;
        const own = await request(librarian.token, "GET", url);
        expect(own.json<PaginatedLoansResponse>().items, query).toMatchObject([
          { id: loan.id, teacherUserId: teacher.id, teacherFullName: name },
        ]);
        const foreign = await request(otherLibrarian.token, "GET", url);
        expect(foreign.json<PaginatedLoansResponse>().items, query).toEqual([]);
      }
    });

    it("renews, takes back and closes teachers' loans as lost, naming the teacher in the audit log", async () => {
      const teacher = await createAccount("teacher");
      const kept = await lendTo(teacher.id);
      const renewed = await request(
        librarian.token,
        "POST",
        `/api/v1/circulation/loans/${kept.loan.id}/renew`,
        {},
      );
      expect(renewed.statusCode).toBe(200);
      expect(renewed.json()).toMatchObject({
        loan: { renewalCount: 1, teacherUserId: teacher.id },
      });
      const returned = await request(
        librarian.token,
        "POST",
        "/api/v1/circulation/return",
        { copyId: kept.copy.id },
      );
      expect(returned.json()).toMatchObject({
        loan: { status: "returned", teacherUserId: teacher.id },
        copy: { loanStatus: "available" },
      });
      expect((await auditOf(kept.loan.id, "LOAN_RETURN")).metadata).toMatchObject({
        borrowerUserId: teacher.id,
      });

      const gone = await lendTo(teacher.id);
      const lost = await request(
        librarian.token,
        "POST",
        `/api/v1/circulation/loans/${gone.loan.id}/lost`,
        {},
      );
      expect(lost.json()).toMatchObject({
        loan: { status: "lost", teacherUserId: teacher.id },
        copy: { loanStatus: "lost" },
      });
      expect((await auditOf(gone.loan.id, "LOAN_LOST")).metadata).toMatchObject({
        borrowerUserId: teacher.id,
      });
    });

    it("names the teacher in the overdue report and its Excel file", async () => {
      const name = `Geciken${suffix} Öğretmen`;
      const teacher = await createAccount("teacher", { fullName: name });
      const { loan, copy } = await lendTo(teacher.id);
      await makeOverdue(loan.id);

      const overview = await request(
        librarian.token,
        "GET",
        "/api/v1/reports/overview",
      );
      const item = overview
        .json<ReportsOverviewResponse>()
        .overdueItems.find((entry) => entry.loanId === loan.id);
      expect(item).toMatchObject({
        teacherFullName: name,
        studentId: null,
        studentFullName: null,
      });

      const file = await request(
        librarian.token,
        "GET",
        "/api/v1/reports/overdue/export",
      );
      expect(file.statusCode).toBe(200);
      const rows = await readSheet(file.rawPayload);
      const row = rows.find((cells) => cells.includes(copy.assetNumber));
      expect(row?.slice(0, 3)).toEqual([null, name, "Öğretmen"]);
    });

    it("keeps teachers out of the students' monthly ranking", async () => {
      const month = new Date().toISOString().slice(0, 7);
      const read = async () =>
        (
          await request(
            librarian.token,
            "GET",
            `/api/v1/reports/monthly-readers?month=${month}`,
          )
        ).json<MonthlyReadersReportDto>();
      const before = await read();
      const teacher = await createAccount("teacher");
      const { copy } = await lendTo(teacher.id);
      await request(librarian.token, "POST", "/api/v1/circulation/return", {
        copyId: copy.id,
      });
      expect(await read()).toEqual(before);
    });

    it("keeps the borrower in the school's JSON backup", async () => {
      const name = `Yedek${suffix} Öğretmen`;
      const teacher = await createAccount("teacher", { fullName: name });
      const { loan } = await lendTo(teacher.id);
      const admin = await createSignedIn("school_admin");
      const res = await request(admin.token, "GET", "/api/v1/ops/backup/snapshot");
      expect(res.statusCode).toBe(200);
      const backup = res.json<{ loans: Array<Record<string, unknown>> }>();
      expect(backup.loans.find((row) => row.id === loan.id)).toMatchObject({
        studentId: null,
        teacherUserId: teacher.id,
        teacherFullName: name,
      });
      expect(res.body).not.toContain(teacher.username);
    });
  });

  it("PostgreSQL itself refuses a borrower of another school, and two borrowers", async () => {
    const foreign = await createAccount("teacher", { inSchoolId: otherSchoolId });
    const own = await createAccount("teacher");
    const insert = (borrower: { borrowerUserId: string; studentId?: string }, copyId: string) =>
      db.insert(loans).values({
        ...borrower,
        schoolId,
        copyId,
        checkedOutBy: librarian.id,
        academicYear: "2026-2027",
        dueAt: new Date(Date.now() + DAY_MS),
      });
    const copyId = (await createCopy()).id;
    await expect(
      insert({ borrowerUserId: foreign.id }, copyId),
    ).rejects.toMatchObject({
      cause: { code: "23503", constraint: "loans_school_borrower_fk" },
    });
    await expect(
      insert({ borrowerUserId: own.id, studentId: await createStudent() }, copyId),
    ).rejects.toMatchObject({
      cause: { code: "23514", constraint: "loans_one_borrower_chk" },
    });
  });
});
