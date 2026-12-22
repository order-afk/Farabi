-- school_materials.cover_version: a fingerprint of the cover image, kept by PostgreSQL itself. Lists send
--   it instead of the image. Adding it rewrites the table once, covers included, so the upgrade needs
--   free disk space of about the size of school_materials while it runs.
-- farabi_search_key(): the form in which titles, authors and Dewey codes are compared. It names the
--   Turkish letters itself, because lower() and ILIKE depend on the operating system's locale. All four
--   forms of the letter I become "i": Turkish pairs I with ı, but foreign titles pair it with i.
--   U+0307 is the dot that JavaScript leaves behind when it lowercases İ.
--   Changing this function later means rebuilding catalog_records_search_idx.
-- pg_trgm: ships with PostgreSQL, also in the Alpine image. It lets an index serve '%...%' searches.
--
-- Rollback (after going back to the previous API version):
--   DROP INDEX catalog_records_search_idx;
--   DROP FUNCTION farabi_search_key(text);
--   DROP EXTENSION pg_trgm;
--   ALTER TABLE school_materials DROP COLUMN cover_version;
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE FUNCTION farabi_search_key(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
AS $$ SELECT lower(translate(value, E'İIıÇĞÖŞÜÂÎÛ\u0307', 'iiiçğöşüâîû')) $$;--> statement-breakpoint
ALTER TABLE "school_materials" ADD COLUMN "cover_version" text GENERATED ALWAYS AS (md5(cover_data_url)) STORED;--> statement-breakpoint
CREATE INDEX "catalog_records_search_idx" ON "catalog_records" USING gin (farabi_search_key("title") gin_trgm_ops,farabi_search_key("author") gin_trgm_ops,farabi_search_key("dewey_code") gin_trgm_ops,"isbn" gin_trgm_ops);
