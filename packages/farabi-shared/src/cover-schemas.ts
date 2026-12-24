import { z } from "zod";

/**
 * Describes a title's cover without the image. The image is at `…/materials/:id/cover?v=<coverVersion>`;
 * the version changes with the image, so browsers may keep each URL for good.
 */
export const materialCoverResponseSchema = z.object({
  hasCover: z.boolean(),
  coverVersion: z.string().nullable(),
});

export type MaterialCoverResponse = z.infer<typeof materialCoverResponseSchema>;

/** Where a cover that the server fetched came from. */
export const COVER_SOURCES = ["google_books", "open_library"] as const;
export type CoverSource = (typeof COVER_SOURCES)[number];

export const COVER_STATUSES = [
  /** Not looked for yet. */
  "pending",
  /** Found online by the server. */
  "fetched",
  /** The sources have no cover for certain. */
  "not_found",
  /** The sources did not answer, or the image was unusable. */
  "failed",
  /** Uploaded or removed by staff; the server never changes it. */
  "manual",
] as const;
export type CoverStatus = (typeof COVER_STATUSES)[number];

/** What staff see about a title's cover, besides the cover itself. */
export const materialCoverOriginSchema = z.object({
  status: z.enum(COVER_STATUSES),
  source: z.enum(COVER_SOURCES).nullable(),
  /** The server will look for the cover by itself. */
  queued: z.boolean(),
});
export type MaterialCoverOrigin = z.infer<typeof materialCoverOriginSchema>;

// ----------------------------------------------------------------------------
// "Eksik Kapakları İnternetten Tamamla"
// ----------------------------------------------------------------------------

export const COVER_BACKFILL_STATUSES = [
  "running",
  "paused",
  "completed",
  "cancelled",
] as const;
export type CoverBackfillStatus = (typeof COVER_BACKFILL_STATUSES)[number];

/** Who stopped a paused job: a person, or the server because the sources do not answer. */
export const COVER_BACKFILL_PAUSE_REASONS = ["user", "offline", "rate_limited"] as const;
export type CoverBackfillPauseReason = (typeof COVER_BACKFILL_PAUSE_REASONS)[number];

const count = z.number().int().nonnegative();

export const coverBackfillJobSchema = z.object({
  status: z.enum(COVER_BACKFILL_STATUSES),
  pauseReason: z.enum(COVER_BACKFILL_PAUSE_REASONS).nullable(),
  total: count,
  /** matched + skipped + failed */
  processed: count,
  matched: count,
  skipped: count,
  failed: count,
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
});
export type CoverBackfillJobDto = z.infer<typeof coverBackfillJobSchema>;

export const coverBackfillResponseSchema = z.object({
  /** False if the server is set up never to use the internet. */
  online: z.boolean(),
  /** Titles without a cover. */
  missingCovers: count,
  /** Those among them that a new job would look for. */
  eligible: count,
  /** The current job, or else the last one. */
  job: coverBackfillJobSchema.nullable(),
});
export type CoverBackfillResponse = z.infer<typeof coverBackfillResponseSchema>;

export const coverBackfillActionSchema = z.object({
  action: z.enum(["pause", "resume", "cancel"], { error: "Geçersiz işlem." }),
});
export type CoverBackfillAction = z.infer<typeof coverBackfillActionSchema>["action"];
