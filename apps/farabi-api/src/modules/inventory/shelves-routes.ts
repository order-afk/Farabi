import { and, asc, eq, isNull, sql, type SQL } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb } from "pdf-lib";
import {
  batchCreateShelvesGridInputSchema,
  createShelfLocationInputSchema,
  shelfBulkRequestSchema,
  shelfListQuerySchema,
  shelfStickersPdfQuerySchema,
  updateShelfLocationInputSchema,
  type ShelfLocationDto,
} from "@farabi/shared";
import {
  copies,
  libraryUnits,
  schools,
  shelfLocations,
  type FarabiDatabase,
} from "../../db/index";
import { AppError } from "../../errors";
import { encodeQrMatrix, QR_MAX_UTF8_BYTES } from "../../lib/qr-matrix";
import type { createAuthGuards } from "../../plugins/auth-guard";
import {
  isPgUniqueViolation,
  parseUuidParam,
  writeAuditLog,
  type DbOrTx,
} from "../inventory-helpers";
import {
  A4_HEIGHT_PT,
  A4_WIDTH_PT,
  formatIsoDate,
  loadBundledFonts,
  MM_TO_PT,
  truncateText,
} from "../labels/pdf-helpers";
import { runShelfBulkAction } from "./shelves-bulk";

interface RegisterShelfRoutesDeps {
  db: FarabiDatabase;
  guards: ReturnType<typeof createAuthGuards>;
}

