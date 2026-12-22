import { and, asc, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  kioskSearchQuerySchema,
  parseBarcode,
  type KioskMaterialItem,
  type KioskOverviewDto,
  type KioskSearchResponse,
} from "@farabi/shared";
import {
  catalogRecords,
  copies,
  libraryUnits,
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
  getCopyCountsByMaterialIds,
  getShelfSummariesByMaterialIds,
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
 * Public READ-ONLY KVKK-safe Break-Time Shelf Finder Kiosk API.
 * Strictly NEVER returns student PII, borrower info, due dates tied to users,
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
          bookCount: sql<number>`count(distinct ${copies.schoolMaterialId}) filter (where ${copies.deletedAt} is null)::int`,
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

      const conditions: SQL[] = [
        eq(schoolMaterials.schoolId, school.id),
        isNull(schoolMaterials.deletedAt),
      ];

      if (query.shelf) {
        const shelfMatchedMaterials = await db
          .selectDistinct({ schoolMaterialId: copies.schoolMaterialId })
          .from(copies)
          .innerJoin(
            shelfLocations,
            and(
              eq(shelfLocations.id, copies.shelfLocationId),
              eq(shelfLocations.schoolId, copies.schoolId),
            ),
          )
          .where(
            and(
              eq(copies.schoolId, school.id),
              isNull(copies.deletedAt),
              eq(shelfLocations.isActive, true),
              eq(shelfLocations.code, query.shelf),
            ),
          );

        const ids = shelfMatchedMaterials.map((r) => r.schoolMaterialId);
        if (ids.length === 0) {
          const empty: KioskSearchResponse = {
            schoolCode: school.code,
            items: [],
            total: 0,
          };
          return reply.code(200).send(empty);
        }
        conditions.push(inArray(schoolMaterials.id, ids));
      }

      if (query.q && query.q.length > 0) {
        const parsed = parseBarcode(query.q);
        const escaped = escapeIlikePattern(query.q);
        const pattern = `%${escaped}%`;

        const orClauses: SQL[] = [
          searchMatches(catalogRecords.title, pattern),
          searchMatches(catalogRecords.author, pattern),
          searchMatches(catalogRecords.deweyCode, pattern),
          ilike(catalogRecords.isbn, pattern),
        ];

        if (parsed.kind === "ISBN_13") {
          orClauses.push(eq(catalogRecords.isbn, parsed.normalized));
        }

        // Also match by physical asset code without exposing donorNote or borrowers
        const assetMatchRows = await db
          .selectDistinct({ schoolMaterialId: copies.schoolMaterialId })
          .from(copies)
          .where(
            and(
              eq(copies.schoolId, school.id),
              isNull(copies.deletedAt),
              eq(copies.assetNumber, query.q.trim().toUpperCase()),
            ),
          )
          .limit(5);

        if (assetMatchRows.length > 0) {
          orClauses.push(
            inArray(
              schoolMaterials.id,
              assetMatchRows.map((r) => r.schoolMaterialId),
            ),
          );
        }

        const combined = or(...orClauses);
        if (combined) {
          conditions.push(combined);
        }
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
        getCopyCountsByMaterialIds(db, school.id, materialIds),
        getShelfSummariesByMaterialIds(db, school.id, materialIds),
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
