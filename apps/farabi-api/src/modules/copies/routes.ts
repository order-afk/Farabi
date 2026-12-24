import { and, asc, eq, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
  MEB_DEFAULT_SETTINGS,
  copiesListQuerySchema,
  createCopySchema,
  isValidAssetCode,
  updateCopySchema,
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
import { transactionWithDeadlockRetry } from "../../db/transaction";
import { AppError } from "../../errors";
import type { createAuthGuards } from "../../plugins/auth-guard";
import {
  COPY_DETAIL_SELECT_FIELDS,
  escapeIlikePattern,
  isPgUniqueViolation,
  mapCopyDetailDto,
  parseUuidParam,
  searchMatches,
  writeAuditLog,
  type DbOrTx,
} from "../inventory-helpers";
import {
  lockSchoolMaterialsInTx,
  offerAvailableCopiesToQueueInTx,
} from "../circulation/service";

interface RegisterCopyRoutesDeps {
  db: FarabiDatabase;
  guards: ReturnType<typeof createAuthGuards>;
}

async function fetchCopyDetailById(
  db: DbOrTx,
  schoolId: string,
  copyId: string,
) {
  const [row] = await db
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
    .leftJoin(
      shelfLocations,
      and(
        eq(shelfLocations.id, copies.shelfLocationId),
        eq(shelfLocations.schoolId, copies.schoolId),
      ),
    )
    .where(and(eq(copies.id, copyId), eq(copies.schoolId, schoolId)))
    .limit(1);

  return row ? mapCopyDetailDto(row) : null;
}

async function verifyShelfLocationForCopy(
  tx: DbOrTx,
  schoolId: string,
  shelfLocationId: string,
) {
  const [shelf] = await tx
    .select({
      id: shelfLocations.id,
      isActive: shelfLocations.isActive,
    })
    .from(shelfLocations)
    .where(
      and(
        eq(shelfLocations.id, shelfLocationId),
        eq(shelfLocations.schoolId, schoolId),
      ),
    )
    .limit(1)
    // The shelf can be neither deleted nor deactivated until the copy is on it.
    .for("share");

  if (!shelf) {
    throw new AppError(
      404,
      "SHELF_NOT_FOUND",
      "Seçilen fiziksel raf okulunuzda bulunamadı.",
    );
  }
  if (!shelf.isActive) {
    throw new AppError(
      422,
      "SHELF_INACTIVE",
      "Pasif durumdaki bir rafa nüsha atanamaz.",
    );
  }
}

export async function registerCopyRoutes(
  app: FastifyInstance,
  deps: RegisterCopyRoutesDeps,
): Promise<void> {
  const { db, guards } = deps;

  app.get(
    "/api/v1/copies",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const query = copiesListQuerySchema.parse(req.query);
      const schoolId = req.auth!.schoolId;

      const conditions: SQL[] = [eq(copies.schoolId, schoolId)];

      if (!query.includeDeleted) {
        conditions.push(isNull(copies.deletedAt));
      }
      if (query.schoolMaterialId) {
        conditions.push(eq(copies.schoolMaterialId, query.schoolMaterialId));
      }
      if (query.unitId) {
        conditions.push(eq(copies.unitId, query.unitId));
      }
      if (query.loanStatus) {
        conditions.push(eq(copies.loanStatus, query.loanStatus));
      }
      if (query.condition) {
        conditions.push(eq(copies.condition, query.condition));
      }
      if (query.q) {
        const escaped = escapeIlikePattern(query.q);
        const containsPattern = `%${escaped}%`;
        // Titles are looked up on their own, so that catalog_records_search_idx can serve them.
        const searchCondition = or(
          searchMatches(copies.assetNumber, containsPattern),
          inArray(
            catalogRecords.id,
            db
              .select({ id: catalogRecords.id })
              .from(catalogRecords)
              .where(
                or(
                  searchMatches(catalogRecords.title, containsPattern),
                  ilike(catalogRecords.isbn, containsPattern),
                ),
              ),
          ),
        );
        if (searchCondition) {
          conditions.push(searchCondition);
        }
      }

      const whereClause = and(...conditions);

      const [countRow] = await db
        .select({ total: sql<number>`count(*)::int` })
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
        .where(whereClause);

      const total = Number(countRow?.total ?? 0);
      const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);
      const offset = (query.page - 1) * query.limit;

      const rows = await db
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
        .leftJoin(
          shelfLocations,
          and(
            eq(shelfLocations.id, copies.shelfLocationId),
            eq(shelfLocations.schoolId, copies.schoolId),
          ),
        )
        .where(whereClause)
        .orderBy(asc(copies.assetNumber))
        .limit(query.limit)
        .offset(offset);

      return reply.code(200).send({
        items: rows.map(mapCopyDetailDto),
        meta: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages,
        },
      });
    },
  );

  app.post(
    "/api/v1/copies",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const body = createCopySchema.parse(req.body);
      const { schoolId, userId } = req.auth!;

      try {
        const created = await transactionWithDeadlockRetry(db, async (tx) => {
          const [material] = await tx
            .select({ id: schoolMaterials.id })
            .from(schoolMaterials)
            .where(
              and(
                eq(schoolMaterials.id, body.schoolMaterialId),
                eq(schoolMaterials.schoolId, schoolId),
                isNull(schoolMaterials.deletedAt),
              ),
            )
            .limit(1);

          if (!material) {
            throw new AppError(
              404,
              "MATERIAL_NOT_FOUND",
              "Nüsha eklenecek materyal okulunuzda bulunamadı.",
            );
          }

          const [unit] = await tx
            .select({ id: libraryUnits.id, isActive: libraryUnits.isActive })
            .from(libraryUnits)
            .where(
              and(
                eq(libraryUnits.id, body.unitId),
                eq(libraryUnits.schoolId, schoolId),
              ),
            )
            .limit(1);

          if (!unit) {
            throw new AppError(
              404,
              "UNIT_NOT_FOUND",
              "Seçilen kütüphane birimi okulunuzda bulunamadı.",
            );
          }
          if (!unit.isActive) {
            throw new AppError(
              422,
              "UNIT_INACTIVE",
              "Pasif durumdaki bir kütüphane birimine yeni nüsha eklenemez.",
            );
          }

          if (body.shelfLocationId) {
            await verifyShelfLocationForCopy(tx, schoolId, body.shelfLocationId);
          }

          let resolvedAssetNumber = body.assetNumber;

          if (!resolvedAssetNumber) {
            // Serializes asset_sequence increments. A full FOR UPDATE would also block every insert
            // that refers to the school, and deadlock with a checkout of the same title.
            const [schoolRow] = await tx
              .select({
                id: schools.id,
                assetSequence: schools.assetSequence,
                settingsJson: schools.settingsJson,
              })
              .from(schools)
              .where(eq(schools.id, schoolId))
              .for("no key update")
              .limit(1);

            if (!schoolRow) {
              throw new AppError(
                404,
                "SCHOOL_NOT_FOUND",
                "Okul kaydı bulunamadı.",
              );
            }

            const rawPrefix =
              schoolRow.settingsJson?.defaultAssetPrefix ??
              MEB_DEFAULT_SETTINGS.defaultAssetPrefix;
            const sanitizedPrefix = rawPrefix
              .trim()
              .toUpperCase()
              .replace(/[^A-Z0-9-]/g, "")
              .replace(/-+/g, "-")
              .replace(/^-+|-+$/g, "");
            const prefix = sanitizedPrefix || "FRB";

            let nextSeq = schoolRow.assetSequence;
            let candidate = "";
            let found = false;

            for (let attempt = 0; attempt < 10_000; attempt += 1) {
              nextSeq += 1;
              candidate = `${prefix}-${String(nextSeq).padStart(6, "0")}`;

              if (!isValidAssetCode(candidate)) {
                continue;
              }

              const [collision] = await tx
                .select({ id: copies.id })
                .from(copies)
                .where(
                  and(
                    eq(copies.schoolId, schoolId),
                    eq(copies.assetNumber, candidate),
                    isNull(copies.deletedAt),
                  ),
                )
                .limit(1);

              if (!collision) {
                found = true;
                break;
              }
            }

            if (!found) {
              throw new AppError(
                409,
                "ASSET_SEQUENCE_EXHAUSTED",
                "Otomatik demirbaş numarası üretilemedi. Lütfen demirbaş önekini kontrol edin.",
              );
            }

            await tx
              .update(schools)
              .set({
                assetSequence: nextSeq,
                updatedAt: new Date(),
              })
              .where(eq(schools.id, schoolId));

            resolvedAssetNumber = candidate;
          }

          const lockedMaterials = await lockSchoolMaterialsInTx(tx, schoolId, [
            body.schoolMaterialId,
          ]);

          const [inserted] = await tx
            .insert(copies)
            .values({
              schoolId,
              schoolMaterialId: body.schoolMaterialId,
              unitId: body.unitId,
              shelfLocationId: body.shelfLocationId ?? null,
              assetNumber: resolvedAssetNumber,
              loanStatus: "available",
              condition: "good",
              notes: body.notes ?? null,
              donorNote: body.donorNote ?? null,
            })
            .returning();

          if (!inserted) {
            throw new AppError(
              500,
              "COPY_CREATE_FAILED",
              "Fiziksel nüsha oluşturulamadı.",
            );
          }

          await writeAuditLog(tx, {
            schoolId,
            actorUserId: userId,
            action: "COPY_CREATED",
            entityType: "copy",
            entityId: inserted.id,
            metadataJson: {
              schoolMaterialId: inserted.schoolMaterialId,
              unitId: inserted.unitId,
              assetNumber: inserted.assetNumber,
              autoGenerated: body.assetNumber === undefined,
            },
          });

          await offerAvailableCopiesToQueueInTx(tx, {
            schoolId,
            actorUserId: userId,
            lockedMaterials,
            copies: [inserted],
            trigger: "copy_added",
          });

          const detail = await fetchCopyDetailById(tx, schoolId, inserted.id);
          if (!detail) {
            throw new AppError(
              500,
              "COPY_CREATE_FAILED",
              "Oluşturulan nüsha okunamadı.",
            );
          }
          return detail;
        });

        return reply.code(201).send(created);
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          throw new AppError(
            409,
            "ASSET_NUMBER_ALREADY_EXISTS",
            "Bu demirbaş numarası okulunuzda zaten aktif bir nüshada kullanılıyor.",
          );
        }
        throw err;
      }
    },
  );

  app.patch<{ Params: { id: string } }>(
    "/api/v1/copies/:id",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const copyId = parseUuidParam(req.params.id, "nüsha");
      const body = updateCopySchema.parse(req.body);
      const { schoolId, userId } = req.auth!;

      if (body.loanStatus === "loaned" || body.loanStatus === "reserved") {
        throw new AppError(
          422,
          "INVALID_LOAN_STATUS_TRANSITION",
          "Ödünç durumu manuel olarak 'Ödünçte' veya 'Rezerve' yapılamaz; bu durumlar yalnızca ödünç ve rezervasyon işlemleri üzerinden yönetilir.",
        );
      }

      const updated = await transactionWithDeadlockRetry(db, async (tx) => {
        const [existing] = await tx
          .select()
          .from(copies)
          .where(
            and(
              eq(copies.id, copyId),
              eq(copies.schoolId, schoolId),
              isNull(copies.deletedAt),
            ),
          )
          .for("update")
          .limit(1);

        if (!existing) {
          throw new AppError(404, "COPY_NOT_FOUND", "Nüsha bulunamadı.");
        }

        if (
          body.loanStatus !== undefined &&
          body.loanStatus !== existing.loanStatus &&
          (existing.loanStatus === "loaned" ||
            existing.loanStatus === "reserved")
        ) {
          throw new AppError(
            409,
            "COPY_STATUS_LOCKED",
            "Ödünçte veya rezerve durumdaki bir nüshanın ödünç durumu manuel olarak değiştirilemez.",
          );
        }

        if (body.unitId !== undefined) {
          const [unit] = await tx
            .select({ id: libraryUnits.id, isActive: libraryUnits.isActive })
            .from(libraryUnits)
            .where(
              and(
                eq(libraryUnits.id, body.unitId),
                eq(libraryUnits.schoolId, schoolId),
              ),
            )
            .limit(1);

          if (!unit) {
            throw new AppError(
              404,
              "UNIT_NOT_FOUND",
              "Seçilen kütüphane birimi okulunuzda bulunamadı.",
            );
          }
          if (!unit.isActive) {
            throw new AppError(
              422,
              "UNIT_INACTIVE",
              "Nüsha pasif durumdaki bir kütüphane birimine taşınamaz.",
            );
          }
        }

        if (body.shelfLocationId !== undefined && body.shelfLocationId !== null) {
          await verifyShelfLocationForCopy(tx, schoolId, body.shelfLocationId);
        }

        const [changed] = await tx
          .update(copies)
          .set({
            ...(body.unitId !== undefined ? { unitId: body.unitId } : {}),
            ...(body.shelfLocationId !== undefined
              ? { shelfLocationId: body.shelfLocationId }
              : {}),
            ...(body.loanStatus !== undefined
              ? { loanStatus: body.loanStatus }
              : {}),
            ...(body.condition !== undefined
              ? { condition: body.condition }
              : {}),
            ...(body.notes !== undefined
              ? { notes: body.notes === "" ? null : body.notes }
              : {}),
            ...(body.donorNote !== undefined
              ? { donorNote: body.donorNote === "" ? null : body.donorNote }
              : {}),
            updatedAt: new Date(),
          })
          .where(and(eq(copies.id, copyId), eq(copies.schoolId, schoolId)))
          .returning();

        await writeAuditLog(tx, {
          schoolId,
          actorUserId: userId,
          action: "COPY_UPDATED",
          entityType: "copy",
          entityId: copyId,
          metadataJson: { changes: body },
        });

        const canBeLent = (copy: typeof existing) =>
          copy.loanStatus === "available" && copy.condition === "good";
        if (changed && canBeLent(changed) && !canBeLent(existing)) {
          await offerAvailableCopiesToQueueInTx(tx, {
            schoolId,
            actorUserId: userId,
            lockedMaterials: await lockSchoolMaterialsInTx(tx, schoolId, [
              changed.schoolMaterialId,
            ]),
            copies: [changed],
            trigger: "copy_restored",
          });
        }

        const detail = await fetchCopyDetailById(tx, schoolId, copyId);
        if (!detail) {
          throw new AppError(404, "COPY_NOT_FOUND", "Nüsha bulunamadı.");
        }
        return detail;
      });

      return reply.code(200).send(updated);
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/v1/copies/:id",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const copyId = parseUuidParam(req.params.id, "nüsha");
      const { schoolId, userId } = req.auth!;

      await db.transaction(async (tx) => {
        const [existing] = await tx
          .select({
            id: copies.id,
            loanStatus: copies.loanStatus,
            assetNumber: copies.assetNumber,
          })
          .from(copies)
          .where(
            and(
              eq(copies.id, copyId),
              eq(copies.schoolId, schoolId),
              isNull(copies.deletedAt),
            ),
          )
          .for("update")
          .limit(1);

        if (!existing) {
          throw new AppError(404, "COPY_NOT_FOUND", "Nüsha bulunamadı.");
        }

        if (
          existing.loanStatus === "loaned" ||
          existing.loanStatus === "reserved"
        ) {
          throw new AppError(
            409,
            "COPY_ACTIVE_LOAN",
            "Ödünçte veya rezerve durumdaki bir nüsha pasife alınamaz.",
          );
        }

        const now = new Date();
        await tx
          .update(copies)
          .set({
            deletedAt: now,
            updatedAt: now,
          })
          .where(and(eq(copies.id, copyId), eq(copies.schoolId, schoolId)));

        await writeAuditLog(tx, {
          schoolId,
          actorUserId: userId,
          action: "COPY_DELETED",
          entityType: "copy",
          entityId: copyId,
          metadataJson: {
            assetNumber: existing.assetNumber,
            softDeleted: true,
          },
        });
      });

      return reply.code(200).send({ deleted: true, id: copyId });
    },
  );
}
