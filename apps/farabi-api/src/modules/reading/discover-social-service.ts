import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  sql,
} from "drizzle-orm";
import {
  findSimilarAuthorMatch,
  normalizeStudentIsbn,
  type DiscoverBookItemDto,
  type MaterialType,
  type ReadingDiscoverDto,
  type SocialFeedEventDto,
  type SocialFeedResponse,
  type SocialFeedScope,
  type SocialPeerDto,
  type SocialStatusDto,
  type StudentIsbnLookupDto,
} from "@farabi/shared";
import {
  catalogRecords,
  copies,
  loans,
  readingEntries,
  readingGoals,
  readingSocialProfiles,
  schoolMaterials,
  schools,
  studentFollows,
  students,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { AppError } from "../../errors";
import { coverFields, writeAuditLog } from "../inventory-helpers";
import type { ReadingActor } from "./service";

interface MaterialCatalogSummaryRow {
  schoolMaterialId: string;
  title: string;
  author: string | null;
  deweyCode: string | null;
  materialType: MaterialType;
  pageCount: number | null;
  coverVersion: string | null;
  availableCopies: number;
  totalCopies: number;
}

function normalizeTextKey(value: string | null | undefined): string {
  return (value ?? "").trim().toLocaleLowerCase("tr-TR");
}

function extractDewey3(deweyCode: string | null | undefined): string | null {
  const trimmed = (deweyCode ?? "").trim();
  if (trimmed.length < 3) {
    return null;
  }
  const prefix = trimmed.slice(0, 3);
  if (
    prefix[0]! >= "0" &&
    prefix[0]! <= "9" &&
    prefix[1]! >= "0" &&
    prefix[1]! <= "9" &&
    prefix[2]! >= "0" &&
    prefix[2]! <= "9"
  ) {
    return prefix;
  }
  return null;
}

function extractDewey1(deweyCode: string | null | undefined): string | null {
  const trimmed = (deweyCode ?? "").trim();
  if (trimmed.length === 0) {
    return null;
  }
  const first = trimmed[0]!;
  return first >= "0" && first <= "9" ? first : null;
}

const DISCOVER_SHELF_SIZE = 6;

interface AuthorMatch {
  readonly tier: 3 | 4;
  readonly weight: number;
  readonly reasonLabel: string;
}

async function fetchDistinctSchoolAuthors(
  db: FarabiDatabase,
  schoolId: string,
): Promise<string[]> {
  const rows = await db
    .selectDistinct({ author: catalogRecords.author })
    .from(schoolMaterials)
    .innerJoin(
      catalogRecords,
      eq(catalogRecords.id, schoolMaterials.catalogRecordId),
    )
    .where(
      and(
        eq(schoolMaterials.schoolId, schoolId),
        isNull(schoolMaterials.deletedAt),
        isNotNull(catalogRecords.author),
      ),
    );
  return rows.flatMap((r) => (r.author ? [r.author] : []));
}

/**
 * Top available titles the actor has not listed yet, ordered by match tier
 * (author, similar author, Dewey section, Dewey class, none), weight and recency.
 */
async function rankPersonalizedMaterialIds(
  db: FarabiDatabase,
  actor: ReadingActor,
  preferences: {
    readonly authorMatches: ReadonlyMap<string, AuthorMatch>;
    readonly preferredDewey3: ReadonlyMap<string, number>;
    readonly preferredDewey1: ReadonlyMap<string, number>;
  },
): Promise<string[]> {
  const matches = [
    ...[...preferences.authorMatches].map(([key, m]) => ({
      kind: "author",
      key,
      tier: m.tier as number,
      weight: m.weight,
    })),
    ...[...preferences.preferredDewey3].map(([key, weight]) => ({
      kind: "dewey3",
      key,
      tier: 2,
      weight,
    })),
    ...[...preferences.preferredDewey1].map(([key, weight]) => ({
      kind: "dewey1",
      key,
      tier: 1,
      weight,
    })),
  ];

  const result = await db.execute<{ id: string }>(sql`
    WITH preference AS (
      SELECT kind, key, tier, weight
      FROM jsonb_to_recordset(${JSON.stringify(matches)}::jsonb)
        AS p(kind text, key text, tier int, weight int)
    )
    SELECT ${schoolMaterials.id} AS id
    FROM ${schoolMaterials}
    JOIN ${catalogRecords}
      ON ${catalogRecords.id} = ${schoolMaterials.catalogRecordId}
    LEFT JOIN preference author_match
      ON author_match.kind = 'author'
      AND author_match.key = ${catalogRecords.author}
    LEFT JOIN preference dewey3_match
      ON dewey3_match.kind = 'dewey3'
      AND dewey3_match.key = substring(${catalogRecords.deweyCode} from '^\\s*([0-9]{3})')
    LEFT JOIN preference dewey1_match
      ON dewey1_match.kind = 'dewey1'
      AND dewey1_match.key = substring(${catalogRecords.deweyCode} from '^\\s*([0-9])')
    WHERE ${schoolMaterials.schoolId} = ${actor.schoolId}
      AND ${schoolMaterials.deletedAt} IS NULL
      AND EXISTS (
        SELECT 1 FROM ${copies}
        WHERE ${copies.schoolId} = ${actor.schoolId}
          AND ${copies.schoolMaterialId} = ${schoolMaterials.id}
          AND ${copies.loanStatus} = 'available'
          AND ${copies.deletedAt} IS NULL
      )
      AND NOT EXISTS (
        SELECT 1 FROM ${readingEntries}
        WHERE ${readingEntries.schoolId} = ${actor.schoolId}
          AND ${readingEntries.userId} = ${actor.userId}
          AND ${readingEntries.schoolMaterialId} = ${schoolMaterials.id}
      )
    ORDER BY
      coalesce(author_match.tier, dewey3_match.tier, dewey1_match.tier, 0) DESC,
      coalesce(author_match.weight, dewey3_match.weight, dewey1_match.weight, 0) DESC,
      ${schoolMaterials.createdAt} DESC,
      ${schoolMaterials.id}
    LIMIT ${DISCOVER_SHELF_SIZE}
  `);
  return result.rows.map((r) => r.id);
}

/** Most active titles: recent loans plus reading entries, as anonymous totals. */
async function rankPopularMaterials(
  db: FarabiDatabase,
  schoolId: string,
  loanedSince: Date,
): Promise<Array<{ schoolMaterialId: string; count: number }>> {
  const result = await db.execute<{ id: string; count: number }>(sql`
    WITH activity AS (
      SELECT ${copies.schoolMaterialId} AS material_id
      FROM ${loans}
      JOIN ${copies}
        ON ${copies.schoolId} = ${loans.schoolId}
        AND ${copies.id} = ${loans.copyId}
      WHERE ${loans.schoolId} = ${schoolId}
        AND ${loans.loanedAt} >= ${loanedSince.toISOString()}::timestamptz
      UNION ALL
      SELECT ${readingEntries.schoolMaterialId}
      FROM ${readingEntries}
      WHERE ${readingEntries.schoolId} = ${schoolId}
        AND ${readingEntries.schoolMaterialId} IS NOT NULL
    ),
    totals AS (
      SELECT material_id, count(*)::int AS total
      FROM activity
      GROUP BY material_id
    )
    SELECT ${schoolMaterials.id} AS id, totals.total AS count
    FROM totals
    JOIN ${schoolMaterials} ON ${schoolMaterials.id} = totals.material_id
    WHERE ${schoolMaterials.schoolId} = ${schoolId}
      AND ${schoolMaterials.deletedAt} IS NULL
    ORDER BY totals.total DESC, ${schoolMaterials.createdAt} DESC, ${schoolMaterials.id}
    LIMIT ${DISCOVER_SHELF_SIZE}
  `);
  return result.rows.map((r) => ({
    schoolMaterialId: r.id,
    count: Number(r.count),
  }));
}

async function rankRecentMaterialIds(
  db: FarabiDatabase,
  schoolId: string,
): Promise<string[]> {
  const rows = await db
    .select({ id: schoolMaterials.id })
    .from(schoolMaterials)
    .where(
      and(
        eq(schoolMaterials.schoolId, schoolId),
        isNull(schoolMaterials.deletedAt),
      ),
    )
    .orderBy(desc(schoolMaterials.createdAt), schoolMaterials.id)
    .limit(DISCOVER_SHELF_SIZE);
  return rows.map((r) => r.id);
}

/** Full details (including covers) for the few titles that will be shown. */
async function fetchDiscoverMaterialsByIds(
  db: FarabiDatabase,
  schoolId: string,
  materialIds: ReadonlyArray<string>,
): Promise<Map<string, MaterialCatalogSummaryRow>> {
  if (materialIds.length === 0) {
    return new Map();
  }

  const copyCounts = db
    .select({
      schoolMaterialId: copies.schoolMaterialId,
      totalCopies: sql<number>`count(*)::int`.as("total_copies"),
      availableCopies:
        sql<number>`count(*) filter (where ${copies.loanStatus} = 'available')::int`.as(
          "available_copies",
        ),
    })
    .from(copies)
    .where(
      and(
        eq(copies.schoolId, schoolId),
        inArray(copies.schoolMaterialId, [...materialIds]),
        isNull(copies.deletedAt),
      ),
    )
    .groupBy(copies.schoolMaterialId)
    .as("copy_counts");

  const rows = await db
    .select({
      schoolMaterialId: schoolMaterials.id,
      title: catalogRecords.title,
      author: catalogRecords.author,
      deweyCode: catalogRecords.deweyCode,
      materialType: catalogRecords.materialType,
      pageCount: catalogRecords.pageCount,
      coverVersion: schoolMaterials.coverVersion,
      totalCopies: sql<number>`coalesce(${copyCounts.totalCopies}, 0)`,
      availableCopies: sql<number>`coalesce(${copyCounts.availableCopies}, 0)`,
    })
    .from(schoolMaterials)
    .innerJoin(
      catalogRecords,
      eq(catalogRecords.id, schoolMaterials.catalogRecordId),
    )
    .leftJoin(copyCounts, eq(copyCounts.schoolMaterialId, schoolMaterials.id))
    .where(
      and(
        eq(schoolMaterials.schoolId, schoolId),
        inArray(schoolMaterials.id, [...materialIds]),
        isNull(schoolMaterials.deletedAt),
      ),
    );

  return new Map(
    rows.map((r) => [
      r.schoolMaterialId,
      {
        ...r,
        totalCopies: Number(r.totalCopies),
        availableCopies: Number(r.availableCopies),
      },
    ]),
  );
}

function toDiscoverItem(
  row: MaterialCatalogSummaryRow,
  reasonLabel: string,
  activityCount?: number,
): DiscoverBookItemDto {
  return {
    materialId: row.schoolMaterialId,
    title: row.title,
    author: row.author,
    deweyCode: row.deweyCode,
    materialType: row.materialType,
    pageCount: row.pageCount,
    ...coverFields(row.coverVersion),
    availableCopies: row.availableCopies,
    totalCopies: row.totalCopies,
    reasonLabel,
    ...(activityCount !== undefined ? { activityCount } : {}),
  };
}

/**
 * 100% offline Dewey/author personalized discovery + popular in school + recently added.
 * Strictly tenant-scoped to actor.schoolId; never leaks other users' identities or journals.
 */
export async function getReadingDiscover(
  db: FarabiDatabase,
  actor: ReadingActor,
): Promise<ReadingDiscoverDto> {
  const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);

  const userEntries = await db
    .select({
      shelf: readingEntries.shelf,
      rating: readingEntries.rating,
      customAuthor: readingEntries.customAuthor,
      materialAuthor: catalogRecords.author,
      materialDeweyCode: catalogRecords.deweyCode,
    })
    .from(readingEntries)
    .leftJoin(
      schoolMaterials,
      and(
        eq(schoolMaterials.schoolId, readingEntries.schoolId),
        eq(schoolMaterials.id, readingEntries.schoolMaterialId),
      ),
    )
    .leftJoin(
      catalogRecords,
      eq(catalogRecords.id, schoolMaterials.catalogRecordId),
    )
    .where(
      and(
        eq(readingEntries.schoolId, actor.schoolId),
        eq(readingEntries.userId, actor.userId),
      ),
    );

  // 1. Build personalized preferences from user's own reading history
  const preferredAuthors = new Map<string, number>();
  const likedAuthorNamesByKey = new Map<string, { name: string; weight: number }>();
  const preferredDewey3 = new Map<string, number>();
  const preferredDewey1 = new Map<string, number>();

  for (const entry of userEntries) {
    const weight =
      entry.rating !== null && entry.rating >= 4
        ? 4
        : entry.shelf === "read"
          ? 3
          : entry.shelf === "currently_reading"
            ? 2
            : entry.shelf === "want_to_read"
              ? 1
              : 0;
    if (weight === 0) {
      continue;
    }

    const rawAuthor = (entry.materialAuthor ?? entry.customAuthor ?? "").trim();
    const authorKey = normalizeTextKey(rawAuthor);
    if (authorKey) {
      const nextWeight = (preferredAuthors.get(authorKey) ?? 0) + weight;
      preferredAuthors.set(authorKey, nextWeight);
      likedAuthorNamesByKey.set(authorKey, {
        name: rawAuthor,
        weight: nextWeight,
      });
    }
    const d3 = extractDewey3(entry.materialDeweyCode);
    if (d3) {
      preferredDewey3.set(d3, (preferredDewey3.get(d3) ?? 0) + weight);
    }
    const d1 = extractDewey1(entry.materialDeweyCode);
    if (d1) {
      preferredDewey1.set(d1, (preferredDewey1.get(d1) ?? 0) + weight);
    }
  }

  const likedAuthorsOrdered = Array.from(likedAuthorNamesByKey.values())
    .sort((a, b) => b.weight - a.weight)
    .map((item) => item.name);

  // Turkish-aware author matching stays in TypeScript, but only over the
  // school's distinct author names; the result feeds the SQL ranking below.
  const authorMatches = new Map<string, AuthorMatch>();
  if (preferredAuthors.size > 0) {
    for (const author of await fetchDistinctSchoolAuthors(db, actor.schoolId)) {
      const authorKey = normalizeTextKey(author);
      if (authorKey && preferredAuthors.has(authorKey)) {
        authorMatches.set(author, {
          tier: 4,
          weight: preferredAuthors.get(authorKey) ?? 1,
          reasonLabel: "Aynı yazardan",
        });
        continue;
      }
      const similarMatch = findSimilarAuthorMatch(author, likedAuthorsOrdered);
      if (similarMatch) {
        const matchedKey = normalizeTextKey(similarMatch.matchedLikedAuthor);
        authorMatches.set(author, {
          tier: 3,
          weight: preferredAuthors.get(matchedKey) ?? 1,
          reasonLabel: `Benzer yazar · ${similarMatch.matchedLikedAuthor} sevenlere`,
        });
      }
    }
  }

  // Ranking queries return ids only. Covers are loaded afterwards, for the
  // (at most 18) selected titles, so memory use does not grow with the catalog.
  const [personalizedIds, popularRows, recentIds] = await Promise.all([
    rankPersonalizedMaterialIds(db, actor, {
      authorMatches,
      preferredDewey3,
      preferredDewey1,
    }),
    rankPopularMaterials(db, actor.schoolId, ninetyDaysAgo),
    rankRecentMaterialIds(db, actor.schoolId),
  ]);

  const materialsById = await fetchDiscoverMaterialsByIds(db, actor.schoolId, [
    ...new Set([
      ...personalizedIds,
      ...popularRows.map((r) => r.schoolMaterialId),
      ...recentIds,
    ]),
  ]);

  const personalizedReason = (row: MaterialCatalogSummaryRow): string => {
    const authorMatch = authorMatches.get(row.author ?? "");
    if (authorMatch) {
      return authorMatch.reasonLabel;
    }
    const d3 = extractDewey3(row.deweyCode);
    if (d3 && preferredDewey3.has(d3)) {
      return `Dewey ${d3} · Benzer tür`;
    }
    const d1 = extractDewey1(row.deweyCode);
    if (d1 && preferredDewey1.has(d1)) {
      return "Sevdiğin türden";
    }
    return "Rafta seni bekliyor";
  };

  return {
    personalized: personalizedIds.flatMap((id) => {
      const row = materialsById.get(id);
      return row ? [toDiscoverItem(row, personalizedReason(row))] : [];
    }),
    // Anonymized aggregate loan + reading_entries counts
    popularInSchool: popularRows.flatMap(({ schoolMaterialId, count }) => {
      const row = materialsById.get(schoolMaterialId);
      return row
        ? [
            toDiscoverItem(
              row,
              count >= 2 ? "Okulda çok ilgi görüyor" : "Okulda okunuyor",
              count,
            ),
          ]
        : [];
    }),
    recentlyAdded: recentIds.flatMap((id) => {
      const row = materialsById.get(id);
      return row ? [toDiscoverItem(row, "Yeni eklendi")] : [];
    }),
  };
}

