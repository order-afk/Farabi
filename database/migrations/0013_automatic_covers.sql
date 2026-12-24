-- Covers that the server looks for online.
-- school_materials: what is known about the search for each cover, so that no source is asked again
--   and again about a book it does not have, and no cover that staff chose is ever changed.
--   Every cover that exists now counts as chosen by staff ('manual'), and so does the missing cover of
--   a title whose cover staff removed, as recorded in audit_logs. Other titles are 'pending'; the
--   server looks for them only when an administrator starts a job.
-- cover_backfill_jobs: those jobs, with their progress. At most one per school is running or paused.
--
-- Rollback (after going back to the previous API version; the fetched covers stay):
--   DROP TABLE cover_backfill_jobs;
--   ALTER TABLE school_materials DROP COLUMN cover_status, DROP COLUMN cover_source,
--     DROP COLUMN cover_attempts, DROP COLUMN cover_last_attempted_at,
--     DROP COLUMN cover_next_attempt_at;
CREATE TABLE "cover_backfill_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"status" varchar(16) DEFAULT 'running' NOT NULL,
	"pause_reason" varchar(16),
	"last_material_id" uuid,
	"total" integer NOT NULL,
	"matched" integer DEFAULT 0 NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "cover_backfill_jobs_status_chk" CHECK ("cover_backfill_jobs"."status" IN ('running', 'paused', 'completed', 'cancelled')),
	CONSTRAINT "cover_backfill_jobs_pause_reason_chk" CHECK (("cover_backfill_jobs"."status" = 'paused') = ("cover_backfill_jobs"."pause_reason" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "school_materials" ADD COLUMN "cover_status" varchar(16) DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "school_materials" ADD COLUMN "cover_source" varchar(32);--> statement-breakpoint
ALTER TABLE "school_materials" ADD COLUMN "cover_attempts" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "school_materials" ADD COLUMN "cover_last_attempted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "school_materials" ADD COLUMN "cover_next_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cover_backfill_jobs" ADD CONSTRAINT "cover_backfill_jobs_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cover_backfill_jobs_school_open_uidx" ON "cover_backfill_jobs" USING btree ("school_id") WHERE "cover_backfill_jobs"."status" IN ('running', 'paused');--> statement-breakpoint
CREATE INDEX "cover_backfill_jobs_school_created_idx" ON "cover_backfill_jobs" USING btree ("school_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "school_materials_cover_next_attempt_idx" ON "school_materials" USING btree ("cover_next_attempt_at") WHERE "school_materials"."cover_next_attempt_at" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "school_materials" ADD CONSTRAINT "school_materials_cover_status_chk" CHECK ("school_materials"."cover_status" IN ('pending', 'fetched', 'not_found', 'failed', 'manual'));--> statement-breakpoint
ALTER TABLE "school_materials" ADD CONSTRAINT "school_materials_fetched_cover_chk" CHECK ("school_materials"."cover_status" <> 'fetched' OR "school_materials"."cover_data_url" IS NOT NULL);--> statement-breakpoint
UPDATE "school_materials" SET "cover_status" = 'manual'
WHERE "cover_version" IS NOT NULL
	OR EXISTS (
		SELECT 1 FROM "audit_logs"
		WHERE "audit_logs"."school_id" = "school_materials"."school_id"
			AND "audit_logs"."action" = 'MATERIAL_COVER_REMOVED'
			AND "audit_logs"."entity_id" = "school_materials"."id"::text
	);
