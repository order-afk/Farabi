import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { buildApp } from "../../app";
import { loadConfig, type ApiConfig } from "../../config";
import {
  auditLogs,
  catalogRecords,
  copies,
  createDbClient,
  libraryUnits,
  memberships,
  readingEntries,
  readingGoals,
  readingJournals,
  readingSocialProfiles,
  refreshTokens,
  schoolMaterials,
  schools,
  studentFollows,
  students,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { hashPassword } from "../auth/crypto";

const TEST_ACCESS_SECRET = "test-jwt-access-secret-minimum-32-characters!!";
const TEST_REFRESH_SECRET = "test-jwt-refresh-secret-minimum-32-characters!!";
const SEED_PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "FarabiDev2026!";

describe("Offline Discover, ISBN Lookup & Opt-In Peer Social Integration (PostgreSQL 16)", () => {
  let app: FastifyInstance;
  let db: FarabiDatabase;
  let pool: pg.Pool;
  let config: ApiConfig;

  let schoolAdminTokenA: string;
  let librarianTokenA: string;
  let studentAToken: string;
  let studentBToken: string;
  let otherSchoolStudentToken: string;

  let schoolAId: string;
  let schoolBId: string;
  let studentAUserId: string;
  let studentBUserId: string;
  let otherSchoolStudentUserId: string;
  let unitAId: string;

  let matReadId: string;
  let matSameAuthorId: string;
  let matSameDewey3Id: string;
  let createdCatalogIds: string[] = [];
  let createdMaterialIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdStudentIds: string[] = [];

  const suffix = String(Date.now()).slice(-6);
  const testIsbn = `9789759${suffix}`.slice(0, 13);
  const privateNoteSecret = `GIZLI-NOT-SIZMAMALI-${suffix}`;

  async function loginAs(
    username: string,
    password = SEED_PASSWORD,
  ): Promise<string> {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username, password },
    });
    expect(res.statusCode).toBe(200);
    return res.json<{ accessToken: string }>().accessToken;
  }

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL?.trim();
    if (!databaseUrl) {
      throw new Error(
        "DATABASE_URL is required to run PostgreSQL 16 API integration tests.",
      );
    }

    config = loadConfig({
      NODE_ENV: "test",
      DATABASE_URL: databaseUrl,
      JWT_ACCESS_SECRET: TEST_ACCESS_SECRET,
      JWT_REFRESH_SECRET: TEST_REFRESH_SECRET,
      CORS_ORIGINS: "http://localhost:5173,http://127.0.0.1:5173",
      API_PORT: "3000",
      AUTH_RATE_LIMIT_MAX: "200",
      AUTH_RATE_LIMIT_WINDOW_MS: "60000",
    });

    const client = createDbClient(config.databaseUrl);
    db = client.db;
    pool = client.pool;

    app = await buildApp({ config, db, pool, logger: false });
    await app.ready();

    const passwordHash = await hashPassword(SEED_PASSWORD);

    // Create isolated School A + library unit + users so concurrent tests can never race
    const [schoolA] = await db
      .insert(schools)
      .values({
        code: `SOC-A-${suffix}`,
        name: `Sentetik Okul A ${suffix}`,
        city: "Düzce",
        district: "Merkez",
        socialFeedEnabled: true,
      })
      .returning({ id: schools.id });
    schoolAId = schoolA!.id;

    const [unitA] = await db
      .insert(libraryUnits)
      .values({
        schoolId: schoolAId,
        name: `Ana Kütüphane ${suffix}`,
        unitType: "main",
        isActive: true,
      })
      .returning({ id: libraryUnits.id });
    unitAId = unitA!.id;

    async function createIsolatedUser(
      schoolId: string,
      role: "school_admin" | "librarian" | "student",
      username: string,
      fullName: string,
    ): Promise<string> {
      const [u] = await db
        .insert(users)
        .values({
          username,
          passwordHash,
          fullName,
          isActive: true,
        })
        .returning({ id: users.id });
      const userId = u!.id;
      createdUserIds.push(userId);
      await db.insert(memberships).values({
        schoolId,
        userId,
        role,
        isActive: true,
      });
      return userId;
    }

    const adminUsername = `social.admin.${suffix}`;
    await createIsolatedUser(
      schoolAId,
      "school_admin",
      adminUsername,
      `Sentetik Yönetici ${suffix}`,
    );
    schoolAdminTokenA = await loginAs(adminUsername);

    const librarianUsername = `social.lib.${suffix}`;
    await createIsolatedUser(
      schoolAId,
      "librarian",
      librarianUsername,
      `Sentetik Kütüphaneci ${suffix}`,
    );
    librarianTokenA = await loginAs(librarianUsername);

    const studentAUsername = `social.peer.a.${suffix}`;
    studentAUserId = await createIsolatedUser(
      schoolAId,
      "student",
      studentAUsername,
      `Sentetik Arkadaş A ${suffix}`,
    );
    const [stuA] = await db
      .insert(students)
      .values({
        schoolId: schoolAId,
        userId: studentAUserId,
        schoolNumber: `970${suffix}`.slice(0, 8),
        firstName: "Sentetik",
        lastName: `Öğrenci A ${suffix}`,
        grade: "10",
        section: "B",
        isActive: true,
      })
      .returning({ id: students.id });
    createdStudentIds.push(stuA!.id);
    studentAToken = await loginAs(studentAUsername);

    const studentBUsername = `social.peer.b.${suffix}`;
    studentBUserId = await createIsolatedUser(
      schoolAId,
      "student",
      studentBUsername,
      `Sentetik Arkadaş B ${suffix}`,
    );
    const [stuB] = await db
      .insert(students)
      .values({
        schoolId: schoolAId,
        userId: studentBUserId,
        schoolNumber: `980${suffix}`.slice(0, 8),
        firstName: "Sentetik",
        lastName: `Arkadaş ${suffix}`,
        grade: "10",
        section: "B",
        isActive: true,
      })
      .returning({ id: students.id });
    createdStudentIds.push(stuB!.id);
    studentBToken = await loginAs(studentBUsername);

    // Create School B + Student C for cross-school isolation test
    const [schoolB] = await db
      .insert(schools)
      .values({
        code: `SOC-B-${suffix}`,
        name: `Sentetik Okul B ${suffix}`,
        city: "Düzce",
        district: "Merkez",
      })
      .returning({ id: schools.id });
    schoolBId = schoolB!.id;

    const [userC] = await db
      .insert(users)
      .values({
        username: `social.other.${suffix}`,
        passwordHash,
        fullName: `Dış Okul Öğrencisi ${suffix}`,
        isActive: true,
      })
      .returning({ id: users.id });
    otherSchoolStudentUserId = userC!.id;
    createdUserIds.push(otherSchoolStudentUserId);

    await db.insert(memberships).values({
      schoolId: schoolBId,
      userId: otherSchoolStudentUserId,
      role: "student",
      isActive: true,
    });

    const [stuC] = await db
      .insert(students)
      .values({
        schoolId: schoolBId,
        userId: otherSchoolStudentUserId,
        schoolNumber: `770${suffix}`.slice(0, 8),
        firstName: "Dış",
        lastName: `Öğrenci ${suffix}`,
        grade: "10",
        section: "B",
        isActive: true,
      })
      .returning({ id: students.id });
    createdStudentIds.push(stuC!.id);
    otherSchoolStudentToken = await loginAs(`social.other.${suffix}`);

    // Ensure School B student opts in
    await app.inject({
      method: "PATCH",
      url: "/api/v1/reading/social/opt-in",
      headers: { authorization: `Bearer ${otherSchoolStudentToken}` },
      payload: { socialOptIn: true },
    });

    // Seed 3 books for offline discovery + ISBN lookup in School A
    const authorKey = `Sentetik Öneri Yazarı ${suffix}`;
    const [cat1] = await db
      .insert(catalogRecords)
      .values({
        title: `Keşif Ana Kitap ${suffix}`,
        author: authorKey,
        isbn: testIsbn,
        deweyCode: "811",
        materialType: "book",
        language: "tr",
        pageCount: 220,
      })
      .returning({ id: catalogRecords.id });
    const [cat2] = await db
      .insert(catalogRecords)
      .values({
        title: `Aynı Yazar Önerisi ${suffix}`,
        author: authorKey,
        deweyCode: "813",
        materialType: "book",
        language: "tr",
        pageCount: 180,
      })
      .returning({ id: catalogRecords.id });
    const [cat3] = await db
      .insert(catalogRecords)
      .values({
        title: `Aynı Dewey Önerisi ${suffix}`,
        author: `Başka Yazar ${suffix}`,
        deweyCode: "811",
        materialType: "book",
        language: "tr",
        pageCount: 160,
      })
      .returning({ id: catalogRecords.id });

    createdCatalogIds = [cat1!.id, cat2!.id, cat3!.id];

    const [sm1] = await db
      .insert(schoolMaterials)
      .values({ schoolId: schoolAId, catalogRecordId: cat1!.id })
      .returning({ id: schoolMaterials.id });
    const [sm2] = await db
      .insert(schoolMaterials)
      .values({ schoolId: schoolAId, catalogRecordId: cat2!.id })
      .returning({ id: schoolMaterials.id });
    const [sm3] = await db
      .insert(schoolMaterials)
      .values({ schoolId: schoolAId, catalogRecordId: cat3!.id })
      .returning({ id: schoolMaterials.id });

    matReadId = sm1!.id;
    matSameAuthorId = sm2!.id;
    matSameDewey3Id = sm3!.id;
    createdMaterialIds = [matReadId, matSameAuthorId, matSameDewey3Id];

    await db.insert(copies).values([
      {
        schoolId: schoolAId,
        schoolMaterialId: matReadId,
        unitId: unitAId,
        assetNumber: `SOC-A-${suffix}`,
        loanStatus: "available",
      },
      {
        schoolId: schoolAId,
        schoolMaterialId: matSameAuthorId,
        unitId: unitAId,
        assetNumber: `SOC-B-${suffix}`,
        loanStatus: "available",
      },
      {
        schoolId: schoolAId,
        schoolMaterialId: matSameDewey3Id,
        unitId: unitAId,
        assetNumber: `SOC-C-${suffix}`,
        loanStatus: "available",
      },
    ]);
  });

  afterAll(async () => {
    try {
      const testSchoolIds = [schoolAId, schoolBId].filter(Boolean);
      if (testSchoolIds.length > 0) {
        await db
          .delete(auditLogs)
          .where(inArray(auditLogs.schoolId, testSchoolIds));
        await db
          .delete(studentFollows)
          .where(inArray(studentFollows.schoolId, testSchoolIds));
        await db
          .delete(readingSocialProfiles)
          .where(inArray(readingSocialProfiles.schoolId, testSchoolIds));
        await db
          .delete(readingJournals)
          .where(inArray(readingJournals.schoolId, testSchoolIds));
        await db
          .delete(readingEntries)
          .where(inArray(readingEntries.schoolId, testSchoolIds));
        await db
          .delete(readingGoals)
          .where(inArray(readingGoals.schoolId, testSchoolIds));
      }

      for (const mId of createdMaterialIds) {
        await db.delete(copies).where(eq(copies.schoolMaterialId, mId));
        await db.delete(schoolMaterials).where(eq(schoolMaterials.id, mId));
      }
      for (const cId of createdCatalogIds) {
        await db.delete(catalogRecords).where(eq(catalogRecords.id, cId));
      }
      for (const sId of createdStudentIds) {
        await db.delete(students).where(eq(students.id, sId));
      }
      if (testSchoolIds.length > 0) {
        await db
          .delete(refreshTokens)
          .where(inArray(refreshTokens.schoolId, testSchoolIds));
        await db
          .delete(memberships)
          .where(inArray(memberships.schoolId, testSchoolIds));
        await db
          .delete(libraryUnits)
          .where(inArray(libraryUnits.schoolId, testSchoolIds));
        await db.delete(schools).where(inArray(schools.id, testSchoolIds));
      }
      if (createdUserIds.length > 0) {
        await db.delete(users).where(inArray(users.id, createdUserIds));
      }
    } finally {
      await app?.close();
      await pool?.end();
    }
  });

  it("ranks offline personalized recommendations by author and Dewey code", async () => {
    // Student A marks matReadId as read with rating 5
    const addRes = await app.inject({
      method: "POST",
      url: "/api/v1/reading/entries",
      headers: { authorization: `Bearer ${studentAToken}` },
      payload: {
        schoolMaterialId: matReadId,
        shelf: "read",
        rating: 5,
      },
    });
    expect(addRes.statusCode).toBe(201);

    const discoverRes = await app.inject({
      method: "GET",
      url: "/api/v1/reading/discover",
      headers: { authorization: `Bearer ${studentAToken}` },
    });
    expect(discoverRes.statusCode).toBe(200);
    const data = discoverRes.json<{
      personalized: Array<{ materialId: string; reasonLabel: string }>;
      popularInSchool: Array<{ materialId: string }>;
      recentlyAdded: Array<{ materialId: string }>;
    }>();

    // Already-read book must not appear in personalized
    expect(data.personalized.some((i) => i.materialId === matReadId)).toBe(false);

    const authorRec = data.personalized.find(
      (i) => i.materialId === matSameAuthorId,
    );
    const deweyRec = data.personalized.find(
      (i) => i.materialId === matSameDewey3Id,
    );
    expect(authorRec?.reasonLabel).toBe("Aynı yazardan");
    expect(deweyRec?.reasonLabel).toContain("Dewey 811");
    expect(data.recentlyAdded.length).toBeGreaterThan(0);
  });

  it("looks up student ISBN against own school catalog and handles misses cleanly", async () => {
    const dashedIsbn = `${testIsbn.slice(0, 3)}-${testIsbn.slice(3, 6)}-${testIsbn.slice(6)}`;
    const hitRes = await app.inject({
      method: "GET",
      url: `/api/v1/reading/isbn-lookup?code=${encodeURIComponent(dashedIsbn)}`,
      headers: { authorization: `Bearer ${studentAToken}` },
    });
    expect(hitRes.statusCode).toBe(200);
    const hit = hitRes.json<{
      normalizedIsbn: string;
      matchedMaterial: { id: string; availableCopies: number } | null;
    }>();
    expect(hit.normalizedIsbn).toBe(testIsbn);
    expect(hit.matchedMaterial?.id).toBe(matReadId);
    expect(hit.matchedMaterial?.availableCopies).toBeGreaterThanOrEqual(1);

    const missRes = await app.inject({
      method: "GET",
      url: "/api/v1/reading/isbn-lookup?code=9780000000000",
      headers: { authorization: `Bearer ${studentAToken}` },
    });
    expect(missRes.statusCode).toBe(200);
    expect(missRes.json<{ matchedMaterial: null }>().matchedMaterial).toBeNull();

    const invalidRes = await app.inject({
      method: "GET",
      url: "/api/v1/reading/isbn-lookup?code=INVALID",
      headers: { authorization: `Bearer ${studentAToken}` },
    });
    expect(invalidRes.statusCode).toBe(400);
  });

  it("defaults social_opt_in to false and keeps non-opted-in users invisible", async () => {
    const statusRes = await app.inject({
      method: "GET",
      url: "/api/v1/reading/social/status",
      headers: { authorization: `Bearer ${studentAToken}` },
    });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.json<{ socialOptIn: boolean; schoolSocialEnabled: boolean }>()).toMatchObject({
      schoolSocialEnabled: true,
      socialOptIn: false,
    });

    // Cannot list peers before opting in
    const peersBlocked = await app.inject({
      method: "GET",
      url: "/api/v1/reading/social/peers",
      headers: { authorization: `Bearer ${studentAToken}` },
    });
    expect(peersBlocked.statusCode).toBe(403);

    // Librarian role cannot access student social endpoints
    const staffBlocked = await app.inject({
      method: "GET",
      url: "/api/v1/reading/social/status",
      headers: { authorization: `Bearer ${librarianTokenA}` },
    });
    expect(staffBlocked.statusCode).toBe(403);
  });

  it("enforces opt-in, follow, structured feed, zero journal leakage, and cross-school isolation", async () => {
    // Student B reads a book AND adds a private journal note
    const bEntryRes = await app.inject({
      method: "POST",
      url: "/api/v1/reading/entries",
      headers: { authorization: `Bearer ${studentBToken}` },
      payload: {
        schoolMaterialId: matSameAuthorId,
        shelf: "read",
        rating: 4,
      },
    });
    expect(bEntryRes.statusCode).toBe(201);
    const bEntryId = bEntryRes.json<{ id: string }>().id;

    const journalRes = await app.inject({
      method: "POST",
      url: `/api/v1/reading/entries/${bEntryId}/journals`,
      headers: { authorization: `Bearer ${studentBToken}` },
      payload: {
        entryType: "note",
        pageNumber: 12,
        content: privateNoteSecret,
      },
    });
    expect(journalRes.statusCode).toBe(201);

    // Student A opts in while Student B is still opted out
    const optInA = await app.inject({
      method: "PATCH",
      url: "/api/v1/reading/social/opt-in",
      headers: { authorization: `Bearer ${studentAToken}` },
      payload: { socialOptIn: true },
    });
    expect(optInA.statusCode).toBe(200);
    expect(optInA.json<{ socialOptIn: boolean }>().socialOptIn).toBe(true);

    // Student B is invisible in peers list and cannot be followed while opted out
    const peersBefore = await app.inject({
      method: "GET",
      url: "/api/v1/reading/social/peers",
      headers: { authorization: `Bearer ${studentAToken}` },
    });
    expect(peersBefore.statusCode).toBe(200);
    expect(
      peersBefore.json<{ items: Array<{ userId: string }> }>().items.some(
        (p) => p.userId === studentBUserId,
      ),
    ).toBe(false);

    const followOptedOut = await app.inject({
      method: "POST",
      url: `/api/v1/reading/social/follow/${studentBUserId}`,
      headers: { authorization: `Bearer ${studentAToken}` },
    });
    expect(followOptedOut.statusCode).toBe(404);

    // Cross-school opted-in user must NOT be visible or followable
    expect(
      peersBefore.json<{ items: Array<{ userId: string }> }>().items.some(
        (p) => p.userId === otherSchoolStudentUserId,
      ),
    ).toBe(false);

    const followCrossSchool = await app.inject({
      method: "POST",
      url: `/api/v1/reading/social/follow/${otherSchoolStudentUserId}`,
      headers: { authorization: `Bearer ${studentAToken}` },
    });
    expect(followCrossSchool.statusCode).toBe(404);

    // Self-follow forbidden
    const selfFollow = await app.inject({
      method: "POST",
      url: `/api/v1/reading/social/follow/${studentAUserId}`,
      headers: { authorization: `Bearer ${studentAToken}` },
    });
    expect(selfFollow.statusCode).toBe(400);

    // Student B opts in -> now visible and followable
    await app.inject({
      method: "PATCH",
      url: "/api/v1/reading/social/opt-in",
      headers: { authorization: `Bearer ${studentBToken}` },
      payload: { socialOptIn: true },
    });

    const peersAfter = await app.inject({
      method: "GET",
      url: "/api/v1/reading/social/peers",
      headers: { authorization: `Bearer ${studentAToken}` },
    });
    const peerB = peersAfter
      .json<{ items: Array<Record<string, unknown>> }>()
      .items.find((p) => p.userId === studentBUserId);
    expect(peerB).toBeTruthy();
    expect("schoolNumber" in peerB!).toBe(false);
    expect("email" in peerB!).toBe(false);

    const followOk = await app.inject({
      method: "POST",
      url: `/api/v1/reading/social/follow/${studentBUserId}`,
      headers: { authorization: `Bearer ${studentAToken}` },
    });
    expect(followOk.statusCode).toBe(200);

    // Feed emits FINISHED_BOOK and NEVER leaks private journal note
    const feedRes = await app.inject({
      method: "GET",
      url: "/api/v1/reading/social/feed?scope=following",
      headers: { authorization: `Bearer ${studentAToken}` },
    });
    expect(feedRes.statusCode).toBe(200);
    const feedText = feedRes.body;
    expect(feedText).not.toContain(privateNoteSecret);

    const feedData = feedRes.json<{
      items: Array<{ eventType: string; actorUserId: string; rating: number | null }>;
    }>();
    expect(
      feedData.items.some(
        (ev) =>
          ev.eventType === "FINISHED_BOOK" &&
          ev.actorUserId === studentBUserId &&
          ev.rating === 4,
      ),
    ).toBe(true);

    // Student B opts out -> instantly disappears from Student A's feed
    await app.inject({
      method: "PATCH",
      url: "/api/v1/reading/social/opt-in",
      headers: { authorization: `Bearer ${studentBToken}` },
      payload: { socialOptIn: false },
    });
    const feedAfterOptOut = await app.inject({
      method: "GET",
      url: "/api/v1/reading/social/feed?scope=following",
      headers: { authorization: `Bearer ${studentAToken}` },
    });
    expect(
      feedAfterOptOut
        .json<{ items: Array<{ actorUserId: string }> }>()
        .items.some((ev) => ev.actorUserId === studentBUserId),
    ).toBe(false);
  });

  it("enforces school-admin kill-switch (social_feed_enabled = false)", async () => {
    const disableRes = await app.inject({
      method: "PATCH",
      url: "/api/v1/ops/policy",
      headers: { authorization: `Bearer ${schoolAdminTokenA}` },
      payload: { socialFeedEnabled: false },
    });
    expect(disableRes.statusCode).toBe(200);
    expect(
      disableRes.json<{ policy: { socialFeedEnabled: boolean } }>().policy
        .socialFeedEnabled,
    ).toBe(false);

    const statusDisabled = await app.inject({
      method: "GET",
      url: "/api/v1/reading/social/status",
      headers: { authorization: `Bearer ${studentAToken}` },
    });
    expect(statusDisabled.statusCode).toBe(200);
    expect(
      statusDisabled.json<{ schoolSocialEnabled: boolean }>()
        .schoolSocialEnabled,
    ).toBe(false);

    const optInBlocked = await app.inject({
      method: "PATCH",
      url: "/api/v1/reading/social/opt-in",
      headers: { authorization: `Bearer ${studentAToken}` },
      payload: { socialOptIn: true },
    });
    expect(optInBlocked.statusCode).toBe(403);

    const feedBlocked = await app.inject({
      method: "GET",
      url: "/api/v1/reading/social/feed?scope=following",
      headers: { authorization: `Bearer ${studentAToken}` },
    });
    expect(feedBlocked.statusCode).toBe(403);

    // Restore ON
    const enableRes = await app.inject({
      method: "PATCH",
      url: "/api/v1/ops/policy",
      headers: { authorization: `Bearer ${schoolAdminTokenA}` },
      payload: { socialFeedEnabled: true },
    });
    expect(enableRes.statusCode).toBe(200);
    expect(
      enableRes.json<{ policy: { socialFeedEnabled: boolean } }>().policy
        .socialFeedEnabled,
    ).toBe(true);
  });

  it("always accepts an opt-out, never revives consent, and audits each change", async () => {
    const setPolicy = async (socialFeedEnabled: boolean) => {
      const res = await app.inject({
        method: "PATCH",
        url: "/api/v1/ops/policy",
        headers: { authorization: `Bearer ${schoolAdminTokenA}` },
        payload: { socialFeedEnabled },
      });
      expect(res.statusCode).toBe(200);
    };
    const choose = async (socialOptIn: boolean) => {
      const res = await app.inject({
        method: "PATCH",
        url: "/api/v1/reading/social/opt-in",
        headers: { authorization: `Bearer ${studentAToken}` },
        payload: { socialOptIn },
      });
      return { status: res.statusCode, body: res.json<Record<string, unknown>>() };
    };
    const consentAudit = async () =>
      (
        await db
          .select()
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.actorUserId, studentAUserId),
              inArray(auditLogs.action, [
                "SOCIAL_CONSENT_GRANTED",
                "SOCIAL_CONSENT_WITHDRAWN",
              ]),
            ),
          )
          .orderBy(auditLogs.createdAt)
      ).map((row) => ({
        action: row.action,
        schoolId: row.schoolId,
        entityType: row.entityType,
        entityId: row.entityId,
        metadata: row.metadataJson,
      }));
    const entry = (action: string, schoolSocialEnabled: boolean) => ({
      action,
      schoolId: schoolAId,
      entityType: "user",
      entityId: studentAUserId,
      metadata: { schoolSocialEnabled },
    });

    await choose(false);
    await db.delete(auditLogs).where(eq(auditLogs.actorUserId, studentAUserId));

    expect((await choose(true)).status).toBe(200);
    // Repeating a choice changes nothing, so it leaves no second record.
    expect((await choose(true)).status).toBe(200);
    expect(await consentAudit()).toEqual([entry("SOCIAL_CONSENT_GRANTED", true)]);

    await setPolicy(false);
    try {
      expect(await choose(false)).toMatchObject({
        status: 200,
        body: { socialOptIn: false, schoolSocialEnabled: false },
      });
      expect((await choose(true)).status).toBe(403);
    } finally {
      await setPolicy(true);
    }

    const status = await app.inject({
      method: "GET",
      url: "/api/v1/reading/social/status",
      headers: { authorization: `Bearer ${studentAToken}` },
    });
    expect(status.json()).toMatchObject({
      schoolSocialEnabled: true,
      socialOptIn: false,
    });
    expect(await consentAudit()).toEqual([
      entry("SOCIAL_CONSENT_GRANTED", true),
      entry("SOCIAL_CONSENT_WITHDRAWN", false),
    ]);
  });
});
