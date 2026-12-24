import { and, asc, count, eq, inArray, isNull, sql } from "drizzle-orm";
import type {
  ShelfBulkBlocked,
  ShelfBulkRequestParsed,
  ShelfBulkResponse,
} from "@farabi/shared";
import {
  copies,
  libraryUnits,
  shelfLocations,
  type FarabiDatabase,
} from "../../db/index";
import { transactionWithDeadlockRetry } from "../../db/transaction";
import { AppError } from "../../errors";
import { writeAuditLog, type DbOrTx } from "../inventory-helpers";

interface ActorContext {
  schoolId: string;
  userId: string;
}

type ShelfRow = typeof shelfLocations.$inferSelect;
type ShelfChanges = Extract<
  ShelfBulkRequestParsed,
  { action: "update" }
>["changes"];

const AUDIT_ACTIONS = {
  activate: "SHELF_BULK_ACTIVATED",
  deactivate: "SHELF_BULK_DEACTIVATED",
  update: "SHELF_BULK_UPDATED",
  delete: "SHELF_BULK_DELETED",
} as const;

/**
 * Applies one action to several shelves of the actor's school in one transaction. Shelves that must
 * not be changed are reported in `blocked`, and the others are still processed. IDs of another school
 * and IDs that do not exist both end up in `notFoundIds`, so nobody learns which of the two they are.
 */
export async function runShelfBulkAction(
  db: FarabiDatabase,
  actor: ActorContext,
  request: ShelfBulkRequestParsed,
): Promise<ShelfBulkResponse> {
  return transactionWithDeadlockRetry(db, async (tx) => {
    const { schoolId } = actor;
    // A copy being put on a shelf holds a lock on the shelf until it is committed, so after this
    // query the copies of the shelves are final and no new ones can come.
    const shelves = await tx
      .select()
      .from(shelfLocations)
      .where(
        and(
          eq(shelfLocations.schoolId, schoolId),
          inArray(shelfLocations.id, request.ids),
        ),
      )
      .orderBy(asc(shelfLocations.id))
      .for("update");
    const found = new Set(shelves.map((shelf) => shelf.id));
    shelves.sort(
      (a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code),
    );

    const response: ShelfBulkResponse = {
      updatedIds: [],
      deletedIds: [],
      blocked: [],
      notFoundIds: request.ids.filter((id) => !found.has(id)),
      movedCopyCount: 0,
    };
    let changed: ShelfRow[];
    let metadata: Record<string, unknown> = {};

    if (request.action === "delete") {
      const result = await deleteUnusedShelves(tx, schoolId, shelves);
      changed = result.deleted;
      response.deletedIds = idsOf(changed);
      response.blocked = result.blocked;
    } else if (request.action === "update") {
      const result = await updateShelves(tx, schoolId, shelves, request.changes);
      changed = result.updated;
      response.updatedIds = idsOf(changed);
      response.blocked = result.blocked;
      response.movedCopyCount = result.movedCopyCount;
      metadata = {
        changes: request.changes,
        movedCopyCount: result.movedCopyCount,
      };
    } else {
      const isActive = request.action === "activate";
      changed = shelves.filter((shelf) => shelf.isActive !== isActive);
      await tx
        .update(shelfLocations)
        .set({ isActive, updatedAt: new Date() })
        .where(ownShelves(schoolId, changed));
      response.updatedIds = idsOf(shelves);
    }

    if (changed.length > 0) {
      await writeAuditLog(tx, {
        schoolId,
        actorUserId: actor.userId,
        action: AUDIT_ACTIONS[request.action],
        entityType: "shelf_location",
        metadataJson: {
          shelfCount: changed.length,
          codes: changed.map((shelf) => shelf.code),
          shelfIds: idsOf(changed),
          ...metadata,
        },
      });
    }
    return response;
  });
}

const idsOf = (shelves: ShelfRow[]) => shelves.map((shelf) => shelf.id);

const ownShelves = (schoolId: string, shelves: ShelfRow[]) =>
  and(
    eq(shelfLocations.schoolId, schoolId),
    inArray(shelfLocations.id, idsOf(shelves)),
  );

