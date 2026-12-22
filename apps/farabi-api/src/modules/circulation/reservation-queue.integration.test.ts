import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, asc, eq, inArray, notExists, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import type { CopyCondition, CopyLoanStatus } from "@farabi/shared";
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
  refreshTokens,
  reservations,
  schoolMaterials,
  schools,
  students,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { hashPassword } from "../auth/crypto";

const PASSWORD = "FarabiQueue2026!";
/** Repeats of each race; a missing lock shows up within a few of them. */
const RACE_ROUNDS = 8;

interface Title {
  materialId: string;
  /** The same fields in a MEB row lead to this title. */
  mebRow: { title: string; author: string };
}

describe("Reservation queue integrity (PostgreSQL 16)", () => {
  let app: FastifyInstance;
  let db: FarabiDatabase;
  let pool: pg.Pool;
  let schoolId: string;
  let otherSchoolId: string;
  const unitIds = new Map<string, string>();
  let token: string;
  let librarianId: string;

  const suffix = randomBytes(4).toString("hex");
  const catalogIds: string[] = [];
  let sequence = 0;

  function nextLabel(): string {
    sequence += 1;
    return `${suffix}-${sequence}`.toUpperCase();
  }

  function request(
    method: "POST" | "PATCH" | "DELETE",
    url: string,
    payload?: Record<string, unknown>,
  ) {
    return app.inject({
      method,
      url,
      headers: { authorization: `Bearer ${token}` },
      payload,
    });
  }

  async function createStudent(
    options: { isActive?: boolean; inSchoolId?: string } = {},
  ): Promise<string> {
    const [student] = await db
      .insert(students)
      .values({
        schoolId: options.inSchoolId ?? schoolId,
        schoolNumber: `Q-${nextLabel()}`,
        firstName: "Sentetik",
        lastName: "Öğrenci",
        grade: "9",
        section: "A",
        isActive: options.isActive ?? true,
      })
      .returning({ id: students.id });
    return student!.id;
  }

  async function createTitle(
    options: { isLoanable?: boolean; inSchoolId?: string; mebRow?: Title["mebRow"] } = {},
  ): Promise<Title> {
    const mebRow = options.mebRow ?? {
      title: `Sentetik Kuyruk ${nextLabel()}`,
      author: "Sentetik Yazar",
    };
    const [catalog] = await db
      .insert(catalogRecords)
      .values(mebRow)
      .returning({ id: catalogRecords.id });
    catalogIds.push(catalog!.id);
    const [material] = await db
      .insert(schoolMaterials)
      .values({
        schoolId: options.inSchoolId ?? schoolId,
        catalogRecordId: catalog!.id,
        isLoanable: options.isLoanable ?? true,
      })
      .returning({ id: schoolMaterials.id });
    return { materialId: material!.id, mebRow };
  }

  /** Writes the copy straight to the table, like a copy that was there before the queue rules. */
  async function insertCopy(
    title: Title,
    state: { loanStatus?: CopyLoanStatus; condition?: CopyCondition } = {},
  ): Promise<string> {
    const [copy] = await db
      .insert(copies)
      .values({
        schoolId,
        schoolMaterialId: title.materialId,
        unitId: unitIds.get(schoolId)!,
        assetNumber: `Q-${nextLabel()}`,
        ...state,
      })
      .returning({ id: copies.id });
    return copy!.id;
  }

  /** Puts students in the queue in the given order, whether or not they are active. */
  async function queueUp(
    title: Title,
    studentIds: string[],
    inSchoolId = schoolId,
  ): Promise<void> {
    const start = Date.now() - 60_000;
    await db.insert(reservations).values(
      studentIds.map((studentId, index) => ({
        schoolId: inSchoolId,
        schoolMaterialId: title.materialId,
        studentId,
        queuePosition: index + 1,
        createdAt: new Date(start + index * 1_000),
      })),
    );
  }

  /** Lends the copy to somebody, queues the student and returns it, so it is held for the student. */
  async function holdCopyFor(title: Title, copyId: string, studentId: string) {
    const lent = await checkout(copyId, await createStudent());
    expect(lent.statusCode).toBe(201);
    await queueUp(title, [studentId]);
    const returned = await request("POST", "/api/v1/circulation/return", {
      copyId,
    });
    expect(returned.statusCode).toBe(200);
    expect(await reservationOf(title, studentId)).toEqual({
      status: "ready",
      assignedCopyId: copyId,
    });
  }

  function checkout(copyId: string, studentId: string) {
    return request("POST", "/api/v1/circulation/checkout", {
      copyId,
      studentId,
    });
  }

  function addCopy(title: Title, assetNumber?: string) {
    return request("POST", "/api/v1/copies", {
      schoolMaterialId: title.materialId,
      unitId: unitIds.get(schoolId)!,
      assetNumber,
    });
  }

  function importRows(titles: Title[]) {
    return request("POST", "/api/v1/meb/import/commit", {
      unitId: unitIds.get(schoolId)!,
      rows: titles.map((title) => title.mebRow),
    });
  }

  async function reservationOf(title: Title, studentId: string) {
    const [row] = await db
      .select({
        status: reservations.status,
        assignedCopyId: reservations.assignedCopyId,
      })
      .from(reservations)
      .where(
        and(
          eq(reservations.schoolMaterialId, title.materialId),
          eq(reservations.studentId, studentId),
        ),
      );
    return row;
  }

  async function copyStatus(copyId: string) {
    const [row] = await db
      .select({ loanStatus: copies.loanStatus })
      .from(copies)
      .where(eq(copies.id, copyId));
    return row?.loanStatus;
  }

  async function copiesOf(title: Title) {
    return db
      .select({ id: copies.id, loanStatus: copies.loanStatus })
      .from(copies)
      .where(eq(copies.schoolMaterialId, title.materialId))
      .orderBy(asc(copies.createdAt), asc(copies.assetNumber));
  }

  /**
   * The rule behind every test here: each held copy belongs to exactly one ready reservation, and
   * each ready reservation has its own held copy.
   */
  async function expectQueueConsistent(title: Title) {
    const orphans = await db
      .select({ assetNumber: copies.assetNumber })
      .from(copies)
      .where(
        and(
          eq(copies.schoolMaterialId, title.materialId),
          eq(copies.loanStatus, "reserved"),
          notExists(
            db
              .select({ one: sql`1` })
              .from(reservations)
              .where(
                and(
                  eq(reservations.schoolId, copies.schoolId),
                  eq(reservations.assignedCopyId, copies.id),
                  eq(reservations.status, "ready"),
                ),
              ),
          ),
        ),
      );
    expect(orphans).toEqual([]);

    const ready = await db
      .select({ copyId: reservations.assignedCopyId, loanStatus: copies.loanStatus })
      .from(reservations)
      .innerJoin(copies, eq(copies.id, reservations.assignedCopyId))
      .where(
        and(
          eq(reservations.schoolMaterialId, title.materialId),
          eq(reservations.status, "ready"),
        ),
      );
    expect(new Set(ready.map((row) => row.copyId)).size).toBe(ready.length);
    expect(ready.every((row) => row.loanStatus === "reserved")).toBe(true);
  }

  async function countDeadlocks(): Promise<number> {
    const { rows } = await pool.query<{ deadlocks: number }>(
      `SELECT deadlocks::int FROM pg_stat_database
       WHERE datname = current_database()`,
    );
    return rows[0]!.deadlocks;
  }

  async function waitUntilBlockedOn(table: string): Promise<void> {
    for (let i = 0; i < 100; i += 1) {
      const { rowCount } = await pool.query(
        `SELECT 1 FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'
           AND query ILIKE $1`,
        [`%from "${table}"%for update%`],
      );
      if (rowCount) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`Nothing ever waited for a lock on ${table}`);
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

    const insertedSchools = await db
      .insert(schools)
      .values(
        ["A", "B"].map((label) => ({
          code: `QUEUE-${label}-${suffix}`,
          name: `Sentetik Kuyruk Okulu ${label}`,
          city: "Düzce",
          district: "Merkez",
        })),
      )
      .returning({ id: schools.id });
    schoolId = insertedSchools[0]!.id;
    otherSchoolId = insertedSchools[1]!.id;
    for (const id of [schoolId, otherSchoolId]) {
      const [unit] = await db
        .insert(libraryUnits)
        .values({ schoolId: id, name: "Ana Kütüphane" })
        .returning({ id: libraryUnits.id });
      unitIds.set(id, unit!.id);
    }

    const username = `queue.${suffix}`;
    const [user] = await db
      .insert(users)
      .values({
        username,
        passwordHash: await hashPassword(PASSWORD),
        fullName: "Sentetik Kütüphaneci",
      })
      .returning({ id: users.id });
    librarianId = user!.id;
    await db
      .insert(memberships)
      .values({ schoolId, userId: librarianId, role: "librarian" });
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username, password: PASSWORD },
    });
    expect(login.statusCode).toBe(200);
    token = login.json<{ accessToken: string }>().accessToken;
  });

  afterAll(async () => {
    const schoolIds = [schoolId, otherSchoolId];
    try {
      await app.close();
      const materialRows = await db
        .select({ catalogRecordId: schoolMaterials.catalogRecordId })
        .from(schoolMaterials)
        .where(inArray(schoolMaterials.schoolId, schoolIds));
      for (const table of [
        auditLogs,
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
      await db
        .delete(catalogRecords)
        .where(
          inArray(catalogRecords.id, [
            ...catalogIds,
            ...materialRows.map((row) => row.catalogRecordId),
          ]),
        );
      await db.delete(users).where(eq(users.id, librarianId));
      await db.delete(schools).where(inArray(schools.id, schoolIds));
    } finally {
      await pool.end();
    }
  });

  describe("checking out another copy than the held one", () => {
    it("puts the held copy back on the shelf when nobody else is waiting", async () => {
      const title = await createTitle();
      const [held, taken] = [await insertCopy(title), await insertCopy(title)];
      const student = await createStudent();
      await holdCopyFor(title, held, student);

      const res = await checkout(taken, student);
      expect(res.statusCode).toBe(201);
      expect(res.json<{ fulfilledReservationId: string | null }>().fulfilledReservationId).not.toBeNull();

      expect(await reservationOf(title, student)).toEqual({
        status: "fulfilled",
        assignedCopyId: taken,
      });
      expect(await copyStatus(taken)).toBe("loaned");
      expect(await copyStatus(held)).toBe("available");
      await expectQueueConsistent(title);
      // Free for anybody again.
      expect((await checkout(held, await createStudent())).statusCode).toBe(201);
    });

    it("hands the held copy to the next active student", async () => {
      const title = await createTitle();
      const [held, taken] = [await insertCopy(title), await insertCopy(title)];
      const [student, inactive, next] = [
        await createStudent(),
        await createStudent({ isActive: false }),
        await createStudent(),
      ];
      await holdCopyFor(title, held, student);
      await queueUp(title, [inactive, next]);

      expect((await checkout(taken, student)).statusCode).toBe(201);

      expect((await reservationOf(title, student))?.status).toBe("fulfilled");
      expect((await reservationOf(title, inactive))?.status).toBe("waiting");
      expect(await reservationOf(title, next)).toEqual({
        status: "ready",
        assignedCopyId: held,
      });
      expect(await copyStatus(held)).toBe("reserved");
      await expectQueueConsistent(title);
    });

    it("leaves the held copy alone when the checkout is refused", async () => {
      const title = await createTitle();
      const held = await insertCopy(title);
      const damaged = await insertCopy(title, { condition: "damaged" });
      const student = await createStudent();
      await holdCopyFor(title, held, student);

      expect((await checkout(damaged, student)).statusCode).toBe(409);

      expect(await reservationOf(title, student)).toEqual({
        status: "ready",
        assignedCopyId: held,
      });
      await expectQueueConsistent(title);
    });
  });

  describe("a copy becoming available", () => {
    it("holds a newly added copy for the first active waiting student", async () => {
      const title = await createTitle();
      const [inactive, first, second] = [
        await createStudent({ isActive: false }),
        await createStudent(),
        await createStudent(),
      ];
      await queueUp(title, [inactive, first, second]);

      const res = await addCopy(title);
      expect(res.statusCode).toBe(201);
      const copy = res.json<{ id: string; loanStatus: string }>();
      expect(copy.loanStatus).toBe("reserved");

      expect(await reservationOf(title, first)).toEqual({
        status: "ready",
        assignedCopyId: copy.id,
      });
      expect((await reservationOf(title, inactive))?.status).toBe("waiting");
      expect((await reservationOf(title, second))?.status).toBe("waiting");
      const outsider = await checkout(copy.id, await createStudent());
      expect(outsider.json()).toMatchObject({
        error: { code: "COPY_RESERVED_FOR_ANOTHER" },
      });
      await expectQueueConsistent(title);
    });

    it.each<{
      from: { loanStatus?: CopyLoanStatus; condition?: CopyCondition };
      patch: { loanStatus?: CopyLoanStatus; condition?: CopyCondition };
    }>([
      { from: { loanStatus: "lost" }, patch: { loanStatus: "available" } },
      { from: { loanStatus: "withdrawn" }, patch: { loanStatus: "available" } },
      { from: { condition: "damaged" }, patch: { condition: "good" } },
      { from: { condition: "under_repair" }, patch: { condition: "good" } },
      {
        from: { loanStatus: "lost", condition: "damaged" },
        patch: { loanStatus: "available", condition: "good" },
      },
    ])("holds a restored copy: $from -> $patch", async ({ from, patch }) => {
      const title = await createTitle();
      const copyId = await insertCopy(title, from);
      const [inactive, first] = [
        await createStudent({ isActive: false }),
        await createStudent(),
      ];
      await queueUp(title, [inactive, first]);

      const res = await request("PATCH", `/api/v1/copies/${copyId}`, patch);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        loanStatus: "reserved",
        condition: "good",
      });
      expect(await reservationOf(title, first)).toEqual({
        status: "ready",
        assignedCopyId: copyId,
      });
      expect((await reservationOf(title, inactive))?.status).toBe("waiting");
      await expectQueueConsistent(title);
    });

    it("does not hold a copy that still cannot be lent", async () => {
      const title = await createTitle();
      const copyId = await insertCopy(title, {
        loanStatus: "lost",
        condition: "damaged",
      });
      const reference = await createTitle({ isLoanable: false });
      const student = await createStudent();
      await queueUp(title, [student]);
      await queueUp(reference, [student]);

      const found = await request("PATCH", `/api/v1/copies/${copyId}`, {
        loanStatus: "available",
      });
      expect(found.json()).toMatchObject({
        loanStatus: "available",
        condition: "damaged",
      });
      const added = await addCopy(reference);
      expect(added.json()).toMatchObject({ loanStatus: "available" });

      expect((await reservationOf(title, student))?.status).toBe("waiting");
      expect((await reservationOf(reference, student))?.status).toBe("waiting");
    });

    it("holds MEB-imported copies in queue order and shelves the rest", async () => {
      const title = await createTitle();
      const [inactive, first, second] = [
        await createStudent({ isActive: false }),
        await createStudent(),
        await createStudent(),
      ];
      await queueUp(title, [inactive, first, second]);
      // The same book at another school has its own queue.
      const elsewhere = await createTitle({
        inSchoolId: otherSchoolId,
        mebRow: title.mebRow,
      });
      const stranger = await createStudent({ inSchoolId: otherSchoolId });
      await queueUp(elsewhere, [stranger], otherSchoolId);

      const res = await importRows([title, title, title]);
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ createdMaterials: 0, createdCopies: 3 });

      const imported = await copiesOf(title);
      expect(imported.map((copy) => copy.loanStatus)).toEqual([
        "reserved",
        "reserved",
        "available",
      ]);
      expect(await reservationOf(title, first)).toEqual({
        status: "ready",
        assignedCopyId: imported[0]!.id,
      });
      expect(await reservationOf(title, second)).toEqual({
        status: "ready",
        assignedCopyId: imported[1]!.id,
      });
      expect((await reservationOf(title, inactive))?.status).toBe("waiting");
      expect((await reservationOf(elsewhere, stranger))?.status).toBe("waiting");
      await expectQueueConsistent(title);
    });
  });

  describe("simultaneous requests", () => {
    it("never gives two restored copies to one student, or one copy to two", async () => {
      for (let round = 0; round < RACE_ROUNDS; round += 1) {
        const title = await createTitle();
        const lost = [
          await insertCopy(title, { loanStatus: "lost" }),
          await insertCopy(title, { loanStatus: "lost" }),
          await insertCopy(title, { loanStatus: "lost" }),
        ];
        const waiting = [await createStudent(), await createStudent()];
        await queueUp(title, waiting);

        const results = await Promise.all(
          lost.map((copyId) =>
            request("PATCH", `/api/v1/copies/${copyId}`, {
              loanStatus: "available",
            }),
          ),
        );

        expect(results.map((res) => res.statusCode)).toEqual([200, 200, 200]);
        const held = await Promise.all(
          waiting.map((student) => reservationOf(title, student)),
        );
        expect(held.map((row) => row?.status)).toEqual(["ready", "ready"]);
        expect(
          (await copiesOf(title)).map((copy) => copy.loanStatus).sort(),
        ).toEqual(["available", "reserved", "reserved"]);
        await expectQueueConsistent(title);
      }
    });

    it("does not let someone outside the queue take the copy while it is restored", async () => {
      for (let round = 0; round < RACE_ROUNDS; round += 1) {
        const title = await createTitle();
        const copyId = await insertCopy(title, { loanStatus: "lost" });
        const [waiting, outsider] = [await createStudent(), await createStudent()];
        await queueUp(title, [waiting]);

        const [restored, taken] = await Promise.all([
          request("PATCH", `/api/v1/copies/${copyId}`, {
            loanStatus: "available",
          }),
          checkout(copyId, outsider),
        ]);

        expect(restored.statusCode).toBe(200);
        expect(taken.statusCode).toBe(409);
        expect(await reservationOf(title, waiting)).toEqual({
          status: "ready",
          assignedCopyId: copyId,
        });
        await expectQueueConsistent(title);
      }
    });

    it("keeps one owner when the held copy is released and requested at once", async () => {
      for (let round = 0; round < RACE_ROUNDS; round += 1) {
        const title = await createTitle();
        const [held, taken] = [await insertCopy(title), await insertCopy(title)];
        const [student, next] = [await createStudent(), await createStudent()];
        await holdCopyFor(title, held, student);
        await queueUp(title, [next]);

        const [own, others] = await Promise.all([
          checkout(taken, student),
          checkout(held, next),
        ]);

        // The next student gets the copy, or finds it held for them right after.
        expect(own.statusCode).toBe(201);
        expect([201, 409]).toContain(others.statusCode);
        expect(await reservationOf(title, next)).toEqual({
          status: others.statusCode === 201 ? "fulfilled" : "ready",
          assignedCopyId: held,
        });
        await expectQueueConsistent(title);
      }
    });

    it("finishes new copies, imports and checkouts of one title without a deadlock", async () => {
      for (let round = 0; round < RACE_ROUNDS; round += 1) {
        const [title, otherTitle] = [await createTitle(), await createTitle()];
        const [copyA, copyB] = [await insertCopy(title), await insertCopy(title)];
        const borrowers = [await createStudent(), await createStudent()];
        const waiting = [
          await createStudent(),
          await createStudent(),
          await createStudent(),
        ];
        await queueUp(title, waiting);

        const results = await Promise.all([
          addCopy(title),
          checkout(copyA, borrowers[0]!),
          importRows([title, otherTitle]),
          addCopy(title, `Q-${nextLabel()}`),
          checkout(copyB, borrowers[1]!),
          importRows([otherTitle, title]),
        ]);

        expect(results.map((res) => res.statusCode)).toEqual([
          201, 201, 201, 201, 201, 201,
        ]);
        for (const student of waiting) {
          expect((await reservationOf(title, student))?.status).toBe("ready");
        }
        await expectQueueConsistent(title);
      }
    });

    it("repeats a request that PostgreSQL ended because of a deadlock", async () => {
      const title = await createTitle();
      const copyId = await insertCopy(title);
      const loan = await checkout(copyId, await createStudent());
      expect(loan.statusCode).toBe(201);
      const waiting = await createStudent();
      await queueUp(title, [waiting]);

      // Takes the locks in the wrong order: the title first, then the copy.
      const rival = await pool.connect();
      try {
        await rival.query("BEGIN");
        await rival.query(
          "SELECT id FROM school_materials WHERE id = $1 FOR UPDATE",
          [title.materialId],
        );
        const deadlocksBefore = await countDeadlocks();
        const pending = request("POST", "/api/v1/circulation/return", {
          copyId,
        });
        await waitUntilBlockedOn("school_materials");
        // The return has waited longer, so it is the one PostgreSQL ends.
        await rival.query("SELECT id FROM copies WHERE id = $1 FOR UPDATE", [
          copyId,
        ]);
        await rival.query("COMMIT");

        const returned = await pending;
        expect(returned.statusCode).toBe(200);
        expect(await countDeadlocks()).toBeGreaterThan(deadlocksBefore);
      } finally {
        rival.release(true);
      }

      // Done once, not once per attempt.
      const audits = await db
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.entityId, loan.json<{ loan: { id: string } }>().loan.id),
            eq(auditLogs.action, "LOAN_RETURN"),
          ),
        );
      expect(audits).toHaveLength(1);
      expect(await reservationOf(title, waiting)).toEqual({
        status: "ready",
        assignedCopyId: copyId,
      });
      await expectQueueConsistent(title);
    });
  });
});
