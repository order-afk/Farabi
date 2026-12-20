CREATE TABLE "reading_social_profiles" (
	"school_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"social_opt_in" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reading_social_profiles_school_id_user_id_pk" PRIMARY KEY("school_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "student_follows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"follower_user_id" uuid NOT NULL,
	"followed_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_follows_no_self_follow_chk" CHECK ("student_follows"."follower_user_id" <> "student_follows"."followed_user_id")
);
--> statement-breakpoint
ALTER TABLE "schools" ADD COLUMN "social_feed_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "reading_social_profiles" ADD CONSTRAINT "reading_social_profiles_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_social_profiles" ADD CONSTRAINT "reading_social_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_follows" ADD CONSTRAINT "student_follows_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_follows" ADD CONSTRAINT "student_follows_follower_user_id_users_id_fk" FOREIGN KEY ("follower_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_follows" ADD CONSTRAINT "student_follows_followed_user_id_users_id_fk" FOREIGN KEY ("followed_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "student_follows_school_follower_followed_uidx" ON "student_follows" USING btree ("school_id","follower_user_id","followed_user_id");--> statement-breakpoint
CREATE INDEX "student_follows_school_followed_idx" ON "student_follows" USING btree ("school_id","followed_user_id");