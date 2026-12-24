import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  sql,
} from "drizzle-orm";
import {
  ISBN_REQUIRED_MESSAGE,
  computeReadingProgressPercent,
  type CreateReadingEntryParsed,
  type CreateReadingJournalParsed,
  type MaterialType,
  type ReadingDashboardDto,
  type ReadingEntriesListResponse,
  type ReadingEntryDto,
  type ReadingGoalDto,
  type ReadingJournalDto,
  type ReadingJournalType,
  type ReadingShelf,
  type RecentlyReturnedPromptDto,
  type UpdateReadingEntryInput,
} from "@farabi/shared";
import {
  catalogRecords,
  copies,
  loans,
  readingEntries,
  readingGoals,
  readingJournals,
  readingProgressLogs,
  schoolMaterials,
  students,
  type FarabiDatabase,
} from "../../db/index";
import { AppError } from "../../errors";
import { isKnownIsbn } from "../book-metadata/service";
import { coverFields, loanWasReturned } from "../inventory-helpers";

export interface ReadingActor {
  readonly schoolId: string;
  readonly userId: string;
}

interface RawEntryJoined {
  id: string;
  schoolMaterialId: string | null;
  customTitle: string | null;
  customAuthor: string | null;
  customIsbn: string | null;
  customPublisher: string | null;
  customPublishedYear: number | null;
  isbnUnverified: boolean;
  shelf: string;
  currentPage: number;
  totalPages: number | null;
  rating: number | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  materialTitle: string | null;
  materialAuthor: string | null;
  materialIsbn: string | null;
  materialPublisher: string | null;
  materialPublishedYear: number | null;
  materialDeweyCode: string | null;
  materialType: MaterialType | null;
  materialPageCount: number | null;
  coverVersion: string | null;
}

