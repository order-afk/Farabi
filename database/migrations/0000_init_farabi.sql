CREATE TYPE "public"."card_status" AS ENUM('active', 'revoked');--> statement-breakpoint
CREATE TYPE "public"."copy_condition" AS ENUM('good', 'damaged', 'under_repair');--> statement-breakpoint
CREATE TYPE "public"."copy_loan_status" AS ENUM('available', 'loaned', 'reserved', 'lost', 'withdrawn');--> statement-breakpoint
CREATE TYPE "public"."damage_severity" AS ENUM('minor', 'moderate', 'severe');--> statement-breakpoint
CREATE TYPE "public"."inventory_scan_result" AS ENUM('found', 'misplaced', 'unexpected_status', 'unregistered', 'duplicate');--> statement-breakpoint
CREATE TYPE "public"."inventory_session_status" AS ENUM('in_progress', 'completed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."library_unit_type" AS ENUM('main', 'branch', 'archive', 'storage', 'classroom');--> statement-breakpoint
CREATE TYPE "public"."material_type" AS ENUM('book', 'reference', 'periodical', 'audiovisual', 'ebook');--> statement-breakpoint
CREATE TYPE "public"."reservation_status" AS ENUM('waiting', 'ready', 'fulfilled', 'cancelled', 'expired');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('school_admin', 'librarian', 'student_assistant', 'teacher', 'student');--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"actor_user_id" uuid,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text,
	"metadata_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "catalog_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"isbn" text,
	"title" text NOT NULL,
	"author" text,
	"publisher" text,
	"publication_year" integer,
	"edition_number" integer,
	"dewey_code" text,
	"material_type" "material_type" DEFAULT 'book' NOT NULL,
	"language" text DEFAULT 'tr' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "copies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"school_material_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"asset_number" text NOT NULL,
	"loan_status" "copy_loan_status" DEFAULT 'available' NOT NULL,
	"condition" "copy_condition" DEFAULT 'good' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "copies_school_id_id_unique" UNIQUE("school_id","id"),
	CONSTRAINT "copies_asset_number_upper_chk" CHECK ("copies"."asset_number" = upper("copies"."asset_number"))
);
--> statement-breakpoint
CREATE TABLE "damage_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"copy_id" uuid NOT NULL,
	"reported_by" uuid NOT NULL,
	"severity" "damage_severity" NOT NULL,
	"description" text NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inventory_scans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"copy_id" uuid,
	"scanned_code" text NOT NULL,
	"result" "inventory_scan_result" NOT NULL,
	"scanned_by" uuid NOT NULL,
	"scanned_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inventory_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"unit_id" uuid,
	"started_by" uuid NOT NULL,
	"status" "inventory_session_status" DEFAULT 'in_progress' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "inventory_sessions_school_id_id_unique" UNIQUE("school_id","id")
);
--> statement-breakpoint
CREATE TABLE "library_cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"card_token" text NOT NULL,
	"status" "card_status" DEFAULT 'active' NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	CONSTRAINT "library_cards_card_token_unique" UNIQUE("card_token")
);
--> statement-breakpoint
CREATE TABLE "library_units" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"name" text NOT NULL,
	"unit_type" "library_unit_type" DEFAULT 'main' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "library_units_school_id_id_unique" UNIQUE("school_id","id"),
	CONSTRAINT "library_units_school_id_name_unique" UNIQUE("school_id","name")
);
--> statement-breakpoint
CREATE TABLE "loans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"copy_id" uuid NOT NULL,
	"student_id" uuid,
	"borrower_user_id" uuid,
	"checked_out_by" uuid NOT NULL,
	"returned_to" uuid,
	"academic_year" text NOT NULL,
	"loaned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"returned_at" timestamp with time zone,
	"renewal_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "loans_borrower_present_chk" CHECK ("loans"."student_id" IS NOT NULL OR "loans"."borrower_user_id" IS NOT NULL),
	CONSTRAINT "loans_renewal_count_non_negative_chk" CHECK ("loans"."renewal_count" >= 0),
	CONSTRAINT "loans_due_after_loaned_chk" CHECK ("loans"."due_at" > "loans"."loaned_at")
);
--> statement-breakpoint
CREATE TABLE "memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "user_role" NOT NULL,
	"permissions_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memberships_school_id_user_id_unique" UNIQUE("school_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "refresh_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refresh_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "reservations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"school_material_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"assigned_copy_id" uuid,
	"queue_position" integer NOT NULL,
	"status" "reservation_status" DEFAULT 'waiting' NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reservations_queue_position_positive_chk" CHECK ("reservations"."queue_position" > 0)
);
--> statement-breakpoint
CREATE TABLE "school_materials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"catalog_record_id" uuid NOT NULL,
	"is_loanable" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "school_materials_school_id_id_unique" UNIQUE("school_id","id")
);
--> statement-breakpoint
CREATE TABLE "schools" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"city" text NOT NULL,
	"district" text NOT NULL,
	"settings_json" jsonb DEFAULT '{"loanDays":15,"maxStudentLoans":3,"maxTeacherLoans":5,"maxRenewals":1,"reservationHoldHours":48,"maxExcelImportRows":500,"defaultAssetPrefix":"FRB"}'::jsonb NOT NULL,
	"asset_sequence" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "schools_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "students" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"user_id" uuid,
	"school_number" text NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"grade" text NOT NULL,
	"section" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "students_school_id_id_unique" UNIQUE("school_id","id"),
	CONSTRAINT "students_school_id_school_number_unique" UNIQUE("school_id","school_number")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"username" text NOT NULL,
	"email" text,
	"password_hash" text NOT NULL,
	"full_name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_username_unique" UNIQUE("username"),
	CONSTRAINT "users_email_lower_chk" CHECK ("users"."email" IS NULL OR "users"."email" = lower("users"."email"))
);
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copies" ADD CONSTRAINT "copies_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copies" ADD CONSTRAINT "copies_school_material_fk" FOREIGN KEY ("school_id","school_material_id") REFERENCES "public"."school_materials"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copies" ADD CONSTRAINT "copies_school_unit_fk" FOREIGN KEY ("school_id","unit_id") REFERENCES "public"."library_units"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "damage_reports" ADD CONSTRAINT "damage_reports_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "damage_reports" ADD CONSTRAINT "damage_reports_reported_by_users_id_fk" FOREIGN KEY ("reported_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "damage_reports" ADD CONSTRAINT "damage_reports_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "damage_reports" ADD CONSTRAINT "damage_reports_school_copy_fk" FOREIGN KEY ("school_id","copy_id") REFERENCES "public"."copies"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_scans" ADD CONSTRAINT "inventory_scans_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_scans" ADD CONSTRAINT "inventory_scans_scanned_by_users_id_fk" FOREIGN KEY ("scanned_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_scans" ADD CONSTRAINT "inventory_scans_school_session_fk" FOREIGN KEY ("school_id","session_id") REFERENCES "public"."inventory_sessions"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_scans" ADD CONSTRAINT "inventory_scans_school_copy_fk" FOREIGN KEY ("school_id","copy_id") REFERENCES "public"."copies"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_sessions" ADD CONSTRAINT "inventory_sessions_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_sessions" ADD CONSTRAINT "inventory_sessions_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_sessions" ADD CONSTRAINT "inventory_sessions_school_unit_fk" FOREIGN KEY ("school_id","unit_id") REFERENCES "public"."library_units"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_cards" ADD CONSTRAINT "library_cards_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_cards" ADD CONSTRAINT "library_cards_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_cards" ADD CONSTRAINT "library_cards_school_student_fk" FOREIGN KEY ("school_id","student_id") REFERENCES "public"."students"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_units" ADD CONSTRAINT "library_units_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_borrower_user_id_users_id_fk" FOREIGN KEY ("borrower_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_checked_out_by_users_id_fk" FOREIGN KEY ("checked_out_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_returned_to_users_id_fk" FOREIGN KEY ("returned_to") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_school_copy_fk" FOREIGN KEY ("school_id","copy_id") REFERENCES "public"."copies"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_school_student_fk" FOREIGN KEY ("school_id","student_id") REFERENCES "public"."students"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_school_material_fk" FOREIGN KEY ("school_id","school_material_id") REFERENCES "public"."school_materials"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_school_student_fk" FOREIGN KEY ("school_id","student_id") REFERENCES "public"."students"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_school_assigned_copy_fk" FOREIGN KEY ("school_id","assigned_copy_id") REFERENCES "public"."copies"("school_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_materials" ADD CONSTRAINT "school_materials_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_materials" ADD CONSTRAINT "school_materials_catalog_record_id_catalog_records_id_fk" FOREIGN KEY ("catalog_record_id") REFERENCES "public"."catalog_records"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_logs_school_created_at_idx" ON "audit_logs" USING btree ("school_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "catalog_records_isbn_idx" ON "catalog_records" USING btree ("isbn");--> statement-breakpoint
CREATE INDEX "catalog_records_title_idx" ON "catalog_records" USING btree ("title");--> statement-breakpoint
CREATE INDEX "catalog_records_dewey_code_idx" ON "catalog_records" USING btree ("dewey_code");--> statement-breakpoint
CREATE UNIQUE INDEX "copies_school_asset_active_uidx" ON "copies" USING btree ("school_id","asset_number") WHERE "copies"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "copies_school_material_idx" ON "copies" USING btree ("school_id","school_material_id");--> statement-breakpoint
CREATE INDEX "damage_reports_school_copy_idx" ON "damage_reports" USING btree ("school_id","copy_id");--> statement-breakpoint
CREATE INDEX "inventory_scans_school_session_idx" ON "inventory_scans" USING btree ("school_id","session_id");--> statement-breakpoint
CREATE INDEX "inventory_sessions_school_status_idx" ON "inventory_sessions" USING btree ("school_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "library_cards_school_student_active_uidx" ON "library_cards" USING btree ("school_id","student_id") WHERE "library_cards"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "loans_active_copy_uidx" ON "loans" USING btree ("copy_id") WHERE "loans"."returned_at" IS NULL;--> statement-breakpoint
CREATE INDEX "loans_school_student_idx" ON "loans" USING btree ("school_id","student_id");--> statement-breakpoint
CREATE INDEX "loans_school_due_at_idx" ON "loans" USING btree ("school_id","due_at");--> statement-breakpoint
CREATE INDEX "memberships_user_id_idx" ON "memberships" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "refresh_tokens_school_user_idx" ON "refresh_tokens" USING btree ("school_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reservations_school_material_student_active_uidx" ON "reservations" USING btree ("school_id","school_material_id","student_id") WHERE "reservations"."status" IN ('waiting', 'ready');--> statement-breakpoint
CREATE INDEX "reservations_school_material_status_created_idx" ON "reservations" USING btree ("school_id","school_material_id","status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "school_materials_school_catalog_active_uidx" ON "school_materials" USING btree ("school_id","catalog_record_id") WHERE "school_materials"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "students_school_id_idx" ON "students" USING btree ("school_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_lower_uidx" ON "users" USING btree (lower("email")) WHERE "users"."email" IS NOT NULL;