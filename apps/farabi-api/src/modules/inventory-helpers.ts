import {
  and,
  eq,
  inArray,
  isNull,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";
import type {
  CopyDetailDto,
  MaterialCoverResponse,
  MaterialShelfSummaryItem,
  MaterialSummaryDto,
} from "@farabi/shared";
import {
  auditLogs,
  catalogRecords,
  copies,
  libraryUnits,
  schoolMaterials,
  shelfLocations,
  students,
  type FarabiDatabase,
} from "../db/index";
import { AppError } from "../errors";

const uuidSchema = z.string().uuid();

export type DbOrTx = Pick<
  FarabiDatabase,
  "select" | "insert" | "update" | "delete" | "execute"
>;

export function parseUuidParam(raw: string, entityLabelTr: string): string {
  const parsed = uuidSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      `Geçersiz ${entityLabelTr} kimliği.`,
    );
  }
  return parsed.data;
}

function hasPgErrorCode(err: unknown, codes: readonly string[]): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  if (
    "code" in err &&
    typeof err.code === "string" &&
    codes.includes(err.code)
  ) {
    return true;
  }
  return "cause" in err && hasPgErrorCode(err.cause, codes);
}

export function isPgUniqueViolation(err: unknown): boolean {
  return hasPgErrorCode(err, ["23505"]);
}

/** True when another transaction got in the way: unique violation, serialization failure or deadlock. */
export function isPgConcurrencyConflict(err: unknown): boolean {
  return hasPgErrorCode(err, ["23505", "40001", "40P01"]);
}

export function escapeIlikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * LIKE that ignores letter case the Turkish way, whatever locale PostgreSQL runs with: İ, I, ı and i are
 * one letter, and Ç/ç, Ğ/ğ, Ö/ö, Ş/ş and Ü/ü are pairs. ILIKE leaves this to the operating system.
 */
export function searchMatches(value: AnyColumn | SQL, pattern: string): SQL {
  return sql`farabi_search_key(${value}) LIKE farabi_search_key(${pattern})`;
}

/** A student found by school number or by any part of "first name last name". */
export function studentMatches(pattern: string): SQL | undefined {
  return or(
    searchMatches(students.schoolNumber, pattern),
    searchMatches(sql`(${students.firstName} || ' ' || ${students.lastName})`, pattern),
  );
}

/** How a title's cover is described wherever the title is listed; the image has its own endpoint. */
export function coverFields(coverVersion: string | null): MaterialCoverResponse {
  return { hasCover: coverVersion !== null, coverVersion };
}

export async function writeAuditLog(
  tx: DbOrTx,
  entry: {
    schoolId: string;
    actorUserId: string;
    action: string;
    entityType: string;
    entityId?: string;
    metadataJson?: Record<string, unknown>;
  },
): Promise<void> {
  await tx.insert(auditLogs).values({
    schoolId: entry.schoolId,
    actorUserId: entry.actorUserId,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    metadataJson: entry.metadataJson ?? {},
  });
}

export interface CopyCounts {
  totalCopies: number;
  availableCopies: number;
  loanedCopies: number;
}

/**
 * Aggregates active (non-deleted) copy counts per schoolMaterialId, strictly scoped to schoolId.
 */
export async function getCopyCountsByMaterialIds(
  db: DbOrTx,
  schoolId: string,
  schoolMaterialIds: readonly string[],
): Promise<Map<string, CopyCounts>> {
  const countsMap = new Map<string, CopyCounts>();
  if (schoolMaterialIds.length === 0) {
    return countsMap;
  }

  const rows = await db
    .select({
      schoolMaterialId: copies.schoolMaterialId,
      totalCopies: sql<number>`count(*)::int`,
      availableCopies: sql<number>`count(*) filter (where ${copies.loanStatus} = 'available')::int`,
      loanedCopies: sql<number>`count(*) filter (where ${copies.loanStatus} = 'loaned')::int`,
    })
    .from(copies)
    .where(
      and(
        eq(copies.schoolId, schoolId),
        inArray(copies.schoolMaterialId, [...schoolMaterialIds]),
        isNull(copies.deletedAt),
      ),
    )
    .groupBy(copies.schoolMaterialId);

  for (const row of rows) {
    countsMap.set(row.schoolMaterialId, {
      totalCopies: Number(row.totalCopies ?? 0),
      availableCopies: Number(row.availableCopies ?? 0),
      loanedCopies: Number(row.loanedCopies ?? 0),
    });
  }

  return countsMap;
}

/**
 * Aggregates physical shelf locations per material, strictly scoped to schoolId.
 */