function mapEntryDto(
  row: RawEntryJoined,
  journalCount: number,
): ReadingEntryDto {
  const effectiveTotalPages = row.totalPages ?? row.materialPageCount ?? null;
  return {
    id: row.id,
    schoolMaterialId: row.schoolMaterialId,
    title: row.materialTitle ?? row.customTitle ?? "İsimsiz Kitap",
    author: row.materialAuthor ?? row.customAuthor ?? null,
    isbn: row.materialIsbn ?? (row.customIsbn || null),
    isbnUnverified: row.isbnUnverified,
    publisher: row.materialPublisher ?? row.customPublisher,
    publishedYear: row.materialPublishedYear ?? row.customPublishedYear,
    deweyCode: row.materialDeweyCode ?? null,
    materialType: row.materialType ?? null,
    ...coverFields(row.coverVersion),
    isCustom: row.schoolMaterialId === null,
    shelf: row.shelf as ReadingShelf,
    currentPage: row.currentPage,
    totalPages: row.totalPages,
    effectiveTotalPages,
    progressPercent: computeReadingProgressPercent(
      row.currentPage,
      effectiveTotalPages,
    ),
    rating: row.rating,
    journalCount,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapJournalDto(row: {
  id: string;
  readingEntryId: string;
  entryType: string;
  pageNumber: number | null;
  content: string;
  createdAt: Date;
  updatedAt: Date;
}): ReadingJournalDto {
  return {
    id: row.id,
    readingEntryId: row.readingEntryId,
    entryType: row.entryType as ReadingJournalType,
    pageNumber: row.pageNumber,
    content: row.content,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const ENTRY_SELECT_FIELDS = {
  id: readingEntries.id,
  schoolMaterialId: readingEntries.schoolMaterialId,
  customTitle: readingEntries.customTitle,
  customAuthor: readingEntries.customAuthor,
  customIsbn: readingEntries.customIsbn,
  customPublisher: readingEntries.customPublisher,
  customPublishedYear: readingEntries.customPublishedYear,
  isbnUnverified: readingEntries.isbnUnverified,
  shelf: readingEntries.shelf,
  currentPage: readingEntries.currentPage,
  totalPages: readingEntries.totalPages,
  rating: readingEntries.rating,
  startedAt: readingEntries.startedAt,
  finishedAt: readingEntries.finishedAt,
  createdAt: readingEntries.createdAt,
  updatedAt: readingEntries.updatedAt,
  materialTitle: catalogRecords.title,
  materialAuthor: catalogRecords.author,
  materialIsbn: catalogRecords.isbn,
  materialPublisher: catalogRecords.publisher,
  materialPublishedYear: catalogRecords.publicationYear,
  materialDeweyCode: catalogRecords.deweyCode,
  materialType: catalogRecords.materialType,
  materialPageCount: catalogRecords.pageCount,
  coverVersion: schoolMaterials.coverVersion,
} as const;

async function getJournalCountsMap(
  db: FarabiDatabase,
  actor: ReadingActor,
  entryIds: readonly string[],
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (entryIds.length === 0) {
    return map;
  }

  const rows = await db
    .select({
      readingEntryId: readingJournals.readingEntryId,
      cnt: sql<number>`count(*)::int`,
    })
    .from(readingJournals)
    .where(
      and(
        eq(readingJournals.schoolId, actor.schoolId),
        eq(readingJournals.userId, actor.userId),
        inArray(readingJournals.readingEntryId, [...entryIds]),
      ),
    )
    .groupBy(readingJournals.readingEntryId);

  for (const r of rows) {
    map.set(r.readingEntryId, Number(r.cnt ?? 0));
  }
  return map;
}

async function getShelfCounts(
  db: FarabiDatabase,
  actor: ReadingActor,
): Promise<{
  currentlyReading: number;
  wantToRead: number;
  read: number;
  dnf: number;
}> {
  const rows = await db
    .select({
      shelf: readingEntries.shelf,
      cnt: sql<number>`count(*)::int`,
    })
    .from(readingEntries)
    .where(
      and(
        eq(readingEntries.schoolId, actor.schoolId),
        eq(readingEntries.userId, actor.userId),
      ),
    )
    .groupBy(readingEntries.shelf);

  const counts = {
    currentlyReading: 0,
    wantToRead: 0,
    read: 0,
    dnf: 0,
  };
  for (const r of rows) {
    const n = Number(r.cnt ?? 0);
    if (r.shelf === "currently_reading") counts.currentlyReading = n;
    else if (r.shelf === "want_to_read") counts.wantToRead = n;
    else if (r.shelf === "read") counts.read = n;
    else if (r.shelf === "dnf") counts.dnf = n;
  }
  return counts;
}

async function fetchEntryDtoById(
  db: FarabiDatabase,
  actor: ReadingActor,
  entryId: string,
): Promise<ReadingEntryDto> {
  const [row] = await db
    .select(ENTRY_SELECT_FIELDS)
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
        eq(readingEntries.id, entryId),
      ),
    )
    .limit(1);

  if (!row) {
    throw new AppError(404, "READING_ENTRY_NOT_FOUND", "Okuma kaydı bulunamadı.");
  }

  const journalCounts = await getJournalCountsMap(db, actor, [row.id]);
  return mapEntryDto(row, journalCounts.get(row.id) ?? 0);
}

export async function getReadingDashboard(
  db: FarabiDatabase,
  actor: ReadingActor,
  year: number,
): Promise<ReadingDashboardDto> {
  const now = new Date();
  const monthStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
  );
  const nextMonthStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
  );
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const nextYearStart = new Date(Date.UTC(year + 1, 0, 1));
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const [currentlyReadingRows, shelfCounts] = await Promise.all([
    db
      .select(ENTRY_SELECT_FIELDS)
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
          eq(readingEntries.shelf, "currently_reading"),
        ),
      )
      .orderBy(desc(readingEntries.updatedAt)),
    getShelfCounts(db, actor),
  ]);

  const journalCounts = await getJournalCountsMap(
    db,
    actor,
    currentlyReadingRows.map((r) => r.id),
  );

  const currentlyReading = currentlyReadingRows.map((row) =>
    mapEntryDto(row, journalCounts.get(row.id) ?? 0),
  );

  // This month stats
  const [monthBooksRow] = await db
    .select({ cnt: sql<number>`count(*)::int` })
    .from(readingEntries)
    .where(
      and(
        eq(readingEntries.schoolId, actor.schoolId),
        eq(readingEntries.userId, actor.userId),
        eq(readingEntries.shelf, "read"),
        gte(readingEntries.finishedAt, monthStart),
        lt(readingEntries.finishedAt, nextMonthStart),
      ),
    );

  const [monthPagesRow] = await db
    .select({
      pages: sql<number>`coalesce(sum(greatest(${readingProgressLogs.pagesDelta}, 0)), 0)::int`,
    })
    .from(readingProgressLogs)
    .where(
      and(
        eq(readingProgressLogs.schoolId, actor.schoolId),
        eq(readingProgressLogs.userId, actor.userId),
        gte(readingProgressLogs.loggedAt, monthStart),
        lt(readingProgressLogs.loggedAt, nextMonthStart),
      ),
    );

  // All-time stats (sum positive progress logs; plus current_page for entries with no logs)
  const [allTimePagesRow] = await db
    .select({
      pages: sql<number>`coalesce(sum(greatest(${readingProgressLogs.pagesDelta}, 0)), 0)::int`,
    })
    .from(readingProgressLogs)
    .where(
      and(
        eq(readingProgressLogs.schoolId, actor.schoolId),
        eq(readingProgressLogs.userId, actor.userId),
      ),
    );

  const unloggedPagesRes = await db.execute<{ pages: number }>(sql`
    SELECT coalesce(sum(re.current_page), 0)::int AS pages
    FROM reading_entries re
    WHERE re.school_id = ${actor.schoolId}
      AND re.user_id = ${actor.userId}
      AND re.current_page > 0
      AND NOT EXISTS (
        SELECT 1 FROM reading_progress_logs rpl
        WHERE rpl.school_id = re.school_id
          AND rpl.user_id = re.user_id
          AND rpl.reading_entry_id = re.id
      )
  `);
  const unloggedPages = Number(unloggedPagesRes.rows[0]?.pages ?? 0);

  const [totalJournalsRow] = await db
    .select({ cnt: sql<number>`count(*)::int` })
    .from(readingJournals)
    .where(
      and(
        eq(readingJournals.schoolId, actor.schoolId),
        eq(readingJournals.userId, actor.userId),
      ),
    );

  // Annual goal & completed books in requested year
  const [yearCompletedRow] = await db
    .select({ cnt: sql<number>`count(*)::int` })
    .from(readingEntries)
    .where(
      and(
        eq(readingEntries.schoolId, actor.schoolId),
        eq(readingEntries.userId, actor.userId),
        eq(readingEntries.shelf, "read"),
        gte(readingEntries.finishedAt, yearStart),
        lt(readingEntries.finishedAt, nextYearStart),
      ),
    );
  const completedBooksThisYear = Number(yearCompletedRow?.cnt ?? 0);

  const [goalRow] = await db
    .select()
    .from(readingGoals)
    .where(
      and(
        eq(readingGoals.schoolId, actor.schoolId),
        eq(readingGoals.userId, actor.userId),
        eq(readingGoals.goalYear, year),
      ),
    )
    .limit(1);

  const goal: ReadingGoalDto | null = goalRow
    ? {
        goalYear: goalRow.goalYear,
        targetBooks: goalRow.targetBooks,
        completedBooksThisYear,
        progressPercent:
          computeReadingProgressPercent(
            completedBooksThisYear,
            goalRow.targetBooks,
          ) ?? 0,
        updatedAt: goalRow.updatedAt.toISOString(),
      }
    : null;

  // Recently returned prompts (up to 3 returned loans in last 30 days not yet marked 'read')
  const recentlyReturnedPrompts: RecentlyReturnedPromptDto[] = [];
  const [studentRecord] = await db
    .select({ id: students.id })
    .from(students)
    .where(
      and(
        eq(students.schoolId, actor.schoolId),
        eq(students.userId, actor.userId),
      ),
    )
    .limit(1);

  if (studentRecord) {
    const returnedRows = await db
      .select({
        schoolMaterialId: copies.schoolMaterialId,
        title: catalogRecords.title,
        author: catalogRecords.author,
        deweyCode: catalogRecords.deweyCode,
        materialType: catalogRecords.materialType,
        pageCount: catalogRecords.pageCount,
        returnedAt: loans.returnedAt,
      })
      .from(loans)
      .innerJoin(
        copies,
        and(eq(copies.schoolId, loans.schoolId), eq(copies.id, loans.copyId)),
      )
      .innerJoin(
        schoolMaterials,
        and(
          eq(schoolMaterials.schoolId, copies.schoolId),
          eq(schoolMaterials.id, copies.schoolMaterialId),
        ),
      )
      .innerJoin(
        catalogRecords,
        eq(catalogRecords.id, schoolMaterials.catalogRecordId),
      )
      .where(
        and(
          eq(loans.schoolId, actor.schoolId),
          eq(loans.studentId, studentRecord.id),
          loanWasReturned,
          gte(loans.returnedAt, thirtyDaysAgo),
        ),
      )
      .orderBy(desc(loans.returnedAt))
      .limit(12);

    if (returnedRows.length > 0) {
      const materialIds = Array.from(
        new Set(returnedRows.map((r) => r.schoolMaterialId)),
      );
      const readRows = await db
        .select({ schoolMaterialId: readingEntries.schoolMaterialId })
        .from(readingEntries)
        .where(
          and(
            eq(readingEntries.schoolId, actor.schoolId),
            eq(readingEntries.userId, actor.userId),
            eq(readingEntries.shelf, "read"),
            inArray(readingEntries.schoolMaterialId, materialIds),
          ),
        );
      const alreadyReadSet = new Set(
        readRows
          .map((r) => r.schoolMaterialId)
          .filter((id): id is string => id !== null),
      );
      const seen = new Set<string>();
      for (const r of returnedRows) {
        if (
          !r.returnedAt ||
          alreadyReadSet.has(r.schoolMaterialId) ||
          seen.has(r.schoolMaterialId)
        ) {
          continue;
        }
        seen.add(r.schoolMaterialId);
        recentlyReturnedPrompts.push({
          schoolMaterialId: r.schoolMaterialId,
          title: r.title,
          author: r.author,
          deweyCode: r.deweyCode,
          materialType: r.materialType,
          pageCount: r.pageCount,
          returnedAt: r.returnedAt.toISOString(),
        });
        if (recentlyReturnedPrompts.length >= 3) {
          break;
        }
      }
    }
  }

  // KVKK-safe aggregated active class highlight for current month (zero student names/PII)
  const topClassRows = await db
    .select({
      grade: students.grade,
      section: students.section,
      completedLoans: sql<number>`count(*)::int`,
    })
    .from(loans)
    .innerJoin(
      students,
      and(
        eq(students.schoolId, loans.schoolId),
        eq(students.id, loans.studentId),
      ),
    )
    .where(
      and(
        eq(loans.schoolId, actor.schoolId),
        loanWasReturned,
        gte(loans.returnedAt, monthStart),
        lt(loans.returnedAt, nextMonthStart),
      ),
    )
    .groupBy(students.grade, students.section)
    .orderBy(
      sql`count(*) desc`,
      students.grade,
      students.section,
    )
    .limit(1);

  const topClassRow = topClassRows[0];
  const topActiveClassThisMonth =
    topClassRow && Number(topClassRow.completedLoans) > 0
      ? {
          grade: topClassRow.grade,
          section: topClassRow.section || null,
          completedLoans: Number(topClassRow.completedLoans),
        }
      : null;

  return {
    year,
    currentlyReading,
    statsThisMonth: {
      booksFinished: Number(monthBooksRow?.cnt ?? 0),
      pagesRead: Math.max(0, Number(monthPagesRow?.pages ?? 0)),
    },
    statsAllTime: {
      totalBooksRead: shelfCounts.read,
      totalPagesRead: Math.max(
        0,
        Number(allTimePagesRow?.pages ?? 0) + unloggedPages,
      ),
      totalJournalEntries: Number(totalJournalsRow?.cnt ?? 0),
      shelfCounts,
    },
    goal,
    completedBooksThisYear,
    recentlyReturnedPrompts,
    topActiveClassThisMonth,
  };
}

