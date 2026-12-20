import { and, asc, desc, eq, ilike, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
  MATERIAL_COVER_MAX_BYTES,
  catalogSearchQuerySchema,
  createMaterialSchema,
  normalizeStudentIsbn,
  updateMaterialCoverInputSchema,
  updateMaterialSchema,
  type MaterialDetailDto,
  type UserRole,
} from "@farabi/shared";
import {
  catalogRecords,
  copies,
  libraryUnits,
  schoolMaterials,
  type FarabiDatabase,
} from "../../db/index";
import { AppError } from "../../errors";
import { validateAndCanonicalizeRasterDataUrl } from "../../lib/image-data-url";
import type { createAuthGuards } from "../../plugins/auth-guard";
import {
  COPY_DETAIL_SELECT_FIELDS,
  MATERIAL_SUMMARY_SELECT_FIELDS,
  escapeIlikePattern,
  getCopyCountsByMaterialIds,
  mapCopyDetailDto,
  mapMaterialSummaryDto,
  parseUuidParam,
  writeAuditLog,
} from "../inventory-helpers";

interface RegisterCatalogRoutesDeps {
  db: FarabiDatabase;
  guards: ReturnType<typeof createAuthGuards>;
}

const DESK_ROLES: ReadonlySet<UserRole> = new Set([
  "school_admin",
  "librarian",
  "student_assistant",
]);