export async function getShelfSummariesByMaterialIds(
  db: DbOrTx,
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
      availableCount: sql<number>`count(*) filter (where ${copies.loanStatus} = 'available')::int`,
    })
    .from(copies)
    .innerJoin(
      shelfLocations,
      and(
        eq(shelfLocations.id, copies.shelfLocationId),
        eq(shelfLocations.schoolId, copies.schoolId),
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

export interface MaterialJoinedRow {
  schoolMaterialId: string;
  catalogRecordId: string;
  isbn: string | null;
  title: string;
  author: string | null;
  publisher: string | null;
  publicationYear: number | null;
  editionNumber: number | null;
  deweyCode: string | null;
  materialType: MaterialSummaryDto["materialType"];
  language: string;
  pageCount: number | null;
  isLoanable: boolean;
  coverVersion: string | null;
  createdAt: Date;
}

export function mapMaterialSummaryDto(
  row: MaterialJoinedRow,
  counts?: CopyCounts,
  shelfSummary?: MaterialShelfSummaryItem[],
): MaterialSummaryDto {
  return {
    schoolMaterialId: row.schoolMaterialId,
    catalogRecordId: row.catalogRecordId,
    isbn: row.isbn,
    title: row.title,
    author: row.author,
    publisher: row.publisher,
    publicationYear: row.publicationYear,
    editionNumber: row.editionNumber,
    deweyCode: row.deweyCode,
    materialType: row.materialType,
    language: row.language,
    pageCount: row.pageCount ?? null,
    isLoanable: row.isLoanable,
    ...coverFields(row.coverVersion),
    totalCopies: counts?.totalCopies ?? 0,
    availableCopies: counts?.availableCopies ?? 0,
    loanedCopies: counts?.loanedCopies ?? 0,
    ...(shelfSummary !== undefined ? { shelfSummary } : {}),
    createdAt: row.createdAt.toISOString(),
  };
}

export interface CopyJoinedRow {
  id: string;
  schoolMaterialId: string;
  unitId: string;
  unitName: string;
  shelfLocationId: string | null;
  shelfCode: string | null;
  shelfLabel: string | null;
  shelfUnitName: string | null;
  assetNumber: string;
  loanStatus: CopyDetailDto["loanStatus"];
  condition: CopyDetailDto["condition"];
  notes: string | null;
  donorNote: string | null;
  materialTitle: string;
  materialAuthor: string | null;
  materialIsbn: string | null;
  materialType: CopyDetailDto["materialType"];
  isLoanable: boolean;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export function mapCopyDetailDto(row: CopyJoinedRow): CopyDetailDto {
  return {
    id: row.id,
    schoolMaterialId: row.schoolMaterialId,
    unitId: row.unitId,
    unitName: row.unitName,
    shelfLocationId: row.shelfLocationId ?? null,
    shelfLocation:
      row.shelfLocationId && row.shelfCode
        ? {
            id: row.shelfLocationId,
            code: row.shelfCode,
            label: row.shelfLabel ?? null,
            unitName: row.shelfUnitName ?? row.unitName,
          }
        : null,
    assetNumber: row.assetNumber,
    loanStatus: row.loanStatus,
    condition: row.condition,
    notes: row.notes,
    donorNote: row.donorNote ?? null,
    materialTitle: row.materialTitle,
    materialAuthor: row.materialAuthor,
    materialIsbn: row.materialIsbn,
    materialType: row.materialType,
    isLoanable: row.isLoanable,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
  };
}

export const COPY_DETAIL_SELECT_FIELDS = {
  id: copies.id,
  schoolMaterialId: copies.schoolMaterialId,
  unitId: copies.unitId,
  unitName: libraryUnits.name,
  shelfLocationId: copies.shelfLocationId,
  shelfCode: shelfLocations.code,
  shelfLabel: shelfLocations.label,
  shelfUnitName: libraryUnits.name,
  assetNumber: copies.assetNumber,
  loanStatus: copies.loanStatus,
  condition: copies.condition,
  notes: copies.notes,
  donorNote: copies.donorNote,
  materialTitle: catalogRecords.title,
  materialAuthor: catalogRecords.author,
  materialIsbn: catalogRecords.isbn,
  materialType: catalogRecords.materialType,
  isLoanable: schoolMaterials.isLoanable,
  createdAt: copies.createdAt,
  updatedAt: copies.updatedAt,
  deletedAt: copies.deletedAt,
} as const;

export const MATERIAL_SUMMARY_SELECT_FIELDS = {
  schoolMaterialId: schoolMaterials.id,
  catalogRecordId: catalogRecords.id,
  isbn: catalogRecords.isbn,
  title: catalogRecords.title,
  author: catalogRecords.author,
  publisher: catalogRecords.publisher,
  publicationYear: catalogRecords.publicationYear,
  editionNumber: catalogRecords.editionNumber,
  deweyCode: catalogRecords.deweyCode,
  materialType: catalogRecords.materialType,
  language: catalogRecords.language,
  pageCount: catalogRecords.pageCount,
  isLoanable: schoolMaterials.isLoanable,
  coverVersion: schoolMaterials.coverVersion,
  createdAt: schoolMaterials.createdAt,
} as const;
