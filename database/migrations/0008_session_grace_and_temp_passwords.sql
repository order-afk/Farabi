-- refresh_tokens.rotation_salt: lets a browser that lost the answer to a refresh repeat it for a few
--   seconds. Tokens rotated before this migration have no salt, so replaying them still ends the session.
-- users.must_change_password: set when staff hand out a temporary password. Accounts that already
--   exist start as false, because nothing records whether their password is still a temporary one.
--
-- Rollback (after going back to the previous API version):
--   ALTER TABLE refresh_tokens DROP COLUMN rotation_salt;
--   ALTER TABLE users DROP COLUMN must_change_password;
ALTER TABLE "refresh_tokens" ADD COLUMN "rotation_salt" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "must_change_password" boolean DEFAULT false NOT NULL;