/**
 * Checks whether a scanned/entered ISBN matches an active material in actor's own school.
 */
export async function lookupStudentIsbn(
  db: FarabiDatabase,
  actor: ReadingActor,
  rawCode: string,
): Promise<StudentIsbnLookupDto> {
  const normalizedIsbn = normalizeStudentIsbn(rawCode);
  if (!normalizedIsbn) {
    throw new AppError(
      400,
      "INVALID_ISBN",
      "Geçersiz ISBN kodu. Lütfen 10 veya 13 haneli bir ISBN girin.",
    );
  }

  const [match] = await db
    .select({
      id: schoolMaterials.id,
      title: catalogRecords.title,
      author: catalogRecords.author,
      deweyCode: catalogRecords.deweyCode,
      materialType: catalogRecords.materialType,
      pageCount: catalogRecords.pageCount,
      coverVersion: schoolMaterials.coverVersion,
      totalCopies: sql<number>`count(${copies.id})::int`,
      availableCopies: sql<number>`count(*) filter (where ${copies.id} is not null and ${copies.loanStatus} = 'available')::int`,
    })
    .from(schoolMaterials)
    .innerJoin(
      catalogRecords,
      eq(catalogRecords.id, schoolMaterials.catalogRecordId),
    )
    .leftJoin(
      copies,
      and(
        eq(copies.schoolId, schoolMaterials.schoolId),
        eq(copies.schoolMaterialId, schoolMaterials.id),
        isNull(copies.deletedAt),
      ),
    )
    .where(
      and(
        eq(schoolMaterials.schoolId, actor.schoolId),
        isNull(schoolMaterials.deletedAt),
        isNotNull(catalogRecords.isbn),
        sql`upper(replace(replace(${catalogRecords.isbn}, '-', ''), ' ', '')) = ${normalizedIsbn}`,
      ),
    )
    .groupBy(
      schoolMaterials.id,
      schoolMaterials.coverVersion,
      catalogRecords.title,
      catalogRecords.author,
      catalogRecords.deweyCode,
      catalogRecords.materialType,
      catalogRecords.pageCount,
    )
    .limit(1);

  if (!match) {
    return {
      normalizedIsbn,
      matchedMaterial: null,
    };
  }

  return {
    normalizedIsbn,
    matchedMaterial: {
      id: match.id,
      title: match.title,
      author: match.author,
      deweyCode: match.deweyCode,
      materialType: match.materialType,
      pageCount: match.pageCount,
      ...coverFields(match.coverVersion),
      availableCopies: Number(match.availableCopies ?? 0),
      totalCopies: Number(match.totalCopies ?? 0),
    },
  };
}

