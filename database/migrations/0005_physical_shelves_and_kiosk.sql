CREATE TABLE "shelf_locations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"library_unit_id" uuid NOT NULL,
	"code" varchar(24) NOT NULL,
	"label" varchar(120),
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "copies" ADD COLUMN "shelf_location_id" uuid;--> statement-breakpoint
ALTER TABLE "schools" ADD COLUMN "kiosk_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "shelf_locations" ADD CONSTRAINT "shelf_locations_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shelf_locations" ADD CONSTRAINT "shelf_locations_library_unit_id_library_units_id_fk" FOREIGN KEY ("library_unit_id") REFERENCES "public"."library_units"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "shelf_locations_school_unit_code_uidx" ON "shelf_locations" USING btree ("school_id","library_unit_id","code");--> statement-breakpoint
CREATE INDEX "shelf_locations_school_active_sort_idx" ON "shelf_locations" USING btree ("school_id","is_active","sort_order");--> statement-breakpoint
ALTER TABLE "copies" ADD CONSTRAINT "copies_shelf_location_id_shelf_locations_id_fk" FOREIGN KEY ("shelf_location_id") REFERENCES "public"."shelf_locations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "copies_school_shelf_location_idx" ON "copies" USING btree ("school_id","shelf_location_id");