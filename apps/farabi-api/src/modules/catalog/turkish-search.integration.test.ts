import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  KioskSearchResponse,
  PaginatedCatalogResponse,
  PaginatedCopiesResponse,
  PaginatedLoansResponse,
  PaginatedStudentsResponse,
  UserRole,
} from "@farabi/shared";
import { buildApp } from "../../app";
import { loadConfig } from "../../config";
import {
  catalogRecords,
  copies,
  createDbClient,
  libraryUnits,
  loans,
  memberships,
  schoolMaterials,
  schools,
  sql,
  students,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { signAccessToken } from "../auth/crypto";
import { searchMatches } from "../inventory-helpers";

const ACCESS_SECRET = "test-jwt-access-secret-minimum-32-characters!!";
const MIGRATIONS_DIR = fileURLToPath(
  new URL("../../../../../database/migrations", import.meta.url),
);
const SCHOOL_CODE = "ARAMA-AL";

const TITLES = [
  { title: "IŞIK DOĞUDAN YÜKSELİR", author: "Cemil Meriç" },
  { title: "Çalıkuşu", author: "Reşat Nuri GÜNTEKİN" },
  { title: "İSTANBUL HATIRASI", author: "Ahmet Ümit" },
  { title: "İnce Memed", author: "YAŞAR KEMAL" },
  { title: "ÖLMEYE YATMAK", author: "Adalet Ağaoğlu" },
  { title: "Şu Çılgın Türkler", author: "Turgut ÖZAKMAN" },
  { title: "WINNIE THE POOH", author: "A. A. Milne" },
  { title: "MİLLÎ MÜCADELE HÂTIRALARI", author: "Sentetik Yazar" },
  { title: "Yüzde %100 Başarı", author: "Alt_Çizgi" },
] as const;

/** Student n has the title at index n on loan; the last one has all the others as well. */
const STUDENTS = [
  { schoolNumber: "101", firstName: "Elif", lastName: "IŞIK" },
  { schoolNumber: "102", firstName: "Deniz", lastName: "ŞAHİN" },
  { schoolNumber: "103", firstName: "ÖMER", lastName: "Öztürk" },
  { schoolNumber: "104", firstName: "İBRAHİM", lastName: "ÇALI" },
  { schoolNumber: "ÖĞR-105", firstName: "Çağla", lastName: "Yıldız" },
] as const;

const STUDENT_SEARCHES: ReadonlyArray<readonly [query: string, schoolNumber: string]> = [
  ["ışık", "101"],
  ["IŞIK", "101"],
  ["elif ışık", "101"], // first and last name together
  ["şahin", "102"],
  ["ŞAHİN", "102"],
  ["ŞAHİN".toLowerCase(), "102"], // how JavaScript lowercases İ
  ["DENİZ", "102"],
  ["öztürk", "103"],
  ["ÖZTÜRK", "103"],
  ["ömer", "103"],
  ["ibrahim çalı", "104"],
  ["İbrahim Çalı", "104"],
  ["ÇAĞLA YILDIZ", "ÖĞR-105"],
  ["öğr-105", "ÖĞR-105"],
];

/** What someone types, and the title it has to find: both directions of each Turkish letter pair. */
const TITLE_SEARCHES: ReadonlyArray<readonly [query: string, title: string]> = [
  ["ışık", "IŞIK DOĞUDAN YÜKSELİR"], // ı→I, ş→Ş
  ["doğudan", "IŞIK DOĞUDAN YÜKSELİR"], // ğ→Ğ
  ["yükselir", "IŞIK DOĞUDAN YÜKSELİR"], // ü→Ü, i→İ
  ["ÇALIKUŞU", "Çalıkuşu"], // Ç→ç, I→ı, Ş→ş
  ["çalıkuşu", "Çalıkuşu"],
  ["istanbul", "İSTANBUL HATIRASI"],
  ["İSTANBUL", "İSTANBUL HATIRASI"],
  ["İstanbul Hatırası", "İSTANBUL HATIRASI"],
  ["ISTANBUL", "İSTANBUL HATIRASI"], // typed on a keyboard without İ
  ["i\u0307stanbul", "İSTANBUL HATIRASI"], // how JavaScript lowercases İ
  ["İNCE MEMED", "İnce Memed"],
  ["ölmeye", "ÖLMEYE YATMAK"], // ö→Ö
  ["ŞU ÇILGIN TÜRKLER", "Şu Çılgın Türkler"], // Ş→ş, Ç→ç, I→ı, Ü→ü
  ["winnie", "WINNIE THE POOH"], // foreign titles keep working
  ["millî mücadele hâtıraları", "MİLLÎ MÜCADELE HÂTIRALARI"],
  ["%100", "Yüzde %100 Başarı"],
];
const AUTHOR_SEARCHES: typeof TITLE_SEARCHES = [
  ["güntekin", "Çalıkuşu"], // i→İ
  ["ÜMİT", "İSTANBUL HATIRASI"], // Ü→ü, İ→i
  ["yaşar", "İnce Memed"], // ş→Ş
  ["AĞAOĞLU", "ÖLMEYE YATMAK"], // Ğ→ğ
  ["özakman", "Şu Çılgın Türkler"], // ö→Ö
  ["alt_ç", "Yüzde %100 Başarı"],
];

/**
 * The server's own locale is musl on the school servers and in CI and glibc on most desktops. "C" knows no
 * letters beyond ASCII, so what works there needs no help from the operating system.
 */
describe.each([
  ["the server's locale", ""],
  ["a locale without Turkish letters", "TEMPLATE template0 LOCALE 'C'"],
])("Turkish search with %s (PostgreSQL 16)", (_name, databaseOptions) => {
  const dbName = `farabi_search_${randomUUID().slice(0, 8)}`;
  const baseUrl = process.env.DATABASE_URL ?? "";
  let maintenance: pg.Client;
  let pool: pg.Pool;
  let db: FarabiDatabase;
  let app: FastifyInstance;
  let token = "";
  let librarianToken = "";

  beforeAll(async () => {
    maintenance = new pg.Client({ connectionString: baseUrl });
    await maintenance.connect();
    await maintenance.query(`CREATE DATABASE ${dbName} ${databaseOptions}`);
    const url = new URL(baseUrl);
    url.pathname = `/${dbName}`;
    ({ db, pool } = createDbClient(url.toString()));
    const files = (await readdir(MIGRATIONS_DIR))
      .filter((file) => file.endsWith(".sql"))
      .sort();
    for (const file of files) {
      await pool.query(await readFile(path.join(MIGRATIONS_DIR, file), "utf8"));
    }

    app = await buildApp({
      config: loadConfig({
        NODE_ENV: "test",
        DATABASE_URL: url.toString(),
        JWT_ACCESS_SECRET: ACCESS_SECRET,
        JWT_REFRESH_SECRET: "test-jwt-refresh-secret-minimum-32-characters!!",
        CORS_ORIGINS: "http://localhost:5173",
        API_PORT: "3000",
      }),
      db,
      logger: false,
    });

    const [own, other] = await db
      .insert(schools)
      .values(
        [SCHOOL_CODE, "BASKA-AL"].map((code) => ({
          code,
          name: "Sentetik Arama Okulu",
          city: "Düzce",
          district: "Merkez",
          kioskEnabled: true,
        })),
      )
      .returning({ id: schools.id });
    const records = await db
      .insert(catalogRecords)
      .values(
        TITLES.map((entry) => ({
          ...entry,
          deweyCode: entry.title === "Çalıkuşu" ? "813.42 GÜN" : "900",
        })),
      )
      .returning({ id: catalogRecords.id });
    // The other school holds the same titles and must not add to the results.
    const createUser = async (username: string, role: UserRole) => {
      const [user] = await db
        .insert(users)
        .values({
          username,
          passwordHash: "sentetik-kullanilmayan-ozet",
          fullName: "Sentetik Kullanıcı",
        })
        .returning({ id: users.id });
      await db
        .insert(memberships)
        .values({ schoolId: own!.id, userId: user!.id, role });
      const accessToken = await signAccessToken(
        { userId: user!.id, schoolId: own!.id, role },
        ACCESS_SECRET,
      );
      return { id: user!.id, accessToken };
    };
    const student = await createUser("arama.ogrencisi", "student");
    const librarian = await createUser("arama.kutuphanecisi", "librarian");
    token = student.accessToken;
    librarianToken = librarian.accessToken;

    for (const schoolId of [own!.id, other!.id]) {
      const [unit] = await db
        .insert(libraryUnits)
        .values({ schoolId, name: "Ana Kütüphane" })
        .returning({ id: libraryUnits.id });
      const materials = await db
        .insert(schoolMaterials)
        .values(records.map((record) => ({ schoolId, catalogRecordId: record.id })))
        .returning({ id: schoolMaterials.id });
      const copyRows = await db
        .insert(copies)
        .values(
          materials.map((material, i) => ({
            schoolId,
            schoolMaterialId: material.id,
            unitId: unit!.id,
            assetNumber: i === 0 ? "ÖĞ-000000" : `FRB-00000${i}`,
          })),
        )
        .returning({ id: copies.id });
      const studentRows = await db
        .insert(students)
        .values(
          STUDENTS.map((entry, i) => ({
            ...entry,
            schoolId,
            userId: schoolId === own!.id && i === 0 ? student.id : null,
            grade: "9",
            section: "A",
          })),
        )
        .returning({ id: students.id });
      await db.insert(loans).values(
        copyRows.map((copy, i) => ({
          schoolId,
          copyId: copy.id,
          studentId: studentRows[Math.min(i, STUDENTS.length - 1)]!.id,
          checkedOutBy: librarian.id,
          academicYear: "2026-2027",
          dueAt: new Date(Date.now() + 86_400_000),
        })),
      );
    }
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await maintenance.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await maintenance.end();
  });

  async function searchCatalog(params: Record<string, string>) {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/catalog?${new URLSearchParams(params)}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    return res.json<PaginatedCatalogResponse>().items.map((item) => item.title);
  }
  async function searchKiosk(q: string) {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/kiosk/${SCHOOL_CODE}/search?${new URLSearchParams({ q })}`,
    });
    expect(res.statusCode).toBe(200);
    return res.json<KioskSearchResponse>().items.map((item) => item.title);
  }

  async function search<T extends { items: unknown[] }>(
    list: "students" | "circulation/loans" | "copies",
    q: string,
    accessToken = librarianToken,
  ): Promise<T["items"]> {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/${list}?${new URLSearchParams({ q })}`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(res.statusCode).toBe(200);
    return res.json<T>().items;
  }
  const searchStudents = async (q: string) =>
    (await search<PaginatedStudentsResponse>("students", q)).map((s) => s.schoolNumber);
  const searchLoans = (q: string, accessToken?: string) =>
    search<PaginatedLoansResponse>("circulation/loans", q, accessToken);
  const searchCopies = async (q: string) =>
    (await search<PaginatedCopiesResponse>("copies", q)).map((copy) => copy.materialTitle);

  it.each(STUDENT_SEARCHES)("finds the student and the loans by %s: %s", async (query, no) => {
    expect(await searchStudents(query)).toEqual([no]);
    const borrowers = (await searchLoans(query)).map((loan) => loan.studentSchoolNumber);
    expect([...new Set(borrowers)]).toEqual([no]);
  });

  it.each(TITLE_SEARCHES)(
    "finds the copy and its loan by %s: %s",
    async (query, title) => {
      expect(await searchCopies(query)).toEqual([title]);
      expect((await searchLoans(query)).map((loan) => loan.materialTitle)).toEqual([title]);
    },
  );

  it("matches the letters of an asset number the same way", async () => {
    expect(await searchCopies("öğ-000000")).toEqual([TITLES[0].title]);
    expect(await searchLoans("öğ-000000")).toHaveLength(1);
    expect(await searchCopies("frb-000003")).toEqual([TITLES[3].title]);
    expect(await searchLoans("frb-000003")).toHaveLength(1);
  });

  it("finds nobody by ç, ğ, ö, ş or ü without their marks, nor by a wildcard", async () => {
    for (const query of ["sahin", "ozturk", "omer", "cagla", "_lif", "Elif%IŞIK"]) {
      expect(await searchStudents(query)).toEqual([]);
      expect(await searchLoans(query)).toEqual([]);
    }
    for (const query of ["olmeye", "dogudan", "frb_000003"]) {
      expect(await searchCopies(query)).toEqual([]);
      expect(await searchLoans(query)).toEqual([]);
    }
  });

  it("lets a student search only the loans of their own", async () => {
    expect(await searchLoans("ışık", token)).toHaveLength(1);
    expect(await searchLoans("şahin", token)).toEqual([]);
    expect(await searchLoans("ÇALIKUŞU", token)).toEqual([]);
  });

  it.each([...TITLE_SEARCHES, ...AUTHOR_SEARCHES])("finds by %s: %s", async (query, title) => {
    expect(await searchCatalog({ q: query })).toEqual([title]);
    expect(await searchKiosk(query)).toEqual([title]);
  });

  it("matches the letters of a Dewey code the same way", async () => {
    expect(await searchCatalog({ deweyCode: "813.42 gün" })).toEqual(["Çalıkuşu"]);
    expect(await searchCatalog({ q: "813.42 gün" })).toEqual(["Çalıkuşu"]);
    expect(await searchKiosk("813.42 gün")).toEqual(["Çalıkuşu"]);
  });

  it("still tells ç, ğ, ö, ş and ü from the letters without marks", async () => {
    for (const query of ["sucilgin", "olmeye", "dogudan"]) {
      expect(await searchCatalog({ q: query })).toEqual([]);
      expect(await searchKiosk(query)).toEqual([]);
    }
  });

  it("searches a large catalogue through the index", async () => {
    await db.execute(sql`
      INSERT INTO catalog_records (title, author)
      SELECT 'Dolgu ' || md5(i::text), 'Yazar ' || md5((-i)::text)
      FROM generate_series(1, 20000) AS i`);
    await db.execute(sql`VACUUM ANALYZE catalog_records`);
    const plan = await db.execute(sql`
      EXPLAIN SELECT id FROM catalog_records
      WHERE ${searchMatches(catalogRecords.title, "%ışık%")}
         OR ${searchMatches(catalogRecords.author, "%ışık%")}
         OR ${searchMatches(catalogRecords.deweyCode, "ışık%")}
         OR isbn ILIKE '%ışık%'`);
    const text = JSON.stringify(plan.rows);
    expect(text).toContain("catalog_records_search_idx");
    expect(text).not.toContain("Seq Scan");
  });
});