async function getSchoolSocialEnabled(
  db: FarabiDatabase,
  schoolId: string,
): Promise<boolean> {
  const [school] = await db
    .select({ socialFeedEnabled: schools.socialFeedEnabled })
    .from(schools)
    .where(eq(schools.id, schoolId))
    .limit(1);

  return school?.socialFeedEnabled ?? false;
}

async function getUserSocialOptIn(
  db: FarabiDatabase,
  actor: ReadingActor,
): Promise<boolean> {
  const [profile] = await db
    .select({ socialOptIn: readingSocialProfiles.socialOptIn })
    .from(readingSocialProfiles)
    .where(
      and(
        eq(readingSocialProfiles.schoolId, actor.schoolId),
        eq(readingSocialProfiles.userId, actor.userId),
      ),
    )
    .limit(1);

  return profile?.socialOptIn ?? false;
}

async function requireSocialAccess(
  db: FarabiDatabase,
  actor: ReadingActor,
): Promise<void> {
  const schoolEnabled = await getSchoolSocialEnabled(db, actor.schoolId);
  if (!schoolEnabled) {
    throw new AppError(
      403,
      "SOCIAL_DISABLED_BY_SCHOOL",
      "Okul yönetimi öğrenci okuma akışı özelliğini devre dışı bırakmıştır.",
    );
  }
  const optedIn = await getUserSocialOptIn(db, actor);
  if (!optedIn) {
    throw new AppError(
      403,
      "SOCIAL_OPT_IN_REQUIRED",
      "Bu özelliği kullanmak için önce Arkadaş Okuma Akışı'na katılmalısın.",
    );
  }
}

