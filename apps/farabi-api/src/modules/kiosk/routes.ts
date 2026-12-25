import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  kioskSearchQuerySchema,
  parseBarcode,
  type KioskMaterialItem,
  type KioskOverviewDto,
  type KioskSearchResponse,
  type KioskShelfCopy,
  type KioskShelfResponse,
  type MaterialShelfSummaryItem,
} from "@farabi/shared";
import {
  catalogRecords,
  copies,
  libraryUnits,
  loans,
  schoolMaterials,
  schools,
  shelfLocations,
  type FarabiDatabase,
} from "../../db/index";
import { AppError } from "../../errors";
import { sendCover } from "../catalog/cover-image";
import {
  coverFields,
  escapeIlikePattern,
  parseUuidParam,
  searchMatches,
} from "../inventory-helpers";

/** PostgreSQL text cannot hold a NUL byte: a query that contains one ends in an error. */
async function rejectNulBytes(req: FastifyRequest): Promise<void> {
  if (req.url.includes("%00")) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Adres geçersiz karakter içeriyor.",
    );
  }
}

interface RegisterKioskRoutesDeps {
  db: FarabiDatabase;
}

/**
 * Resolves an active school with kioskEnabled === true by case-insensitive code.
 * Never exposes whether a school exists when kiosk is disabled (uniform 404).
 */
async function resolveKioskSchool(db: FarabiDatabase, rawCode: string) {
  const normalizedCode = rawCode.trim().toUpperCase();
  if (!normalizedCode || normalizedCode.length > 64) {
    throw new AppError(
      404,
      "KIOSK_DISABLED",
      "Kiosk raf bulucu bu okul için aktif değil.",
    );
  }

  const [school] = await db
    .select({
      id: schools.id,
      code: schools.code,
      name: schools.name,
      logoDataUrl: schools.logoDataUrl,
      kioskEnabled: schools.kioskEnabled,
    })
    .from(schools)
    .where(sql`upper(${schools.code}) = ${normalizedCode}`)
    .limit(1);

  if (!school || !school.kioskEnabled) {
    throw new AppError(
      404,
      "KIOSK_DISABLED",
      "Kiosk raf bulucu bu okul için aktif değil.",
    );
  }

  return school;
}

/**
 * Shared kiosk copy visibility rules, aligned with shelf-detail (`getShelfCopies`):
 * only good-condition copies that are either loanable & available or currently on an open loan
 * are visible in public kiosk counts and listings. Lost, withdrawn, reserved, damaged,
 * under_repair, deleted, and non-loanable available copies are excluded everywhere.
 */
const openLoanExists = sql<boolean>`exists (
  select 1 from ${loans}
  where ${loans.copyId} = ${copies.id}
    and ${loans.schoolId} = ${copies.schoolId}
    and ${loans.returnedAt} is null
)`;

const kioskCopyAvailable = and(
  eq(copies.condition, "good"),
  eq(copies.loanStatus, "available"),
  eq(schoolMaterials.isLoanable, true),
)!;

const kioskCopyOnLoan = and(
  eq(copies.condition, "good"),
  eq(copies.loanStatus, "loaned"),
  openLoanExists,
)!;

const kioskCopyVisible = or(kioskCopyAvailable, kioskCopyOnLoan)!;

async function getKioskCopyCountsByMaterialIds(
  db: FarabiDatabase,
  schoolId: string,
  schoolMaterialIds: readonly string[],
): Promise<Map<string, { totalCopies: number; availableCopies: number }>> {
  const countsMap = new Map<
    string,
    { totalCopies: number; availableCopies: number }
  >();
  if (schoolMaterialIds.length === 0) {
    return countsMap;
  }

  const rows = await db
    .select({
      schoolMaterialId: copies.schoolMaterialId,
      totalCopies: sql<number>`count(*)::int`,
      availableCopies: sql<number>`count(*) filter (where ${kioskCopyAvailable})::int`,
    })
    .from(copies)
    .innerJoin(
      schoolMaterials,
      and(
        eq(schoolMaterials.id, copies.schoolMaterialId),
        eq(schoolMaterials.schoolId, copies.schoolId),
        isNull(schoolMaterials.deletedAt),
      ),
    )
    .where(
      and(
        eq(copies.schoolId, schoolId),
        inArray(copies.schoolMaterialId, [...schoolMaterialIds]),
        isNull(copies.deletedAt),
        kioskCopyVisible,
      ),
    )
    .groupBy(copies.schoolMaterialId);

  for (const row of rows) {
    countsMap.set(row.schoolMaterialId, {
      totalCopies: Number(row.totalCopies ?? 0),
      availableCopies: Number(row.availableCopies ?? 0),
    });
  }

  return countsMap;
}

