import { randomBytes, randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  KioskSearchResponse,
  MaterialCoverResponse,
  MaterialSummaryDto,
  PaginatedCatalogResponse,
  UserRole,
} from "@farabi/shared";
import { buildApp } from "../../app";
import { loadConfig } from "../../config";
import {
  auditLogs,
  catalogRecords,
  copies,
  createDbClient,
  eq,
  libraryUnits,
  memberships,
  readingEntries,
  schoolMaterials,
  schools,
  shelfLocations,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { signAccessToken } from "../auth/crypto";

const ACCESS_SECRET = "test-jwt-access-secret-minimum-32-characters!!";
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const COVER_BYTES = 100 * 1024;
const TITLE_COUNT = 25;
const LIST_BUDGET_BYTES = 30 * 1024;

/** Random content, so that no two covers are alike. */
function syntheticJpeg(): Buffer {
  return Buffer.concat([JPEG_MAGIC, randomBytes(COVER_BYTES - 3)]);
}
const asDataUrl = (image: Buffer) =>
  `data:image/jpeg;base64,${image.toString("base64")}`;

interface School {
  id: string;
  code: string;
  adminToken: string;
  studentToken: string;
  studentId: string;
  assistantToken: string;
  materialIds: string[];
  covers: Buffer[];
}

describe("Cover images are served apart from the lists (PostgreSQL 16)", () => {
  let app: FastifyInstance;
  let db: FarabiDatabase;
  let pool: pg.Pool;
  let own: School;
  let other: School;
  const catalogIds: string[] = [];
  const userIds: string[] = [];

  async function createSchool(titleCount: number): Promise<School> {
    const suffix = randomUUID().slice(0, 8);
    const [school] = await db
      .insert(schools)
      .values({
        code: `KPK-${suffix}`.toUpperCase(),
        name: "Sentetik Kapak Okulu",
        city: "Düzce",
        district: "Merkez",
        kioskEnabled: true,
      })
      .returning();
    const schoolId = school!.id;

    const tokenFor = async (role: UserRole) => {
      const [user] = await db
        .insert(users)
        .values({
          username: `kapak.${role}.${suffix}`,
          passwordHash: "sentetik-kullanilmayan-ozet",
          fullName: "Sentetik Kullanıcı",
        })
        .returning({ id: users.id });
      userIds.push(user!.id);
      await db.insert(memberships).values({ schoolId, userId: user!.id, role });
      const token = await signAccessToken(
        { userId: user!.id, schoolId, role },
        ACCESS_SECRET,
      );
      return { token, userId: user!.id };
    };
    const student = await tokenFor("student");

    const [unit] = await db
      .insert(libraryUnits)
      .values({ schoolId, name: "Ana Kütüphane", unitType: "main" })
      .returning({ id: libraryUnits.id });
    const [shelf] = await db
      .insert(shelfLocations)
      .values({
        schoolId,
        libraryUnitId: unit!.id,
        code: "B2",
        label: "Türk Edebiyatı — Roman ve Hikâye",
      })
      .returning({ id: shelfLocations.id });

    const covers = Array.from({ length: titleCount }, syntheticJpeg);
    const records = await db
      .insert(catalogRecords)
      .values(
        covers.map((_, i) => ({
          title: `Sentetik Uzunca Bir Kitap Başlığı ${i} ${suffix}`,
          author: `Sentetik Yazar Soyadı ${i}`,
          publisher: "Sentetik Yayınları",
          publicationYear: 2020,
          deweyCode: "813.42",
          materialType: "book" as const,
          language: "tr",
        })),
      )
      .returning({ id: catalogRecords.id });
    catalogIds.push(...records.map((r) => r.id));
    const materials = await db
      .insert(schoolMaterials)
      .values(
        records.map((record, i) => ({
          schoolId,
          catalogRecordId: record.id,
          coverDataUrl: asDataUrl(covers[i]!),
          // Uploaded by staff, or fetched by the server.
          ...(i % 2
            ? { coverStatus: "manual" as const }
            : {
                coverStatus: "fetched" as const,
                coverSource: "open_library" as const,
                coverAttempts: 1,
                coverLastAttemptedAt: new Date(),
              }),
        })),
      )
      .returning({ id: schoolMaterials.id });
    await db.insert(copies).values(
      materials.map((material, i) => ({
        schoolId,
        schoolMaterialId: material.id,
        unitId: unit!.id,
        shelfLocationId: shelf!.id,
        assetNumber: `KPK-${suffix.toUpperCase()}-${i}`,
      })),
    );

    return {
      id: schoolId,
      code: school!.code,
      adminToken: (await tokenFor("school_admin")).token,
      studentToken: student.token,
      studentId: student.userId,
      assistantToken: (await tokenFor("student_assistant")).token,
      materialIds: materials.map((m) => m.id),
      covers,
    };
  }

  const get = (url: string, token?: string, headers: Record<string, string> = {}) =>
    app.inject({
      method: "GET",
      url,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
    });
  const coverUrl = (materialId: string, version?: string | null) =>
    `/api/v1/materials/${materialId}/cover${version ? `?v=${version}` : ""}`;
  const kioskCoverUrl = (
    school: School,
    materialId: string,
    version?: string | null,
  ) =>
    `/api/v1/kiosk/${school.code}/materials/${materialId}/cover${version ? `?v=${version}` : ""}`;
  const material = async (id: string, token: string) =>
    (await get(`/api/v1/materials/${id}`, token)).json<MaterialSummaryDto>();
  const putCover = (school: School, id: string, image: Buffer) =>
    app.inject({
      method: "PUT",
      url: `/api/v1/inventory/materials/${id}/cover`,
      headers: { authorization: `Bearer ${school.adminToken}` },
      payload: { dataUrl: asDataUrl(image) },
    });

  beforeAll(async () => {
    ({ db, pool } = createDbClient());
    app = await buildApp({
      config: loadConfig({
        NODE_ENV: "test",
        DATABASE_URL: process.env.DATABASE_URL,
        JWT_ACCESS_SECRET: ACCESS_SECRET,
        JWT_REFRESH_SECRET: "test-jwt-refresh-secret-minimum-32-characters!!",
        CORS_ORIGINS: "http://localhost:5173",
        API_PORT: "3000",
      }),
      db,
      logger: false,
    });
    own = await createSchool(TITLE_COUNT);
    other = await createSchool(1);
  });

  afterAll(async () => {
    try {
      const ids = [own?.id, other?.id].filter(Boolean);
      for (const table of [
        readingEntries,
        auditLogs,
        copies,
        schoolMaterials,
        shelfLocations,
        libraryUnits,
        memberships,
      ]) {
        await db.delete(table).where(inArray(table.schoolId, ids));
      }
      await db.delete(catalogRecords).where(inArray(catalogRecords.id, catalogIds));
      await db.delete(users).where(inArray(users.id, userIds));
      await db.delete(schools).where(inArray(schools.id, ids));
    } finally {
      await app?.close();
      await pool.end();
    }
  });

  it("lists 25 titles with covers in under 30 KB", async () => {
    const res = await get("/api/v1/catalog?limit=25", own.studentToken);
    const { items } = res.json<PaginatedCatalogResponse>();
    expect(items).toHaveLength(25);
    expect(items.every((item) => item.hasCover)).toBe(true);
    expect(new Set(items.map((item) => item.coverVersion)).size).toBe(25);
    expect(res.body).not.toContain("data:image");
    // How the cover was found is for the page of the title only, and no address of a source leaves.
    expect(res.body).not.toMatch(/coverOrigin|open_library|https?:/);
    expect(res.rawPayload.length).toBeLessThan(LIST_BUDGET_BYTES);
  });

  it("lists 24 kiosk results with covers in under 30 KB", async () => {
    const res = await get(`/api/v1/kiosk/${own.code}/search?limit=24`);
    const { items } = res.json<KioskSearchResponse>();
    expect(items).toHaveLength(24);
    expect(items.every((item) => item.hasCover)).toBe(true);
    expect(res.body).not.toContain("data:image");
    expect(res.rawPayload.length).toBeLessThan(LIST_BUDGET_BYTES);
  });

  it("keeps images out of discovery, reading lists and title details", async () => {
    const materialId = own.materialIds[0]!;
    await db.insert(readingEntries).values({
      schoolId: own.id,
      userId: own.studentId,
      schoolMaterialId: materialId,
      shelf: "want_to_read",
    });
    for (const url of [
      "/api/v1/reading/discover",
      "/api/v1/reading/entries",
      `/api/v1/materials/${materialId}`,
    ]) {
      const res = await get(url, own.studentToken);
      expect(res.statusCode, url).toBe(200);
      expect(res.body, url).toContain('"hasCover":true');
      expect(res.body, url).not.toContain("data:image");
    }
  });

  it("serves the image itself, cacheable for good under its version", async () => {
    const id = own.materialIds[1]!;
    const { coverVersion } = await material(id, own.studentToken);
    for (const res of [
      await get(coverUrl(id, coverVersion), own.studentToken),
      await get(kioskCoverUrl(own, id, coverVersion)),
    ]) {
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toBe("image/jpeg");
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers.etag).toBe(`"${coverVersion}"`);
      expect(res.headers["cache-control"]).toBe(
        "private, max-age=31536000, immutable",
      );
      expect(res.rawPayload.equals(own.covers[1]!)).toBe(true);
    }
  });

  it("answers 304 without a body while the cover is unchanged", async () => {
    const id = own.materialIds[2]!;
    const { coverVersion } = await material(id, own.studentToken);
    for (const etag of [`"${coverVersion}"`, `"eski", W/"${coverVersion}"`]) {
      const headers = { "if-none-match": etag };
      for (const res of [
        await get(coverUrl(id), own.studentToken, headers),
        await get(kioskCoverUrl(own, id), undefined, headers),
      ]) {
        expect(res.statusCode).toBe(304);
        expect(res.rawPayload).toHaveLength(0);
        expect(res.headers.etag).toBe(`"${coverVersion}"`);
        // Without a version in the URL the browser has to ask again every time.
        expect(res.headers["cache-control"]).toBe("private, no-cache");
      }
    }
  });

  it("gives a replaced cover a new version and never caches it under the old one", async () => {
    const id = own.materialIds[3]!;
    const before = await material(id, own.studentToken);
    const replacement = syntheticJpeg();
    const put = await putCover(own, id, replacement);
    expect(put.statusCode).toBe(200);
    const after = put.json<MaterialCoverResponse>();
    expect(after.hasCover).toBe(true);
    expect(after.coverVersion).not.toBe(before.coverVersion);
    expect(await material(id, own.studentToken)).toMatchObject(after);

    // A page that was open during the change still asks for the old version.
    for (const res of [
      await get(coverUrl(id, before.coverVersion), own.studentToken, {
        "if-none-match": `"${before.coverVersion}"`,
      }),
      await get(kioskCoverUrl(own, id, before.coverVersion)),
    ]) {
      expect(res.statusCode).toBe(200);
      expect(res.rawPayload.equals(replacement)).toBe(true);
      expect(res.headers["cache-control"]).toBe("private, no-cache");
    }
  });

  it("reports no cover once it is removed", async () => {
    const id = own.materialIds[4]!;
    const { coverVersion } = await material(id, own.studentToken);
    const removed = await app.inject({
      method: "DELETE",
      url: `/api/v1/inventory/materials/${id}/cover`,
      headers: { authorization: `Bearer ${own.adminToken}` },
    });
    expect(removed.json()).toEqual({ hasCover: false, coverVersion: null });
    expect(await material(id, own.studentToken)).toMatchObject({
      hasCover: false,
      coverVersion: null,
    });
    const headers = { "if-none-match": `"${coverVersion}"` };
    for (const res of [
      await get(coverUrl(id, coverVersion), own.studentToken, headers),
      await get(kioskCoverUrl(own, id, coverVersion), undefined, headers),
    ]) {
      expect(res.statusCode).toBe(404);
      expect(res.json()).toMatchObject({ error: { code: "COVER_NOT_FOUND" } });
      expect(res.headers["cache-control"]).toBeUndefined();
    }
  });

  it("keeps covers inside the school and closed to anonymous users and duty students", async () => {
    const id = own.materialIds[5]!;
    const { coverVersion } = await material(id, own.studentToken);
    const url = coverUrl(id, coverVersion);
    const headers = { "if-none-match": `"${coverVersion}"` };

    expect((await get(url, undefined, headers)).statusCode).toBe(401);
    expect((await get(url, own.assistantToken, headers)).statusCode).toBe(403);
    for (const res of [
      await get(url, other.studentToken, headers),
      await get(url, other.adminToken),
      await get(kioskCoverUrl(other, id, coverVersion), undefined, headers),
    ]) {
      expect(res.statusCode).toBe(404);
      expect(res.json()).toMatchObject({ error: { code: "COVER_NOT_FOUND" } });
    }
  });

  it("closes kiosk covers with the kiosk and for titles taken out of the library", async () => {
    const id = own.materialIds[6]!;
    await db
      .update(schoolMaterials)
      .set({ deletedAt: new Date() })
      .where(eq(schoolMaterials.id, id));
    expect((await get(kioskCoverUrl(own, id))).statusCode).toBe(404);
    // Reading lists keep showing titles that have since been taken out.
    expect((await get(coverUrl(id), own.studentToken)).statusCode).toBe(200);

    await db
      .update(schools)
      .set({ kioskEnabled: false })
      .where(eq(schools.id, own.id));
    try {
      const res = await get(kioskCoverUrl(own, own.materialIds[7]!));
      expect(res.statusCode).toBe(404);
      expect(res.json()).toMatchObject({ error: { code: "KIOSK_DISABLED" } });
    } finally {
      await db
        .update(schools)
        .set({ kioskEnabled: true })
        .where(eq(schools.id, own.id));
    }
  });
});