export async function getSocialStatus(
  db: FarabiDatabase,
  actor: ReadingActor,
): Promise<SocialStatusDto> {
  const schoolSocialEnabled = await getSchoolSocialEnabled(db, actor.schoolId);
  const socialOptIn = await getUserSocialOptIn(db, actor);

  const [followingRow, followerRow] = await Promise.all([
    db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(studentFollows)
      .innerJoin(
        readingSocialProfiles,
        and(
          eq(readingSocialProfiles.schoolId, studentFollows.schoolId),
          eq(readingSocialProfiles.userId, studentFollows.followedUserId),
          eq(readingSocialProfiles.socialOptIn, true),
        ),
      )
      .where(
        and(
          eq(studentFollows.schoolId, actor.schoolId),
          eq(studentFollows.followerUserId, actor.userId),
        ),
      ),
    db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(studentFollows)
      .innerJoin(
        readingSocialProfiles,
        and(
          eq(readingSocialProfiles.schoolId, studentFollows.schoolId),
          eq(readingSocialProfiles.userId, studentFollows.followerUserId),
          eq(readingSocialProfiles.socialOptIn, true),
        ),
      )
      .where(
        and(
          eq(studentFollows.schoolId, actor.schoolId),
          eq(studentFollows.followedUserId, actor.userId),
        ),
      ),
  ]);

  return {
    schoolSocialEnabled,
    socialOptIn,
    followingCount: Number(followingRow[0]?.cnt ?? 0),
    followerCount: Number(followerRow[0]?.cnt ?? 0),
  };
}