export async function listReadingEntries(
  db: FarabiDatabase,
  actor: ReadingActor,
  shelfFilter: "all" | ReadingShelf,
): Promise<ReadingEntriesListResponse> {
  const conditions = [
    eq(readingEntries.schoolId, actor.schoolId),
    eq(readingEntries.userId, actor.userId),
  ];
  if (shelfFilter !== "all") {
    conditions.push(eq(readingEntries.shelf, shelfFilter));
  }

  const [rows, shelfCounts] = await Promise.all([
    db
      .select(ENTRY_SELECT_FIELDS)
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
      .where(and(...conditions))
      .orderBy(desc(readingEntries.updatedAt)),
    getShelfCounts(db, actor),
  ]);

  const journalCounts = await getJournalCountsMap(
    db,
    actor,
    rows.map((r) => r.id),
  );

  return {
    items: rows.map((row) =>
      mapEntryDto(row, journalCounts.get(row.id) ?? 0),
    ),
    shelfCounts,
  };
}

export async function createOrUpsertReadingEntry(
  db: FarabiDatabase,
  actor: ReadingActor,
  input: CreateReadingEntryParsed,
): Promise<ReadingEntryDto> {
  const entryId = await db.transaction(async (tx) => {
    const now = new Date();
    let materialPageCount: number | null = null;

    if (input.schoolMaterialId) {
      const [material] = await tx
        .select({
          id: schoolMaterials.id,
          pageCount: catalogRecords.pageCount,
        })
        .from(schoolMaterials)
        .innerJoin(
          catalogRecords,
          eq(catalogRecords.id, schoolMaterials.catalogRecordId),
        )
        .where(
          and(
            eq(schoolMaterials.schoolId, actor.schoolId),
            eq(schoolMaterials.id, input.schoolMaterialId),
            isNull(schoolMaterials.deletedAt),
          ),
        )
        .limit(1);

      if (!material) {
        throw new AppError(
          404,
          "MATERIAL_NOT_FOUND",
          "Materyal kaydı bulunamadı.",
        );
      }
      materialPageCount = material.pageCount ?? null;

      // Check existing entry for this (school, user, material)
      const [existing] = await tx
        .select()
        .from(readingEntries)
        .where(
          and(
            eq(readingEntries.schoolId, actor.schoolId),
            eq(readingEntries.userId, actor.userId),
            eq(readingEntries.schoolMaterialId, input.schoolMaterialId),
          ),
        )
        .limit(1);

      if (existing) {
        const nextTotalPages =
          input.totalPages !== undefined
            ? input.totalPages
            : existing.totalPages ?? materialPageCount;
        let nextCurrentPage =
          input.currentPage !== undefined
            ? input.currentPage
            : existing.currentPage;

        if (
          input.shelf === "read" &&
          nextTotalPages !== null &&
          nextCurrentPage < nextTotalPages
        ) {
          nextCurrentPage = nextTotalPages;
        }
        if (nextTotalPages !== null && nextCurrentPage > nextTotalPages) {
          throw new AppError(
            400,
            "VALIDATION_ERROR",
            "Mevcut sayfa, toplam sayfa sayısından büyük olamaz.",
          );
        }

        const nextStartedAt =
          input.shelf === "currently_reading" && !existing.startedAt
            ? now
            : existing.startedAt;
        const nextFinishedAt =
          input.shelf === "read"
            ? existing.finishedAt ?? now
            : existing.finishedAt;

        await tx
          .update(readingEntries)
          .set({
            shelf: input.shelf,
            currentPage: nextCurrentPage,
            totalPages: nextTotalPages,
            rating:
              input.rating !== undefined ? input.rating : existing.rating,
            startedAt: nextStartedAt,
            finishedAt: nextFinishedAt,
            updatedAt: now,
          })
          .where(
            and(
              eq(readingEntries.schoolId, actor.schoolId),
              eq(readingEntries.userId, actor.userId),
              eq(readingEntries.id, existing.id),
            ),
          );

        if (nextCurrentPage !== existing.currentPage) {
          await tx.insert(readingProgressLogs).values({
            schoolId: actor.schoolId,
            userId: actor.userId,
            readingEntryId: existing.id,
            previousPage: existing.currentPage,
            newPage: nextCurrentPage,
            pagesDelta: nextCurrentPage - existing.currentPage,
            loggedAt: now,
          });
        }

        return existing.id;
      }
    }

    const totalPages =
      input.totalPages !== undefined ? input.totalPages : materialPageCount;
    let currentPage = input.currentPage ?? 0;

    if (input.shelf === "read" && totalPages !== null && currentPage < totalPages) {
      currentPage = totalPages;
    }
    if (totalPages !== null && currentPage > totalPages) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Mevcut sayfa, toplam sayfa sayısından büyük olamaz.",
      );
    }

    const customIsbn = input.schoolMaterialId ? null : input.customIsbn;
    const [inserted] = await tx
      .insert(readingEntries)
      .values({
        schoolId: actor.schoolId,
        userId: actor.userId,
        schoolMaterialId: input.schoolMaterialId ?? null,
        customTitle: input.schoolMaterialId ? null : (input.customTitle ?? null),
        customAuthor: input.schoolMaterialId
          ? null
          : (input.customAuthor ?? null),
        customIsbn,
        isbnUnverified:
          customIsbn !== null &&
          !(await isKnownIsbn(tx, actor.schoolId, customIsbn)),
        customPublisher: input.schoolMaterialId
          ? null
          : input.customPublisher || null,
        customPublishedYear: input.schoolMaterialId
          ? null
          : (input.customPublishedYear ?? null),
        shelf: input.shelf,
        currentPage,
        totalPages,
        rating: input.rating ?? null,
        startedAt: input.shelf === "currently_reading" ? now : null,
        finishedAt: input.shelf === "read" ? now : null,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: readingEntries.id });

    if (!inserted) {
      throw new AppError(
        500,
        "READING_ENTRY_CREATE_FAILED",
        "Okuma kaydı oluşturulamadı.",
      );
    }

    if (currentPage > 0) {
      await tx.insert(readingProgressLogs).values({
        schoolId: actor.schoolId,
        userId: actor.userId,
        readingEntryId: inserted.id,
        previousPage: 0,
        newPage: currentPage,
        pagesDelta: currentPage,
        loggedAt: now,
      });
    }

    return inserted.id;
  });

  return fetchEntryDtoById(db, actor, entryId);
}