export async function registerCatalogRoutes(
  app: FastifyInstance,
  deps: RegisterCatalogRoutesDeps,
): Promise<void> {
  const { db, guards } = deps;

  app.get(
    "/api/v1/catalog",
    {
      preHandler: [guards.requireAuth],
    },
    async (req, reply) => {
      const query = catalogSearchQuerySchema.parse(req.query);
      const schoolId = req.auth!.schoolId;

      const conditions: SQL[] = [
        eq(schoolMaterials.schoolId, schoolId),
        isNull(schoolMaterials.deletedAt),
      ];

      if (query.materialType) {
        conditions.push(eq(catalogRecords.materialType, query.materialType));
      }

      if (query.deweyCode) {
        conditions.push(
          ilike(
            catalogRecords.deweyCode,
            `${escapeIlikePattern(query.deweyCode)}%`,
          ),
        );
      }

      if (query.q) {
        const escaped = escapeIlikePattern(query.q);
        const containsPattern = `%${escaped}%`;
        const prefixPattern = `${escaped}%`;
        const compactIsbn = escapeIlikePattern(query.q.replace(/[\s-]+/g, ""));
        const searchCondition = or(
          ilike(catalogRecords.title, containsPattern),
          ilike(catalogRecords.author, containsPattern),
          ilike(catalogRecords.isbn, `%${compactIsbn}%`),
          ilike(catalogRecords.deweyCode, prefixPattern),
        );
        if (searchCondition) {
          conditions.push(searchCondition);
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

      const total = Number(countRow?.total ?? 0);
      const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);
      const offset = (query.page - 1) * query.limit;

      const rows = await db
        .select(MATERIAL_SUMMARY_SELECT_FIELDS)
        .from(schoolMaterials)
        .innerJoin(
          catalogRecords,
          eq(catalogRecords.id, schoolMaterials.catalogRecordId),
        )
        .where(whereClause)
        .orderBy(desc(schoolMaterials.createdAt), asc(catalogRecords.title))
        .limit(query.limit)
        .offset(offset);

      const countsMap = await getCopyCountsByMaterialIds(
        db,
        schoolId,
        rows.map((r) => r.schoolMaterialId),
      );

      return reply.code(200).send({
        items: rows.map((row) =>
          mapMaterialSummaryDto(row, countsMap.get(row.schoolMaterialId)),
        ),
        meta: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages,
        },
      });
    },
  );

  app.get<{ Params: { id: string } }>(
    "/api/v1/materials/:id",
    {
      preHandler: [guards.requireAuth],
    },
    async (req, reply) => {
      const schoolMaterialId = parseUuidParam(req.params.id, "materyal");
      const { schoolId, role } = req.auth!;

      const [row] = await db
        .select(MATERIAL_SUMMARY_SELECT_FIELDS)
        .from(schoolMaterials)
        .innerJoin(
          catalogRecords,
          eq(catalogRecords.id, schoolMaterials.catalogRecordId),
        )
        .where(
          and(
            eq(schoolMaterials.id, schoolMaterialId),
            eq(schoolMaterials.schoolId, schoolId),
            isNull(schoolMaterials.deletedAt),
          ),
        )
        .limit(1);

      if (!row) {
        throw new AppError(404, "MATERIAL_NOT_FOUND", "Materyal bulunamadı.");
      }

      const countsMap = await getCopyCountsByMaterialIds(db, schoolId, [
        row.schoolMaterialId,
      ]);
      const summary = mapMaterialSummaryDto(
        row,
        countsMap.get(row.schoolMaterialId),
      );

      if (!DESK_ROLES.has(role)) {
        const response: MaterialDetailDto = summary;
        return reply.code(200).send(response);
      }

      const copyRows = await db
        .select(COPY_DETAIL_SELECT_FIELDS)
        .from(copies)
        .innerJoin(
          schoolMaterials,
          and(
            eq(schoolMaterials.id, copies.schoolMaterialId),
            eq(schoolMaterials.schoolId, copies.schoolId),
          ),
        )
        .innerJoin(
          catalogRecords,
          eq(catalogRecords.id, schoolMaterials.catalogRecordId),
        )
        .innerJoin(
          libraryUnits,
          and(
            eq(libraryUnits.id, copies.unitId),
            eq(libraryUnits.schoolId, copies.schoolId),
          ),
        )
        .where(
          and(
            eq(copies.schoolId, schoolId),
            eq(copies.schoolMaterialId, schoolMaterialId),
            isNull(copies.deletedAt),
          ),
        )
        .orderBy(asc(copies.assetNumber));

      const response: MaterialDetailDto = {
        ...summary,
        copies: copyRows.map(mapCopyDetailDto),
      };

      return reply.code(200).send(response);
    },
  );

  app.post(
    "/api/v1/materials",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const body = createMaterialSchema.parse(req.body);
      const { schoolId, userId } = req.auth!;

      const created = await db.transaction(async (tx) => {
        const [catalog] = await tx
          .insert(catalogRecords)
          .values({
            isbn: body.isbn ?? null,
            title: body.title,
            author: body.author,
            publisher: body.publisher ?? null,
            publicationYear: body.publicationYear ?? null,
            editionNumber: body.editionNumber ?? null,
            deweyCode: body.deweyCode ?? null,
            materialType: body.materialType,
            language: body.language,
            pageCount: body.pageCount ?? null,
          })
          .returning();

        if (!catalog) {
          throw new AppError(
            500,
            "MATERIAL_CREATE_FAILED",
            "Katalog kaydı oluşturulamadı.",
          );
        }

        const [material] = await tx
          .insert(schoolMaterials)
          .values({
            schoolId,
            catalogRecordId: catalog.id,
            isLoanable: body.isLoanable,
          })
          .returning();

        if (!material) {
          throw new AppError(
            500,
            "MATERIAL_CREATE_FAILED",
            "Okul materyali oluşturulamadı.",
          );
        }

        await writeAuditLog(tx, {
          schoolId,
          actorUserId: userId,
          action: "MATERIAL_CREATED",
          entityType: "school_material",
          entityId: material.id,
          metadataJson: {
            catalogRecordId: catalog.id,
            title: catalog.title,
            isbn: catalog.isbn,
            materialType: catalog.materialType,
            isLoanable: material.isLoanable,
          },
        });

        return mapMaterialSummaryDto({
          schoolMaterialId: material.id,
          catalogRecordId: catalog.id,
          isbn: catalog.isbn,
          title: catalog.title,
          author: catalog.author,
          publisher: catalog.publisher,
          publicationYear: catalog.publicationYear,
          editionNumber: catalog.editionNumber,
          deweyCode: catalog.deweyCode,
          materialType: catalog.materialType,
          language: catalog.language,
          pageCount: catalog.pageCount,
          isLoanable: material.isLoanable,
          coverDataUrl: material.coverDataUrl ?? null,
          createdAt: material.createdAt,
        });
      });

      return reply.code(201).send(created);
    },
  );

  app.patch<{ Params: { id: string } }>(
    "/api/v1/materials/:id",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const schoolMaterialId = parseUuidParam(req.params.id, "materyal");
      const body = updateMaterialSchema.parse(req.body);
      const { schoolId, userId } = req.auth!;

      const updated = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select({
            id: schoolMaterials.id,
            catalogRecordId: schoolMaterials.catalogRecordId,
            isLoanable: schoolMaterials.isLoanable,
          })
          .from(schoolMaterials)
          .where(
            and(
              eq(schoolMaterials.id, schoolMaterialId),
              eq(schoolMaterials.schoolId, schoolId),
              isNull(schoolMaterials.deletedAt),
            ),
          )
          .limit(1);

        if (!existing) {
          throw new AppError(404, "MATERIAL_NOT_FOUND", "Materyal bulunamadı.");
        }

        const catalogPatch: Partial<typeof catalogRecords.$inferInsert> = {};
        if (body.isbn !== undefined) catalogPatch.isbn = body.isbn;
        if (body.title !== undefined) catalogPatch.title = body.title;
        if (body.author !== undefined) catalogPatch.author = body.author;
        if (body.publisher !== undefined) {
          catalogPatch.publisher =
            body.publisher === "" ? null : body.publisher;
        }
        if (body.publicationYear !== undefined) {
          catalogPatch.publicationYear = body.publicationYear;
        }
        if (body.editionNumber !== undefined) {
          catalogPatch.editionNumber = body.editionNumber;
        }
        if (body.deweyCode !== undefined) {
          catalogPatch.deweyCode =
            body.deweyCode === "" ? null : body.deweyCode;
        }
        if (body.materialType !== undefined) {
          catalogPatch.materialType = body.materialType;
        }
        if (body.language !== undefined) catalogPatch.language = body.language;
        if (body.pageCount !== undefined) catalogPatch.pageCount = body.pageCount;

        let effectiveCatalogRecordId = existing.catalogRecordId;
        let copyOnWrite = false;

        if (Object.keys(catalogPatch).length > 0) {
          const [otherRef] = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(schoolMaterials)
            .where(
              and(
                eq(schoolMaterials.catalogRecordId, existing.catalogRecordId),
                ne(schoolMaterials.id, existing.id),
              ),
            );

          if (Number(otherRef?.count ?? 0) > 0) {
            const [currentCatalog] = await tx
              .select()
              .from(catalogRecords)
              .where(eq(catalogRecords.id, existing.catalogRecordId))
              .limit(1);

            if (!currentCatalog) {
              throw new AppError(
                404,
                "MATERIAL_NOT_FOUND",
                "Katalog kaydı bulunamadı.",
              );
            }

            const [clonedCatalog] = await tx
              .insert(catalogRecords)
              .values({
                isbn:
                  catalogPatch.isbn !== undefined
                    ? catalogPatch.isbn
                    : currentCatalog.isbn,
                title:
                  catalogPatch.title !== undefined
                    ? catalogPatch.title
                    : currentCatalog.title,
                author:
                  catalogPatch.author !== undefined
                    ? catalogPatch.author
                    : currentCatalog.author,
                publisher:
                  catalogPatch.publisher !== undefined
                    ? catalogPatch.publisher
                    : currentCatalog.publisher,
                publicationYear:
                  catalogPatch.publicationYear !== undefined
                    ? catalogPatch.publicationYear
                    : currentCatalog.publicationYear,
                editionNumber:
                  catalogPatch.editionNumber !== undefined
                    ? catalogPatch.editionNumber
                    : currentCatalog.editionNumber,
                deweyCode:
                  catalogPatch.deweyCode !== undefined
                    ? catalogPatch.deweyCode
                    : currentCatalog.deweyCode,
                materialType:
                  catalogPatch.materialType !== undefined
                    ? catalogPatch.materialType
                    : currentCatalog.materialType,
                language:
                  catalogPatch.language !== undefined
                    ? catalogPatch.language
                    : currentCatalog.language,
                pageCount:
                  catalogPatch.pageCount !== undefined
                    ? catalogPatch.pageCount
                    : currentCatalog.pageCount,
              })
              .returning({ id: catalogRecords.id });

            if (!clonedCatalog) {
              throw new AppError(
                500,
                "MATERIAL_UPDATE_FAILED",
                "Katalog kaydı kopyalanamadı.",
              );
            }

            effectiveCatalogRecordId = clonedCatalog.id;
            copyOnWrite = true;
          } else {
            await tx
              .update(catalogRecords)
              .set(catalogPatch)
              .where(eq(catalogRecords.id, existing.catalogRecordId));
          }
        }

        if (copyOnWrite || body.isLoanable !== undefined) {
          await tx
            .update(schoolMaterials)
            .set({
              ...(copyOnWrite ? { catalogRecordId: effectiveCatalogRecordId } : {}),
              ...(body.isLoanable !== undefined
                ? { isLoanable: body.isLoanable }
                : {}),
            })
            .where(
              and(
                eq(schoolMaterials.id, schoolMaterialId),
                eq(schoolMaterials.schoolId, schoolId),
              ),
            );
        }

        await writeAuditLog(tx, {
          schoolId,
          actorUserId: userId,
          action: "MATERIAL_UPDATED",
          entityType: "school_material",
          entityId: schoolMaterialId,
          metadataJson: copyOnWrite
            ? {
                changes: body,
                copyOnWrite: true,
                previousCatalogRecordId: existing.catalogRecordId,
                catalogRecordId: effectiveCatalogRecordId,
              }
            : { changes: body },
        });

        const [refetched] = await tx
          .select(MATERIAL_SUMMARY_SELECT_FIELDS)
          .from(schoolMaterials)
          .innerJoin(
            catalogRecords,
            eq(catalogRecords.id, schoolMaterials.catalogRecordId),
          )
          .where(
            and(
              eq(schoolMaterials.id, schoolMaterialId),
              eq(schoolMaterials.schoolId, schoolId),
            ),
          )
          .limit(1);

        if (!refetched) {
          throw new AppError(404, "MATERIAL_NOT_FOUND", "Materyal bulunamadı.");
        }

        const countsMap = await getCopyCountsByMaterialIds(tx, schoolId, [
          schoolMaterialId,
        ]);

        return mapMaterialSummaryDto(
          refetched,
          countsMap.get(schoolMaterialId),
        );
      });

      return reply.code(200).send(updated);
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/v1/materials/:id",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const schoolMaterialId = parseUuidParam(req.params.id, "materyal");
      const { schoolId, userId } = req.auth!;

      await db.transaction(async (tx) => {
        const [existing] = await tx
          .select({ id: schoolMaterials.id })
          .from(schoolMaterials)
          .where(
            and(
              eq(schoolMaterials.id, schoolMaterialId),
              eq(schoolMaterials.schoolId, schoolId),
              isNull(schoolMaterials.deletedAt),
            ),
          )
          .for("update")
          .limit(1);

        if (!existing) {
          throw new AppError(404, "MATERIAL_NOT_FOUND", "Materyal bulunamadı.");
        }

        const [activeCopyCountRow] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(copies)
          .where(
            and(
              eq(copies.schoolId, schoolId),
              eq(copies.schoolMaterialId, schoolMaterialId),
              isNull(copies.deletedAt),
            ),
          );

        if (Number(activeCopyCountRow?.count ?? 0) > 0) {
          throw new AppError(
            409,
            "MATERIAL_HAS_ACTIVE_COPIES",
            "Aktif nüshaları bulunan bir materyal silinemez. Önce tüm nüshaları pasife alın.",
          );
        }

        await tx
          .update(schoolMaterials)
          .set({ deletedAt: new Date() })
          .where(
            and(
              eq(schoolMaterials.id, schoolMaterialId),
              eq(schoolMaterials.schoolId, schoolId),
            ),
          );

        await writeAuditLog(tx, {
          schoolId,
          actorUserId: userId,
          action: "MATERIAL_DELETED",
          entityType: "school_material",
          entityId: schoolMaterialId,
          metadataJson: { softDeleted: true },
        });
      });

      return reply.code(200).send({ deleted: true, id: schoolMaterialId });
    },
  );

  app.put<{ Params: { materialId: string } }>(
    "/api/v1/inventory/materials/:materialId/cover",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const schoolMaterialId = parseUuidParam(
        req.params.materialId,
        "materyal",
      );
      const body = updateMaterialCoverInputSchema.parse(req.body);
      const validated = validateAndCanonicalizeRasterDataUrl(
        body.dataUrl,
        MATERIAL_COVER_MAX_BYTES,
        {
          codePrefix: "MATERIAL_COVER",
          labelTr: "Kitap kapağı",
        },
      );
      const { schoolId, userId } = req.auth!;

      const result = await db.transaction(async (tx) => {
        const [updated] = await tx
          .update(schoolMaterials)
          .set({ coverDataUrl: validated.dataUrl })
          .where(
            and(
              eq(schoolMaterials.id, schoolMaterialId),
              eq(schoolMaterials.schoolId, schoolId),
              isNull(schoolMaterials.deletedAt),
            ),
          )
          .returning({
            id: schoolMaterials.id,
            coverDataUrl: schoolMaterials.coverDataUrl,
          });

        if (!updated) {
          throw new AppError(404, "MATERIAL_NOT_FOUND", "Materyal bulunamadı.");
        }

        // Security: never log base64 image payloads in audit_logs.
        await writeAuditLog(tx, {
          schoolId,
          actorUserId: userId,
          action: "MATERIAL_COVER_UPDATED",
          entityType: "school_material",
          entityId: schoolMaterialId,
          metadataJson: {
            materialId: schoolMaterialId,
            mime: validated.mime,
            byteLength: validated.byteLength,
          },
        });

        return { coverDataUrl: updated.coverDataUrl ?? null };
      });

      return reply.code(200).send(result);
    },
  );

  app.delete<{ Params: { materialId: string } }>(
    "/api/v1/inventory/materials/:materialId/cover",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const schoolMaterialId = parseUuidParam(
        req.params.materialId,
        "materyal",
      );
      const { schoolId, userId } = req.auth!;

      await db.transaction(async (tx) => {
        const [updated] = await tx
          .update(schoolMaterials)
          .set({ coverDataUrl: null })
          .where(
            and(
              eq(schoolMaterials.id, schoolMaterialId),
              eq(schoolMaterials.schoolId, schoolId),
              isNull(schoolMaterials.deletedAt),
            ),
          )
          .returning({ id: schoolMaterials.id });

        if (!updated) {
          throw new AppError(404, "MATERIAL_NOT_FOUND", "Materyal bulunamadı.");
        }

        await writeAuditLog(tx, {
          schoolId,
          actorUserId: userId,
          action: "MATERIAL_COVER_REMOVED",
          entityType: "school_material",
          entityId: schoolMaterialId,
          metadataJson: { materialId: schoolMaterialId },
        });
      });

      return reply.code(200).send({ coverDataUrl: null });
    },
  );

  app.post<{ Params: { materialId: string } }>(
    "/api/v1/inventory/materials/:materialId/cover/fetch-isbn",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const schoolMaterialId = parseUuidParam(
        req.params.materialId,
        "materyal",
      );
      const { schoolId, userId } = req.auth!;

      const [existing] = await db
        .select({
          id: schoolMaterials.id,
          isbn: catalogRecords.isbn,
        })
        .from(schoolMaterials)
        .innerJoin(
          catalogRecords,
          eq(catalogRecords.id, schoolMaterials.catalogRecordId),
        )
        .where(
          and(
            eq(schoolMaterials.id, schoolMaterialId),
            eq(schoolMaterials.schoolId, schoolId),
            isNull(schoolMaterials.deletedAt),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new AppError(404, "MATERIAL_NOT_FOUND", "Materyal bulunamadı.");
      }

      const normalizedIsbn = normalizeStudentIsbn(existing.isbn ?? "");
      if (!normalizedIsbn) {
        throw new AppError(
          400,
          "MATERIAL_ISBN_REQUIRED",
          "Bu materyalde geçerli bir ISBN kodu kayıtlı değil.",
        );
      }

      // SSRF guard: strictly hardcoded HTTPS host + normalized ISBN digits only
      const MAX_RAW_DOWNLOAD_BYTES = 512 * 1024;
      const candidates = [
        `https://covers.openlibrary.org/b/isbn/${normalizedIsbn}-L.jpg?default=false`,
        `https://covers.openlibrary.org/b/isbn/${normalizedIsbn}-M.jpg?default=false`,
      ];

      let fetchedDataUrl: string | null = null;
      let sawNotFound = false;

      for (const url of candidates) {
        let response: Response;
        try {
          response = await fetch(url, {
            method: "GET",
            redirect: "follow",
            signal: AbortSignal.timeout(5000),
            headers: {
              Accept: "image/jpeg, image/png, image/webp",
            },
          });
        } catch {
          throw new AppError(
            502,
            "COVER_FETCH_OFFLINE",
            "Çevrimdışı ortamda veya kapak sunucusuna erişilemedi — kapağı cihazınızdan manuel yükleyebilirsiniz.",
          );
        }

        if (response.status === 404) {
          sawNotFound = true;
          continue;
        }
        if (!response.ok) {
          continue;
        }

        // Validate final host after redirect stays on Open Library / archive.org cover CDN
        try {
          const finalUrl = new URL(response.url || url);
          const host = finalUrl.hostname.toLowerCase();
          const allowedHost =
            finalUrl.protocol === "https:" &&
            (host === "covers.openlibrary.org" || host.endsWith(".archive.org"));
          if (!allowedHost) {
            continue;
          }
        } catch {
          continue;
        }

        const contentLengthHeader = response.headers.get("content-length");
        if (contentLengthHeader) {
          const declaredLen = Number(contentLengthHeader);
          if (Number.isFinite(declaredLen) && declaredLen > MAX_RAW_DOWNLOAD_BYTES) {
            continue;
          }
        }

        const arrayBuf = await response.arrayBuffer();
        if (arrayBuf.byteLength === 0 || arrayBuf.byteLength > MAX_RAW_DOWNLOAD_BYTES) {
          continue;
        }
        if (arrayBuf.byteLength > MATERIAL_COVER_MAX_BYTES) {
          // Larger than 180 KB limit: fall through to -M.jpg candidate
          continue;
        }

        const rawContentType = (
          response.headers.get("content-type") ?? "image/jpeg"
        )
          .split(";")[0]!
          .trim()
          .toLowerCase();
        const mime =
          rawContentType === "image/png" || rawContentType === "image/webp"
            ? rawContentType
            : "image/jpeg";

        const buffer = Buffer.from(arrayBuf);
        fetchedDataUrl = `data:${mime};base64,${buffer.toString("base64")}`;
        break;
      }

      if (!fetchedDataUrl) {
        if (sawNotFound) {
          throw new AppError(
            404,
            "COVER_NOT_FOUND",
            "Bu ISBN için çevrimiçi kapak bulunamadı — kapağı manuel yükleyebilirsiniz.",
          );
        }
        throw new AppError(
          502,
          "COVER_FETCH_FAILED",
          "Bu ISBN için uygun boyutta kapak görseli alınamadı — kapağı manuel yükleyebilirsiniz.",
        );
      }

      const validated = validateAndCanonicalizeRasterDataUrl(
        fetchedDataUrl,
        MATERIAL_COVER_MAX_BYTES,
        {
          codePrefix: "MATERIAL_COVER",
          labelTr: "Kitap kapağı",
        },
      );

      const result = await db.transaction(async (tx) => {
        const [updated] = await tx
          .update(schoolMaterials)
          .set({ coverDataUrl: validated.dataUrl })
          .where(
            and(
              eq(schoolMaterials.id, schoolMaterialId),
              eq(schoolMaterials.schoolId, schoolId),
              isNull(schoolMaterials.deletedAt),
            ),
          )
          .returning({
            id: schoolMaterials.id,
            coverDataUrl: schoolMaterials.coverDataUrl,
          });

        if (!updated) {
          throw new AppError(404, "MATERIAL_NOT_FOUND", "Materyal bulunamadı.");
        }

        // Security: never log base64 image payloads in audit_logs.
        await writeAuditLog(tx, {
          schoolId,
          actorUserId: userId,
          action: "MATERIAL_COVER_UPDATED",
          entityType: "school_material",
          entityId: schoolMaterialId,
          metadataJson: {
            materialId: schoolMaterialId,
            source: "isbn_fetch",
            mime: validated.mime,
            byteLength: validated.byteLength,
          },
        });

        return { coverDataUrl: updated.coverDataUrl ?? null };
      });

      return reply.code(200).send(result);
    },
  );
}
