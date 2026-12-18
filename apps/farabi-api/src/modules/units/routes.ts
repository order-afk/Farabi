import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
  createLibraryUnitSchema,
  updateLibraryUnitSchema,
  type LibraryUnitDto,
} from "@farabi/shared";
import { libraryUnits, type FarabiDatabase } from "../../db/index";
import { AppError } from "../../errors";
import type { createAuthGuards } from "../../plugins/auth-guard";
import {
  isPgUniqueViolation,
  parseUuidParam,
  writeAuditLog,
} from "../inventory-helpers";

interface RegisterUnitRoutesDeps {
  db: FarabiDatabase;
  guards: ReturnType<typeof createAuthGuards>;
}

function mapUnitDto(row: typeof libraryUnits.$inferSelect): LibraryUnitDto {
  return {
    id: row.id,
    name: row.name,
    unitType: row.unitType,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function registerUnitRoutes(
  app: FastifyInstance,
  deps: RegisterUnitRoutesDeps,
): Promise<void> {
  const { db, guards } = deps;

  app.get(
    "/api/v1/units",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian", "student_assistant"]),
      ],
    },
    async (req, reply) => {
      const schoolId = req.auth!.schoolId;
      const rows = await db
        .select()
        .from(libraryUnits)
        .where(eq(libraryUnits.schoolId, schoolId))
        .orderBy(asc(libraryUnits.name));

      return reply.code(200).send({
        items: rows.map(mapUnitDto),
      });
    },
  );

  app.post(
    "/api/v1/units",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const body = createLibraryUnitSchema.parse(req.body);
      const { schoolId, userId } = req.auth!;

      try {
        const created = await db.transaction(async (tx) => {
          const [inserted] = await tx
            .insert(libraryUnits)
            .values({
              schoolId,
              name: body.name,
              unitType: body.unitType,
              isActive: true,
            })
            .returning();

          if (!inserted) {
            throw new AppError(
              500,
              "UNIT_CREATE_FAILED",
              "Kütüphane birimi oluşturulamadı.",
            );
          }

          await writeAuditLog(tx, {
            schoolId,
            actorUserId: userId,
            action: "UNIT_CREATED",
            entityType: "library_unit",
            entityId: inserted.id,
            metadataJson: {
              name: inserted.name,
              unitType: inserted.unitType,
            },
          });

          return inserted;
        });

        return reply.code(201).send(mapUnitDto(created));
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          throw new AppError(
            409,
            "UNIT_NAME_ALREADY_EXISTS",
            "Bu isimde bir kütüphane birimi zaten mevcut.",
          );
        }
        throw err;
      }
    },
  );

  app.patch<{ Params: { id: string } }>(
    "/api/v1/units/:id",
    {
      preHandler: [
        guards.requireAuth,
        guards.requireRole(["school_admin", "librarian"]),
      ],
    },
    async (req, reply) => {
      const unitId = parseUuidParam(req.params.id, "kütüphane birimi");
      const body = updateLibraryUnitSchema.parse(req.body);
      const { schoolId, userId } = req.auth!;

      try {
        const updated = await db.transaction(async (tx) => {
          const [existing] = await tx
            .select()
            .from(libraryUnits)
            .where(
              and(
                eq(libraryUnits.id, unitId),
                eq(libraryUnits.schoolId, schoolId),
              ),
            )
            .limit(1);

          if (!existing) {
            throw new AppError(
              404,
              "UNIT_NOT_FOUND",
              "Kütüphane birimi bulunamadı.",
            );
          }

          const [row] = await tx
            .update(libraryUnits)
            .set({
              ...(body.name !== undefined ? { name: body.name } : {}),
              ...(body.unitType !== undefined
                ? { unitType: body.unitType }
                : {}),
              ...(body.isActive !== undefined
                ? { isActive: body.isActive }
                : {}),
            })
            .where(
              and(
                eq(libraryUnits.id, unitId),
                eq(libraryUnits.schoolId, schoolId),
              ),
            )
            .returning();

          if (!row) {
            throw new AppError(
              404,
              "UNIT_NOT_FOUND",
              "Kütüphane birimi bulunamadı.",
            );
          }

          await writeAuditLog(tx, {
            schoolId,
            actorUserId: userId,
            action: "UNIT_UPDATED",
            entityType: "library_unit",
            entityId: row.id,
            metadataJson: {
              changes: body,
            },
          });

          return row;
        });

        return reply.code(200).send(mapUnitDto(updated));
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          throw new AppError(
            409,
            "UNIT_NAME_ALREADY_EXISTS",
            "Bu isimde bir kütüphane birimi zaten mevcut.",
          );
        }
        throw err;
      }
    },
  );
}
