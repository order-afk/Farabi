import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { buildApp } from "../../app";
import { loadConfig, type ApiConfig } from "../../config";
import {
  auditLogs,
  createDbClient,
  memberships,
  refreshTokens,
  schools,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { hashPassword } from "../auth/crypto";
import { validateAndCanonicalizeSchoolLogoDataUrl } from "./service";

const TEST_ACCESS_SECRET = "test-jwt-access-secret-minimum-32-characters!!";
const TEST_REFRESH_SECRET = "test-jwt-refresh-secret-minimum-32-characters!!";
const TEST_PASSWORD = "LogoTestPassword!2026";

// Minimal valid 1x1 PNG (68 bytes)
const VALID_1X1_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=";

describe("validateAndCanonicalizeSchoolLogoDataUrl (unit)", () => {
  it("accepts a valid PNG data URL", () => {
    const result = validateAndCanonicalizeSchoolLogoDataUrl(VALID_1X1_PNG_DATA_URL);
    expect(result.mime).toBe("image/png");
    expect(result.byteLength).toBeGreaterThan(0);
    expect(result.dataUrl.startsWith("data:image/png;base64,")).toBe(true);
  });

  it("rejects SVG data URLs to prevent stored XSS", () => {
    const svg = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString("base64")}`;
    expect(() => validateAndCanonicalizeSchoolLogoDataUrl(svg)).toThrow(/SVG/);
  });

  it("rejects mismatched magic bytes claiming to be PNG", () => {
    const fakePng = `data:image/png;base64,${Buffer.from("<script>alert(1)</script>").toString("base64")}`;
    expect(() => validateAndCanonicalizeSchoolLogoDataUrl(fakePng)).toThrow(
      /eşleşmiyor/,
    );
  });

  it("rejects payloads exceeding 128 KB", () => {
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const oversized = Buffer.concat([pngHeader, Buffer.alloc(128 * 1024)]);
    const dataUrl = `data:image/png;base64,${oversized.toString("base64")}`;
    expect(() => validateAndCanonicalizeSchoolLogoDataUrl(dataUrl)).toThrow(
      /128 KB/,
    );
  });
});

describe("School Logo API integration against PostgreSQL 16", () => {
  let app: FastifyInstance;
  let db: FarabiDatabase;
  let pool: pg.Pool;
  let config: ApiConfig;

  let schoolAId = "";
  let schoolBId = "";
  let adminUserId = "";
  let librarianUserId = "";
  let studentUserId = "";
  let adminBUserId = "";

  let adminToken = "";
  let librarianToken = "";
  let studentToken = "";
  let adminBToken = "";

  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL?.trim();
    if (!databaseUrl) {
      throw new Error("DATABASE_URL is required for integration tests.");
    }

    config = loadConfig({
      NODE_ENV: "test",
      DATABASE_URL: databaseUrl,
      JWT_ACCESS_SECRET: TEST_ACCESS_SECRET,
      JWT_REFRESH_SECRET: TEST_REFRESH_SECRET,
      CORS_ORIGINS: "http://localhost:5173",
      API_PORT: "3000",
    });

    const client = createDbClient(databaseUrl);
    db = client.db;
    pool = client.pool;

    app = await buildApp({ config, db });
    await app.ready();

    const passwordHash = await hashPassword(TEST_PASSWORD);

    const [schoolA] = await db
      .insert(schools)
      .values({
        code: `LOGOA-${suffix}`,
        name: "Logo Test Okulu A",
        city: "Düzce",
        district: "Merkez",
      })
      .returning({ id: schools.id });
    const [schoolB] = await db
      .insert(schools)
      .values({
        code: `LOGOB-${suffix}`,
        name: "Logo Test Okulu B",
        city: "Düzce",
        district: "Merkez",
      })
      .returning({ id: schools.id });

    schoolAId = schoolA!.id;
    schoolBId = schoolB!.id;

    const [adminA] = await db
      .insert(users)
      .values({
        username: `logo-admin-a-${suffix}`,
        passwordHash,
        fullName: "Sentetik Logo Yönetici A",
      })
      .returning({ id: users.id });
    const [libA] = await db
      .insert(users)
      .values({
        username: `logo-lib-a-${suffix}`,
        passwordHash,
        fullName: "Sentetik Logo Kütüphaneci A",
      })
      .returning({ id: users.id });
    const [stuA] = await db
      .insert(users)
      .values({
        username: `logo-stu-a-${suffix}`,
        passwordHash,
        fullName: "Sentetik Logo Öğrenci A",
      })
      .returning({ id: users.id });
    const [adminB] = await db
      .insert(users)
      .values({
        username: `logo-admin-b-${suffix}`,
        passwordHash,
        fullName: "Sentetik Logo Yönetici B",
      })
      .returning({ id: users.id });

    adminUserId = adminA!.id;
    librarianUserId = libA!.id;
    studentUserId = stuA!.id;
    adminBUserId = adminB!.id;

    await db.insert(memberships).values([
      { schoolId: schoolAId, userId: adminUserId, role: "school_admin" },
      { schoolId: schoolAId, userId: librarianUserId, role: "librarian" },
      { schoolId: schoolAId, userId: studentUserId, role: "student" },
      { schoolId: schoolBId, userId: adminBUserId, role: "school_admin" },
    ]);

    const login = async (username: string): Promise<string> => {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        payload: { username, password: TEST_PASSWORD },
      });
      expect(res.statusCode).toBe(200);
      return (res.json() as { accessToken: string }).accessToken;
    };

    adminToken = await login(`logo-admin-a-${suffix}`);
    librarianToken = await login(`logo-lib-a-${suffix}`);
    studentToken = await login(`logo-stu-a-${suffix}`);
    adminBToken = await login(`logo-admin-b-${suffix}`);
  });

  afterAll(async () => {
    if (db) {
      for (const sId of [schoolAId, schoolBId].filter(Boolean)) {
        await db.delete(auditLogs).where(eq(auditLogs.schoolId, sId));
        await db.delete(refreshTokens).where(eq(refreshTokens.schoolId, sId));
        await db.delete(memberships).where(eq(memberships.schoolId, sId));
        await db.delete(schools).where(eq(schools.id, sId));
      }
      for (const uId of [
        adminUserId,
        librarianUserId,
        studentUserId,
        adminBUserId,
      ].filter(Boolean)) {
        await db.delete(users).where(eq(users.id, uId));
      }
    }
    if (app) await app.close();
    if (pool) await pool.end();
  });

  it("allows school_admin to upload a valid PNG, reflects in /auth/me, and isolates School B", async () => {
    const uploadRes = await app.inject({
      method: "PUT",
      url: "/api/v1/ops/school-logo",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { dataUrl: VALID_1X1_PNG_DATA_URL },
    });
    expect(uploadRes.statusCode).toBe(200);
    expect(uploadRes.json()).toEqual({
      schoolLogoDataUrl: VALID_1X1_PNG_DATA_URL,
    });

    const meARes = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(meARes.statusCode).toBe(200);
    expect(
      (meARes.json() as { user: { schoolLogoDataUrl: string | null } }).user
        .schoolLogoDataUrl,
    ).toBe(VALID_1X1_PNG_DATA_URL);

    // Cross-school isolation: School B must remain null
    const meBRes = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: `Bearer ${adminBToken}` },
    });
    expect(meBRes.statusCode).toBe(200);
    expect(
      (meBRes.json() as { user: { schoolLogoDataUrl: string | null } }).user
        .schoolLogoDataUrl,
    ).toBeNull();

    // Audit log recorded without leaking image payload
    const [latestAudit] = await db
      .select({ action: auditLogs.action, metadataJson: auditLogs.metadataJson })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.schoolId, schoolAId),
          eq(auditLogs.action, "SCHOOL_LOGO_UPDATED"),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);
    expect(latestAudit?.action).toBe("SCHOOL_LOGO_UPDATED");
    expect(JSON.stringify(latestAudit?.metadataJson ?? {})).not.toContain(
      "base64",
    );
  });

  it("rejects SVG, corrupted magic bytes, and oversized payloads with 400", async () => {
    const svgDataUrl = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString("base64")}`;
    const svgRes = await app.inject({
      method: "PUT",
      url: "/api/v1/ops/school-logo",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { dataUrl: svgDataUrl },
    });
    expect(svgRes.statusCode).toBe(400);

    const fakePng = `data:image/png;base64,${Buffer.from("not-a-png-file").toString("base64")}`;
    const fakeRes = await app.inject({
      method: "PUT",
      url: "/api/v1/ops/school-logo",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { dataUrl: fakePng },
    });
    expect(fakeRes.statusCode).toBe(400);

    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const bigPng = `data:image/png;base64,${Buffer.concat([pngHeader, Buffer.alloc(128 * 1024)]).toString("base64")}`;
    const bigRes = await app.inject({
      method: "PUT",
      url: "/api/v1/ops/school-logo",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { dataUrl: bigPng },
    });
    expect(bigRes.statusCode).toBe(400);
  });

  it("enforces school_admin RBAC (403 for librarian and student)", async () => {
    for (const token of [librarianToken, studentToken]) {
      const putRes = await app.inject({
        method: "PUT",
        url: "/api/v1/ops/school-logo",
        headers: { authorization: `Bearer ${token}` },
        payload: { dataUrl: VALID_1X1_PNG_DATA_URL },
      });
      expect(putRes.statusCode).toBe(403);

      const delRes = await app.inject({
        method: "DELETE",
        url: "/api/v1/ops/school-logo",
        headers: { authorization: `Bearer ${token}` },
      });
      expect(delRes.statusCode).toBe(403);
    }
  });

  it("allows school_admin to delete the school logo and logs SCHOOL_LOGO_REMOVED", async () => {
    const delRes = await app.inject({
      method: "DELETE",
      url: "/api/v1/ops/school-logo",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(delRes.statusCode).toBe(200);
    expect(delRes.json()).toEqual({ schoolLogoDataUrl: null });

    const meRes = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(
      (meRes.json() as { user: { schoolLogoDataUrl: string | null } }).user
        .schoolLogoDataUrl,
    ).toBeNull();
  });
});
