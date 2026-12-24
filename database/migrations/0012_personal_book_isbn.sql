-- isbn_metadata_cache: title, author and so on of books that the server found on Google Books or Open
--   Library. Public facts without a school or a person, as in catalog_records, hence no school_id.
-- reading_entries: publisher and year of a personal book, and isbn_unverified for a correct ISBN that
--   neither the school catalog nor an online source knew. Existing entries stay as they are, also those
--   without an ISBN: the API requires one only for new personal books.
--
-- Rollback (after going back to the previous API version; publisher, year and the mark are lost):
--   ALTER TABLE reading_entries DROP COLUMN isbn_unverified;
--   ALTER TABLE reading_entries DROP COLUMN custom_published_year;
--   ALTER TABLE reading_entries DROP COLUMN custom_publisher;
--   DROP TABLE isbn_metadata_cache;
CREATE TABLE "isbn_metadata_cache" (
	"isbn13" varchar(13) PRIMARY KEY NOT NULL,
	"source" varchar(32) NOT NULL,
	"title" varchar(240) NOT NULL,
	"author" varchar(160),
	"publisher" varchar(255),
	"published_year" smallint,
	"page_count" integer,
	"cover_available" boolean NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "reading_entries" ADD COLUMN "custom_publisher" varchar(255);--> statement-breakpoint
ALTER TABLE "reading_entries" ADD COLUMN "custom_published_year" smallint;--> statement-breakpoint
ALTER TABLE "reading_entries" ADD COLUMN "isbn_unverified" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "reading_entries" ADD CONSTRAINT "reading_entries_unverified_has_isbn_chk" CHECK (NOT "reading_entries"."isbn_unverified" OR "reading_entries"."custom_isbn" IS NOT NULL);