/** Withdrawing consent always works; giving it needs the school to have the feature switched on. */
export async function updateSocialOptIn(
  db: FarabiDatabase,
  actor: ReadingActor,
  socialOptIn: boolean,
): Promise<SocialStatusDto> {
  const schoolSocialEnabled = await getSchoolSocialEnabled(db, actor.schoolId);
  if (socialOptIn && !schoolSocialEnabled) {
    throw new AppError(
      403,
      "SOCIAL_DISABLED_BY_SCHOOL",
      "Okul yönetimi öğrenci okuma akışı özelliğini devre dışı bırakmıştır.",
    );
  }

  await db.transaction(async (tx) => {
    const changed = await tx
      .insert(readingSocialProfiles)
      .values({
        schoolId: actor.schoolId,
        userId: actor.userId,
        socialOptIn,
      })
      .onConflictDoUpdate({
        target: [readingSocialProfiles.schoolId, readingSocialProfiles.userId],
        set: { socialOptIn, updatedAt: new Date() },
        setWhere: ne(readingSocialProfiles.socialOptIn, socialOptIn),
      })
      .returning({ userId: readingSocialProfiles.userId });

    // Repeating the current choice changes no row and needs no record.
    if (changed.length > 0) {
      await writeAuditLog(tx, {
        schoolId: actor.schoolId,
        actorUserId: actor.userId,
        action: socialOptIn
          ? "SOCIAL_CONSENT_GRANTED"
          : "SOCIAL_CONSENT_WITHDRAWN",
        entityType: "user",
        entityId: actor.userId,
        metadataJson: { schoolSocialEnabled },
      });
    }
  });

  return getSocialStatus(db, actor);
}

