CREATE TABLE "supply_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cart_type_id" uuid,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"unit_ar" text NOT NULL,
	"unit_en" text NOT NULL,
	"quantity" numeric(14, 4) NOT NULL,
	"per_guests" integer DEFAULT 1 NOT NULL,
	"extra_percent" integer DEFAULT 0 NOT NULL,
	"min_quantity" numeric(14, 4) DEFAULT '0' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "supply_rules_quantity_pos" CHECK ("supply_rules"."quantity" > 0 AND "supply_rules"."min_quantity" >= 0),
	CONSTRAINT "supply_rules_per_guests_pos" CHECK ("supply_rules"."per_guests" > 0),
	CONSTRAINT "supply_rules_extra_range" CHECK ("supply_rules"."extra_percent" BETWEEN 0 AND 100)
);
--> statement-breakpoint
ALTER TABLE "supply_rules" ADD CONSTRAINT "supply_rules_cart_type_id_cart_types_id_fk" FOREIGN KEY ("cart_type_id") REFERENCES "public"."cart_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supply_rules" ADD CONSTRAINT "supply_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supply_rules_cart_type_idx" ON "supply_rules" USING btree ("cart_type_id");