export async function updateReadingEntry(
  db: FarabiDatabase,
  actor: ReadingActor,
  entryId: string,
  input: UpdateReadingEntryInput,
): Promise<ReadingEntryDto> {
  await db.transaction(async (tx) => {
    const now = new Date();
    const [existing] = await tx
      .select({
        id: readingEntries.id,
        schoolMaterialId: readingEntries.schoolMaterialId,
        customTitle: readingEntries.customTitle,
        customAuthor: readingEntries.customAuthor,
        customIsbn: readingEntries.customIsbn,
        shelf: readingEntries.shelf,
        currentPage: readingEntries.currentPage,
        totalPages: readingEntries.totalPages,
        rating: readingEntries.rating,
        startedAt: readingEntries.startedAt,
        finishedAt: readingEntries.finishedAt,
        materialPageCount: catalogRecords.pageCount,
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
          eq(readingEntries.id, entryId),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new AppError(
        404,
        "READING_ENTRY_NOT_FOUND",
        "Okuma kaydı bulunamadı.",
      );
    }

    const nextShelf = input.shelf ?? (existing.shelf as ReadingShelf);
    const nextTotalPages =
      input.totalPages !== undefined ? input.totalPages : existing.totalPages;
    const effectiveTotalPages =
      nextTotalPages ?? existing.materialPageCount ?? null;

    let nextCurrentPage =
      input.currentPage !== undefined
        ? input.currentPage
        : existing.currentPage;

    if (
      nextShelf === "read" &&
      input.shelf === "read" &&
      effectiveTotalPages !== null &&
      nextCurrentPage < effectiveTotalPages
    ) {
      nextCurrentPage = effectiveTotalPages;
    }

    if (effectiveTotalPages !== null && nextCurrentPage > effectiveTotalPages) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Mevcut sayfa, toplam sayfa sayısından büyük olamaz.",
      );
    }

    const nextStartedAt =
      nextShelf === "currently_reading" && !existing.startedAt
        ? now
        : existing.startedAt;
    const nextFinishedAt =
      nextShelf === "read" ? (existing.finishedAt ?? now) : existing.finishedAt;

    const isPersonalEntry = existing.schoolMaterialId === null;
    const nextCustomTitle =
      isPersonalEntry && input.customTitle !== undefined
        ? input.customTitle
        : existing.customTitle;
    const nextCustomAuthor =
      isPersonalEntry && input.customAuthor !== undefined
        ? input.customAuthor === ""
          ? null
          : input.customAuthor
        : existing.customAuthor;
    const newIsbn = isPersonalEntry ? input.customIsbn : undefined;
    // Entries from before the ISBN was required may stay without one, but none may lose it.
    if (newIsbn === null && existing.customIsbn) {
      throw new AppError(400, "ISBN_REQUIRED", ISBN_REQUIRED_MESSAGE);
    }

    await tx
      .update(readingEntries)
      .set({
        customTitle: nextCustomTitle,
        customAuthor: nextCustomAuthor,
        ...(newIsbn
          ? {
              customIsbn: newIsbn,
              isbnUnverified: !(await isKnownIsbn(tx, actor.schoolId, newIsbn)),
            }
          : {}),
        ...(isPersonalEntry && input.customPublisher !== undefined
          ? { customPublisher: input.customPublisher || null }
          : {}),
        ...(isPersonalEntry && input.customPublishedYear !== undefined
          ? { customPublishedYear: input.customPublishedYear }
          : {}),
        shelf: nextShelf,
        currentPage: nextCurrentPage,
        totalPages: nextTotalPages,
        rating: input.rating !== undefined ? input.rating : existing.rating,
        startedAt: nextStartedAt,
        finishedAt: nextFinishedAt,
        updatedAt: now,
      })
      .where(
        and(
          eq(readingEntries.schoolId, actor.schoolId),
          eq(readingEntries.userId, actor.userId),
          eq(readingEntries.id, entryId),
        ),
      );

    if (nextCurrentPage !== existing.currentPage) {
      await tx.insert(readingProgressLogs).values({
        schoolId: actor.schoolId,
        userId: actor.userId,
        readingEntryId: entryId,
        previousPage: existing.currentPage,
        newPage: nextCurrentPage,
        pagesDelta: nextCurrentPage - existing.currentPage,
        loggedAt: now,
      });
    }
  });

  return fetchEntryDtoById(db, actor, entryId);
}

