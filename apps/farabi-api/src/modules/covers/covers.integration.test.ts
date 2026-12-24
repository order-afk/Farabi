import { randomInt, randomUUID } from "node:crypto";
import { asc, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CoverBackfillResponse,
  MaterialDetailDto,
  PaginatedCatalogResponse,
  UserRole,
} from "@farabi/shared";
import { buildApp } from "../../app";
import { loadConfig } from "../../config";
import {
  auditLogs,
  catalogRecords,
  copies,
  coverBackfillJobs,
  createDbClient,
  eq,
  libraryUnits,
  memberships,
  schoolMaterials,
  schools,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { signAccessToken } from "../auth/crypto";
import { createBookMetadataClient } from "../book-metadata/client";
import {
  fakeUpstream,
  openLibraryBody,
  openLibraryCover,
  openLibrarySearchBody,
} from "../book-metadata/test-upstream";

const ACCESS_SECRET = "test-jwt-access-secret-minimum-32-characters!!";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const STAFF_COVER = `data:image/png;base64,${Buffer.concat([PNG, Buffer.from("personel")]).toString("base64")}`;
const IMAGE = { bytes: PNG, headers: { "content-type": "image/png" } };
const BACKFILL = "/api/v1/inventory/cover-backfill";
const AUTHOR = "Sentetik Yazarhan";

/** A valid ISBN-13 that no other test uses. */
function newIsbn(): string {
  const digits = `978975${String(randomInt(1_000_000)).padStart(6, "0")}`;
  const sum = [...digits].reduce((acc, d, i) => acc + Number(d) * (i % 2 ? 3 : 1), 0);
  return `${digits}${(10 - (sum % 10)) % 10}`;
}

interface School {
  id: string;
  unitId: string;
  as: Record<UserRole, { authorization: string }>;
}

describe("Covers that the server fetches (PostgreSQL 16)", () => {
  let db: FarabiDatabase;
  let pool: pg.Pool;
  let app: FastifyInstance | undefined;
  let own: School;
  let other: School;
  const userIds: string[] = [];
  const upstream = fakeUpstream({});
  const config = loadConfig({
    NODE_ENV: "test",
    DATABASE_URL: process.env.DATABASE_URL,
    JWT_ACCESS_SECRET: ACCESS_SECRET,
    JWT_REFRESH_SECRET: "test-jwt-refresh-secret-minimum-32-characters!!",
    CORS_ORIGINS: "http://localhost:5173",
    API_PORT: "3000",
  });

  async function createSchool(): Promise<School> {
    const suffix = randomUUID().slice(0, 8);
    const [school] = await db
      .insert(schools)
      .values({ code: `KPT-${suffix}`, name: "Sentetik Okul", city: "Düzce", district: "Merkez" })
      .returning({ id: schools.id });
    const schoolId = school!.id;
    const [unit] = await db
      .insert(libraryUnits)
      .values({ schoolId, name: "Ana Kütüphane", unitType: "main" })
      .returning({ id: libraryUnits.id });
    const as = {} as School["as"];
    for (const role of [
      "school_admin",
      "librarian",
      "teacher",
      "student_assistant",
      "student",
    ] as const) {
      const [user] = await db
        .insert(users)
        .values({
          username: `kpt.${role}.${suffix}`,
          passwordHash: "sentetik-kullanilmayan-ozet",
          fullName: "Sentetik Kullanıcı",
        })
        .returning({ id: users.id });
      userIds.push(user!.id);
      await db.insert(memberships).values({ schoolId, userId: user!.id, role });
      const token = await signAccessToken({ userId: user!.id, schoolId, role }, ACCESS_SECRET);
      as[role] = { authorization: `Bearer ${token}` };
    }
    return { id: schoolId, unitId: unit!.id, as };
  }

  /** `worker: false` is a server on which the search has not started yet. */
  async function startApp({ worker = true, online = true } = {}): Promise<FastifyInstance> {
    await app?.close();
    app = await buildApp({
      config,
      db,
      logger: false,
      bookMetadata: createBookMetadataClient({ online, transport: upstream.transport }),
      ...(worker
        ? {
            coverWorker: {
              onlySchoolIds: [own.id, other.id],
              timing: { betweenBooksMs: 1, backoffMs: [1, 1], retryMs: [1, 1] },
            },
          }
        : {}),
    });
    await app.ready();
    return app;
  }

  async function addTitle(
    school: School,
    { title, isbn = null, author = AUTHOR }: { title: string; isbn?: string | null; author?: string | null },
    material: Partial<typeof schoolMaterials.$inferInsert> = {},
  ): Promise<string> {
    const [record] = await db
      .insert(catalogRecords)
      .values({ title, author, isbn, materialType: "book", language: "tr" })
      .returning({ id: catalogRecords.id });
    const [row] = await db
      .insert(schoolMaterials)
      .values({ schoolId: school.id, catalogRecordId: record!.id, ...material })
      .returning({ id: schoolMaterials.id });
    return row!.id;
  }

  const send = (
    method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
    url: string,
    headers: Record<string, string>,
    payload?: object,
  ) => app!.inject({ method, url, headers, ...(payload ? { payload } : {}) });
  const start = (school = own) => send("POST", BACKFILL, school.as.school_admin);
  const act = (action: string, school = own) =>
    send("PATCH", BACKFILL, school.as.school_admin, { action });
  const backfill = async (school = own) =>
    (await send("GET", BACKFILL, school.as.librarian)).json<CoverBackfillResponse>();
  const jobBecomes = (job: object, school = own) =>
    vi.waitFor(async () => expect((await backfill(school)).job).toMatchObject(job), {
      timeout: 5000,
      interval: 20,
    });
  const cover = async (id: string) => {
    const [row] = await db
      .select({
        status: schoolMaterials.coverStatus,
        source: schoolMaterials.coverSource,
        attempts: schoolMaterials.coverAttempts,
        next: schoolMaterials.coverNextAttemptAt,
        dataUrl: schoolMaterials.coverDataUrl,
        version: schoolMaterials.coverVersion,
      })
      .from(schoolMaterials)
      .where(eq(schoolMaterials.id, id));
    return row!;
  };
  const coverBecomes = (id: string, expected: object) =>
    vi.waitFor(async () => expect(await cover(id)).toMatchObject(expected), {
      timeout: 5000,
      interval: 20,
    });
  const askedTitles = () =>
    upstream.requests
      .filter(({ url }) => url.pathname === "/search.json")
      .map(({ url }) => url.searchParams.get("title"));

  /** Open Library knows these books by title, all by the same author. */
  const knowTitles = (...titles: string[]) => {
    upstream.replies.openLibrary = (url) => ({
      json: titles.includes(url.searchParams.get("title") ?? "")
        ? openLibrarySearchBody({
            title: url.searchParams.get("title")!,
            author: AUTHOR,
            coverId: 7,
          })
        : url.pathname === "/search.json"
          ? { docs: [] }
          : {},
    });
  };
  const knowIsbn = (isbn: string) => {
    upstream.replies.openLibrary = (url) => ({
      json: url.search.includes(isbn)
        ? openLibraryBody(isbn, { title: "X", cover: openLibraryCover(9) })
        : {},
    });
  };

  beforeAll(async () => {
    ({ db, pool } = createDbClient());
    own = await createSchool();
    other = await createSchool();
  });

  beforeEach(() => {
    upstream.requests.length = 0;
    knowTitles();
    upstream.replies.cover = () => IMAGE;
  });

  async function deleteTitles() {
    const ids = [own, other].filter(Boolean).map(({ id }) => id);
    for (const table of [auditLogs, coverBackfillJobs, copies]) {
      await db.delete(table).where(inArray(table.schoolId, ids));
    }
    const records = await db
      .delete(schoolMaterials)
      .where(inArray(schoolMaterials.schoolId, ids))
      .returning({ id: schoolMaterials.catalogRecordId });
    if (records.length > 0) {
      await db.delete(catalogRecords).where(
        inArray(
          catalogRecords.id,
          records.map(({ id }) => id),
        ),
      );
    }
    return ids;
  }

  afterEach(async () => {
    await app?.close();
    app = undefined;
    await deleteTitles();
  });

  afterAll(async () => {
    try {
      const ids = await deleteTitles();
      for (const table of [libraryUnits, memberships]) {
        await db.delete(table).where(inArray(table.schoolId, ids));
      }
      await db.delete(users).where(inArray(users.id, userIds));
      await db.delete(schools).where(inArray(schools.id, ids));
    } finally {
      await pool.end();
    }
  });

  describe("titles added with an ISBN", () => {
    const create = (isbn: string | null, title = "Yeni Kitap") =>
      send("POST", "/api/v1/materials", own.as.librarian, {
        title,
        author: AUTHOR,
        materialType: "book",
        ...(isbn ? { isbn } : {}),
      });

    it("get their cover in the background, without holding up the request", async () => {
      await startApp();
      const isbn = newIsbn();
      knowIsbn(isbn);
      let release: () => void = () => undefined;
      const held = new Promise<void>((done) => (release = done));
      upstream.replies.cover = async () => {
        await held;
        return IMAGE;
      };
      const res = await create(isbn);
      expect(res.statusCode).toBe(201);
      const { schoolMaterialId } = res.json<MaterialDetailDto>();
      expect(await cover(schoolMaterialId)).toMatchObject({ status: "pending" });
      release();
      await coverBecomes(schoolMaterialId, {
        status: "fetched",
        source: "open_library",
        attempts: 1,
        next: null,
      });

      const detail = await send("GET", `/api/v1/materials/${schoolMaterialId}`, own.as.librarian);
      const { coverVersion, coverOrigin } = detail.json<MaterialDetailDto>();
      expect(coverOrigin).toEqual({ status: "fetched", source: "open_library", queued: false });
      const image = await send(
        "GET",
        `/api/v1/materials/${schoolMaterialId}/cover?v=${coverVersion}`,
        own.as.student,
      );
      expect(image.rawPayload.equals(PNG)).toBe(true);
      expect(image.headers["cache-control"]).toContain("immutable");

      const seenByStudent = await send(
        "GET",
        `/api/v1/materials/${schoolMaterialId}`,
        own.as.student,
      );
      expect(seenByStudent.json()).not.toHaveProperty("coverOrigin");
    });

    it("are queued by an Excel import as well, and only those with an ISBN", async () => {
      await startApp({ worker: false });
      const isbn = newIsbn();
      const row = { author: AUTHOR, publisher: null, publicationYear: null };
      const res = await send("POST", "/api/v1/meb/import/commit", own.as.school_admin, {
        unitId: own.unitId,
        rows: [
          { rowNumber: 2, title: "ISBN'li", isbn, ...row },
          { rowNumber: 3, title: "ISBN'siz", ...row },
        ],
      });
      expect(res.statusCode).toBeLessThan(300);
      const list = await send("GET", "/api/v1/catalog?limit=10", own.as.librarian);
      const queued: Record<string, boolean> = {};
      for (const item of list.json<PaginatedCatalogResponse>().items) {
        queued[item.title] = (await cover(item.schoolMaterialId)).next !== null;
      }
      expect(queued).toEqual({ "ISBN'li": true, "ISBN'siz": false });
      expect(upstream.requests).toEqual([]);

      // The next start of the server picks up what is queued.
      knowIsbn(isbn);
      await startApp();
      await vi.waitFor(async () => {
        const { items } = (
          await send("GET", "/api/v1/catalog?limit=10", own.as.librarian)
        ).json<PaginatedCatalogResponse>();
        expect(items.filter((item) => item.hasCover).map(({ title }) => title)).toEqual([
          "ISBN'li",
        ]);
      });
      expect(askedTitles()).toEqual([]);
    });

    it("are tried again a few times when nobody answers, and then left alone", async () => {
      upstream.replies.openLibrary = "network";
      const id = await addTitle(
        own,
        { title: "Ulaşılamayan", isbn: newIsbn() },
        { coverNextAttemptAt: new Date() },
      );
      await startApp();
      await coverBecomes(id, { status: "failed", attempts: 3, next: null });
      expect(upstream.requests).toHaveLength(3 * 2);
      expect((await send("GET", "/api/v1/catalog", own.as.student)).statusCode).toBe(200);
    });

    it("are looked for again after their ISBN is corrected", async () => {
      await startApp();
      const id = await addTitle(
        own,
        { title: "Yanlış Numara", isbn: newIsbn() },
        { coverStatus: "not_found", coverAttempts: 1 },
      );
      const isbn = newIsbn();
      knowIsbn(isbn);
      const res = await send("PATCH", `/api/v1/materials/${id}`, own.as.librarian, { isbn });
      expect(res.statusCode).toBe(200);
      await coverBecomes(id, { status: "fetched" });
    });
  });

  describe("Eksik Kapakları İnternetten Tamamla", () => {
    it("goes through all titles without a cover and counts them", async () => {
      await startApp();
      const isbn = newIsbn();
      const found = await addTitle(own, { title: "Bilinen Kitap" });
      const byIsbn = await addTitle(own, { title: "Numaralı Kitap", isbn });
      const typo = await addTitle(own, { title: "Bilnen Kitap" });
      const noAuthor = await addTitle(own, { title: "Yazarsız", author: null });
      const unusable = await addTitle(own, { title: "Bozuk Resim" });
      const deleted = await addTitle(own, { title: "Silinmiş" }, { deletedAt: new Date() });
      const others = await addTitle(other, { title: "Bilinen Kitap" });
      upstream.replies.openLibrary = (url) => ({
        json: url.search.includes(isbn)
          ? openLibraryBody(isbn, { title: "X", cover: openLibraryCover(9) })
          : openLibrarySearchBody(
              { title: "Bilinen Kitap", author: AUTHOR, coverId: 7 },
              { title: "Bozuk Resim", author: AUTHOR, coverId: 666 },
            ),
      });
      upstream.replies.cover = (url) =>
        url.pathname.includes("666") ? { bytes: Buffer.from("<svg onload=x>") } : IMAGE;

      expect(await backfill()).toMatchObject({
        online: true,
        missingCovers: 5,
        eligible: 5,
        job: null,
      });
      const res = await start();
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ job: { total: 5 } });
      await jobBecomes({
        status: "completed",
        total: 5,
        processed: 5,
        matched: 2,
        skipped: 2,
        failed: 1,
      });

      expect(await cover(found)).toMatchObject({ status: "fetched", source: "open_library" });
      expect((await cover(found)).version).not.toBeNull();
      expect(await cover(byIsbn)).toMatchObject({ status: "fetched" });
      expect(await cover(typo)).toMatchObject({ status: "not_found", dataUrl: null });
      expect(await cover(noAuthor)).toMatchObject({ status: "not_found", dataUrl: null });
      expect(await cover(unusable)).toMatchObject({ status: "failed", dataUrl: null });
      for (const id of [deleted, others]) {
        expect(await cover(id)).toMatchObject({ status: "pending", attempts: 0 });
      }
      expect(await backfill(other)).toMatchObject({ missingCovers: 1, job: null });

      // Only book data went out, and nothing about the school.
      for (const { url } of upstream.requests) {
        expect(decodeURIComponent(url.href)).not.toMatch(/Sentetik Okul|KPT-/);
      }
      const audits = await db
        .select({ action: auditLogs.action, actor: auditLogs.actorUserId })
        .from(auditLogs)
        .where(eq(auditLogs.schoolId, own.id))
        .orderBy(asc(auditLogs.createdAt));
      expect(audits).toEqual([
        { action: "COVER_BACKFILL_STARTED", actor: expect.any(String) },
        { action: "COVER_BACKFILL_COMPLETED", actor: null },
      ]);

      // A second run asks only about the one that may turn out differently.
      upstream.requests.length = 0;
      expect((await start()).json()).toMatchObject({ job: { total: 1 } });
      await jobBecomes({ status: "completed", processed: 1 });
      expect(askedTitles()).toEqual(["Bozuk Resim"]);
    });

    it("never touches a cover that staff uploaded or removed", async () => {
      await startApp();
      knowTitles("A", "B", "C");
      const ids = await Promise.all(["A", "B", "C"].map((title) => addTitle(own, { title })));
      const [uploaded, removed, automatic] = ids as [string, string, string];
      const coverUrl = (id: string) => `/api/v1/inventory/materials/${id}/cover`;
      await send("PUT", coverUrl(uploaded), own.as.librarian, { dataUrl: STAFF_COVER });
      await send("PUT", coverUrl(removed), own.as.librarian, { dataUrl: STAFF_COVER });
      await send("DELETE", coverUrl(removed), own.as.librarian);

      expect((await start()).json()).toMatchObject({ job: { total: 1 } });
      await jobBecomes({ status: "completed", matched: 1 });
      expect(await cover(uploaded)).toMatchObject({ status: "manual", dataUrl: STAFF_COVER });
      expect(await cover(removed)).toMatchObject({ status: "manual", dataUrl: null });

      // An automatic cover can be removed for good, or replaced.
      const { version } = await cover(automatic);
      await send("PUT", coverUrl(automatic), own.as.librarian, { dataUrl: STAFF_COVER });
      const replaced = await cover(automatic);
      expect(replaced).toMatchObject({ status: "manual", source: null });
      expect(replaced.version).not.toBe(version);
      await send("DELETE", coverUrl(automatic), own.as.librarian);
      // Not even after the title is corrected.
      await send("PATCH", `/api/v1/materials/${automatic}`, own.as.librarian, { title: "B" });
      expect((await start()).json()).toMatchObject({
        error: { code: "COVER_BACKFILL_NOTHING_TO_DO" },
      });
      expect(await cover(automatic)).toMatchObject({ status: "manual", dataUrl: null });
    });

    it("drops what it found if staff act while it is downloading", async () => {
      await startApp();
      knowTitles("A");
      const id = await addTitle(own, { title: "A" });
      upstream.replies.cover = async () => {
        await send("PUT", `/api/v1/inventory/materials/${id}/cover`, own.as.librarian, {
          dataUrl: STAFF_COVER,
        });
        return IMAGE;
      };
      await start();
      await jobBecomes({ status: "completed", matched: 0, skipped: 1 });
      expect(await cover(id)).toMatchObject({ status: "manual", dataUrl: STAFF_COVER });
    });

    it.each([
      ["offline", "network"],
      ["rate_limited", { status: 429 }],
      ["rate_limited", { status: 503 }],
    ] as const)("pauses as %s after %j and goes on from there", async (pauseReason, reply) => {
      await startApp();
      const titles = Array.from({ length: 6 }, (_, i) => `Kitap ${i}`);
      const ids = await Promise.all(titles.map((title) => addTitle(own, { title })));
      upstream.replies.openLibrary = reply;
      await start();
      await jobBecomes({ status: "paused", pauseReason, total: 6, processed: 0, failed: 0 });
      // Three books, then silence. A broken connection is tried twice.
      expect(upstream.requests).toHaveLength(reply === "network" ? 3 * 2 : 3);
      for (const role of ["student", "librarian"] as const) {
        const list = await send("GET", "/api/v1/catalog", own.as[role]);
        expect(list.statusCode).toBe(200);
      }

      knowTitles(...titles);
      expect((await act("resume")).statusCode).toBe(200);
      await jobBecomes({ status: "completed", processed: 6, matched: 6, failed: 0 });
      for (const id of ids) {
        expect(await cover(id)).toMatchObject({ status: "fetched" });
      }
    });

    it("can be paused, continued after a restart, and cancelled", async () => {
      const titles = Array.from({ length: 4 }, (_, i) => `Kitap ${i}`);
      for (const title of titles) await addTitle(own, { title });
      await startApp({ worker: false });
      await start();
      expect((await start()).json()).toMatchObject({
        error: { code: "COVER_BACKFILL_ALREADY_OPEN" },
      });
      // Another school has its own job.
      await addTitle(other, { title: "Kitap 0" });
      expect((await act("pause", other)).statusCode).toBe(409);
      expect((await start(other)).statusCode).toBe(201);
      expect((await act("cancel", other)).json()).toMatchObject({ job: { status: "cancelled" } });

      expect((await act("pause")).json()).toMatchObject({
        job: { status: "paused", pauseReason: "user" },
      });
      expect((await act("pause")).statusCode).toBe(409);

      await startApp();
      await new Promise((done) => setTimeout(done, 100));
      expect(upstream.requests).toEqual([]);

      knowTitles(...titles);
      await act("resume");
      await jobBecomes({ status: "completed", matched: 4 });
      expect((await act("cancel")).statusCode).toBe(409);
      expect((await backfill(other)).job).toMatchObject({ status: "cancelled", processed: 0 });
    });

    it("is started by administrators only, and shown to librarians", async () => {
      await startApp({ worker: false });
      await addTitle(own, { title: "A" });
      for (const [role, seen] of [
        ["librarian", 200],
        ["teacher", 403],
        ["student_assistant", 403],
        ["student", 403],
      ] as const) {
        expect((await send("GET", BACKFILL, own.as[role])).statusCode, role).toBe(seen);
        expect((await send("POST", BACKFILL, own.as[role])).statusCode, role).toBe(403);
        const patch = await send("PATCH", BACKFILL, own.as[role], { action: "cancel" });
        expect(patch.statusCode, role).toBe(403);
      }
      expect((await act("sil")).statusCode).toBe(400);
    });

    it("does nothing on a server that is to stay offline", async () => {
      await startApp({ online: false });
      const id = await addTitle(
        own,
        { title: "A", isbn: newIsbn() },
        { coverNextAttemptAt: new Date() },
      );
      expect(await backfill()).toMatchObject({ online: false, missingCovers: 1 });
      expect((await start()).json()).toMatchObject({ error: { code: "COVER_BACKFILL_DISABLED" } });
      const detail = await send("GET", `/api/v1/materials/${id}`, own.as.librarian);
      expect(detail.json()).toMatchObject({ coverOrigin: { queued: false } });
      expect(upstream.requests).toEqual([]);
    });
  });
});