export async function listSocialPeers(
  db: FarabiDatabase,
  actor: ReadingActor,
  filters: {
    q?: string;
    grade?: string;
    section?: string;
    limit: number;
  },
): Promise<{ items: SocialPeerDto[] }> {
  await requireSocialAccess(db, actor);

  const currentYear = new Date().getUTCFullYear();
  const yearStart = new Date(Date.UTC(currentYear, 0, 1));
  const nextYearStart = new Date(Date.UTC(currentYear + 1, 0, 1));

  const conditions = [
    eq(readingSocialProfiles.schoolId, actor.schoolId),
    eq(readingSocialProfiles.socialOptIn, true),
    ne(readingSocialProfiles.userId, actor.userId),
    eq(users.isActive, true),
  ];

  if (filters.grade && filters.grade.trim().length > 0) {
    conditions.push(eq(students.grade, filters.grade.trim()));
  }
  if (filters.section && filters.section.trim().length > 0) {
    conditions.push(eq(students.section, filters.section.trim()));
  }

  const rows = await db
    .select({
      userId: users.id,
      displayName: users.fullName,
      grade: students.grade,
      section: students.section,
    })
    .from(readingSocialProfiles)
    .innerJoin(users, eq(users.id, readingSocialProfiles.userId))
    .leftJoin(
      students,
      and(
        eq(students.schoolId, readingSocialProfiles.schoolId),
        eq(students.userId, readingSocialProfiles.userId),
        eq(students.isActive, true),
      ),
    )
    .where(and(...conditions))
    .limit(100);

  const normalizedQ = normalizeTextKey(filters.q);
  const filtered = normalizedQ
    ? rows.filter((r) => normalizeTextKey(r.displayName).includes(normalizedQ))
    : rows;
  const sliced = filtered.slice(0, filters.limit);

  if (sliced.length === 0) {
    return { items: [] };
  }

  const peerIds = sliced.map((r) => r.userId);
  const [followRows, readCountRows] = await Promise.all([
    db
      .select({ followedUserId: studentFollows.followedUserId })
      .from(studentFollows)
      .where(
        and(
          eq(studentFollows.schoolId, actor.schoolId),
          eq(studentFollows.followerUserId, actor.userId),
          inArray(studentFollows.followedUserId, peerIds),
        ),
      ),
    db
      .select({
        userId: readingEntries.userId,
        cnt: sql<number>`count(*)::int`,
      })
      .from(readingEntries)
      .where(
        and(
          eq(readingEntries.schoolId, actor.schoolId),
          inArray(readingEntries.userId, peerIds),
          eq(readingEntries.shelf, "read"),
          gte(readingEntries.finishedAt, yearStart),
          lt(readingEntries.finishedAt, nextYearStart),
        ),
      )
      .groupBy(readingEntries.userId),
  ]);

  const followingSet = new Set(followRows.map((r) => r.followedUserId));
  const readCountMap = new Map(
    readCountRows.map((r) => [r.userId, Number(r.cnt ?? 0)]),
  );

  // KVKK: strictly omit schoolNumber, card codes, email, phone
  const items: SocialPeerDto[] = sliced.map((r) => ({
    userId: r.userId,
    displayName: r.displayName,
    grade: r.grade ?? null,
    section: r.section ?? null,
    booksReadThisYear: readCountMap.get(r.userId) ?? 0,
    isFollowing: followingSet.has(r.userId),
  }));

  items.sort((a, b) => a.displayName.localeCompare(b.displayName, "tr-TR"));
  return { items };
}

