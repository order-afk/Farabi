-- FARABİ v2.0 Phase B: Hardcover-Inspired Personal Reading Hub
-- Adds optional page_count to catalog_records and tenant-scoped, owner-only reading tables.

ALTER TABLE "catalog_records"
	ADD COLUMN IF NOT EXISTS "page_count" integer;--> statement-breakpoint

ALTER TABLE "catalog_records"
	ADD CONSTRAINT "catalog_records_page_count_range_chk"
	CHECK ("catalog_records"."page_count" IS NULL OR ("catalog_records"."page_count" >= 1 AND "catalog_records"."page_count" <= 20000));--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "reading_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"school_material_id" uuid,
	"custom_title" varchar(240),
	"custom_author" varchar(160),
	"custom_isbn" varchar(20),
	"shelf" varchar(32) NOT NULL,
	"current_page" integer DEFAULT 0 NOT NULL,
	"total_pages" integer,
	"rating" smallint,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reading_entries_school_user_id_unique" UNIQUE("school_id","user_id","id"),
	CONSTRAINT "reading_entries_shelf_chk" CHECK ("reading_entries"."shelf" IN ('want_to_read', 'currently_reading', 'read', 'dnf')),
	CONSTRAINT "reading_entries_current_page_range_chk" CHECK ("reading_entries"."current_page" >= 0 AND "reading_entries"."current_page" <= 20000),
	CONSTRAINT "reading_entries_total_pages_range_chk" CHECK ("reading_entries"."total_pages" IS NULL OR ("reading_entries"."total_pages" >= 1 AND "reading_entries"."total_pages" <= 20000)),
	CONSTRAINT "reading_entries_rating_range_chk" CHECK ("reading_entries"."rating" IS NULL OR ("reading_entries"."rating" >= 1 AND "reading_entries"."rating" <= 5)),
	CONSTRAINT "reading_entries_material_or_custom_title_chk" CHECK ("reading_entries"."school_material_id" IS NOT NULL OR ("reading_entries"."custom_title" IS NOT NULL AND length(btrim("reading_entries"."custom_title")) > 0)),
	CONSTRAINT "reading_entries_current_lte_total_chk" CHECK ("reading_entries"."total_pages" IS NULL OR "reading_entries"."current_page" <= "reading_entries"."total_pages")
);--> statement-breakpoint

ALTER TABLE "reading_entries"
	ADD CONSTRAINT "reading_entries_school_id_schools_id_fk"
	FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "reading_entries"
	ADD CONSTRAINT "reading_entries_user_id_users_id_fk"
	FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "reading_entries"
	ADD CONSTRAINT "reading_entries_school_material_fk"
	FOREIGN KEY ("school_id","school_material_id") REFERENCES "public"."school_materials"("school_id","id") ON DELETE set null ("school_material_id") ON UPDATE no action;--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "reading_entries_school_user_material_uidx"
	ON "reading_entries" USING btree ("school_id","user_id","school_material_id")
	WHERE "reading_entries"."school_material_id" IS NOT NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "reading_entries_school_user_shelf_updated_idx"
	ON "reading_entries" USING btree ("school_id","user_id","shelf","updated_at" DESC NULLS LAST);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "reading_progress_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"reading_entry_id" uuid NOT NULL,
	"previous_page" integer NOT NULL,
	"new_page" integer NOT NULL,
	"pages_delta" integer NOT NULL,
	"logged_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reading_progress_logs_previous_page_chk" CHECK ("reading_progress_logs"."previous_page" >= 0),
	CONSTRAINT "reading_progress_logs_new_page_chk" CHECK ("reading_progress_logs"."new_page" >= 0)
);--> statement-breakpoint

ALTER TABLE "reading_progress_logs"
	ADD CONSTRAINT "reading_progress_logs_school_id_schools_id_fk"
	FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "reading_progress_logs"
	ADD CONSTRAINT "reading_progress_logs_user_id_users_id_fk"
	FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "reading_progress_logs"
	ADD CONSTRAINT "reading_progress_logs_entry_fk"
	FOREIGN KEY ("school_id","user_id","reading_entry_id") REFERENCES "public"."reading_entries"("school_id","user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "reading_progress_logs_school_user_logged_idx"
	ON "reading_progress_logs" USING btree ("school_id","user_id","logged_at" DESC NULLS LAST);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "reading_journals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"reading_entry_id" uuid NOT NULL,
	"entry_type" varchar(16) DEFAULT 'note' NOT NULL,
	"page_number" integer,
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reading_journals_entry_type_chk" CHECK ("reading_journals"."entry_type" IN ('note', 'quote')),
	CONSTRAINT "reading_journals_page_number_range_chk" CHECK ("reading_journals"."page_number" IS NULL OR ("reading_journals"."page_number" >= 1 AND "reading_journals"."page_number" <= 20000)),
	CONSTRAINT "reading_journals_content_length_chk" CHECK (length(btrim("reading_journals"."content")) >= 1 AND length("reading_journals"."content") <= 1500)
);--> statement-breakpoint

ALTER TABLE "reading_journals"
	ADD CONSTRAINT "reading_journals_school_id_schools_id_fk"
	FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "reading_journals"
	ADD CONSTRAINT "reading_journals_user_id_users_id_fk"
	FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "reading_journals"
	ADD CONSTRAINT "reading_journals_entry_fk"
	FOREIGN KEY ("school_id","user_id","reading_entry_id") REFERENCES "public"."reading_entries"("school_id","user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "reading_journals_school_user_entry_created_idx"
	ON "reading_journals" USING btree ("school_id","user_id","reading_entry_id","created_at" DESC NULLS LAST);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "reading_goals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"goal_year" integer NOT NULL,
	"target_books" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reading_goals_school_user_year_unique" UNIQUE("school_id","user_id","goal_year"),
	CONSTRAINT "reading_goals_year_range_chk" CHECK ("reading_goals"."goal_year" >= 2020 AND "reading_goals"."goal_year" <= 2100),
	CONSTRAINT "reading_goals_target_books_range_chk" CHECK ("reading_goals"."target_books" >= 1 AND "reading_goals"."target_books" <= 500)
);--> statement-breakpoint

ALTER TABLE "reading_goals"
	ADD CONSTRAINT "reading_goals_school_id_schools_id_fk"
	FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "reading_goals"
	ADD CONSTRAINT "reading_goals_user_id_users_id_fk"
	FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
