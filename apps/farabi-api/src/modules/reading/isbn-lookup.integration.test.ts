import { randomBytes, randomInt } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import {
  computeEan13CheckDigit,
  isbn13ToIsbn10,
  type IsbnLookupResponse,
  type ReadingEntryDto,
} from "@farabi/shared";
import { buildApp } from "../../app";
import { loadConfig } from "../../config";
import {
  auditLogs,
  catalogRecords,
  createDbClient,
  isbnMetadataCache,
  memberships,
  readingEntries,
  refreshTokens,
  schoolMaterials,
  schools,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { hashPassword } from "../auth/crypto";
import { createBookMetadataClient } from "../book-metadata/client";
import {
  fakeUpstream,
  googleBody,
  openLibraryBody,
  openLibraryCover,
} from "../book-metadata/test-upstream";
import { ISBN_LOOKUPS_PER_MINUTE } from "./routes";

const PASSWORD = "FarabiIsbnTest2026!";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);

describe("Personal books: mandatory ISBN and lookup (PostgreSQL 16)", () => {
  let app: FastifyInstance;
  let db: FarabiDatabase;
  let pool: pg.Pool;
  const suffix = randomBytes(4).toString("hex");
  const upstream = fakeUpstream({});
  const schoolIds: string[] = [];
  const userIds: string[] = [];
  const catalogIds: string[] = [];
  const isbns: string[] = [];

  function newIsbn(): string {
    const twelve = `978${String(randomInt(1_000_000_000)).padStart(9, "0")}`;
    const isbn = `${twelve}${computeEan13CheckDigit(twelve)}`;
    isbns.push(isbn);
    return isbn;
  }

  async function newSchool(name: string): Promise<string> {
    const [school] = await db
      .insert(schools)
      .values({
        code: `ISBN-${name}-${suffix}`,
        name: `Sentetik ISBN Okulu ${name}`,
        city: "Düzce",
        district: "Merkez",
      })
      .returning({ id: schools.id });
    schoolIds.push(school!.id);
    return school!.id;
  }

  async function newUser(schoolId: string, role: "student" | "librarian" = "student") {
    const username = `isbn.${role}.${userIds.length}.${suffix}`;
    const [user] = await db
      .insert(users)
      .values({
        username,
        passwordHash: await hashPassword(PASSWORD),
        fullName: "Sentetik Okur",
      })
      .returning({ id: users.id });
    userIds.push(user!.id);
    await db.insert(memberships).values({ schoolId, userId: user!.id, role });
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username, password: PASSWORD },
    });
    expect(login.statusCode).toBe(200);
    return {
      id: user!.id,
      schoolId,
      headers: {
        authorization: `Bearer ${login.json<{ accessToken: string }>().accessToken}`,
      },
    };
  }
  type TestUser = Awaited<ReturnType<typeof newUser>>;

  async function newMaterial(schoolId: string, isbn: string, title: string) {
    const [record] = await db
      .insert(catalogRecords)
      .values({
        isbn,
        title,
        author: "Katalog Yazarı",
        publisher: "Katalog Yayınevi",
        publicationYear: 2011,
        pageCount: 321,
      })
      .returning({ id: catalogRecords.id });
    catalogIds.push(record!.id);
    const [material] = await db
      .insert(schoolMaterials)
      .values({ schoolId, catalogRecordId: record!.id })
      .returning({ id: schoolMaterials.id });
    return material!.id;
  }

  const lookup = (user: TestUser, payload: object) =>
    app.inject({
      method: "POST",
      url: "/api/v1/reading/isbn-lookup",
      headers: user.headers,
      payload,
    });

  async function found(user: TestUser, isbn: string): Promise<IsbnLookupResponse> {
    const res = await lookup(user, { isbn });
    expect(res.statusCode, res.body).toBe(200);
    return res.json();
  }

  const create = (user: TestUser, payload: object) =>
    app.inject({
      method: "POST",
      url: "/api/v1/reading/entries",
      headers: user.headers,
      payload: { customTitle: "Evdeki Kitap", customAuthor: "Sentetik Yazar", ...payload },
    });

  const patch = (user: TestUser, id: string, payload: object) =>
    app.inject({
      method: "PATCH",
      url: `/api/v1/reading/entries/${id}`,
      headers: user.headers,
      payload,
    });

  let schoolA: string;
  let schoolB: string;
  let student: TestUser;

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
    ({ db, pool } = createDbClient(config.databaseUrl));
    app = await buildApp({
      config,
      db,
      pool,
      logger: false,
      bookMetadata: createBookMetadataClient({
        online: true,
        transport: upstream.transport,
        lookupTimeoutMs: 200,
      }),
    });
    schoolA = await newSchool("A");
    schoolB = await newSchool("B");
  });

  beforeEach(async () => {
    upstream.requests.length = 0;
    upstream.replies.google = { json: {} };
    upstream.replies.openLibrary = { json: {} };
    upstream.replies.cover = undefined;
    // A user per test, as lookups are limited per user.
    student = await newUser(schoolA);
  });

  afterAll(async () => {
    try {
      await app.close();
      await db.delete(readingEntries).where(inArray(readingEntries.userId, userIds));
      await db.delete(isbnMetadataCache).where(inArray(isbnMetadataCache.isbn13, isbns));
      await db.delete(auditLogs).where(inArray(auditLogs.schoolId, schoolIds));
      await db.delete(schoolMaterials).where(inArray(schoolMaterials.schoolId, schoolIds));
      await db.delete(catalogRecords).where(inArray(catalogRecords.id, catalogIds));
      await db.delete(refreshTokens).where(inArray(refreshTokens.userId, userIds));
      await db.delete(memberships).where(inArray(memberships.userId, userIds));
      await db.delete(users).where(inArray(users.id, userIds));
      await db.delete(schools).where(inArray(schools.id, schoolIds));
    } finally {
      await pool.end();
    }
  });

  it("answers from the school's own catalog without going online", async () => {
    const isbn = newIsbn();
    const id = await newMaterial(schoolA, isbn, "Okulun Kitabı");
    const hyphenated = `${isbn.slice(0, 3)}-${isbn.slice(3, 6)}-${isbn.slice(6)}`;
    expect(await found(student, hyphenated)).toMatchObject({
      isbn,
      found: true,
      source: "school_catalog",
      title: "Okulun Kitabı",
      author: "Katalog Yazarı",
      publisher: "Katalog Yayınevi",
      publishedYear: 2011,
      pageCount: 321,
      coverAvailable: false,
      offlineOrNotFound: false,
      matchedMaterial: { id, availableCopies: 0, totalCopies: 0 },
    });

    // An older record that was typed in as ISBN-10 is the same book.
    const old = newIsbn();
    await newMaterial(schoolA, isbn13ToIsbn10(old)!, "Eski Kayıt");
    expect(await found(student, old)).toMatchObject({ title: "Eski Kayıt" });
    expect(upstream.requests).toEqual([]);
  });

  it("does not reveal what another school has", async () => {
    const isbn = newIsbn();
    await newMaterial(schoolB, isbn, "Öteki Okulun Kitabı");
    expect(await found(student, isbn)).toMatchObject({
      found: false,
      matchedMaterial: null,
    });
    const created = await create(student, { customIsbn: isbn });
    expect(created.json<ReadingEntryDto>().isbnUnverified).toBe(true);
  });

  it("finds a book on Google Books once and then knows it offline", async () => {
    const isbn = newIsbn();
    upstream.replies.google = {
      json: googleBody(isbn, {
        title: "Google Kitabı",
        authors: ["Google Yazarı"],
        publisher: "Google Yayınevi",
        publishedDate: "2015-04-01",
        pageCount: 210,
        imageLinks: { thumbnail: "http://books.google.com/x" },
      }),
    };
    const expected = {
      isbn,
      found: true,
      source: "google_books",
      title: "Google Kitabı",
      author: "Google Yazarı",
      publisher: "Google Yayınevi",
      publishedYear: 2015,
      pageCount: 210,
      coverAvailable: true,
      offlineOrNotFound: false,
      matchedMaterial: null,
    };
    expect(await found(student, isbn13ToIsbn10(isbn)!)).toEqual(expected);

    // Nothing about the student or the school leaves the server.
    expect(upstream.requests).toHaveLength(1);
    const sent = JSON.stringify(upstream.requests).toLowerCase();
    for (const secret of [student.id, schoolA, suffix, "sentetik", "bearer", "cookie"]) {
      expect(sent).not.toContain(secret);
    }

    upstream.replies.google = "network";
    upstream.replies.openLibrary = "network";
    expect(await found(await newUser(schoolB), isbn)).toEqual(expected);
    expect(upstream.requests).toHaveLength(1);
  });

  it("falls back to Open Library", async () => {
    const isbn = newIsbn();
    upstream.replies.google = { status: 429 };
    upstream.replies.openLibrary = {
      json: openLibraryBody(isbn, { title: "Açık Kitap", authors: [{ name: "Yazar" }] }),
    };
    expect(await found(student, isbn)).toMatchObject({
      source: "open_library",
      title: "Açık Kitap",
      author: "Yazar",
      publisher: null,
      publishedYear: null,
    });
    expect(upstream.requests.map(({ url }) => url.hostname)).toEqual([
      "www.googleapis.com",
      "openlibrary.org",
    ]);
  });

  it.each([
    ["nobody knows the book", { json: {} }],
    ["the school is offline", "network"],
    ["the sources do not answer in time", "hang"],
    [
      "the sources redirect into the school network",
      { status: 302, headers: { location: "https://192.168.1.1/" } },
    ],
  ] as const)("answers calmly when %s", async (_name, reply) => {
    upstream.replies.google = reply;
    upstream.replies.openLibrary = reply;
    const isbn = newIsbn();
    expect(await found(student, isbn)).toEqual({
      isbn,
      found: false,
      source: null,
      title: null,
      author: null,
      publisher: null,
      publishedYear: null,
      pageCount: null,
      coverAvailable: false,
      offlineOrNotFound: true,
      matchedMaterial: null,
    });
    expect(upstream.requests.map(({ url }) => url.hostname)).not.toContain("192.168.1.1");
  });

  it("refuses a missing or invalid ISBN with 400, in the lookup and for a new book", async () => {
    for (const isbn of [undefined, null, "", "  ", "abc", "9780743273560", "8690504000006"]) {
      const responses = [
        await lookup(student, { isbn }),
        await create(student, { customIsbn: isbn }),
      ];
      for (const res of responses) {
        expect(res.statusCode, String(isbn)).toBe(400);
        expect(res.body).toContain("ISBN");
      }
    }
    expect(upstream.requests).toEqual([]);
    expect((await app.inject({
      method: "POST",
      url: "/api/v1/reading/isbn-lookup",
      payload: { isbn: newIsbn() },
    })).statusCode).toBe(401);
  });

  it("limits lookups per user, not per address", async () => {
    const isbn = newIsbn();
    await newMaterial(schoolA, isbn, "Sınır Kitabı");
    for (let i = 0; i < ISBN_LOOKUPS_PER_MINUTE; i += 1) {
      expect((await lookup(student, { isbn })).statusCode).toBe(200);
    }
    const refused = await lookup(student, { isbn });
    expect(refused.statusCode).toBe(429);
    expect(refused.json()).toMatchObject({ error: { code: "RATE_LIMITED" } });
    expect((await lookup(await newUser(schoolA), { isbn })).statusCode).toBe(200);
  });

  it("keeps publisher and year, and marks an ISBN that nobody knows", async () => {
    const known = newIsbn();
    upstream.replies.google = { json: googleBody(known, { title: "Bilinen" }) };
    await found(student, known);
    const first = await create(student, {
      customIsbn: isbn13ToIsbn10(known),
      customPublisher: " Sentetik Yayınevi ",
      customPublishedYear: 1999,
    });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({
      isbn: known,
      isbnUnverified: false,
      publisher: "Sentetik Yayınevi",
      publishedYear: 1999,
    });

    const unknown = newIsbn();
    const second = await create(student, { customIsbn: unknown });
    expect(second.statusCode).toBe(201);
    const entry = second.json<ReadingEntryDto>();
    expect(entry).toMatchObject({
      isbn: unknown,
      isbnUnverified: true,
      publisher: null,
      publishedYear: null,
    });

    // Correcting the ISBN clears the mark; other changes leave it alone.
    const progress = await patch(student, entry.id, { currentPage: 3 });
    expect(progress.json()).toMatchObject({ isbn: unknown, isbnUnverified: true });
    const corrected = await patch(student, entry.id, { customIsbn: known });
    expect(corrected.json()).toMatchObject({ isbn: known, isbnUnverified: false });
  });

  it("keeps entries from before the rule readable and editable", async () => {
    const [legacy, blank] = await db
      .insert(readingEntries)
      .values(
        [null, ""].map((customIsbn) => ({
          schoolId: schoolA,
          userId: student.id,
          customTitle: "Eski Kitap",
          customIsbn,
          shelf: "currently_reading",
          totalPages: 100,
        })),
      )
      .returning({ id: readingEntries.id });
    const list = await app.inject({
      method: "GET",
      url: "/api/v1/reading/entries",
      headers: student.headers,
    });
    expect(list.json()).toMatchObject({
      items: [
        { isbn: null, isbnUnverified: false },
        { isbn: null, isbnUnverified: false },
      ],
    });

    for (const { id } of [legacy!, blank!]) {
      const renamed = await patch(student, id, { customTitle: "Yeni Ad", customIsbn: null });
      expect(renamed.statusCode, renamed.body).toBe(200);
      expect(renamed.json()).toMatchObject({ title: "Yeni Ad", isbn: null });
    }

    // Once it has an ISBN, it keeps one.
    const isbn = newIsbn();
    const completed = await patch(student, legacy!.id, { customIsbn: isbn });
    expect(completed.json()).toMatchObject({ isbn, isbnUnverified: true });
    for (const customIsbn of [null, "", "9780743273560"]) {
      const res = await patch(student, legacy!.id, { customIsbn });
      expect(res.statusCode).toBe(400);
    }
    const [row] = await db
      .select({ isbn: readingEntries.customIsbn })
      .from(readingEntries)
      .where(eq(readingEntries.id, legacy!.id));
    expect(row?.isbn).toBe(isbn);
  });

  it("still fetches a cover for a title of the catalog, and explains when it cannot", async () => {
    const librarian = await newUser(schoolA, "librarian");
    const isbn = newIsbn();
    const materialId = await newMaterial(schoolA, isbn, "Kapaklı Kitap");
    upstream.replies.openLibrary = {
      json: openLibraryBody(isbn, { title: "X", cover: openLibraryCover(5) }),
    };
    const fetchCover = () =>
      app.inject({
        method: "POST",
        url: `/api/v1/inventory/materials/${materialId}/cover/fetch-isbn`,
        headers: librarian.headers,
      });
    for (const [reply, status, code] of [
      ["network", 502, "COVER_FETCH_OFFLINE"],
      [{ status: 404 }, 404, "COVER_NOT_FOUND"],
      [{ text: "<svg>" }, 502, "COVER_FETCH_FAILED"],
    ] as const) {
      upstream.replies.cover = () => reply;
      const res = await fetchCover();
      expect(res.statusCode).toBe(status);
      expect(res.json()).toMatchObject({ error: { code } });
    }
    upstream.replies.cover = () => ({
      bytes: PNG,
      headers: { "content-type": "image/png" },
    });
    const res = await fetchCover();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ hasCover: true });
  });
});
