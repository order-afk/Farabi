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
import type { ReadingActor } from "./service";

interface MaterialCatalogSummaryRow {
  schoolMaterialId: string;
  title: string;
  author: string | null;
  deweyCode: string | null;
  materialType: MaterialType;
  pageCount: number | null;
  coverDataUrl: string | null;
  isbn: string | null;
  createdAt: Date;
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

async function fetchSchoolMaterialsWithAvailability(
  db: FarabiDatabase,
  schoolId: string,
): Promise<MaterialCatalogSummaryRow[]> {
  const rows = await db
    .select({
      schoolMaterialId: schoolMaterials.id,
      title: catalogRecords.title,
      author: catalogRecords.author,
      deweyCode: catalogRecords.deweyCode,
      materialType: catalogRecords.materialType,
      pageCount: catalogRecords.pageCount,
      coverDataUrl: schoolMaterials.coverDataUrl,
      isbn: catalogRecords.isbn,
      createdAt: schoolMaterials.createdAt,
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
        eq(schoolMaterials.schoolId, schoolId),
        isNull(schoolMaterials.deletedAt),
      ),
    )
    .groupBy(
      schoolMaterials.id,
      schoolMaterials.coverDataUrl,
      catalogRecords.title,
      catalogRecords.author,
      catalogRecords.deweyCode,
      catalogRecords.materialType,
      catalogRecords.pageCount,
      catalogRecords.isbn,
      schoolMaterials.createdAt,
    );

  return rows.map((r) => ({
    ...r,
    availableCopies: Number(r.availableCopies ?? 0),
    totalCopies: Number(r.totalCopies ?? 0),
  }));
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
    coverDataUrl: row.coverDataUrl ?? null,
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

  const [materials, userEntries, recentLoanCounts, readingEntryCounts] =
    await Promise.all([
      fetchSchoolMaterialsWithAvailability(db, actor.schoolId),
      db
        .select({
          schoolMaterialId: readingEntries.schoolMaterialId,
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
        ),
      db
        .select({
          schoolMaterialId: copies.schoolMaterialId,
          cnt: sql<number>`count(*)::int`,
        })
        .from(loans)
        .innerJoin(
          copies,
          and(eq(copies.schoolId, loans.schoolId), eq(copies.id, loans.copyId)),
        )
        .where(
          and(
            eq(loans.schoolId, actor.schoolId),
            gte(loans.loanedAt, ninetyDaysAgo),
          ),
        )
        .groupBy(copies.schoolMaterialId),
      db
        .select({
          schoolMaterialId: readingEntries.schoolMaterialId,
          cnt: sql<number>`count(*)::int`,
        })
        .from(readingEntries)
        .where(
          and(
            eq(readingEntries.schoolId, actor.schoolId),
            isNotNull(readingEntries.schoolMaterialId),
          ),
        )
        .groupBy(readingEntries.schoolMaterialId),
    ]);

  // 1. Build personalized preferences from user's own reading history
  const excludedMaterialIds = new Set<string>();
  const preferredAuthors = new Map<string, number>();
  const likedAuthorNamesByKey = new Map<string, { name: string; weight: number }>();
  const preferredDewey3 = new Map<string, number>();
  const preferredDewey1 = new Map<string, number>();

  for (const entry of userEntries) {
    if (entry.schoolMaterialId) {
      excludedMaterialIds.add(entry.schoolMaterialId);
    }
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

  const hasPreferences =
    preferredAuthors.size > 0 ||
    preferredDewey3.size > 0 ||
    preferredDewey1.size > 0;

  // Score available school books not already in user's reading list
  const rankedPersonalized: Array<{
    row: MaterialCatalogSummaryRow;
    tier: number;
    weight: number;
    reasonLabel: string;
  }> = [];

  for (const mat of materials) {
    if (excludedMaterialIds.has(mat.schoolMaterialId)) {
      continue;
    }
    if (mat.availableCopies <= 0) {
      continue;
    }
    const authorKey = normalizeTextKey(mat.author);
    const d3 = extractDewey3(mat.deweyCode);
    const d1 = extractDewey1(mat.deweyCode);

    if (hasPreferences) {
      if (authorKey && preferredAuthors.has(authorKey)) {
        rankedPersonalized.push({
          row: mat,
          tier: 4,
          weight: preferredAuthors.get(authorKey) ?? 1,
          reasonLabel: "Aynı yazardan",
        });
      } else {
        const similarMatch = findSimilarAuthorMatch(
          mat.author,
          likedAuthorsOrdered,
        );
        if (similarMatch) {
          const matchedKey = normalizeTextKey(similarMatch.matchedLikedAuthor);
          rankedPersonalized.push({
            row: mat,
            tier: 3,
            weight: preferredAuthors.get(matchedKey) ?? 1,
            reasonLabel: `Benzer yazar · ${similarMatch.matchedLikedAuthor} sevenlere`,
          });
        } else if (d3 && preferredDewey3.has(d3)) {
          rankedPersonalized.push({
            row: mat,
            tier: 2,
            weight: preferredDewey3.get(d3) ?? 1,
            reasonLabel: `Dewey ${d3} · Benzer tür`,
          });
        } else if (d1 && preferredDewey1.has(d1)) {
          rankedPersonalized.push({
            row: mat,
            tier: 1,
            weight: preferredDewey1.get(d1) ?? 1,
            reasonLabel: "Sevdiğin türden",
          });
        } else {
          rankedPersonalized.push({
            row: mat,
            tier: 0,
            weight: 0,
            reasonLabel: "Rafta seni bekliyor",
          });
        }
      }
    } else {
      rankedPersonalized.push({
        row: mat,
        tier: 0,
        weight: 0,
        reasonLabel: "Rafta seni bekliyor",
      });
    }
  }

  rankedPersonalized.sort((a, b) => {
    if (b.tier !== a.tier) return b.tier - a.tier;
    if (b.weight !== a.weight) return b.weight - a.weight;
    return b.row.createdAt.getTime() - a.row.createdAt.getTime();
  });

  const personalized = rankedPersonalized
    .slice(0, 6)
    .map((item) => toDiscoverItem(item.row, item.reasonLabel));

  // 2. Popular in school (anonymized aggregate loan + reading_entries counts)
  const activityByMaterial = new Map<string, number>();
  for (const r of recentLoanCounts) {
    activityByMaterial.set(
      r.schoolMaterialId,
      (activityByMaterial.get(r.schoolMaterialId) ?? 0) + Number(r.cnt ?? 0),
    );
  }
  for (const r of readingEntryCounts) {
    if (!r.schoolMaterialId) continue;
    activityByMaterial.set(
      r.schoolMaterialId,
      (activityByMaterial.get(r.schoolMaterialId) ?? 0) + Number(r.cnt ?? 0),
    );
  }

  const popularInSchool = [...materials]
    .map((row) => ({
      row,
      count: activityByMaterial.get(row.schoolMaterialId) ?? 0,
    }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return b.row.createdAt.getTime() - a.row.createdAt.getTime();
    })
    .slice(0, 6)
    .map((entry) =>
      toDiscoverItem(
        entry.row,
        entry.count >= 2 ? "Okulda çok ilgi görüyor" : "Okulda okunuyor",
        entry.count,
      ),
    );

  // 3. Recently added active school materials
  const recentlyAdded = [...materials]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, 6)
    .map((row) => toDiscoverItem(row, "Yeni eklendi"));

  return {
    personalized,
    popularInSchool,
    recentlyAdded,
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
      coverDataUrl: schoolMaterials.coverDataUrl,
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
      schoolMaterials.coverDataUrl,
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
      coverDataUrl: match.coverDataUrl ?? null,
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

export async function updateSocialOptIn(
  db: FarabiDatabase,
  actor: ReadingActor,
  socialOptIn: boolean,
): Promise<SocialStatusDto> {
  const schoolEnabled = await getSchoolSocialEnabled(db, actor.schoolId);
  if (!schoolEnabled) {
    throw new AppError(
      403,
      "SOCIAL_DISABLED_BY_SCHOOL",
      "Okul yönetimi öğrenci okuma akışı özelliğini devre dışı bırakmıştır.",
    );
  }

  const now = new Date();
  await db
    .insert(readingSocialProfiles)
    .values({
      schoolId: actor.schoolId,
      userId: actor.userId,
      socialOptIn,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [readingSocialProfiles.schoolId, readingSocialProfiles.userId],
      set: {
        socialOptIn,
        updatedAt: now,
      },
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

  let targetUserIds: string[] = [];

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
