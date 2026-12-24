import { randomUUID } from "node:crypto";
import { shelfBulkResponseSchema, type UserRole } from "@farabi/shared";
import { and, eq, inArray, like } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../app";
import { loadConfig } from "../../config";
import {
  auditLogs,
  catalogRecords,
  copies,
  createDbClient,
  libraryUnits,
  memberships,
  schoolMaterials,
  schools,
  shelfLocations,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { hashPassword } from "../auth/crypto";

const PASSWORD = "ShelfBulkTestPassword!2026";
const BULK = "/api/v1/inventory/shelves/bulk";

interface School {
  id: string;
  code: string;
  unitId: string;
  materialId: string;
}

describe("Shelf status toggle and bulk operations (PostgreSQL 16)", () => {
  let app: FastifyInstance;
  let db: FarabiDatabase;
  let pool: pg.Pool;
  let passwordHash = "";
  let own: School;
  let other: School;
  let secondUnitId = "";
  let token = "";
  const suffix = randomUUID().slice(0, 8).toUpperCase();

  async function createSchool(name: string): Promise<School> {
    const code = `BLK-${name}-${suffix}`;
    const [school] = await db
      .insert(schools)
      .values({
        code,
        name: `Sentetik Toplu Raf ${name}`,
        city: "Düzce",
        district: "Merkez",
        kioskEnabled: true,
      })
      .returning();
    const [unit] = await db
      .insert(libraryUnits)
      .values({ schoolId: school!.id, name: "Ana Kütüphane" })
      .returning();
    const [record] = await db
      .insert(catalogRecords)
      .values({ title: `Sentetik Toplu Raf Kitabı ${name} ${suffix}` })
      .returning();
    const [material] = await db
      .insert(schoolMaterials)
      .values({ schoolId: school!.id, catalogRecordId: record!.id })
      .returning();
    return { id: school!.id, code, unitId: unit!.id, materialId: material!.id };
  }

  async function login(role: UserRole): Promise<string> {
    const username = `blk_${role}_${suffix}`.toLowerCase();
    const [user] = await db
      .insert(users)
      .values({ username, passwordHash, fullName: "Sentetik Personel" })
      .returning();
    await db
      .insert(memberships)
      .values({ schoolId: own.id, userId: user!.id, role });
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { schoolCode: own.code, username, password: PASSWORD },
    });
    expect(res.statusCode).toBe(200);
    return res.json<{ accessToken: string }>().accessToken;
  }

  async function addShelf(
    code: string,
    values: Partial<typeof shelfLocations.$inferInsert> = {},
  ): Promise<string> {
    const [shelf] = await db
      .insert(shelfLocations)
      .values({ schoolId: own.id, libraryUnitId: own.unitId, code, ...values })
      .returning();
    return shelf!.id;
  }

  async function addCopy(
    shelfLocationId: string,
    values: Partial<typeof copies.$inferInsert> = {},
  ): Promise<string> {
    const [copy] = await db
      .insert(copies)
      .values({
        schoolId: own.id,
        unitId: own.unitId,
        schoolMaterialId: own.materialId,
        assetNumber: `BLK-${randomUUID().slice(0, 12).toUpperCase()}`,
        shelfLocationId,
        ...values,
      })
      .returning();
    return copy!.id;
  }

  const request = (
    method: "POST" | "PATCH",
    url: string,
    payload: object,
    asToken = token,
  ) =>
    app.inject({
      method,
      url,
      payload,
      headers: { authorization: `Bearer ${asToken}` },
    });

  async function bulk(payload: object) {
    const res = await request("POST", BULK, payload);
    expect(res.statusCode, res.body).toBe(200);
    return shelfBulkResponseSchema.parse(res.json());
  }

  const shelf = async (id: string) =>
    (await db.select().from(shelfLocations).where(eq(shelfLocations.id, id)))[0];
  const copy = async (id: string) =>
    (await db.select().from(copies).where(eq(copies.id, id)))[0];
  const shelfLogs = () =>
    db
      .select({ action: auditLogs.action, metadata: auditLogs.metadataJson })
      .from(auditLogs)
      .where(
        and(eq(auditLogs.schoolId, own.id), like(auditLogs.action, "SHELF_%")),
      )
      .orderBy(auditLogs.createdAt);

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL!;
    ({ db, pool } = createDbClient(databaseUrl));
    app = await buildApp({
      db,
      config: loadConfig({
        NODE_ENV: "test",
        DATABASE_URL: databaseUrl,
        JWT_ACCESS_SECRET: "test-jwt-access-secret-minimum-32-characters!!",
        JWT_REFRESH_SECRET: "test-jwt-refresh-secret-minimum-32-characters!!",
        CORS_ORIGINS: "http://localhost:5173",
        API_PORT: "3000",
      }),
    });
    await app.ready();
    passwordHash = await hashPassword(PASSWORD);
    own = await createSchool("A");
    other = await createSchool("B");
    const [second] = await db
      .insert(libraryUnits)
      .values({ schoolId: own.id, name: "Depo" })
      .returning();
    secondUnitId = second!.id;
    token = await login("librarian");
  });

  beforeEach(async () => {
    const both = [own.id, other.id];
    await db.delete(copies).where(inArray(copies.schoolId, both));
    await db.delete(shelfLocations).where(inArray(shelfLocations.schoolId, both));
    await db
      .delete(auditLogs)
      .where(and(eq(auditLogs.schoolId, own.id), like(auditLogs.action, "SHELF_%")));
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it("turns one shelf off and on again, with its books still on it", async () => {
    const id = await addShelf("A1");
    const copyId = await addCopy(id);
    for (const isActive of [false, true]) {
      const res = await request("PATCH", `/api/v1/inventory/shelves/${id}`, {
        isActive,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ id, isActive, copyCount: 1 });
      expect((await shelf(id))?.isActive).toBe(isActive);
      expect((await copy(copyId))?.shelfLocationId).toBe(id);
    }
    expect(await shelfLogs()).toEqual([
      { action: "SHELF_UPDATED", metadata: { code: "A1", changes: { isActive: false } } },
      { action: "SHELF_UPDATED", metadata: { code: "A1", changes: { isActive: true } } },
    ]);
  });

  it("deactivates and activates several shelves; repeating changes and logs nothing", async () => {
    const ids = [await addShelf("A1"), await addShelf("A2")];
    const untouched = await addShelf("A3");
    for (const [action, isActive] of [
      ["deactivate", false],
      ["activate", true],
      ["activate", true],
    ] as const) {
      const result = await bulk({ action, ids: [...ids, ids[0]] });
      expect(result.updatedIds.sort()).toEqual([...ids].sort());
      for (const id of ids) expect((await shelf(id))?.isActive).toBe(isActive);
      expect((await shelf(untouched))?.isActive).toBe(true);
    }
    expect((await shelfLogs()).map((log) => log.action)).toEqual([
      "SHELF_BULK_DEACTIVATED",
      "SHELF_BULK_ACTIVATED",
    ]);
  });

  it("keeps the kiosk and the loan desk working for books on a deactivated shelf", async () => {
    const id = await addShelf("A1");
    const copyId = await addCopy(id);
    await bulk({ action: "deactivate", ids: [id] });

    const kiosk = await app.inject({
      method: "GET",
      url: `/api/v1/kiosk/${own.code}/search?shelf=A1`,
    });
    expect(kiosk.statusCode).toBe(200);
    expect(kiosk.json()).toMatchObject({ available: { total: 0 } });
    const scan = await request("POST", "/api/v1/barcode/lookup", {
      code: (await copy(copyId))!.assetNumber,
    });
    expect(scan.statusCode).toBe(200);
    expect(scan.json()).toMatchObject({ copy: { id: copyId } });
  });

  it("sets or clears the label of several shelves and leaves the rest alone", async () => {
    const ids = [
      await addShelf("A1", { label: "Eski", sortOrder: 7 }),
      await addShelf("A2"),
    ];
    await bulk({ action: "update", ids, changes: { label: "  Türk Edebiyatı " } });
    expect(await shelf(ids[0]!)).toMatchObject({
      code: "A1",
      label: "Türk Edebiyatı",
      sortOrder: 7,
      libraryUnitId: own.unitId,
    });
    expect((await shelf(ids[1]!))?.label).toBe("Türk Edebiyatı");
    await bulk({ action: "update", ids, changes: { label: "" } });
    expect((await shelf(ids[0]!))?.label).toBeNull();
  });

  it("moves shelves to another unit together with their books", async () => {
    const id = await addShelf("A1");
    const copyId = await addCopy(id, { loanStatus: "loaned" });
    const result = await bulk({
      action: "update",
      ids: [id],
      changes: { libraryUnitId: secondUnitId },
    });
    expect(result).toMatchObject({ updatedIds: [id], movedCopyCount: 1 });
    expect((await shelf(id))?.libraryUnitId).toBe(secondUnitId);
    expect(await copy(copyId)).toMatchObject({
      unitId: secondUnitId,
      shelfLocationId: id,
      loanStatus: "loaned",
    });
  });

  it("does not move a shelf whose code the target unit already has", async () => {
    const taken = await addShelf("A1", { libraryUnitId: secondUnitId });
    const clash = await addShelf("A1");
    const free = await addShelf("A2");
    const clashCopy = await addCopy(clash);
    const result = await bulk({
      action: "update",
      ids: [taken, clash, free],
      changes: { libraryUnitId: secondUnitId, label: "Depo" },
    });
    expect(result.updatedIds.sort()).toEqual([taken, free].sort());
    expect(result.blocked).toEqual([
      { id: clash, code: "A1", copyCount: 1, reason: "CODE_TAKEN" },
    ]);
    expect(await shelf(clash)).toMatchObject({
      libraryUnitId: own.unitId,
      label: null,
    });
    expect((await copy(clashCopy))?.unitId).toBe(own.unitId);
  });

  it("refuses an inactive or another school's unit as the target", async () => {
    const id = await addShelf("A1");
    const [closed] = await db
      .insert(libraryUnits)
      .values({ schoolId: own.id, name: "Kapalı", isActive: false })
      .returning();
    for (const [libraryUnitId, status] of [
      [closed!.id, 422],
      [other.unitId, 404],
      [randomUUID(), 404],
    ] as const) {
      const res = await request("POST", BULK, {
        action: "update",
        ids: [id],
        changes: { libraryUnitId },
      });
      expect(res.statusCode).toBe(status);
    }
    expect((await shelf(id))?.libraryUnitId).toBe(own.unitId);
  });

  it("deletes empty shelves and keeps those that hold books or archived copies", async () => {
    const empty = await addShelf("A1");
    const emptyInactive = await addShelf("A2", { isActive: false });
    const full = await addShelf("B1");
    const archived = await addShelf("B2");
    const fullCopies = [
      await addCopy(full),
      await addCopy(full, { loanStatus: "loaned" }),
      await addCopy(full, { deletedAt: new Date() }),
    ];
    const archivedCopy = await addCopy(archived, { deletedAt: new Date() });

    const result = await bulk({
      action: "delete",
      ids: [archived, empty, full, emptyInactive],
    });
    expect(result.deletedIds.sort()).toEqual([empty, emptyInactive].sort());
    expect(result.blocked).toEqual([
      { id: full, code: "B1", copyCount: 2, reason: "HAS_COPIES" },
      { id: archived, code: "B2", copyCount: 0, reason: "HAS_ARCHIVED_COPIES" },
    ]);
    expect(await shelf(empty)).toBeUndefined();
    expect(await shelf(full)).toBeDefined();
    for (const id of fullCopies) {
      expect((await copy(id))?.shelfLocationId).toBe(full);
    }
    expect((await copy(archivedCopy))?.shelfLocationId).toBe(archived);
    const [log] = await shelfLogs();
    expect(log).toMatchObject({
      action: "SHELF_BULK_DELETED",
      metadata: { shelfCount: 2, codes: ["A1", "A2"] },
    });
  });

  it("waits for a book that is just being put on the shelf, then keeps the shelf", async () => {
    const id = await addShelf("A1");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO copies (school_id, school_material_id, unit_id, asset_number, shelf_location_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [own.id, own.materialId, own.unitId, `BLK-RACE-${suffix}`, id],
      );
      const pending = bulk({ action: "delete", ids: [id] });
      await expect
        .poll(async () => {
          const { rows } = await pool.query(
            "SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database() AND query ILIKE '%shelf_locations%'",
          );
          return rows.length;
        })
        .toBeGreaterThan(0);
      await client.query("COMMIT");
      expect(await pending).toMatchObject({
        deletedIds: [],
        blocked: [{ id, copyCount: 1, reason: "HAS_COPIES" }],
      });
    } finally {
      client.release();
    }
  });

  it("treats another school's shelves exactly like shelves that do not exist", async () => {
    const foreign = await addShelf("Z1", {
      schoolId: other.id,
      libraryUnitId: other.unitId,
    });
    const foreignCopy = await addCopy(foreign, {
      schoolId: other.id,
      unitId: other.unitId,
      schoolMaterialId: other.materialId,
    });
    const before = await shelf(foreign);
    const missing = randomUUID();
    for (const operation of [
      { action: "deactivate" },
      { action: "activate" },
      { action: "update", changes: { label: "X", libraryUnitId: secondUnitId } },
      { action: "delete" },
    ]) {
      const mine = await addShelf(`M-${operation.action.toUpperCase()}`);
      const result = await bulk({ ...operation, ids: [foreign, mine, missing] });
      expect(result.notFoundIds.sort()).toEqual([foreign, missing].sort());
      expect(result.blocked).toEqual([]);
      expect([...result.updatedIds, ...result.deletedIds]).toEqual([mine]);
    }
    expect(await shelf(foreign)).toEqual(before);
    expect(await copy(foreignCopy)).toMatchObject({
      unitId: other.unitId,
      shelfLocationId: foreign,
    });
    const single = await request(
      "PATCH",
      `/api/v1/inventory/shelves/${foreign}`,
      { isActive: false },
    );
    expect(single.statusCode).toBe(404);
  });

  it("refuses requests without shelves, without changes or with fields that are not shared", async () => {
    const id = await addShelf("A1");
    for (const payload of [
      { action: "delete", ids: [] },
      { action: "delete", ids: ["A1"] },
      { action: "destroy", ids: [id] },
      { action: "update", ids: [id] },
      { action: "update", ids: [id], changes: {} },
      { action: "update", ids: [id], changes: { code: "B9" } },
    ]) {
      const res = await request("POST", BULK, payload);
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
    }
    expect(await shelf(id)).toMatchObject({ code: "A1", isActive: true });
  });

  it("is open to school admins and closed to duty students, teachers and students", async () => {
    const id = await addShelf("A1");
    for (const role of ["student_assistant", "teacher", "student"] as const) {
      const roleToken = await login(role);
      for (const res of [
        await request("POST", BULK, { action: "delete", ids: [id] }, roleToken),
        await request("POST", BULK, { action: "deactivate", ids: [id] }, roleToken),
        await request(
          "PATCH",
          `/api/v1/inventory/shelves/${id}`,
          { isActive: false },
          roleToken,
        ),
      ]) {
        expect(res.statusCode, role).toBe(403);
      }
    }
    expect((await shelf(id))?.isActive).toBe(true);
    const anonymous = await app.inject({
      method: "POST",
      url: BULK,
      payload: { action: "delete", ids: [id] },
    });
    expect(anonymous.statusCode).toBe(401);

    const res = await request(
      "POST",
      BULK,
      { action: "delete", ids: [id] },
      await login("school_admin"),
    );
    expect(res.json()).toMatchObject({ deletedIds: [id] });
  });
});
