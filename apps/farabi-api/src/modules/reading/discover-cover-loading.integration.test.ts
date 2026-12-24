import { createHash, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  auditLogs,
  catalogRecords,
  copies,
  createDbClient,
  libraryUnits,
  loans,
  memberships,
  readingEntries,
  schoolMaterials,
  schools,
  students,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { getReadingDiscover } from "./discover-social-service";

const TITLE_COUNT = 40;

interface BookFixture {
  readonly materialId: string;
  readonly copyId: string;
  readonly cover: string;
}

function countCoversRead(results: ReadonlyArray<unknown>): number {
  return (JSON.stringify(results).match(/data:image\/png;base64,/g) ?? [])
    .length;
}

describe("Discover ranks titles without loading any cover (PostgreSQL 16)", () => {
  let db: FarabiDatabase;
  let pool: pg.Pool;
  const suffix = randomUUID().slice(0, 8);
  let schoolId = "";
  let userId = "";
  let studentId = "";
  const catalogIds: string[] = [];
  const books: BookFixture[] = [];

  function actor() {
    return { schoolId, userId, role: "student" as const };
  }

  beforeAll(async () => {
    const client = createDbClient();
    db = client.db;
    pool = client.pool;

    const [school] = await db
      .insert(schools)
      .values({
        code: `DSC-${suffix}`,
        name: `Sentetik Keşif Okulu ${suffix}`,
        city: "Düzce",
        district: "Merkez",
      })
      .returning({ id: schools.id });
    schoolId = school!.id;

    const [unit] = await db
      .insert(libraryUnits)
      .values({ schoolId, name: "Ana Kütüphane", unitType: "main" })
      .returning({ id: libraryUnits.id });

    const [user] = await db
      .insert(users)
      .values({
        username: `discover.${suffix}`,
        passwordHash: "sentetik-kullanilmayan-ozet",
        fullName: "Sentetik Okur",
      })
      .returning({ id: users.id });
    userId = user!.id;
    await db.insert(memberships).values({ schoolId, userId, role: "student" });
    const [student] = await db
      .insert(students)
      .values({
        schoolId,
        userId,
        schoolNumber: `DSC-${suffix}`,
        firstName: "Sentetik",
        lastName: "Okur",
        grade: "9",
        section: "A",
      })
      .returning({ id: students.id });
    studentId = student!.id;

    // Index 0 is the oldest title, TITLE_COUNT - 1 the newest.
    for (let i = 0; i < TITLE_COUNT; i += 1) {
      const [catalog] = await db
        .insert(catalogRecords)
        .values({
          title: `Keşif ${i} ${suffix}`,
          author: `Yazar ${i} ${suffix}`,
          deweyCode: "020",
          materialType: "book",
          language: "tr",
        })
        .returning({ id: catalogRecords.id });
      catalogIds.push(catalog!.id);
      const cover = `data:image/png;base64,KAPAK${i}`;
      const [material] = await db
        .insert(schoolMaterials)
        .values({
          schoolId,
          catalogRecordId: catalog!.id,
          coverDataUrl: cover,
          ...(i % 2 ? { coverStatus: "fetched", coverSource: "open_library" } : {}),
          createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
        })
        .returning({ id: schoolMaterials.id });
      const [copy] = await db
        .insert(copies)
        .values({
          schoolId,
          schoolMaterialId: material!.id,
          unitId: unit!.id,
          assetNumber: `DSC-${suffix.toUpperCase()}-${i}`,
        })
        .returning({ id: copies.id });
      books.push({ materialId: material!.id, copyId: copy!.id, cover });
    }
  });

  beforeEach(async () => {
    await db.delete(readingEntries).where(eq(readingEntries.schoolId, schoolId));
    await db.delete(loans).where(eq(loans.schoolId, schoolId));
    await db
      .update(copies)
      .set({ loanStatus: "available" })
      .where(eq(copies.schoolId, schoolId));
    await db
      .update(catalogRecords)
      .set({ author: `Yazar 0 ${suffix}`, deweyCode: "020" })
      .where(eq(catalogRecords.id, catalogIds[0]!));
  });

  afterAll(async () => {
    try {
      await db.delete(readingEntries).where(eq(readingEntries.schoolId, schoolId));
      await db.delete(loans).where(eq(loans.schoolId, schoolId));
      await db.delete(copies).where(eq(copies.schoolId, schoolId));
      await db.delete(schoolMaterials).where(eq(schoolMaterials.schoolId, schoolId));
      for (const id of catalogIds) {
        await db.delete(catalogRecords).where(eq(catalogRecords.id, id));
      }
      await db.delete(students).where(eq(students.schoolId, schoolId));
      await db.delete(memberships).where(eq(memberships.schoolId, schoolId));
      await db.delete(auditLogs).where(eq(auditLogs.schoolId, schoolId));
      await db.delete(libraryUnits).where(eq(libraryUnits.schoolId, schoolId));
      await db.delete(schools).where(eq(schools.id, schoolId));
      await db.delete(users).where(eq(users.id, userId));
    } finally {
      await pool.end();
    }
  });

  it("reads no cover image from PostgreSQL", async () => {
    const querySpy = vi.spyOn(pool, "query");
    let results: unknown[];
    let discover: Awaited<ReturnType<typeof getReadingDiscover>>;
    try {
      discover = await getReadingDiscover(db, actor());
      results = await Promise.all(
        querySpy.mock.results.map(
          async (r) => ((await r.value) as unknown as pg.QueryResult).rows,
        ),
      );
    } finally {
      querySpy.mockRestore();
    }

    expect(discover.recentlyAdded).toHaveLength(6);
    expect(discover.recentlyAdded.every((b) => b.hasCover)).toBe(true);
    expect(countCoversRead(results)).toBe(0);
  });

  it("returns each title with its own cover version and copy counts, newest first", async () => {
    const discover = await getReadingDiscover(db, actor());
    const newestFirst = [...books].reverse().slice(0, 6);

    expect(
      discover.recentlyAdded.map((b) => [
        b.materialId,
        b.coverVersion,
        b.availableCopies,
        b.totalCopies,
      ]),
    ).toEqual(newestFirst.map((b) => [
        b.materialId,
        createHash("md5").update(b.cover).digest("hex"),
        1,
        1,
      ]),);
    expect(discover.personalized.map((b) => b.materialId)).toEqual(
      newestFirst.map((b) => b.materialId),
    );
  });

  it("ranks popular titles by loans plus reading entries and ignores loans older than 90 days", async () => {
    const day = 24 * 60 * 60 * 1000;
    const loan = (book: BookFixture, daysAgo: number) => ({
      schoolId,
      copyId: book.copyId,
      studentId,
      checkedOutBy: userId,
      academicYear: "2026-2027",
      loanedAt: new Date(Date.now() - daysAgo * day),
      dueAt: new Date(Date.now() - daysAgo * day + 15 * day),
      returnedAt: new Date(Date.now() - daysAgo * day + day),
    });
    await db
      .insert(loans)
      .values([
        loan(books[1]!, 5),
        loan(books[1]!, 10),
        loan(books[2]!, 5),
        loan(books[3]!, 120),
      ]);
    await db.insert(readingEntries).values({
      schoolId,
      userId,
      schoolMaterialId: books[1]!.materialId,
      shelf: "read",
    });

    const { popularInSchool } = await getReadingDiscover(db, actor());

    expect(
      popularInSchool.map((b) => [b.materialId, b.activityCount, b.reasonLabel]),
    ).toEqual([
      [books[1]!.materialId, 3, "Okulda çok ilgi görüyor"],
      [books[2]!.materialId, 1, "Okulda okunuyor"],
    ]);
  });

  it("puts an older same-author title first and never suggests listed or unavailable titles", async () => {
    // Same author as the read book except for Turkish letter case and spacing.
    await db
      .update(catalogRecords)
      .set({ author: `  YAZAR 7 ${suffix.toLocaleUpperCase("tr-TR")} ` })
      .where(eq(catalogRecords.id, catalogIds[0]!));
    await db.insert(readingEntries).values({
      schoolId,
      userId,
      schoolMaterialId: books[7]!.materialId,
      shelf: "read",
      rating: 5,
    });
    const newest = books[TITLE_COUNT - 1]!;
    await db
      .update(copies)
      .set({ loanStatus: "loaned" })
      .where(eq(copies.id, newest.copyId));

    const { personalized } = await getReadingDiscover(db, actor());

    expect(personalized[0]).toMatchObject({
      materialId: books[0]!.materialId,
      reasonLabel: "Aynı yazardan",
    });
    expect(personalized[1]).toMatchObject({
      materialId: books[TITLE_COUNT - 2]!.materialId,
      reasonLabel: "Dewey 020 · Benzer tür",
    });
    const ids = personalized.map((b) => b.materialId);
    expect(ids).not.toContain(books[7]!.materialId);
    expect(ids).not.toContain(newest.materialId);
  });
});
