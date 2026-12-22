import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import type {
  TeacherCredentialsResponse,
  PaginatedTeacherAccountsResponse,
  PaginatedTeachersResponse,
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
import { waitForLockQueue } from "../../db/lock-queue.test-util";
import { hashPassword } from "../auth/crypto";
import { REFRESH_COOKIE_NAME } from "../auth/routes";

const PASSWORD = "FarabiOgretmen2026!";

describe("Teacher accounts (PostgreSQL 16)", () => {
  let app: FastifyInstance;
  let db: FarabiDatabase;
  let pool: pg.Pool;
  let passwordHash: string;
  let schoolId: string;
  let otherSchoolId: string;
  let unitId: string;
  let admin: { id: string; token: string };
  let librarian: { id: string; token: string };
  let otherLibrarian: { id: string; token: string };

  const suffix = randomBytes(4).toString("hex");
  const schoolCode = `HSP-A-${suffix}`.toUpperCase();
  const otherSchoolCode = `HSP-B-${suffix}`.toUpperCase();
  const catalogIds: string[] = [];
  let sequence = 0;

  function nextLabel(): string {
    sequence += 1;
    return `${suffix}-${sequence}`;
  }

  function request(
    token: string | null,
    method: "GET" | "POST" | "PATCH",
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

  function login(username: string, password = PASSWORD, code?: string) {
    return app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username, password, schoolCode: code },
    });
  }

  /** An account made directly in the database, with a password the test knows. */
  async function insertAccount(
    role: UserRole,
    options: { inSchoolId?: string; fullName?: string } = {},
  ) {
    const username = `hsp.${nextLabel()}`;
    const [user] = await db
      .insert(users)
      .values({
        username,
        passwordHash,
        fullName: options.fullName ?? "Sentetik Kişi",
      })
      .returning({ id: users.id });
    await db.insert(memberships).values({
      schoolId: options.inSchoolId ?? schoolId,
      userId: user!.id,
      role,
    });
    return { id: user!.id, username };
  }

  async function signIn(username: string, code?: string) {
    const res = await login(username, PASSWORD, code);
    expect(res.statusCode, res.body).toBe(200);
    return {
      token: res.json<{ accessToken: string }>().accessToken,
      refreshToken: res.cookies.find((c) => c.name === REFRESH_COOKIE_NAME)!.value,
    };
  }

  async function insertSignedIn(
    role: UserRole,
    options: Parameters<typeof insertAccount>[1] = {},
  ) {
    const account = await insertAccount(role, options);
    return { ...account, ...(await signIn(account.username)) };
  }

  function createTeacher(
    payload: Record<string, unknown>,
    token: string | null = librarian.token,
  ) {
    return request(token, "POST", "/api/v1/teachers", payload);
  }

  function setActive(
    userId: string,
    isActive: boolean,
    token: string | null = librarian.token,
  ) {
    return request(token, "PATCH", `/api/v1/teachers/${userId}`, { isActive });
  }

  function resetPassword(
    userId: string,
    token: string | null = librarian.token,
  ) {
    return request(token, "POST", `/api/v1/teachers/${userId}/reset-password`);
  }

  function changePassword(
    token: string,
    currentPassword: string,
    newPassword: string,
  ) {
    return request(token, "POST", "/api/v1/auth/change-password", {
      currentPassword,
      newPassword,
    });
  }

  async function storedPassword(userId: string) {
    const [row] = await db
      .select({ hash: users.passwordHash, flag: users.mustChangePassword })
      .from(users)
      .where(eq(users.id, userId));
    return row!;
  }

  /** Runs `first` and then `second` into a lock on the user row, and lets them go in that order. */
  async function queueOnUserRow<A, B>(
    userId: string,
    first: () => PromiseLike<A>,
    second: () => PromiseLike<B>,
  ): Promise<[A, B]> {
    const holder = await pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
      const a = Promise.resolve(first());
      await waitForLockQueue(pool, holder, 1);
      const b = Promise.resolve(second());
      await waitForLockQueue(pool, holder, 2);
      await holder.query("COMMIT");
      return await Promise.all([a, b]);
    } finally {
      holder.release(true);
    }
  }

  async function listed(query: string, token = librarian.token) {
    const res = await request(token, "GET", `/api/v1/teachers?${query}`);
    expect(res.statusCode, res.body).toBe(200);
    return res.json<PaginatedTeacherAccountsResponse>();
  }

  async function offeredAtDesk(q: string) {
    const res = await request(
      librarian.token,
      "GET",
      `/api/v1/circulation/teachers?q=${encodeURIComponent(q)}`,
    );
    return res.json<PaginatedTeachersResponse>().items.map((t) => t.userId);
  }

  async function createCopy() {
    const [catalog] = await db
      .insert(catalogRecords)
      .values({ title: `Sentetik Kitap ${nextLabel()}` })
      .returning({ id: catalogRecords.id });
    catalogIds.push(catalog!.id);
    const [material] = await db
      .insert(schoolMaterials)
      .values({ schoolId, catalogRecordId: catalog!.id })
      .returning({ id: schoolMaterials.id });
    const [copy] = await db
      .insert(copies)
      .values({
        schoolId,
        schoolMaterialId: material!.id,
        unitId,
        assetNumber: `HSP-${nextLabel()}`.toUpperCase(),
      })
      .returning({ id: copies.id });
    return { copyId: copy!.id, materialId: material!.id };
  }

  function checkout(copyId: string, borrower: Record<string, string>) {
    return request(librarian.token, "POST", "/api/v1/circulation/checkout", {
      copyId,
      ...borrower,
    });
  }

  function returnCopy(copyId: string) {
    return request(librarian.token, "POST", "/api/v1/circulation/return", {
      copyId,
    });
  }

  async function insertStudent(userId: string | null = null) {
    const [student] = await db
      .insert(students)
      .values({
        schoolId,
        userId,
        schoolNumber: `H-${nextLabel()}`,
        firstName: "Sentetik",
        lastName: "Öğrenci",
        grade: "9",
        section: "A",
      })
      .returning({ id: students.id });
    return student!.id;
  }

  async function reserve(schoolMaterialId: string, studentId: string) {
    const res = await request(librarian.token, "POST", "/api/v1/reservations", {
      schoolMaterialId,
      studentId,
    });
    expect(res.statusCode, res.body).toBe(201);
  }

  async function reservationStatus(materialId: string, studentId: string) {
    const [row] = await db
      .select({ status: reservations.status })
      .from(reservations)
      .where(
        and(
          eq(reservations.schoolMaterialId, materialId),
          eq(reservations.studentId, studentId),
        ),
      );
    return row?.status;
  }

  async function openSessions(userId: string) {
    const rows = await db
      .select({ schoolId: refreshTokens.schoolId })
      .from(refreshTokens)
      .where(
        and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)),
      );
    return rows.map((row) => row.schoolId);
  }

  async function auditOf(userId: string) {
    return db
      .select({
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        actor: auditLogs.actorUserId,
        metadata: auditLogs.metadataJson,
      })
      .from(auditLogs)
      .where(eq(auditLogs.entityId, userId))
      .orderBy(auditLogs.createdAt);
  }

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: "test",
      DATABASE_URL: process.env.DATABASE_URL,
      JWT_ACCESS_SECRET: "test-jwt-access-secret-minimum-32-characters!!",
      JWT_REFRESH_SECRET: "test-jwt-refresh-secret-minimum-32-characters!!",
      CORS_ORIGINS: "http://localhost:5173",
      API_PORT: "3000",
      AUTH_RATE_LIMIT_MAX: "500",
    });
    const client = createDbClient(config.databaseUrl);
    db = client.db;
    pool = client.pool;
    app = await buildApp({ config, db, pool, logger: false });
    passwordHash = await hashPassword(PASSWORD);

    const created = await db
      .insert(schools)
      .values(
        [schoolCode, otherSchoolCode].map((code) => ({
          code,
          name: `Sentetik Hesap Okulu ${code}`,
          city: "Düzce",
          district: "Merkez",
        })),
      )
      .returning({ id: schools.id });
    schoolId = created[0]!.id;
    otherSchoolId = created[1]!.id;
    const [unit] = await db
      .insert(libraryUnits)
      .values({ schoolId, name: "Ana Kütüphane", unitType: "main" })
      .returning({ id: libraryUnits.id });
    unitId = unit!.id;
    admin = await insertSignedIn("school_admin");
    librarian = await insertSignedIn("librarian");
    otherLibrarian = await insertSignedIn("librarian", {
      inSchoolId: otherSchoolId,
    });
  });

  afterAll(async () => {
    const schoolIds = [schoolId, otherSchoolId];
    try {
      await app.close();
      const members = await db
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(inArray(memberships.schoolId, schoolIds));
      for (const table of [
        auditLogs,
        readingEntries,
        reservations,
        loans,
        copies,
        schoolMaterials,
        libraryUnits,
        students,
        refreshTokens,
        memberships,
      ]) {
        await db.delete(table).where(inArray(table.schoolId, schoolIds));
      }
      await db.delete(users).where(
        inArray(
          users.id,
          members.map((m) => m.userId),
        ),
      );
      await db
        .delete(catalogRecords)
        .where(inArray(catalogRecords.id, catalogIds));
      await db.delete(schools).where(inArray(schools.id, schoolIds));
    } finally {
      await pool.end();
    }
  });

  describe("creating", () => {
    it("lets an administrator and a librarian open an account that can borrow and sign in", async () => {
      for (const actor of [admin, librarian]) {
        const username = `yeni.${nextLabel()}`;
        const res = await createTeacher(
          { fullName: " Sentetik  Işık Öğretmen ", username: username.toUpperCase() },
          actor.token,
        );
        expect(res.statusCode, res.body).toBe(201);
        expect(res.headers["cache-control"]).toBe("no-store");
        const created = res.json<TeacherCredentialsResponse>();
        expect(created).toEqual({
          teacher: {
            userId: expect.any(String),
            fullName: "Sentetik Işık Öğretmen",
            username,
            isActive: true,
            activeLoanCount: 0,
          },
          schoolCode,
          temporaryPassword: expect.any(String),
        });
        const { userId } = created.teacher;

        const [membership] = await db
          .select()
          .from(memberships)
          .where(eq(memberships.userId, userId));
        expect(membership).toMatchObject({
          schoolId,
          role: "teacher",
          isActive: true,
          permissionsJson: {},
        });

        // Lending works at once; the account itself waits for the teacher's own password.
        expect(await offeredAtDesk("ışık")).toContain(userId);
        const { copyId } = await createCopy();
        expect((await checkout(copyId, { teacherUserId: userId })).statusCode).toBe(201);

        const session = await login(username, created.temporaryPassword);
        expect(session.statusCode).toBe(200);
        const token = session.json<{ accessToken: string }>().accessToken;
        expect(session.json()).toMatchObject({
          user: { role: "teacher", mustChangePassword: true },
        });
        expect(
          (await request(token, "GET", "/api/v1/circulation/loans")).json(),
        ).toMatchObject({ error: { code: "PASSWORD_CHANGE_REQUIRED" } });

        // Only the hash is kept, and the audit entry names nobody.
        const [stored] = await db.select().from(users).where(eq(users.id, userId));
        expect(JSON.stringify(stored)).not.toContain(created.temporaryPassword);
        expect((await auditOf(userId))[0]).toEqual({
          action: "TEACHER_CREATED",
          entityType: "user",
          actor: actor.id,
          metadata: {},
        });
      }
    });

    it("refuses a username that is taken, here or at another school, in the same words", async () => {
      const here = await insertAccount("student");
      const elsewhere = await insertAccount("librarian", {
        inSchoolId: otherSchoolId,
        fullName: "Sentetik Yabancı",
      });
      const bodies = [];
      for (const { username } of [here, elsewhere]) {
        const res = await createTeacher({ fullName: "Sentetik Öğretmen", username });
        expect(res.statusCode).toBe(409);
        expect(res.json()).toMatchObject({ error: { code: "USERNAME_TAKEN" } });
        bodies.push(res.body);
      }
      expect(bodies[0]).toBe(bodies[1]);
      const [untouched] = await db
        .select({ fullName: users.fullName })
        .from(users)
        .where(eq(users.id, elsewhere.id));
      expect(untouched?.fullName).toBe("Sentetik Yabancı");
      expect(
        await db
          .select()
          .from(memberships)
          .where(eq(memberships.userId, elsewhere.id)),
      ).toHaveLength(1);
    });

    it("gives a username asked for twice at once to one teacher only", async () => {
      const username = `cift.${nextLabel()}`;
      const answers = await Promise.all(
        ["Sentetik Bir", "Sentetik İki"].map((fullName) =>
          createTeacher({ fullName, username }),
        ),
      );
      expect(answers.map((a) => a.statusCode).sort()).toEqual([201, 409]);
      expect((await listed(`q=${username}`)).items).toHaveLength(1);
    });

    it("refuses invalid details with a message in Turkish", async () => {
      for (const payload of [
        { fullName: "Sentetik Öğretmen", username: "12345678901" },
        { fullName: "Sentetik Öğretmen", username: "iki kelime" },
        { fullName: "S", username: `ad.${nextLabel()}` },
        {
          fullName: "Sentetik Öğretmen",
          username: `rol.${nextLabel()}`,
          role: "school_admin",
        },
      ]) {
        const res = await createTeacher(payload);
        expect(res.statusCode, JSON.stringify(payload)).toBe(400);
        expect(res.body).not.toContain("12345678901");
      }
    });
  });

  describe("listing", () => {
    it("shows active and inactive teachers of the school with their open loans", async () => {
      const marker = `liste${nextLabel().replace("-", "")}`;
      const active = await insertAccount("teacher", {
        fullName: `Sentetik IŞIL ${marker}`,
      });
      const inactive = await insertAccount("teacher", {
        fullName: `Sentetik Çınar ${marker}`,
      });
      await insertAccount("librarian", { fullName: `Sentetik ${marker}` });
      await insertAccount("teacher", {
        fullName: `Sentetik ${marker}`,
        inSchoolId: otherSchoolId,
      });
      const kept = await createCopy();
      const returned = await createCopy();
      for (const { copyId } of [kept, returned]) {
        expect(
          (await checkout(copyId, { teacherUserId: active.id })).statusCode,
        ).toBe(201);
      }
      await returnCopy(returned.copyId);
      expect((await setActive(inactive.id, false)).statusCode).toBe(200);

      const all = await listed(`q=${marker}`);
      expect(all.meta).toEqual({ page: 1, limit: 25, total: 2, totalPages: 1 });
      expect(all.items).toHaveLength(2);
      expect(all.items).toContainEqual({
        userId: active.id,
        fullName: `Sentetik IŞIL ${marker}`,
        username: active.username,
        isActive: true,
        activeLoanCount: 1,
      });
      expect(all.items).toContainEqual({
        userId: inactive.id,
        fullName: `Sentetik Çınar ${marker}`,
        username: inactive.username,
        isActive: false,
        activeLoanCount: 0,
      });

      const ids = async (query: string) =>
        (await listed(query)).items.map((t) => t.userId);
      expect(await ids(`q=${marker}&isActive=true`)).toEqual([active.id]);
      expect(await ids(`q=${marker}&isActive=false`)).toEqual([inactive.id]);
      expect(await ids(`q=${encodeURIComponent(`ışıl ${marker}`)}`)).toEqual([
        active.id,
      ]);
      expect(await ids(`q=${active.username}`)).toEqual([active.id]);
      expect(await ids(`q=${encodeURIComponent("%")}`)).toEqual([]);

      const pages = [
        await ids(`q=${marker}&limit=1&page=1`),
        await ids(`q=${marker}&limit=1&page=2`),
      ].flat();
      expect(pages.sort()).toEqual([active.id, inactive.id].sort());
    });
  });

  describe("deactivating", () => {
    it("ends every session, closes the login and takes the teacher off the desk", async () => {
      const teacher = await insertSignedIn("teacher", {
        fullName: `Sentetik Ayrılan ${nextLabel()}`,
      });
      const secondDevice = await signIn(teacher.username);
      expect(await openSessions(teacher.id)).toHaveLength(2);

      const res = await setActive(teacher.id, false);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toMatchObject({ userId: teacher.id, isActive: false });

      expect(await openSessions(teacher.id)).toEqual([]);
      for (const session of [teacher, secondDevice]) {
        expect(
          (await request(session.token, "GET", "/api/v1/auth/me")).statusCode,
        ).toBe(401);
        const refresh = await app.inject({
          method: "POST",
          url: "/api/v1/auth/refresh",
          cookies: { [REFRESH_COOKIE_NAME]: session.refreshToken },
        });
        expect(refresh.statusCode).toBe(401);
      }
      expect((await login(teacher.username)).statusCode).toBe(401);
      expect(await offeredAtDesk("Sentetik Ayrılan")).not.toContain(teacher.id);
      const { copyId } = await createCopy();
      expect((await checkout(copyId, { teacherUserId: teacher.id })).json()).toMatchObject(
        { error: { code: "TEACHER_INACTIVE" } },
      );

      const audit = (await auditOf(teacher.id)).filter((a) =>
        a.action.startsWith("TEACHER_"),
      );
      expect(audit).toEqual([
        {
          action: "TEACHER_DEACTIVATED",
          entityType: "user",
          actor: librarian.id,
          metadata: { cancelledReservationsCount: 0 },
        },
      ]);
    });

    it("waits until the teacher has brought every book back", async () => {
      const teacher = await insertSignedIn("teacher");
      const { copyId } = await createCopy();
      expect((await checkout(copyId, { teacherUserId: teacher.id })).statusCode).toBe(201);

      const refused = await setActive(teacher.id, false);
      expect(refused.statusCode).toBe(409);
      expect(refused.json()).toMatchObject({
        error: { code: "TEACHER_HAS_ACTIVE_LOANS" },
      });
      expect(await openSessions(teacher.id)).toHaveLength(1);
      expect(
        (await request(teacher.token, "GET", "/api/v1/auth/me")).statusCode,
      ).toBe(200);

      expect((await returnCopy(copyId)).statusCode).toBe(200);
      expect((await setActive(teacher.id, false)).statusCode).toBe(200);
    });

    it("sees a book that another desk is lending at that moment", async () => {
      const teacher = await insertAccount("teacher");
      const { copyId } = await createCopy();
      // The other desk: it has locked the teacher and written the loan, but not committed yet.
      const desk = await pool.connect();
      try {
        await desk.query("BEGIN");
        await desk.query(
          "SELECT id FROM memberships WHERE school_id = $1 AND user_id = $2 FOR UPDATE",
          [schoolId, teacher.id],
        );
        await desk.query(
          `INSERT INTO loans (school_id, copy_id, borrower_user_id, due_at, checked_out_by, academic_year)
           VALUES ($1, $2, $3, now() + interval '15 days', $4, '2026-2027')`,
          [schoolId, copyId, teacher.id, librarian.id],
        );
        const closing = setActive(teacher.id, false);
        await waitForLockQueue(pool, desk);
        await desk.query("COMMIT");

        expect((await closing).json()).toMatchObject({
          error: { code: "TEACHER_HAS_ACTIVE_LOANS" },
        });
      } finally {
        desk.release(true);
      }
    });

    it("passes on copies held for a student record that shares the teacher's login", async () => {
      const teacher = await insertAccount("teacher");
      const linked = await insertStudent(teacher.id);
      const [borrower, next] = [await insertStudent(), await insertStudent()];
      const queued = await createCopy();
      const alone = await createCopy();
      const waiting = await createCopy();
      for (const { copyId } of [queued, alone, waiting]) {
        expect((await checkout(copyId, { studentId: borrower })).statusCode).toBe(201);
      }
      await reserve(queued.materialId, linked);
      await reserve(queued.materialId, next);
      await reserve(alone.materialId, linked);
      await reserve(waiting.materialId, linked);
      await returnCopy(queued.copyId);
      await returnCopy(alone.copyId);
      expect(await reservationStatus(queued.materialId, linked)).toBe("ready");
      expect(await reservationStatus(alone.materialId, linked)).toBe("ready");

      expect((await setActive(teacher.id, false)).statusCode).toBe(200);

      for (const { materialId } of [queued, alone, waiting]) {
        expect(await reservationStatus(materialId, linked)).toBe("cancelled");
      }
      expect(await reservationStatus(queued.materialId, next)).toBe("ready");
      const statuses = await db
        .select({ id: copies.id, loanStatus: copies.loanStatus })
        .from(copies)
        .where(inArray(copies.id, [queued.copyId, alone.copyId]));
      expect(new Map(statuses.map((c) => [c.id, c.loanStatus]))).toEqual(
        new Map([
          [queued.copyId, "reserved"],
          [alone.copyId, "available"],
        ]),
      );
      expect((await auditOf(teacher.id)).at(-1)?.metadata).toEqual({
        cancelledReservationsCount: 3,
      });
    });

    it("leaves the same teacher's account at another school untouched", async () => {
      const teacher = await insertAccount("teacher");
      await db.insert(memberships).values({
        schoolId: otherSchoolId,
        userId: teacher.id,
        role: "teacher",
      });
      const here = await signIn(teacher.username, schoolCode);
      const there = await signIn(teacher.username, otherSchoolCode);

      expect((await setActive(teacher.id, false)).statusCode).toBe(200);

      expect(
        (await request(here.token, "GET", "/api/v1/auth/me")).statusCode,
      ).toBe(401);
      expect(
        (await request(there.token, "GET", "/api/v1/auth/me")).statusCode,
      ).toBe(200);
      expect(await openSessions(teacher.id)).toEqual([otherSchoolId]);
      expect(
        (await listed(`q=${teacher.username}`, otherLibrarian.token)).items[0],
      ).toMatchObject({ isActive: true });
    });
  });

  describe("reactivating", () => {
    it("opens the login again with the same password, but no earlier session", async () => {
      const teacher = await insertSignedIn("teacher");
      expect((await setActive(teacher.id, false)).statusCode).toBe(200);
      // A login that was already past its check when the account was closed.
      await db.insert(refreshTokens).values({
        schoolId,
        userId: teacher.id,
        tokenHash: randomBytes(32).toString("hex"),
        expiresAt: new Date(Date.now() + 60_000),
      });

      const res = await setActive(teacher.id, true, admin.token);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ isActive: true });

      expect(await openSessions(teacher.id)).toEqual([]);
      expect((await login(teacher.username)).statusCode).toBe(200);
      const { copyId } = await createCopy();
      expect((await checkout(copyId, { teacherUserId: teacher.id })).statusCode).toBe(201);
      expect((await auditOf(teacher.id)).map((a) => a.action)).toEqual([
        "TEACHER_DEACTIVATED",
        "TEACHER_REACTIVATED",
      ]);
    });

    it("changes and records nothing when the account already is as asked", async () => {
      const teacher = await insertSignedIn("teacher");
      expect((await setActive(teacher.id, true)).statusCode).toBe(200);
      expect(await openSessions(teacher.id)).toHaveLength(1);
      expect(
        (await auditOf(teacher.id)).filter((a) => a.action.startsWith("TEACHER_")),
      ).toEqual([]);
    });
  });

  describe("resetting the password", () => {
    const CHOSEN = "SentetikSecilen2026!";

    it("hands out a password once, ends the sessions and asks for a new one at the login", async () => {
      for (const actor of [admin, librarian]) {
        const teacher = await insertSignedIn("teacher", {
          fullName: "Sentetik Unutkan",
        });
        const res = await resetPassword(teacher.id, actor.token);
        expect(res.statusCode, res.body).toBe(200);
        expect(res.headers["cache-control"]).toBe("no-store");
        const { temporaryPassword, ...rest } = res.json<TeacherCredentialsResponse>();
        expect(rest).toEqual({
          teacher: {
            userId: teacher.id,
            fullName: "Sentetik Unutkan",
            username: teacher.username,
            isActive: true,
            activeLoanCount: 0,
          },
          schoolCode,
        });

        expect(await openSessions(teacher.id)).toEqual([]);
        const refresh = await app.inject({
          method: "POST",
          url: "/api/v1/auth/refresh",
          cookies: { [REFRESH_COOKIE_NAME]: teacher.refreshToken },
        });
        expect(refresh.statusCode).toBe(401);
        // The access token of an open page is good for nothing but the change itself.
        expect(
          (await request(teacher.token, "GET", "/api/v1/circulation/loans")).json(),
        ).toMatchObject({ error: { code: "PASSWORD_CHANGE_REQUIRED" } });
        expect((await login(teacher.username)).statusCode).toBe(401);

        const session = await login(teacher.username, temporaryPassword);
        expect(session.json()).toMatchObject({ user: { mustChangePassword: true } });
        const changed = await changePassword(
          session.json<{ accessToken: string }>().accessToken,
          temporaryPassword,
          CHOSEN,
        );
        expect(changed.statusCode).toBe(200);
        const token = changed.json<{ accessToken: string }>().accessToken;
        expect(
          (await request(token, "GET", "/api/v1/circulation/loans")).statusCode,
        ).toBe(200);
        expect((await login(teacher.username, temporaryPassword)).statusCode).toBe(401);

        expect(
          (await auditOf(teacher.id)).filter((a) => a.action.startsWith("TEACHER_")),
        ).toEqual([
          {
            action: "TEACHER_PASSWORD_RESET",
            entityType: "user",
            actor: actor.id,
            metadata: {},
          },
        ]);
      }
    });

    it("is not overwritten by a password change that started before it", async () => {
      const teacher = await insertSignedIn("teacher");
      const [reset, change] = await queueOnUserRow(
        teacher.id,
        () => resetPassword(teacher.id),
        () => changePassword(teacher.token, PASSWORD, CHOSEN),
      );
      expect(reset.statusCode).toBe(200);
      expect(change.json()).toMatchObject({
        error: { code: "INVALID_CURRENT_PASSWORD" },
      });
      const { temporaryPassword } = reset.json<TeacherCredentialsResponse>();
      expect((await login(teacher.username, CHOSEN)).statusCode).toBe(401);
      expect((await login(teacher.username, temporaryPassword)).json()).toMatchObject({
        user: { mustChangePassword: true },
      });
    });

    it("replaces a password changed a moment earlier, and ends the session that change opened", async () => {
      const teacher = await insertSignedIn("teacher");
      // Without an older session, nothing but the user row makes the two wait for each other.
      await db
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(eq(refreshTokens.userId, teacher.id));
      const [change, reset] = await queueOnUserRow(
        teacher.id,
        () => changePassword(teacher.token, PASSWORD, CHOSEN),
        () => resetPassword(teacher.id),
      );
      expect(change.statusCode).toBe(200);
      expect(reset.statusCode).toBe(200);
      expect(await openSessions(teacher.id)).toEqual([]);
      expect((await login(teacher.username, CHOSEN)).statusCode).toBe(401);
      expect((await storedPassword(teacher.id)).flag).toBe(true);
    });

    it("waits for a deactivation in progress and then refuses", async () => {
      const teacher = await insertAccount("teacher");
      const before = await storedPassword(teacher.id);
      const other = await pool.connect();
      try {
        await other.query("BEGIN");
        await other.query(
          "UPDATE memberships SET is_active = false WHERE school_id = $1 AND user_id = $2",
          [schoolId, teacher.id],
        );
        const reset = resetPassword(teacher.id).then((res) => res);
        await waitForLockQueue(pool, other);
        await other.query("COMMIT");
        expect((await reset).json()).toMatchObject({
          error: { code: "TEACHER_INACTIVE" },
        });
      } finally {
        other.release(true);
      }
      expect(await storedPassword(teacher.id)).toEqual(before);
    });

    it("refuses inactive teachers and accounts with more rights, and changes nothing", async () => {
      const inactive = await insertAccount("teacher");
      expect((await setActive(inactive.id, false)).statusCode).toBe(200);
      const targets = [{ id: inactive.id, code: "TEACHER_INACTIVE" }];
      for (const role of ["librarian", "school_admin"] as const) {
        targets.push({
          id: (await insertAccount(role)).id,
          code: "TEACHER_HAS_STAFF_ROLE",
        });
      }
      // A password works at every school, so rights held elsewhere count too, even dormant ones.
      for (const [role, isActive] of [
        ["librarian", true],
        ["school_admin", false],
        ["student_assistant", true],
      ] as const) {
        const { id } = await insertAccount("teacher");
        await db
          .insert(memberships)
          .values({ schoolId: otherSchoolId, userId: id, role, isActive });
        targets.push({ id, code: "TEACHER_HAS_STAFF_ROLE" });
      }
      for (const { id, code } of targets) {
        const before = await storedPassword(id);
        const res = await resetPassword(id);
        expect(res.statusCode).toBe(409);
        expect(res.json()).toMatchObject({ error: { code } });
        expect(res.body).not.toContain(otherSchoolCode);
        expect(await storedPassword(id)).toEqual(before);
      }
    });

    it("ends only this school's sessions, but the others wait for the new password too", async () => {
      const teacher = await insertAccount("teacher");
      await db.insert(memberships).values({
        schoolId: otherSchoolId,
        userId: teacher.id,
        role: "teacher",
      });
      await signIn(teacher.username, schoolCode);
      const there = await signIn(teacher.username, otherSchoolCode);

      expect((await resetPassword(teacher.id)).statusCode).toBe(200);

      expect(await openSessions(teacher.id)).toEqual([otherSchoolId]);
      expect(
        (await request(there.token, "GET", "/api/v1/circulation/loans")).json(),
      ).toMatchObject({ error: { code: "PASSWORD_CHANGE_REQUIRED" } });
    });
  });

  describe("who may do it", () => {
    it("refuses duty students, students, teachers and visitors, and changes nothing", async () => {
      const target = await insertAccount("teacher");
      const before = await storedPassword(target.id);
      const username = `yasak.${nextLabel()}`;
      const callers = await Promise.all(
        (["student_assistant", "student", "teacher"] as const).map(async (role) => ({
          token: (await insertSignedIn(role)).token as string | null,
          status: 403,
        })),
      );
      for (const { token, status } of [...callers, { token: null, status: 401 }]) {
        for (const res of [
          await request(token, "GET", "/api/v1/teachers"),
          await createTeacher({ fullName: "Sentetik Öğretmen", username }, token),
          await setActive(target.id, false, token),
          await resetPassword(target.id, token),
        ]) {
          expect(res.statusCode).toBe(status);
          expect(res.body).not.toContain(target.username);
        }
      }
      expect((await listed(`q=${username}`)).items).toEqual([]);
      expect(await storedPassword(target.id)).toEqual(before);
      expect((await listed(`q=${target.username}`)).items[0]).toMatchObject({
        isActive: true,
      });
    });

    it("answers 404 for another school's teacher and for anyone who is not a teacher", async () => {
      const foreign = await insertAccount("teacher", { inSchoolId: otherSchoolId });
      const staff = await insertAccount("librarian");
      const assistant = await insertAccount("student_assistant");
      const ids = [foreign.id, staff.id, assistant.id, admin.id, randomUUID()];
      for (const id of ids) {
        const res = await setActive(id, false);
        expect(res.statusCode).toBe(404);
        expect(res.json()).toMatchObject({ error: { code: "TEACHER_NOT_FOUND" } });
      }
      const states = await db
        .select({ isActive: memberships.isActive })
        .from(memberships)
        .where(inArray(memberships.userId, ids));
      expect(states).toEqual(Array(4).fill({ isActive: true }));
      expect((await setActive("gecersiz", false)).statusCode).toBe(400);

      const student = await insertAccount("student");
      for (const id of [foreign.id, assistant.id, student.id, randomUUID()]) {
        const res = await resetPassword(id);
        expect(res.statusCode).toBe(404);
        expect(res.json()).toMatchObject({ error: { code: "TEACHER_NOT_FOUND" } });
      }
      expect((await login(foreign.username)).statusCode).toBe(200);
      expect((await resetPassword("gecersiz")).statusCode).toBe(400);
    });
  });
});