async function getKioskShelfSummariesByMaterialIds(
  db: FarabiDatabase,
  schoolId: string,
  schoolMaterialIds: readonly string[],
): Promise<Map<string, MaterialShelfSummaryItem[]>> {
  const map = new Map<string, MaterialShelfSummaryItem[]>();
  if (schoolMaterialIds.length === 0) {
    return map;
  }

  const rows = await db
    .select({
      schoolMaterialId: copies.schoolMaterialId,
      code: shelfLocations.code,
      label: shelfLocations.label,
      unitName: libraryUnits.name,
      sortOrder: shelfLocations.sortOrder,
      totalCount: sql<number>`count(*)::int`,
      availableCount: sql<number>`count(*) filter (where ${kioskCopyAvailable})::int`,
    })
    .from(copies)
    .innerJoin(
      schoolMaterials,
      and(
        eq(schoolMaterials.id, copies.schoolMaterialId),
        eq(schoolMaterials.schoolId, copies.schoolId),
        isNull(schoolMaterials.deletedAt),
      ),
    )
    .innerJoin(
      shelfLocations,
      and(
        eq(shelfLocations.id, copies.shelfLocationId),
        eq(shelfLocations.schoolId, copies.schoolId),
        eq(shelfLocations.isActive, true),
      ),
    )
    .innerJoin(
      libraryUnits,
      and(
        eq(libraryUnits.id, shelfLocations.libraryUnitId),
        eq(libraryUnits.schoolId, copies.schoolId),
      ),
    )
    .where(
      and(
        eq(copies.schoolId, schoolId),
        inArray(copies.schoolMaterialId, [...schoolMaterialIds]),
        isNull(copies.deletedAt),
        kioskCopyVisible,
      ),
    )
    .groupBy(
      copies.schoolMaterialId,
      shelfLocations.code,
      shelfLocations.label,
      libraryUnits.name,
      shelfLocations.sortOrder,
    )
    .orderBy(shelfLocations.sortOrder, shelfLocations.code);

  for (const row of rows) {
    const existing = map.get(row.schoolMaterialId) ?? [];
    existing.push({
      code: row.code,
      label: row.label ?? null,
      unitName: row.unitName,
      availableCount: Number(row.availableCount ?? 0),
      totalCount: Number(row.totalCount ?? 0),
    });
    map.set(row.schoolMaterialId, existing);
  }

  return map;
}

/** Titles found by name, author, Dewey code or ISBN, or by the asset number of one of their copies. */
async function titleMatches(
  db: FarabiDatabase,
  schoolId: string,
  q: string,
): Promise<SQL> {
  const parsed = parseBarcode(q);
  const pattern = `%${escapeIlikePattern(q)}%`;

  // Match by physical asset code without exposing donorNote or borrowers
  const assetMatchRows = await db
    .selectDistinct({ schoolMaterialId: copies.schoolMaterialId })
    .from(copies)
    .innerJoin(
      schoolMaterials,
      and(
        eq(schoolMaterials.id, copies.schoolMaterialId),
        eq(schoolMaterials.schoolId, copies.schoolId),
        isNull(schoolMaterials.deletedAt),
      ),
    )
    .where(
      and(
        eq(copies.schoolId, schoolId),
        isNull(copies.deletedAt),
        kioskCopyVisible,
        eq(copies.assetNumber, q.trim().toUpperCase()),
      ),
    )
    .limit(5);

  return or(
    searchMatches(catalogRecords.title, pattern),
    searchMatches(catalogRecords.author, pattern),
    searchMatches(catalogRecords.deweyCode, pattern),
    ilike(catalogRecords.isbn, pattern),
    parsed.kind === "ISBN_13"
      ? eq(catalogRecords.isbn, parsed.normalized)
      : undefined,
    assetMatchRows.length > 0
      ? inArray(
          schoolMaterials.id,
          assetMatchRows.map((r) => r.schoolMaterialId),
        )
      : undefined,
  )!;
}

/**
 * The copies that belong on a shelf: those ready to borrow, and those lent out with their return day.
 * Lost, withdrawn, damaged, deleted, not loanable and reserved copies are in neither group.
 * Reads nothing about the borrower: only the due date leaves the loans table.
 */
