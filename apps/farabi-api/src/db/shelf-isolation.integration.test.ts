import { randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type pg from "pg";
import { createDbClient } from "./index";

/** Writes straight to PostgreSQL, without the API's own checks. Every test is rolled back. */
describe("Shelf links stay inside one school (PostgreSQL 16)", () => {
  let pool: pg.Pool;
  let client: pg.PoolClient;

  interface School {
    schoolId: string;
    unitId: string;
    shelfId: string;
    materialId: string;
  }
  let a: School;
  let b: School;

  async function insert(statement: string, values: unknown[]): Promise<string> {
    const result = await client.query<{ id: string }>(
      `${statement} RETURNING id`,
      values,
    );
    return result.rows[0]!.id;
  }

  function insertShelf(schoolId: string, unitId: string) {
    return insert(
      "INSERT INTO shelf_locations (school_id, library_unit_id, code) VALUES ($1, $2, $3)",
      [schoolId, unitId, `R-${randomBytes(4).toString("hex")}`.toUpperCase()],
    );
  }

  function insertCopy(school: School, shelfId: string | null) {
    return insert(
      `INSERT INTO copies (school_id, school_material_id, unit_id, asset_number, shelf_location_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        school.schoolId,
        school.materialId,
        school.unitId,
        `R-${randomBytes(4).toString("hex")}`.toUpperCase(),
        shelfId,
      ],
    );
  }

  async function createSchool(): Promise<School> {
    const schoolId = await insert(
      "INSERT INTO schools (code, name, city, district) VALUES ($1, 'Sentetik Raf Okulu', 'Düzce', 'Merkez')",
      [`RAF-${randomBytes(6).toString("hex")}`],
    );
    const unitId = await insert(
      "INSERT INTO library_units (school_id, name) VALUES ($1, 'Ana Kütüphane')",
      [schoolId],
    );
    const catalogId = await insert(
      "INSERT INTO catalog_records (title) VALUES ($1)",
      ["Sentetik Raf Kitabı"],
    );
    const materialId = await insert(
      "INSERT INTO school_materials (school_id, catalog_record_id) VALUES ($1, $2)",
      [schoolId, catalogId],
    );
    const shelfId = await insertShelf(schoolId, unitId);
    return { schoolId, unitId, shelfId, materialId };
  }

  async function shelfOf(copyId: string) {
    const result = await client.query<{
      school_id: string;
      shelf_location_id: string | null;
    }>("SELECT school_id, shelf_location_id FROM copies WHERE id = $1", [copyId]);
    return result.rows[0];
  }

  beforeAll(() => {
    pool = createDbClient().pool;
  });

  afterAll(async () => {
    await pool.end();
  });

  beforeEach(async () => {
    client = await pool.connect();
    await client.query("BEGIN");
    a = await createSchool();
    b = await createSchool();
  });

  afterEach(async () => {
    await client.query("ROLLBACK");
    client.release();
  });

  it("rejects a copy created on another school's shelf", async () => {
    await expect(insertCopy(a, b.shelfId)).rejects.toMatchObject({
      code: "23503",
      constraint: "copies_school_shelf_location_fk",
    });
  });

  it("rejects moving a copy to another school's shelf", async () => {
    const copyId = await insertCopy(a, a.shelfId);
    await expect(
      client.query("UPDATE copies SET shelf_location_id = $1 WHERE id = $2", [
        b.shelfId,
        copyId,
      ]),
    ).rejects.toMatchObject({
      code: "23503",
      constraint: "copies_school_shelf_location_fk",
    });
  });

  it("rejects a shelf created in another school's unit", async () => {
    await expect(insertShelf(a.schoolId, b.unitId)).rejects.toMatchObject({
      code: "23503",
      constraint: "shelf_locations_school_unit_fk",
    });
  });

  it("rejects moving a shelf to another school's unit", async () => {
    await expect(
      client.query("UPDATE shelf_locations SET library_unit_id = $1 WHERE id = $2", [
        b.unitId,
        a.shelfId,
      ]),
    ).rejects.toMatchObject({
      code: "23503",
      constraint: "shelf_locations_school_unit_fk",
    });
  });

  it("still links copies, shelves and units of the same school", async () => {
    const copyId = await insertCopy(a, a.shelfId);
    const secondShelfId = await insertShelf(a.schoolId, a.unitId);
    await client.query("UPDATE copies SET shelf_location_id = $1 WHERE id = $2", [
      secondShelfId,
      copyId,
    ]);
    expect((await shelfOf(copyId))?.shelf_location_id).toBe(secondShelfId);
    expect(await shelfOf(await insertCopy(b, null))).toEqual({
      school_id: b.schoolId,
      shelf_location_id: null,
    });
  });

  it("takes copies off a deleted shelf without touching their school", async () => {
    const copyId = await insertCopy(a, a.shelfId);
    await client.query("DELETE FROM shelf_locations WHERE id = $1", [a.shelfId]);
    expect(await shelfOf(copyId)).toEqual({
      school_id: a.schoolId,
      shelf_location_id: null,
    });
  });
});