async function listShelvesWithCounts(
  db: DbOrTx,
  schoolId: string,
  options: { unitId?: string; includeInactive?: boolean } = {},
): Promise<ShelfLocationDto[]> {
  const conditions: SQL[] = [eq(shelfLocations.schoolId, schoolId)];
  if (options.unitId) {
    conditions.push(eq(shelfLocations.libraryUnitId, options.unitId));
  }
  if (!options.includeInactive) {
    conditions.push(eq(shelfLocations.isActive, true));
  }

  const rows = await db
    .select({
      id: shelfLocations.id,
      libraryUnitId: shelfLocations.libraryUnitId,
      libraryUnitName: libraryUnits.name,
      code: shelfLocations.code,
      label: shelfLocations.label,
      sortOrder: shelfLocations.sortOrder,
      isActive: shelfLocations.isActive,
      copyCount: sql<number>`count(${copies.id}) filter (where ${copies.deletedAt} is null)::int`,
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
    .where(and(...conditions))
    .groupBy(shelfLocations.id, libraryUnits.name)
    .orderBy(
      asc(libraryUnits.name),
      asc(shelfLocations.sortOrder),
      asc(shelfLocations.code),
    );

  return rows.map((row) => ({
    id: row.id,
    libraryUnitId: row.libraryUnitId,
    libraryUnitName: row.libraryUnitName,
    code: row.code,
    label: row.label ?? null,
    sortOrder: row.sortOrder,
    isActive: row.isActive,
    copyCount: Number(row.copyCount ?? 0),
  }));
}

function sanitizeQrBaseUrl(raw?: string): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function buildShelfQrPayload(
  baseOrigin: string | null,
  schoolCode: string,
  shelfCode: string,
): string {
  if (baseOrigin) {
    const url = `${baseOrigin}/?kiosk=${encodeURIComponent(schoolCode)}&shelf=${encodeURIComponent(shelfCode)}`;
    if (new TextEncoder().encode(url).length <= QR_MAX_UTF8_BYTES) {
      return url;
    }
  }
  return `FARABI-SHELF:${schoolCode}:${shelfCode}`;
}

async function generateShelfStickersPdfBuffer(opts: {
  schoolName: string;
  schoolCode: string;
  baseOrigin: string | null;
  shelves: ShelfLocationDto[];
}): Promise<Buffer> {
  const { regular, bold } = await loadBundledFonts();
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);
  pdfDoc.setTitle(`${opts.schoolName} - Raf QR Etiketleri`);
  pdfDoc.setCreator("FARABİ");

  const fontRegular = await pdfDoc.embedFont(regular, { subset: true });
  const fontBold = await pdfDoc.embedFont(bold, { subset: true });

  // A4 3x5 grid = 15 stickers per page (~63 x 55 mm)
  const cols = 3;
  const rows = 5;
  const perPage = cols * rows;
  const marginX = 8 * MM_TO_PT;
  const marginY = 8 * MM_TO_PT;
  const gapX = 2.5 * MM_TO_PT;
  const gapY = 2.5 * MM_TO_PT;
  const cellW = (A4_WIDTH_PT - marginX * 2 - gapX * (cols - 1)) / cols;
  const cellH = (A4_HEIGHT_PT - marginY * 2 - gapY * (rows - 1)) / rows;

  const darkColor = rgb(0.08, 0.1, 0.12);
  const mutedColor = rgb(0.32, 0.36, 0.4);
  const borderColor = rgb(0.75, 0.78, 0.82);

  for (let i = 0; i < opts.shelves.length; i += perPage) {
    const page = pdfDoc.addPage([A4_WIDTH_PT, A4_HEIGHT_PT]);
    const slice = opts.shelves.slice(i, i + perPage);

    for (let idx = 0; idx < slice.length; idx += 1) {
      const shelf = slice[idx]!;
      const col = idx % cols;
      const row = Math.floor(idx / cols);

      const x = marginX + col * (cellW + gapX);
      const y = A4_HEIGHT_PT - marginY - (row + 1) * cellH - row * gapY;

      // White card background & light cut-guide border
      page.drawRectangle({
        x,
        y,
        width: cellW,
        height: cellH,
        color: rgb(1, 1, 1),
        borderColor,
        borderWidth: 0.7,
      });

      const pad = 3.2 * MM_TO_PT;
      const qrBoxSize = Math.min(cellH - pad * 2, cellW * 0.48);
      const qrX = x + cellW - pad - qrBoxSize;
      const qrY = y + (cellH - qrBoxSize) / 2;

      // Draw crisp vector QR code with 4-module white quiet zone
      const payload = buildShelfQrPayload(
        opts.baseOrigin,
        opts.schoolCode,
        shelf.code,
      );
      const matrix = encodeQrMatrix(payload);
      const quietModules = 4;
      const totalModules = matrix.length + quietModules * 2;
      const modSize = qrBoxSize / totalModules;

      // Pure white quiet-zone plate
      page.drawRectangle({
        x: qrX,
        y: qrY,
        width: qrBoxSize,
        height: qrBoxSize,
        color: rgb(1, 1, 1),
      });

      for (let r = 0; r < matrix.length; r += 1) {
        const matrixRow = matrix[r]!;
        for (let c = 0; c < matrixRow.length; c += 1) {
          if (matrixRow[c]) {
            page.drawRectangle({
              x: qrX + (c + quietModules) * modSize,
              y:
                qrY +
                qrBoxSize -
                (r + quietModules + 1) * modSize,
              width: modSize + 0.04,
              height: modSize + 0.04,
              color: rgb(0, 0, 0),
            });
          }
        }
      }

      // Left column: school header, giant bold shelf code, unit & section label
      const textX = x + pad;
      const textMaxW = cellW - qrBoxSize - pad * 2.6;

      const schoolLabel = truncateText(opts.schoolName, 22);
      page.drawText(schoolLabel, {
        x: textX,
        y: y + cellH - pad - 8,
        size: 6.5,
        font: fontRegular,
        color: mutedColor,
        maxWidth: textMaxW,
      });

      const codeFontSize = shelf.code.length <= 3 ? 28 : shelf.code.length <= 6 ? 20 : 14;
      page.drawText(shelf.code, {
        x: textX,
        y: y + cellH / 2 - codeFontSize * 0.25,
        size: codeFontSize,
        font: fontBold,
        color: darkColor,
        maxWidth: textMaxW,
      });

      const unitLine = truncateText(shelf.libraryUnitName, 20);
      page.drawText(unitLine, {
        x: textX,
        y: y + pad + 12,
        size: 7,
        font: fontBold,
        color: mutedColor,
        maxWidth: textMaxW,
      });

      if (shelf.label) {
        const sectionLine = truncateText(shelf.label, 22);
        page.drawText(sectionLine, {
          x: textX,
          y: y + pad + 2,
          size: 7,
          font: fontRegular,
          color: darkColor,
          maxWidth: textMaxW,
        });
      }
    }
  }

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

export async function registerShelfRoutes(
  app: FastifyInstance,
  deps: RegisterShelfRoutesDeps,
): Promise<void> {
  const { db, guards } = deps;

  app.get(
    "/api/v1/inventory/shelves",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const query = shelfListQuerySchema.parse(req.query);
      const items = await listShelvesWithCounts(db, req.auth!.schoolId, {
        unitId: query.unitId,
        includeInactive: query.includeInactive,
      });
      return reply.code(200).send({ items });
    },
  );

  app.post(
    "/api/v1/inventory/shelves",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const body = createShelfLocationInputSchema.parse(req.body);
      const { schoolId, userId } = req.auth!;

      try {
        const created = await db.transaction(async (tx) => {
          const [unit] = await tx
            .select({ id: libraryUnits.id, name: libraryUnits.name })
            .from(libraryUnits)
            .where(
              and(
                eq(libraryUnits.id, body.libraryUnitId),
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

          const [inserted] = await tx
            .insert(shelfLocations)
            .values({
              schoolId,
              libraryUnitId: body.libraryUnitId,
              code: body.code,
              label: body.label && body.label.length > 0 ? body.label : null,
              sortOrder: body.sortOrder ?? 0,
              isActive: true,
            })
            .returning();

          if (!inserted) {
            throw new AppError(
              500,
              "SHELF_CREATE_FAILED",
              "Raf konumu oluşturulamadı.",
            );
          }

          await writeAuditLog(tx, {
            schoolId,
            actorUserId: userId,
            action: "SHELF_CREATED",
            entityType: "shelf_location",
            entityId: inserted.id,
            metadataJson: {
              libraryUnitId: inserted.libraryUnitId,
              code: inserted.code,
            },
          });

          return {
            id: inserted.id,
            libraryUnitId: inserted.libraryUnitId,
            libraryUnitName: unit.name,
            code: inserted.code,
            label: inserted.label ?? null,
            sortOrder: inserted.sortOrder,
            isActive: inserted.isActive,
            copyCount: 0,
          } satisfies ShelfLocationDto;
        });

        return reply.code(201).send(created);
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          throw new AppError(
            409,
            "SHELF_CODE_ALREADY_EXISTS",
            "Bu birim içinde aynı koda sahip bir raf zaten mevcut.",
          );
        }
        throw err;
      }
    },
  );

  app.post(
    "/api/v1/inventory/shelves/batch-grid",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const body = batchCreateShelvesGridInputSchema.parse(req.body);
      const { schoolId, userId } = req.auth!;

      const result = await db.transaction(async (tx) => {
        const [unit] = await tx
          .select({ id: libraryUnits.id })
          .from(libraryUnits)
          .where(
            and(
              eq(libraryUnits.id, body.libraryUnitId),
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

        const startRowCode = body.startRow.charCodeAt(0);
        const endRowCode = body.endRow.charCodeAt(0);
        const toInsert: Array<{
          schoolId: string;
          libraryUnitId: string;
          code: string;
          label: string | null;
          sortOrder: number;
          isActive: boolean;
        }> = [];

        for (let r = startRowCode; r <= endRowCode; r += 1) {
          const letter = String.fromCharCode(r);
          for (let c = body.startCol; c <= body.endCol; c += 1) {
            const code = `${letter}${c}`;
            const sortOrder = (r - 65) * 100 + c;
            toInsert.push({
              schoolId,
              libraryUnitId: body.libraryUnitId,
              code,
              label:
                body.labelPrefix && body.labelPrefix.length > 0
                  ? `${body.labelPrefix} ${code}`
                  : null,
              sortOrder,
              isActive: true,
            });
          }
        }

        const insertedRows = await tx
          .insert(shelfLocations)
          .values(toInsert)
          .onConflictDoNothing({
            target: [
              shelfLocations.schoolId,
              shelfLocations.libraryUnitId,
              shelfLocations.code,
            ],
          })
          .returning({ id: shelfLocations.id });

        const createdCount = insertedRows.length;
        const skippedCount = toInsert.length - createdCount;

        await writeAuditLog(tx, {
          schoolId,
          actorUserId: userId,
          action: "SHELF_BATCH_CREATED",
          entityType: "shelf_location",
          entityId: body.libraryUnitId,
          metadataJson: {
            libraryUnitId: body.libraryUnitId,
            range: `${body.startRow}${body.startCol}-${body.endRow}${body.endCol}`,
            createdCount,
            skippedCount,
          },
        });

        const shelves = await listShelvesWithCounts(tx, schoolId, {
          unitId: body.libraryUnitId,
          includeInactive: false,
        });

        return { createdCount, skippedCount, shelves };
      });

      return reply.code(201).send(result);
    },
  );

  app.post(
    "/api/v1/inventory/shelves/bulk",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const body = shelfBulkRequestSchema.parse(req.body);
      try {
        return reply
          .code(200)
          .send(await runShelfBulkAction(db, req.auth!, body));
      } catch (err) {
        // Somebody else created the same code in the target unit at this very moment.
        if (isPgUniqueViolation(err)) {
          throw new AppError(
            409,
            "SHELF_CODE_ALREADY_EXISTS",
            "Hedef birimde aynı koda sahip bir raf az önce oluşturuldu. Lütfen yeniden deneyin.",
          );
        }
        throw err;
      }
    },
  );

  app.patch<{ Params: { id: string } }>(
    "/api/v1/inventory/shelves/:id",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const shelfId = parseUuidParam(req.params.id, "raf konumu");
      const body = updateShelfLocationInputSchema.parse(req.body);
      const { schoolId, userId } = req.auth!;

      try {
        const updated = await db.transaction(async (tx) => {
          const [existing] = await tx
            .select()
            .from(shelfLocations)
            .where(
              and(
                eq(shelfLocations.id, shelfId),
                eq(shelfLocations.schoolId, schoolId),
              ),
            )
            .limit(1);

          if (!existing) {
            throw new AppError(
              404,
              "SHELF_NOT_FOUND",
              "Raf konumu bulunamadı.",
            );
          }

          await tx
            .update(shelfLocations)
            .set({
              ...(body.code !== undefined ? { code: body.code } : {}),
              ...(body.label !== undefined
                ? { label: body.label && body.label.length > 0 ? body.label : null }
                : {}),
              ...(body.sortOrder !== undefined
                ? { sortOrder: body.sortOrder }
                : {}),
              ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(shelfLocations.id, shelfId),
                eq(shelfLocations.schoolId, schoolId),
              ),
            );

          await writeAuditLog(tx, {
            schoolId,
            actorUserId: userId,
            action: "SHELF_UPDATED",
            entityType: "shelf_location",
            entityId: shelfId,
            metadataJson: { code: existing.code, changes: body },
          });

          const all = await listShelvesWithCounts(tx, schoolId, {
            includeInactive: true,
          });
          const match = all.find((s) => s.id === shelfId);
          if (!match) {
            throw new AppError(
              404,
              "SHELF_NOT_FOUND",
              "Raf konumu bulunamadı.",
            );
          }
          return match;
        });

        return reply.code(200).send(updated);
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          throw new AppError(
            409,
            "SHELF_CODE_ALREADY_EXISTS",
            "Bu birim içinde aynı koda sahip bir raf zaten mevcut.",
          );
        }
        throw err;
      }
    },
  );

  app.get(
    "/api/v1/inventory/shelves/stickers-pdf",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const query = shelfStickersPdfQuerySchema.parse(req.query);
      const { schoolId, userId } = req.auth!;

      const [school] = await db
        .select({
          id: schools.id,
          name: schools.name,
          code: schools.code,
        })
        .from(schools)
        .where(eq(schools.id, schoolId))
        .limit(1);

      if (!school) {
        throw new AppError(404, "SCHOOL_NOT_FOUND", "Okul kaydı bulunamadı.");
      }

      const shelves = await listShelvesWithCounts(db, schoolId, {
        unitId: query.unitId,
        includeInactive: false,
      });

      if (shelves.length === 0) {
        throw new AppError(
          422,
          "NO_SHELVES_TO_PRINT",
          "PDF üretmek için önce en az bir aktif fiziksel raf oluşturun.",
        );
      }

      const baseOrigin = sanitizeQrBaseUrl(query.baseUrl);
      const pdfBuffer = await generateShelfStickersPdfBuffer({
        schoolName: school.name,
        schoolCode: school.code,
        baseOrigin,
        shelves,
      });

      await writeAuditLog(db, {
        schoolId,
        actorUserId: userId,
        action: "SHELF_STICKERS_PDF_GENERATED",
        entityType: "shelf_location",
        metadataJson: {
          shelfCount: shelves.length,
          ...(query.unitId ? { unitId: query.unitId } : {}),
        },
      });

      const filename = `raf-qr-etiketleri-${formatIsoDate(new Date())}.pdf`;
      return reply
        .code(200)
        .header("Content-Type", "application/pdf")
        .header("Content-Disposition", `attachment; filename="${filename}"`)
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "no-store")
        .send(pdfBuffer);
    },
  );
}