async function getShelfCopies(
  db: FarabiDatabase,
  schoolId: string,
  shelfCode: string,
  query: { q?: string | undefined; limit: number },
): Promise<Pick<KioskShelfResponse, "available" | "onLoan">> {
  const onThisShelf = and(
    eq(copies.schoolId, schoolId),
    isNull(copies.deletedAt),
    eq(copies.condition, "good"),
    isNull(schoolMaterials.deletedAt),
    eq(shelfLocations.isActive, true),
    eq(shelfLocations.code, shelfCode),
    query.q ? await titleMatches(db, schoolId, query.q) : undefined,
  );
  const ownShelf = and(
    eq(shelfLocations.id, copies.shelfLocationId),
    eq(shelfLocations.schoolId, copies.schoolId),
  );
  const ownMaterial = and(
    eq(schoolMaterials.id, copies.schoolMaterialId),
    eq(schoolMaterials.schoolId, copies.schoolId),
  );
  const openLoan = and(
    eq(loans.copyId, copies.id),
    eq(loans.schoolId, copies.schoolId),
    isNull(loans.returnedAt),
  );
  const bookFields = {
    materialId: schoolMaterials.id,
    title: catalogRecords.title,
    author: catalogRecords.author,
    coverVersion: schoolMaterials.coverVersion,
    shelfCode: shelfLocations.code,
    // Counted before the limit applies.
    total: sql<number>`(count(*) over ())::int`,
  };

  const [availableRows, loanedRows] = await Promise.all([
    db
      .select(bookFields)
      .from(copies)
      .innerJoin(shelfLocations, ownShelf)
      .innerJoin(schoolMaterials, ownMaterial)
      .innerJoin(
        catalogRecords,
        eq(catalogRecords.id, schoolMaterials.catalogRecordId),
      )
      .where(
        and(
          onThisShelf,
          eq(copies.loanStatus, "available"),
          eq(schoolMaterials.isLoanable, true),
        ),
      )
      .orderBy(asc(catalogRecords.title), asc(copies.id))
      .limit(query.limit),
    db
      .select({
        ...bookFields,
        dueDate: sql<string>`to_char(${loans.dueAt} at time zone 'Europe/Istanbul', 'YYYY-MM-DD')`,
      })
      .from(copies)
      .innerJoin(shelfLocations, ownShelf)
      .innerJoin(schoolMaterials, ownMaterial)
      .innerJoin(
        catalogRecords,
        eq(catalogRecords.id, schoolMaterials.catalogRecordId),
      )
      .innerJoin(loans, openLoan)
      .where(and(onThisShelf, eq(copies.loanStatus, "loaned")))
      // By title within a day: the exact due time would give away the order of lending.
      .orderBy(
        sql`(${loans.dueAt} at time zone 'Europe/Istanbul')::date`,
        asc(catalogRecords.title),
        asc(copies.id),
      )
      .limit(query.limit),
  ]);

  const toBook = (row: (typeof availableRows)[number]): KioskShelfCopy => ({
    materialId: row.materialId,
    title: row.title,
    author: row.author,
    ...coverFields(row.coverVersion),
    shelfCode: row.shelfCode,
  });
  return {
    available: {
      items: availableRows.map(toBook),
      total: availableRows[0]?.total ?? 0,
    },
    onLoan: {
      items: loanedRows.map((row) => ({ ...toBook(row), dueDate: row.dueDate })),
      total: loanedRows[0]?.total ?? 0,
    },
  };
}

/**
 * Public READ-ONLY KVKK-safe Break-Time Shelf Finder Kiosk API.
 * Strictly NEVER returns student PII, borrower info, loan IDs or times (a lent
 * copy only has the day it is due back),
 * donorNote (may contain student names), audit logs, or inactive/deleted materials.
 */
