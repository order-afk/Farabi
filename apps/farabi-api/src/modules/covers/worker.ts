import { setTimeout as delay } from "node:timers/promises";
import { and, asc, eq, gt, inArray, isNull, lte, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { toIsbn13, type CoverBackfillPauseReason } from "@farabi/shared";
import {
  catalogRecords,
  coverBackfillJobs,
  schoolMaterials,
  type FarabiDatabase,
} from "../../db/index";
import type { BookMetadataClient, CoverResult } from "../book-metadata/client";
import { writeAuditLog } from "../inventory-helpers";
import { eligibleForBackfill } from "./backfill-service";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

export interface CoverWorkerTiming {
  /** Between two books. Open Library asks for no more than one request per second. */
  betweenBooksMs: number;
  /** After the first, second, … book in a row for which a source did not answer. */
  backoffMs: readonly number[];
  /** When a new title is looked for again if the sources do not answer. */
  retryMs: readonly number[];
}

const DEFAULT_TIMING: CoverWorkerTiming = {
  betweenBooksMs: 2 * SECOND,
  backoffMs: [30 * SECOND, 2 * MINUTE],
  retryMs: [10 * MINUTE, HOUR, 6 * HOUR, 24 * HOUR, 72 * HOUR],
};

const STOP_MS = 5 * SECOND;

/** Without anything to do, the worker still looks around from time to time. */
const IDLE_MS = 10 * MINUTE;

export interface CoverWorkerOptions {
  timing?: Partial<CoverWorkerTiming>;
  /** Works for these schools only. Tests that share a database need it. */
  onlySchoolIds?: string[];
}

export interface CoverWorker {
  start(): void;
  /** Resolves when the book in progress is finished, or after five seconds. */
  stop(): Promise<void>;
  /** There is something new to do. */
  wake(): void;
  /** Someone asked for it just now: does not wait for the sources to recover either. */
  retryNow(): void;
}

type Job = typeof coverBackfillJobs.$inferSelect;
type Outcome = "matched" | "skipped" | "failed";

const TITLE_FIELDS = {
  id: schoolMaterials.id,
  schoolId: schoolMaterials.schoolId,
  attempts: schoolMaterials.coverAttempts,
  isbn: catalogRecords.isbn,
  title: catalogRecords.title,
  author: catalogRecords.author,
  publisher: catalogRecords.publisher,
  language: catalogRecords.language,
  materialType: catalogRecords.materialType,
};

/**
 * Looks for covers online, one book at a time for the whole server: titles added with an ISBN, and
 * the titles of the backfill jobs. What is left to do is in the database, so a restart loses nothing.
 */
export function createCoverWorker(
  {
    db,
    bookMetadata,
    log,
  }: { db: FarabiDatabase; bookMetadata: BookMetadataClient; log: FastifyBaseLogger },
  { timing: timingOverrides, onlySchoolIds }: CoverWorkerOptions = {},
): CoverWorker {
  const timing = { ...DEFAULT_TIMING, ...timingOverrides };
  let running: Promise<void> | undefined;
  let stopping = false;
  /** Work arrived since the worker last looked for some. */
  let workArrived = false;
  let retryRequested = false;
  let interrupt: (() => void) | undefined;
  /** New titles and jobs take turns, so that a large import does not hold up a job. */
  let jobsTurn = false;
  /** Books in a row for which a source did not answer. */
  let missesInARow = 0;
  /** Per job, where such a row began. */
  const missedFrom = new Map<string, { lastMaterialId: string | null; count: number }>();

  function sleep(ms: number, canWake: boolean): Promise<void> {
    if (stopping || retryRequested || (canWake && workArrived)) return Promise.resolve();
    return new Promise((done) => {
      const finish = () => {
        clearTimeout(timer);
        interrupt = undefined;
        done();
      };
      const timer = setTimeout(finish, ms);
      interrupt = () => {
        if (stopping || canWake || retryRequested) finish();
      };
    });
  }

  const inScope = (column: typeof schoolMaterials.schoolId | typeof coverBackfillJobs.schoolId) =>
    onlySchoolIds ? inArray(column, onlySchoolIds) : undefined;

  async function nextNewTitle() {
    const [title] = await db
      .select(TITLE_FIELDS)
      .from(schoolMaterials)
      .innerJoin(catalogRecords, eq(catalogRecords.id, schoolMaterials.catalogRecordId))
      .where(
        and(
          lte(schoolMaterials.coverNextAttemptAt, sql`now()`),
          isNull(schoolMaterials.deletedAt),
          isNull(schoolMaterials.coverVersion),
          inArray(schoolMaterials.coverStatus, ["pending", "failed"]),
          inScope(schoolMaterials.schoolId),
        ),
      )
      .orderBy(asc(schoolMaterials.coverNextAttemptAt))
      .limit(1);
    return title;
  }
  type Title = NonNullable<Awaited<ReturnType<typeof nextNewTitle>>>;

  async function nextJob(): Promise<Job | undefined> {
    const [job] = await db
      .select()
      .from(coverBackfillJobs)
      .where(and(eq(coverBackfillJobs.status, "running"), inScope(coverBackfillJobs.schoolId)))
      // The schools take turns.
      .orderBy(asc(coverBackfillJobs.updatedAt))
      .limit(1);
    return job;
  }

  async function nextTitleOf(job: Job): Promise<Title | undefined> {
    const [title] = await db
      .select(TITLE_FIELDS)
      .from(schoolMaterials)
      .innerJoin(catalogRecords, eq(catalogRecords.id, schoolMaterials.catalogRecordId))
      .where(
        and(
          eligibleForBackfill(job.schoolId),
          job.lastMaterialId ? gt(schoolMaterials.id, job.lastMaterialId) : undefined,
        ),
      )
      .orderBy(asc(schoolMaterials.id))
      .limit(1);
    return title;
  }

  function lookFor(title: Title): Promise<CoverResult> {
    const isbn13 = title.isbn && toIsbn13(title.isbn);
    if (isbn13) {
      return bookMetadata.fetchCover(isbn13);
    }
    // Films and magazines share their titles with books.
    const isBook = !["audiovisual", "periodical"].includes(title.materialType);
    if (!isBook || !title.author) {
      return Promise.resolve({ status: "not_found" });
    }
    return bookMetadata.findCover({ ...title, author: title.author });
  }

  /** Stores what was found out, unless staff changed the title or its cover in the meantime. */
  async function record(title: Title, result: CoverResult, job?: Job): Promise<Outcome> {
    return db.transaction(async (tx) => {
      const [current] = await tx
        .select({ ...TITLE_FIELDS, coverStatus: schoolMaterials.coverStatus })
        .from(schoolMaterials)
        .innerJoin(catalogRecords, eq(catalogRecords.id, schoolMaterials.catalogRecordId))
        .where(
          and(
            eq(schoolMaterials.schoolId, title.schoolId),
            eq(schoolMaterials.id, title.id),
            isNull(schoolMaterials.deletedAt),
            isNull(schoolMaterials.coverVersion),
          ),
        )
        .for("update", { of: schoolMaterials });
      const unchanged =
        current &&
        current.coverStatus !== "manual" &&
        current.isbn === title.isbn &&
        current.title === title.title &&
        current.author === title.author;

      const outcome: Outcome =
        result.status === "found"
          ? "matched"
          : result.status === "not_found"
            ? "skipped"
            : "failed";
      if (unchanged) {
        const retryMs =
          result.status === "unavailable" && !job
            ? timing.retryMs[current.attempts]
            : undefined;
        await tx
          .update(schoolMaterials)
          .set({
            ...(result.status === "found"
              ? {
                  coverDataUrl: result.image.dataUrl,
                  coverStatus: "fetched" as const,
                  coverSource: result.source,
                }
              : {
                  coverStatus:
                    result.status === "not_found"
                      ? ("not_found" as const)
                      : ("failed" as const),
                }),
            // The column is a smallint.
            coverAttempts: Math.min(current.attempts + 1, 1000),
            coverLastAttemptedAt: sql`now()`,
            coverNextAttemptAt:
              retryMs === undefined ? null : new Date(Date.now() + retryMs),
          })
          .where(
            and(
              eq(schoolMaterials.schoolId, title.schoolId),
              eq(schoolMaterials.id, title.id),
            ),
          );
      }
      const counted: Outcome =
        outcome === "matched" && !unchanged ? "skipped" : outcome;
      if (job) {
        // Also if it was paused or cancelled in the meantime: this book is done.
        await tx
          .update(coverBackfillJobs)
          .set({
            lastMaterialId: title.id,
            [counted]: sql`${coverBackfillJobs[counted]} + 1`,
            updatedAt: sql`clock_timestamp()`,
          })
          .where(
            and(
              eq(coverBackfillJobs.schoolId, job.schoolId),
              eq(coverBackfillJobs.id, job.id),
            ),
          );
      }
      return counted;
    });
  }

  async function finishJob(job: Job): Promise<void> {
    await db.transaction(async (tx) => {
      const [finished] = await tx
        .update(coverBackfillJobs)
        .set({
          status: "completed",
          updatedAt: sql`clock_timestamp()`,
          finishedAt: sql`now()`,
        })
        .where(
          and(
            eq(coverBackfillJobs.schoolId, job.schoolId),
            eq(coverBackfillJobs.id, job.id),
            eq(coverBackfillJobs.status, "running"),
          ),
        )
        .returning();
      if (!finished) return;
      await writeAuditLog(tx, {
        schoolId: job.schoolId,
        actorUserId: null,
        action: "COVER_BACKFILL_COMPLETED",
        entityType: "cover_backfill_job",
        entityId: job.id,
        metadataJson: {
          matched: finished.matched,
          skipped: finished.skipped,
          failed: finished.failed,
        },
      });
    });
  }

  /** Pauses the job, and returns to the first of the books for which nobody answered. */
  async function pauseJob(job: Job, reason: CoverBackfillPauseReason): Promise<void> {
    const missed = missedFrom.get(job.id);
    await db
      .update(coverBackfillJobs)
      .set({
        status: "paused",
        pauseReason: reason,
        updatedAt: sql`clock_timestamp()`,
        ...(missed
          ? {
              lastMaterialId: missed.lastMaterialId,
              failed: sql`${coverBackfillJobs.failed} - ${missed.count}`,
            }
          : {}),
      })
      .where(
        and(
          eq(coverBackfillJobs.schoolId, job.schoolId),
          eq(coverBackfillJobs.id, job.id),
          eq(coverBackfillJobs.status, "running"),
        ),
      );
    log.warn({ reason }, "Cover backfill paused: the sources do not answer");
  }

  /** Deals with one book. Returns how long to wait before the next one, or null without work. */
  async function step(): Promise<number | null> {
    let job: Job | undefined;
    let title: Title | undefined;
    for (const takeJob of [jobsTurn, !jobsTurn]) {
      if (takeJob) {
        job = await nextJob();
        title = job && (await nextTitleOf(job));
        if (job && !title) {
          await finishJob(job);
          return 0;
        }
      } else {
        title = await nextNewTitle();
      }
      if (title) break;
    }
    if (!title) return null;
    jobsTurn = !job;

    const result = await lookFor(title);
    await record(title, result, job);

    if (result.status !== "unavailable") {
      missesInARow = 0;
      missedFrom.clear();
      return timing.betweenBooksMs;
    }
    missesInARow += 1;
    if (job) {
      const missed = missedFrom.get(job.id);
      missedFrom.set(job.id, {
        lastMaterialId: missed ? missed.lastMaterialId : job.lastMaterialId,
        count: (missed?.count ?? 0) + 1,
      });
      if (missesInARow > timing.backoffMs.length) {
        await pauseJob(job, result.reason);
        missedFrom.delete(job.id);
      }
    }
    return timing.backoffMs[Math.min(missesInARow, timing.backoffMs.length) - 1] ?? 0;
  }

  async function run(): Promise<void> {
    while (!stopping) {
      let wait: number | null;
      try {
        workArrived = false;
        if (retryRequested) {
          retryRequested = false;
          missesInARow = 0;
        }
        wait = await step();
      } catch (err) {
        // Without the title, and the image is not in the message either.
        log.error({ code: (err as { code?: unknown }).code }, "Cover search failed");
        wait = MINUTE;
      }
      if (wait === null) await sleep(IDLE_MS, true);
      else await sleep(wait, false);
    }
  }

  return {
    start() {
      // Without the internet there is nothing to do; what is queued stays queued.
      if (bookMetadata.online) running ??= run();
    },
    async stop() {
      stopping = true;
      interrupt?.();
      // A source may take long to answer; Docker gives the server ten seconds to stop.
      await Promise.race([running, delay(STOP_MS, undefined, { ref: false })]);
    },
    wake() {
      workArrived = true;
      interrupt?.();
    },
    retryNow() {
      workArrived = true;
      retryRequested = true;
      interrupt?.();
    },
  };
}