export async function deleteReadingEntry(
  db: FarabiDatabase,
  actor: ReadingActor,
  entryId: string,
): Promise<void> {
  const deleted = await db
    .delete(readingEntries)
    .where(
      and(
        eq(readingEntries.schoolId, actor.schoolId),
        eq(readingEntries.userId, actor.userId),
        eq(readingEntries.id, entryId),
      ),
    )
    .returning({ id: readingEntries.id });

  if (deleted.length === 0) {
    throw new AppError(
      404,
      "READING_ENTRY_NOT_FOUND",
      "Okuma kaydı bulunamadı.",
    );
  }
}

export async function listReadingJournals(
  db: FarabiDatabase,
  actor: ReadingActor,
  entryId: string,
): Promise<ReadingJournalDto[]> {
  // Strictly verify ownership of the parent entry first (returns 404 for non-owners/other schools)
  const [entry] = await db
    .select({ id: readingEntries.id })
    .from(readingEntries)
    .where(
      and(
        eq(readingEntries.schoolId, actor.schoolId),
        eq(readingEntries.userId, actor.userId),
        eq(readingEntries.id, entryId),
      ),
    )
    .limit(1);

  if (!entry) {
    throw new AppError(
      404,
      "READING_ENTRY_NOT_FOUND",
      "Okuma kaydı bulunamadı.",
    );
  }

  const rows = await db
    .select()
    .from(readingJournals)
    .where(
      and(
        eq(readingJournals.schoolId, actor.schoolId),
        eq(readingJournals.userId, actor.userId),
        eq(readingJournals.readingEntryId, entryId),
      ),
    )
    .orderBy(desc(readingJournals.createdAt));

  return rows.map(mapJournalDto);
}