/** How many copies are linked to each shelf; soft-deleted ones count in `linked` only. */
async function countCopies(tx: DbOrTx, schoolId: string, shelves: ShelfRow[]) {
  const rows = await tx
    .select({
      shelfId: copies.shelfLocationId,
      linked: count(),
      current: sql<number>`count(*) filter (where ${copies.deletedAt} is null)::int`,
    })
    .from(copies)
    .where(
      and(
        eq(copies.schoolId, schoolId),
        inArray(copies.shelfLocationId, idsOf(shelves)),
      ),
    )
    .groupBy(copies.shelfLocationId);
  return new Map(rows.map((row) => [row.shelfId, row]));
}

/** The foreign key would silently take copies off a deleted shelf, so such shelves are kept. */
async function deleteUnusedShelves(
  tx: DbOrTx,
  schoolId: string,
  shelves: ShelfRow[],
) {
  const counts = await countCopies(tx, schoolId, shelves);
  const blocked: ShelfBulkBlocked[] = [];
  const deleted = shelves.filter((shelf) => {
    const copyCounts = counts.get(shelf.id);
    if (!copyCounts) return true;
    blocked.push({
      id: shelf.id,
      code: shelf.code,
      copyCount: copyCounts.current,
      reason: copyCounts.current > 0 ? "HAS_COPIES" : "HAS_ARCHIVED_COPIES",
    });
    return false;
  });
  await tx.delete(shelfLocations).where(ownShelves(schoolId, deleted));
  return { deleted, blocked };
}

async function updateShelves(
  tx: DbOrTx,
  schoolId: string,
  shelves: ShelfRow[],
  changes: ShelfChanges,
) {
  const unitId = changes.libraryUnitId;
  const blocked: ShelfBulkBlocked[] = [];
  let updated = shelves;
  let movedCopyCount = 0;

  if (unitId !== undefined) {
    await requireActiveUnit(tx, schoolId, unitId);
    const taken = new Set(
      (
        await tx
          .select({ code: shelfLocations.code })
          .from(shelfLocations)
          .where(
            and(
              eq(shelfLocations.schoolId, schoolId),
              eq(shelfLocations.libraryUnitId, unitId),
            ),
          )
      ).map((row) => row.code),
    );
    const clashing: ShelfRow[] = [];
    updated = shelves.filter((shelf) => {
      if (shelf.libraryUnitId === unitId) return true;
      if (taken.has(shelf.code)) {
        clashing.push(shelf);
        return false;
      }
      // Two selected shelves of different units can have the same code.
      taken.add(shelf.code);
      return true;
    });
    const counts = await countCopies(tx, schoolId, clashing);
    for (const shelf of clashing) {
      blocked.push({
        id: shelf.id,
        code: shelf.code,
        copyCount: counts.get(shelf.id)?.current ?? 0,
        reason: "CODE_TAKEN",
      });
    }

    // The books move with their shelf. A copy that was registered in some other unit stays there.
    const moved = await tx
      .update(copies)
      .set({ unitId, updatedAt: new Date() })
      .from(shelfLocations)
      .where(
        and(
          ownShelves(schoolId, updated),
          sql`${shelfLocations.libraryUnitId} <> ${unitId}`,
          eq(copies.schoolId, schoolId),
          eq(copies.shelfLocationId, shelfLocations.id),
          eq(copies.unitId, shelfLocations.libraryUnitId),
          isNull(copies.deletedAt),
        ),
      )
      .returning({ id: copies.id });
    movedCopyCount = moved.length;
  }

  await tx
    .update(shelfLocations)
    .set({
      ...(unitId !== undefined ? { libraryUnitId: unitId } : {}),
      ...(changes.label !== undefined ? { label: changes.label || null } : {}),
      updatedAt: new Date(),
    })
    .where(ownShelves(schoolId, updated));
  return { updated, blocked, movedCopyCount };
}

async function requireActiveUnit(tx: DbOrTx, schoolId: string, unitId: string) {
  const [unit] = await tx
    .select({ isActive: libraryUnits.isActive })
    .from(libraryUnits)
    .where(and(eq(libraryUnits.id, unitId), eq(libraryUnits.schoolId, schoolId)))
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
      "Raflar pasif durumdaki bir kütüphane birimine taşınamaz.",
    );
  }
}