export async function registerKioskRoutes(
  app: FastifyInstance,
  deps: RegisterKioskRoutesDeps,
): Promise<void> {
  const { db } = deps;

  app.get<{ Params: { schoolCode: string } }>(
    "/api/v1/kiosk/:schoolCode/overview",
    {
      preValidation: rejectNulBytes,
      config: {
        rateLimit: {
          max: 120,
          timeWindow: "1 minute",
        },
      },
    },
    async (req, reply) => {
      const school = await resolveKioskSchool(db, req.params.schoolCode);

      const [countRow] = await db
        .select({ total: sql<number>`count(*)::int` })
        .from(schoolMaterials)
        .where(
          and(
            eq(schoolMaterials.schoolId, school.id),
            isNull(schoolMaterials.deletedAt),
          ),
        );

      const shelfRows = await db
        .select({
          id: shelfLocations.id,
          code: shelfLocations.code,
          label: shelfLocations.label,
          unitName: libraryUnits.name,
          bookCount: sql<number>`count(distinct ${copies.id}) filter (where ${and(isNotNull(schoolMaterials.id), kioskCopyVisible)})::int`,
        })
        .from(shelfLocations)
        .innerJoin(
          libraryUnits,
          and(
            eq(libraryUnits.id, shelfLocations.libraryUnitId),
            eq(libraryUnits.schoolId, shelfLocations.schoolId),
          ),
        )
        .leftJoin(
          copies,
          and(
            eq(copies.shelfLocationId, shelfLocations.id),
            eq(copies.schoolId, shelfLocations.schoolId),
            isNull(copies.deletedAt),
            eq(copies.condition, "good"),
            inArray(copies.loanStatus, ["available", "loaned"]),
          ),
        )
        .leftJoin(
          schoolMaterials,
          and(
            eq(schoolMaterials.id, copies.schoolMaterialId),
            eq(schoolMaterials.schoolId, copies.schoolId),
            isNull(schoolMaterials.deletedAt),
          ),
        )
        .where(
          and(
            eq(shelfLocations.schoolId, school.id),
            eq(shelfLocations.isActive, true),
          ),
        )
        .groupBy(shelfLocations.id, libraryUnits.name)
        .orderBy(asc(shelfLocations.sortOrder), asc(shelfLocations.code));

      const response: KioskOverviewDto = {
        schoolCode: school.code,
        schoolName: school.name,
        schoolLogoDataUrl: school.logoDataUrl ?? null,
        shelves: shelfRows.map((row) => ({
          id: row.id,
          code: row.code,
          label: row.label ?? null,
          unitName: row.unitName,
          bookCount: Number(row.bookCount ?? 0),
        })),
        totalActiveMaterials: Number(countRow?.total ?? 0),
      };

      return reply.code(200).send(response);
    },
  );

  app.get<{ Params: { schoolCode: string } }>(
    "/api/v1/kiosk/:schoolCode/search",
    {
      preValidation: rejectNulBytes,
      config: {
        rateLimit: {
          max: 180,
          timeWindow: "1 minute",
        },
      },
    },
    async (req, reply) => {
      const school = await resolveKioskSchool(db, req.params.schoolCode);
      const query = kioskSearchQuerySchema.parse(req.query);

      if (query.shelf) {
        const response: KioskShelfResponse = {
          schoolCode: school.code,
          shelfCode: query.shelf,
          ...(await getShelfCopies(db, school.id, query.shelf, query)),
        };
        return reply.code(200).send(response);
      }

      const conditions: SQL[] = [
        eq(schoolMaterials.schoolId, school.id),
        isNull(schoolMaterials.deletedAt),
      ];

      if (query.q) {
        conditions.push(await titleMatches(db, school.id, query.q));
      }

      const whereClause = and(...conditions);

      const [countRow] = await db
        .select({ total: sql<number>`count(*)::int` })
        .from(schoolMaterials)
        .innerJoin(
          catalogRecords,
          eq(catalogRecords.id, schoolMaterials.catalogRecordId),
        )
        .where(whereClause);

      const rows = await db
        .select({
          materialId: schoolMaterials.id,
          title: catalogRecords.title,
          author: catalogRecords.author,
          deweyCode: catalogRecords.deweyCode,
          isbn: catalogRecords.isbn,
          materialType: catalogRecords.materialType,
          coverVersion: schoolMaterials.coverVersion,
        })
        .from(schoolMaterials)
        .innerJoin(
          catalogRecords,
          eq(catalogRecords.id, schoolMaterials.catalogRecordId),
        )
        .where(whereClause)
        .orderBy(desc(schoolMaterials.createdAt), asc(catalogRecords.title))
        .limit(query.limit);

      const materialIds = rows.map((r) => r.materialId);
      const [countsMap, shelvesMap] = await Promise.all([
        getKioskCopyCountsByMaterialIds(db, school.id, materialIds),
        getKioskShelfSummariesByMaterialIds(db, school.id, materialIds),
      ]);

      const items: KioskMaterialItem[] = rows.map((row) => {
        const counts = countsMap.get(row.materialId);
        return {
          materialId: row.materialId,
          title: row.title,
          author: row.author ?? null,
          deweyCode: row.deweyCode ?? null,
          isbn: row.isbn ?? null,
          materialType: row.materialType,
          ...coverFields(row.coverVersion),
          availableCopies: counts?.availableCopies ?? 0,
          totalCopies: counts?.totalCopies ?? 0,
          shelves: shelvesMap.get(row.materialId) ?? [],
        };
      });

      const response: KioskSearchResponse = {
        schoolCode: school.code,
        items,
        total: Number(countRow?.total ?? items.length),
      };

      return reply.code(200).send(response);
    },
  );

  app.get<{
    Params: { schoolCode: string; materialId: string };
    Querystring: { v?: string };
  }>(
    "/api/v1/kiosk/:schoolCode/materials/:materialId/cover",
    {
      preValidation: rejectNulBytes,
      config: {
        rateLimit: {
          // One search shows up to 48 covers.
          max: 1200,
          timeWindow: "1 minute",
        },
      },
    },
    async (req, reply) => {
      const school = await resolveKioskSchool(db, req.params.schoolCode);
      const materialId = parseUuidParam(req.params.materialId, "materyal");
      return sendCover(db, req, reply, {
        schoolId: school.id,
        materialId,
        includeRemovedTitles: false,
      });
    },
  );
}
