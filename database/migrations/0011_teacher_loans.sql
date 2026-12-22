-- Loans to teachers. loans.borrower_user_id has existed since 0000 but nothing wrote to it. Before the
--   desk starts to: the teacher must be a member of the school that lends the book (borrower_user_id only
--   pointed to users, who may belong to any school), and a loan has a student or a teacher, never both.
--   Existing loans all belong to a student and satisfy both rules.
--
-- Rollback (loans to teachers stay valid under the old rule):
--   ALTER TABLE loans DROP CONSTRAINT loans_one_borrower_chk, DROP CONSTRAINT loans_school_borrower_fk;
--   DROP INDEX loans_school_borrower_idx;
--   ALTER TABLE loans ADD CONSTRAINT loans_borrower_present_chk
--     CHECK (student_id IS NOT NULL OR borrower_user_id IS NOT NULL);
ALTER TABLE "loans" DROP CONSTRAINT "loans_borrower_present_chk";--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_school_borrower_fk" FOREIGN KEY ("school_id","borrower_user_id") REFERENCES "public"."memberships"("school_id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "loans_school_borrower_idx" ON "loans" USING btree ("school_id","borrower_user_id") WHERE "loans"."borrower_user_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_one_borrower_chk" CHECK (num_nonnulls("loans"."student_id", "loans"."borrower_user_id") = 1);