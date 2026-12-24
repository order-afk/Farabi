import { and, desc, eq, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import type {
  CoverBackfillAction,
  CoverBackfillJobDto,
  CoverBackfillResponse,
} from "@farabi/shared";
import {
  coverBackfillJobs,
  schoolMaterials,
  type FarabiDatabase,
} from "../../db/index";
import { AppError } from "../../errors";
import { isPgUniqueViolation, writeAuditLog, type DbOrTx } from "../inventory-helpers";

/** Sources grow slowly: a book they did not have is looked for again after this time. */
const ASK_AGAIN_AFTER_DAYS = 30;

/** Titles without a cover that belong to the school's current stock. */
export function missingCoverIn(schoolId: string): SQL | undefined {
  return and(
    eq(schoolMaterials.schoolId, schoolId),
    isNull(schoolMaterials.deletedAt),
    // Not cover_data_url, which would be read from its separate storage.
    isNull(schoolMaterials.coverVersion),
  );
}

/** Those of them that a job looks for. */
export function eligibleForBackfill(schoolId: string): SQL | undefined {
  return and(
    missingCoverIn(schoolId),
    or(
      inArray(schoolMaterials.coverStatus, ["pending", "failed"]),
      and(
        eq(schoolMaterials.coverStatus, "not_found"),
        lt(
          schoolMaterials.coverLastAttemptedAt,
          sql`now() - make_interval(days => ${ASK_AGAIN_AFTER_DAYS})`,
        ),
      ),
    ),
  );
}

type JobRow = typeof coverBackfillJobs.$inferSelect;

function toJobDto(job: JobRow): CoverBackfillJobDto {
  const processed = job.matched + job.skipped + job.failed;
  return {
    status: job.status,
    pauseReason: job.pauseReason,
    // Titles added while it runs may be found as well.
    total: Math.max(job.total, processed),
    processed,
    matched: job.matched,
    skipped: job.skipped,
    failed: job.failed,
    startedAt: job.createdAt.toISOString(),
    finishedAt: job.finishedAt?.toISOString() ?? null,
  };
}

async function countEligible(db: DbOrTx, schoolId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schoolMaterials)
    .where(eligibleForBackfill(schoolId));
  return row!.count;
}

export async function getCoverBackfill(
  db: DbOrTx,
  schoolId: string,
  online: boolean,
): Promise<CoverBackfillResponse> {
  const [missing] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schoolMaterials)
    .where(missingCoverIn(schoolId));
  const [job] = await db
    .select()
    .from(coverBackfillJobs)
    .where(eq(coverBackfillJobs.schoolId, schoolId))
    .orderBy(desc(coverBackfillJobs.createdAt))
    .limit(1);
  return {
    online,
    missingCovers: missing!.count,
    eligible: await countEligible(db, schoolId),
    job: job ? toJobDto(job) : null,
  };
}

export async function startCoverBackfill(
  db: FarabiDatabase,
  { schoolId, userId }: { schoolId: string; userId: string },
): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      const total = await countEligible(tx, schoolId);
      if (total === 0) {
        throw new AppError(
          409,
          "COVER_BACKFILL_NOTHING_TO_DO",
          "Şu anda internette aranacak kapaksız kitap yok.",
        );
      }
      const [job] = await tx
        .insert(coverBackfillJobs)
        .values({ schoolId, total })
        .returning({ id: coverBackfillJobs.id });
      await writeAuditLog(tx, {
        schoolId,
        actorUserId: userId,
        action: "COVER_BACKFILL_STARTED",
        entityType: "cover_backfill_job",
        entityId: job!.id,
        metadataJson: { total },
      });
    });
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new AppError(
        409,
        "COVER_BACKFILL_ALREADY_OPEN",
        "Kapak tamamlama işlemi zaten başlatılmış.",
      );
    }
    throw err;
  }
}

const ACTIONS = {
  pause: {
    from: ["running"],
    set: { status: "paused", pauseReason: "user" },
    audit: "COVER_BACKFILL_PAUSED",
  },
  resume: {
    from: ["paused"],
    set: { status: "running", pauseReason: null },
    audit: "COVER_BACKFILL_RESUMED",
  },
  cancel: {
    from: ["running", "paused"],
    set: { status: "cancelled", pauseReason: null },
    audit: "COVER_BACKFILL_CANCELLED",
  },
} as const;

export async function changeCoverBackfill(
  db: FarabiDatabase,
  { schoolId, userId }: { schoolId: string; userId: string },
  action: CoverBackfillAction,
): Promise<void> {
  const { from, set, audit } = ACTIONS[action];
  await db.transaction(async (tx) => {
    const [job] = await tx
      .update(coverBackfillJobs)
      .set({
        ...set,
        updatedAt: new Date(),
        ...(action === "cancel" ? { finishedAt: new Date() } : {}),
      })
      .where(
        and(
          eq(coverBackfillJobs.schoolId, schoolId),
          inArray(coverBackfillJobs.status, [...from]),
        ),
      )
      .returning();
    if (!job) {
      throw new AppError(
        409,
        "COVER_BACKFILL_STATE_CHANGED",
        "Kapak tamamlama işleminin durumu değişmiş. Güncel duruma bakıp tekrar deneyin.",
      );
    }
    await writeAuditLog(tx, {
      schoolId,
      actorUserId: userId,
      action: audit,
      entityType: "cover_backfill_job",
      entityId: job.id,
      metadataJson: { matched: job.matched, skipped: job.skipped, failed: job.failed },
    });
  });
}
