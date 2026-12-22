-- Shelf links become composite (school_id, …) foreign keys, so PostgreSQL itself refuses a copy on
-- another school's shelf and a shelf in another school's unit.
--
-- Rollback (no data is changed by this migration):
--   ALTER TABLE copies DROP CONSTRAINT copies_school_shelf_location_fk,
--     ADD CONSTRAINT copies_shelf_location_id_shelf_locations_id_fk
--     FOREIGN KEY (shelf_location_id) REFERENCES shelf_locations (id) ON DELETE SET NULL;
--   ALTER TABLE shelf_locations DROP CONSTRAINT shelf_locations_school_unit_fk,
--     ADD CONSTRAINT shelf_locations_library_unit_id_library_units_id_fk
--     FOREIGN KEY (library_unit_id) REFERENCES library_units (id) ON DELETE CASCADE;
--   ALTER TABLE shelf_locations DROP CONSTRAINT shelf_locations_school_id_id_unique;

-- The API has always refused such links, so none are expected. If there are any, stop and say how
-- many: which side of a link is wrong is for a person to decide.
DO $$
DECLARE
  v_copies bigint;
  v_shelves bigint;
BEGIN
  SELECT count(*) INTO v_copies
  FROM "copies" c JOIN "shelf_locations" s ON s."id" = c."shelf_location_id"
  WHERE s."school_id" <> c."school_id";

  SELECT count(*) INTO v_shelves
  FROM "shelf_locations" s JOIN "library_units" u ON u."id" = s."library_unit_id"
  WHERE u."school_id" <> s."school_id";

  IF v_copies > 0 OR v_shelves > 0 THEN
    RAISE EXCEPTION 'Okullar arası raf bağlantısı bulundu: % nüsha, % raf. Geçiş uygulanmadı.', v_copies, v_shelves
      USING HINT = 'docs/lan-deployment.md: "Okullar arası raf bağlantısı"';
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "copies" DROP CONSTRAINT "copies_shelf_location_id_shelf_locations_id_fk";--> statement-breakpoint
ALTER TABLE "shelf_locations" DROP CONSTRAINT "shelf_locations_library_unit_id_library_units_id_fk";--> statement-breakpoint
ALTER TABLE "shelf_locations" ADD CONSTRAINT "shelf_locations_school_id_id_unique" UNIQUE("school_id","id");--> statement-breakpoint
ALTER TABLE "shelf_locations" ADD CONSTRAINT "shelf_locations_school_unit_fk" FOREIGN KEY ("school_id","library_unit_id") REFERENCES "public"."library_units"("school_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Only shelf_location_id is cleared when a shelf is deleted; school_id stays.
ALTER TABLE "copies" ADD CONSTRAINT "copies_school_shelf_location_fk" FOREIGN KEY ("school_id","shelf_location_id") REFERENCES "public"."shelf_locations"("school_id","id") ON DELETE SET NULL ("shelf_location_id") ON UPDATE no action;