export async function followPeer(
  db: FarabiDatabase,
  actor: ReadingActor,
  targetUserId: string,
): Promise<{ following: true; targetUserId: string }> {
  await requireSocialAccess(db, actor);

  if (targetUserId === actor.userId) {
    throw new AppError(
      400,
      "SELF_FOLLOW_FORBIDDEN",
      "Kendini takip edemezsin.",
    );
  }

  // Strictly verify target belongs to same school AND has explicitly opted in
  const [target] = await db
    .select({ userId: readingSocialProfiles.userId })
    .from(readingSocialProfiles)
    .where(
      and(
        eq(readingSocialProfiles.schoolId, actor.schoolId),
        eq(readingSocialProfiles.userId, targetUserId),
        eq(readingSocialProfiles.socialOptIn, true),
      ),
    )
    .limit(1);

  if (!target) {
    throw new AppError(
      404,
      "PEER_NOT_FOUND",
      "Takip edilmek istenen öğrenci bulunamadı veya akışa katılmamış.",
    );
  }

  await db
    .insert(studentFollows)
    .values({
      schoolId: actor.schoolId,
      followerUserId: actor.userId,
      followedUserId: targetUserId,
    })
    .onConflictDoNothing();

  return { following: true, targetUserId };
}

export async function unfollowPeer(
  db: FarabiDatabase,
  actor: ReadingActor,
  targetUserId: string,
): Promise<{ following: false; targetUserId: string }> {
  await requireSocialAccess(db, actor);

  await db
    .delete(studentFollows)
    .where(
      and(
        eq(studentFollows.schoolId, actor.schoolId),
        eq(studentFollows.followerUserId, actor.userId),
        eq(studentFollows.followedUserId, targetUserId),
      ),
    );

  return { following: false, targetUserId };
}

/**
 * Returns up to 25 recent structured reading milestones from opted-in same-school peers.
 * KVKK: NEVER queries or exposes reading_journals, comments, DMs, school numbers, or card codes.
 */
