-- loans.lost_at: the loan was closed because the book is lost. returned_at is set to the same moment, so
--   everything that asks "is this loan still open?" keeps working; reports that count returned or read
--   books also check lost_at. Existing loans keep NULL: until now a loan could only end with a return.
--
-- Rollback (after going back to the previous API version; lost loans then look like returned ones, their
-- copies stay marked as lost and the audit log keeps the LOAN_LOST entries):
--   ALTER TABLE loans DROP COLUMN lost_at;
ALTER TABLE "loans" ADD COLUMN "lost_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_lost_is_closed_chk" CHECK ("loans"."lost_at" IS NULL OR "loans"."returned_at" IS NOT NULL);