export async function createReadingJournal(
  db: FarabiDatabase,
  actor: ReadingActor,
  entryId: string,
  input: CreateReadingJournalParsed,
): Promise<ReadingJournalDto> {
  const [entry] = await db
    .select({ id: readingEntries.id })
    .from(readingEntries)
    .where(
      and(
        eq(readingEntries.schoolId, actor.schoolId),
        eq(readingEntries.userId, actor.userId),
        eq(readingEntries.id, entryId),
      ),
    )
    .limit(1);

  if (!entry) {
    throw new AppError(
      404,
      "READING_ENTRY_NOT_FOUND",
      "Okuma kaydı bulunamadı.",
    );
  }

  const [inserted] = await db
    .insert(readingJournals)
    .values({
      schoolId: actor.schoolId,
      userId: actor.userId,
      readingEntryId: entryId,
      entryType: input.entryType,
      pageNumber: input.pageNumber ?? null,
      content: input.content,
    })
    .returning();

  if (!inserted) {
    throw new AppError(
      500,
      "READING_JOURNAL_CREATE_FAILED",
      "Günlük notu kaydedilemedi.",
    );
  }

  return mapJournalDto(inserted);
}

export async function deleteReadingJournal(
  db: FarabiDatabase,
  actor: ReadingActor,
  journalId: string,
): Promise<void> {
  const deleted = await db
    .delete(readingJournals)
    .where(
      and(
        eq(readingJournals.schoolId, actor.schoolId),
        eq(readingJournals.userId, actor.userId),
        eq(readingJournals.id, journalId),
      ),
    )
    .returning({ id: readingJournals.id });

  if (deleted.length === 0) {
    throw new AppError(
      404,
      "READING_JOURNAL_NOT_FOUND",
      "Günlük notu bulunamadı.",
    );
  }
}

