import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KioskSearchResponse, PaginatedCatalogResponse } from "@farabi/shared";
import { buildApp } from "../../app";
import { loadConfig } from "../../config";
import {
  catalogRecords,
  createDbClient,
  memberships,
  schoolMaterials,
  schools,
  sql,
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

/** What someone types, and the title it has to find: both directions of each Turkish letter pair. */
const SEARCHES: ReadonlyArray<readonly [query: string, title: string]> = [
  ["ışık", "IŞIK DOĞUDAN YÜKSELİR"], // ı→I, ş→Ş
  ["doğudan", "IŞIK DOĞUDAN YÜKSELİR"], // ğ→Ğ
  ["yükselir", "IŞIK DOĞUDAN YÜKSELİR"], // ü→Ü, i→İ
  ["ÇALIKUŞU", "Çalıkuşu"], // Ç→ç, I→ı, Ş→ş
  ["çalıkuşu", "Çalıkuşu"],
  ["güntekin", "Çalıkuşu"], // author, i→İ
  ["istanbul", "İSTANBUL HATIRASI"],
  ["İSTANBUL", "İSTANBUL HATIRASI"],
  ["İstanbul Hatırası", "İSTANBUL HATIRASI"],
  ["ISTANBUL", "İSTANBUL HATIRASI"], // typed on a keyboard without İ
  ["i\u0307stanbul", "İSTANBUL HATIRASI"], // how JavaScript lowercases İ
  ["ÜMİT", "İSTANBUL HATIRASI"], // author, Ü→ü, İ→i
  ["İNCE MEMED", "İnce Memed"],
  ["yaşar", "İnce Memed"], // author, ş→Ş
  ["ölmeye", "ÖLMEYE YATMAK"], // ö→Ö
  ["AĞAOĞLU", "ÖLMEYE YATMAK"], // author, Ğ→ğ
  ["ŞU ÇILGIN TÜRKLER", "Şu Çılgın Türkler"], // Ş→ş, Ç→ç, I→ı, Ü→ü
  ["özakman", "Şu Çılgın Türkler"], // author, ö→Ö
  ["winnie", "WINNIE THE POOH"], // foreign titles keep working
  ["millî mücadele hâtıraları", "MİLLÎ MÜCADELE HÂTIRALARI"],
  ["%100", "Yüzde %100 Başarı"],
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
    await db.insert(schoolMaterials).values(
      [own!.id, other!.id].flatMap((schoolId) =>
        records.map((record) => ({ schoolId, catalogRecordId: record.id })),
      ),
    );
    const [user] = await db
      .insert(users)
      .values({
        username: "arama.ogrencisi",
        passwordHash: "sentetik-kullanilmayan-ozet",
        fullName: "Sentetik Öğrenci",
      })
      .returning({ id: users.id });
    await db
      .insert(memberships)
      .values({ schoolId: own!.id, userId: user!.id, role: "student" });
    token = await signAccessToken(
      { userId: user!.id, schoolId: own!.id, role: "student" },
      ACCESS_SECRET,
    );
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

  it.each(SEARCHES)("finds by %s: %s", async (query, title) => {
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