export async function getSocialFeed(
  db: FarabiDatabase,
  actor: ReadingActor,
  scope: SocialFeedScope,
): Promise<SocialFeedResponse> {
  await requireSocialAccess(db, actor);

  let targetUserIds: string[];

  if (scope === "following") {
    const rows = await db
      .select({ userId: studentFollows.followedUserId })
      .from(studentFollows)
      .innerJoin(
        readingSocialProfiles,
        and(
          eq(readingSocialProfiles.schoolId, studentFollows.schoolId),
          eq(readingSocialProfiles.userId, studentFollows.followedUserId),
          eq(readingSocialProfiles.socialOptIn, true),
        ),
      )
      .where(
        and(
          eq(studentFollows.schoolId, actor.schoolId),
          eq(studentFollows.followerUserId, actor.userId),
        ),
      );
    targetUserIds = rows.map((r) => r.userId);
  } else {
    const [myStudent] = await db
      .select({ grade: students.grade, section: students.section })
      .from(students)
      .where(
        and(
          eq(students.schoolId, actor.schoolId),
          eq(students.userId, actor.userId),
          eq(students.isActive, true),
        ),
      )
      .limit(1);

    if (!myStudent) {
      return { scope, items: [] };
    }

    const classmates = await db
      .select({ userId: readingSocialProfiles.userId })
      .from(readingSocialProfiles)
      .innerJoin(
        students,
        and(
          eq(students.schoolId, readingSocialProfiles.schoolId),
          eq(students.userId, readingSocialProfiles.userId),
          eq(students.isActive, true),
        ),
      )
      .where(
        and(
          eq(readingSocialProfiles.schoolId, actor.schoolId),
          eq(readingSocialProfiles.socialOptIn, true),
          ne(readingSocialProfiles.userId, actor.userId),
          eq(students.grade, myStudent.grade),
          eq(students.section, myStudent.section),
        ),
      );
    targetUserIds = classmates.map((r) => r.userId);
  }

  if (targetUserIds.length === 0) {
    return { scope, items: [] };
  }

  const currentYear = new Date().getUTCFullYear();
  const yearStart = new Date(Date.UTC(currentYear, 0, 1));
  const nextYearStart = new Date(Date.UTC(currentYear + 1, 0, 1));

  const [entryRows, actorRows, goalRows, yearReadCounts] = await Promise.all([
    db
      .select({
        id: readingEntries.id,
        userId: readingEntries.userId,
        schoolMaterialId: readingEntries.schoolMaterialId,
        customTitle: readingEntries.customTitle,
        customAuthor: readingEntries.customAuthor,
        shelf: readingEntries.shelf,
        rating: readingEntries.rating,
        startedAt: readingEntries.startedAt,
        finishedAt: readingEntries.finishedAt,
        materialTitle: catalogRecords.title,
        materialAuthor: catalogRecords.author,
        materialDeweyCode: catalogRecords.deweyCode,
      })
      .from(readingEntries)
      .leftJoin(
        schoolMaterials,
        and(
          eq(schoolMaterials.schoolId, readingEntries.schoolId),
          eq(schoolMaterials.id, readingEntries.schoolMaterialId),
        ),
      )
      .leftJoin(
        catalogRecords,
        eq(catalogRecords.id, schoolMaterials.catalogRecordId),
      )
      .where(
        and(
          eq(readingEntries.schoolId, actor.schoolId),
          inArray(readingEntries.userId, targetUserIds),
          inArray(readingEntries.shelf, ["read", "currently_reading"]),
        ),
      )
      .orderBy(desc(readingEntries.updatedAt))
      .limit(50),
    db
      .select({
        userId: users.id,
        displayName: users.fullName,
        grade: students.grade,
        section: students.section,
      })
      .from(users)
      .leftJoin(
        students,
        and(
          eq(students.schoolId, actor.schoolId),
          eq(students.userId, users.id),
          eq(students.isActive, true),
        ),
      )
      .where(inArray(users.id, targetUserIds)),
    db
      .select({
        userId: readingGoals.userId,
        goalYear: readingGoals.goalYear,
        targetBooks: readingGoals.targetBooks,
        updatedAt: readingGoals.updatedAt,
      })
      .from(readingGoals)
      .where(
        and(
          eq(readingGoals.schoolId, actor.schoolId),
          eq(readingGoals.goalYear, currentYear),
          inArray(readingGoals.userId, targetUserIds),
        ),
      ),
    db
      .select({
        userId: readingEntries.userId,
        cnt: sql<number>`count(*)::int`,
        latestFinish: sql<Date | null>`max(${readingEntries.finishedAt})`,
      })
      .from(readingEntries)
      .where(
        and(
          eq(readingEntries.schoolId, actor.schoolId),
          inArray(readingEntries.userId, targetUserIds),
          eq(readingEntries.shelf, "read"),
          gte(readingEntries.finishedAt, yearStart),
          lt(readingEntries.finishedAt, nextYearStart),
        ),
      )
      .groupBy(readingEntries.userId),
  ]);

  const actorMap = new Map(actorRows.map((a) => [a.userId, a]));
  const yearReadMap = new Map(
    yearReadCounts.map((r) => [
      r.userId,
      { cnt: Number(r.cnt ?? 0), latestFinish: r.latestFinish },
    ]),
  );

  const events: SocialFeedEventDto[] = [];

  for (const row of entryRows) {
    const actorInfo = actorMap.get(row.userId);
    if (!actorInfo) continue;

    if (row.shelf === "read" && row.finishedAt) {
      events.push({
        id: `finished:${row.id}`,
        eventType: "FINISHED_BOOK",
        actorUserId: row.userId,
        actorDisplayName: actorInfo.displayName,
        actorGrade: actorInfo.grade ?? null,
        actorSection: actorInfo.section ?? null,
        materialId: row.schoolMaterialId,
        bookTitle: row.materialTitle ?? row.customTitle ?? "İsimsiz Kitap",
        bookAuthor: row.materialAuthor ?? row.customAuthor ?? null,
        deweyCode: row.materialDeweyCode ?? null,
        rating: row.rating,
        goalYear: null,
        goalTarget: null,
        occurredAt: row.finishedAt.toISOString(),
      });
    } else if (row.shelf === "currently_reading" && row.startedAt) {
      events.push({
        id: `started:${row.id}`,
        eventType: "STARTED_BOOK",
        actorUserId: row.userId,
        actorDisplayName: actorInfo.displayName,
        actorGrade: actorInfo.grade ?? null,
        actorSection: actorInfo.section ?? null,
        materialId: row.schoolMaterialId,
        bookTitle: row.materialTitle ?? row.customTitle ?? "İsimsiz Kitap",
        bookAuthor: row.materialAuthor ?? row.customAuthor ?? null,
        deweyCode: row.materialDeweyCode ?? null,
        rating: null,
        goalYear: null,
        goalTarget: null,
        occurredAt: row.startedAt.toISOString(),
      });
    }
  }

  for (const goal of goalRows) {
    const actorInfo = actorMap.get(goal.userId);
    const stats = yearReadMap.get(goal.userId);
    if (!actorInfo || !stats || stats.cnt < goal.targetBooks) {
      continue;
    }
    const occurred = stats.latestFinish ?? goal.updatedAt;
    events.push({
      id: `goal:${goal.userId}:${goal.goalYear}`,
      eventType: "REACHED_GOAL",
      actorUserId: goal.userId,
      actorDisplayName: actorInfo.displayName,
      actorGrade: actorInfo.grade ?? null,
      actorSection: actorInfo.section ?? null,
      materialId: null,
      bookTitle: null,
      bookAuthor: null,
      deweyCode: null,
      rating: null,
      goalYear: goal.goalYear,
      goalTarget: goal.targetBooks,
      occurredAt: new Date(occurred).toISOString(),
    });
  }

  events.sort(
    (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime(),
  );

  return {
    scope,
    items: events.slice(0, 25),
  };
}