export async function upsertReadingGoal(
  db: FarabiDatabase,
  actor: ReadingActor,
  year: number,
  targetBooks: number,
): Promise<ReadingGoalDto> {
  const now = new Date();
  const [row] = await db
    .insert(readingGoals)
    .values({
      schoolId: actor.schoolId,
      userId: actor.userId,
      goalYear: year,
      targetBooks,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        readingGoals.schoolId,
        readingGoals.userId,
        readingGoals.goalYear,
      ],
      set: {
        targetBooks,
        updatedAt: now,
      },
    })
    .returning();

  if (!row) {
    throw new AppError(
      500,
      "READING_GOAL_SAVE_FAILED",
      "Okuma hedefi kaydedilemedi.",
    );
  }

  const yearStart = new Date(Date.UTC(year, 0, 1));
  const nextYearStart = new Date(Date.UTC(year + 1, 0, 1));
  const [completedRow] = await db
    .select({ cnt: sql<number>`count(*)::int` })
    .from(readingEntries)
    .where(
      and(
        eq(readingEntries.schoolId, actor.schoolId),
        eq(readingEntries.userId, actor.userId),
        eq(readingEntries.shelf, "read"),
        gte(readingEntries.finishedAt, yearStart),
        lt(readingEntries.finishedAt, nextYearStart),
      ),
    );

  const completedBooksThisYear = Number(completedRow?.cnt ?? 0);
  return {
    goalYear: row.goalYear,
    targetBooks: row.targetBooks,
    completedBooksThisYear,
    progressPercent:
      computeReadingProgressPercent(completedBooksThisYear, row.targetBooks) ??
      0,
    updatedAt: row.updatedAt.toISOString(),
  };
}
