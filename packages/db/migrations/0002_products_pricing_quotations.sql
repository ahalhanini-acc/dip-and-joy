CREATE TYPE "public"."pricing_method" AS ENUM('manual_fixed', 'per_guest', 'package', 'cost_plus_markup', 'target_margin', 'combined');--> statement-breakpoint
CREATE TYPE "public"."quantity_basis" AS ENUM('per_guest', 'fixed', 'per_hour');--> statement-breakpoint
CREATE TYPE "public"."quotation_line_type" AS ENUM('cart', 'package', 'product', 'service', 'transportation', 'staff', 'extra_hours', 'other');--> statement-breakpoint
CREATE TYPE "public"."quotation_status" AS ENUM('draft', 'sent', 'accepted', 'rejected', 'expired', 'superseded', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."unit_dimension" AS ENUM('mass', 'volume', 'count', 'length', 'time');--> statement-breakpoint
CREATE TYPE "public"."version_status" AS ENUM('draft', 'active', 'retired');--> statement-breakpoint
CREATE TABLE "cart_type_products" (
	"cart_type_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cart_type_products_cart_type_id_product_id_pk" PRIMARY KEY("cart_type_id","product_id")
);
--> statement-breakpoint
CREATE TABLE "order_cart_packages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_cart_id" uuid NOT NULL,
	"package_version_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"order_cart_id" uuid,
	"product_id" uuid NOT NULL,
	"recipe_version_id" uuid,
	"calculated_quantity" numeric(14, 4),
	"quantity" numeric(14, 4) NOT NULL,
	"unit_id" uuid NOT NULL,
	"adjustment_reason" text,
	"unit_price" numeric(14, 3),
	"is_additional" boolean DEFAULT false NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_items_qty_nonneg" CHECK ("order_items"."quantity" >= 0),
	CONSTRAINT "order_items_adjustment_reason" CHECK ("order_items"."calculated_quantity" IS NULL OR "order_items"."quantity" = "order_items"."calculated_quantity" OR "order_items"."adjustment_reason" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "package_version_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"package_version_id" uuid NOT NULL,
	"product_id" uuid,
	"recipe_version_id" uuid,
	"quantity" numeric(14, 4) NOT NULL,
	"unit_id" uuid,
	"quantity_basis" "quantity_basis" DEFAULT 'fixed' NOT NULL,
	"is_optional" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "package_version_items_target" CHECK (num_nonnulls("package_version_items"."product_id", "package_version_items"."recipe_version_id") = 1),
	CONSTRAINT "package_version_items_qty_pos" CHECK ("package_version_items"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "package_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"package_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"status" "version_status" DEFAULT 'draft' NOT NULL,
	"pricing_method" "pricing_method" DEFAULT 'package' NOT NULL,
	"min_guests" integer,
	"max_guests" integer,
	"duration_minutes" integer NOT NULL,
	"staff_count" integer DEFAULT 1 NOT NULL,
	"price" numeric(14, 3),
	"price_per_guest" numeric(14, 3),
	"prices_include_tax" boolean DEFAULT false NOT NULL,
	"effective_from" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "package_versions_guest_range" CHECK ("package_versions"."min_guests" IS NULL OR "package_versions"."max_guests" IS NULL OR "package_versions"."max_guests" >= "package_versions"."min_guests")
);
--> statement-breakpoint
CREATE TABLE "packages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"description_ar" text,
	"description_en" text,
	"cart_type_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	"is_public" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 100 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "product_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"parent_id" uuid,
	"code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"sort_order" integer DEFAULT 100 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sku" text NOT NULL,
	"category_id" uuid NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"description_ar" text,
	"description_en" text,
	"purchase_unit_id" uuid NOT NULL,
	"inventory_unit_id" uuid NOT NULL,
	"recipe_unit_id" uuid NOT NULL,
	"standard_cost" numeric(18, 6),
	"selling_price" numeric(14, 3),
	"min_stock" numeric(14, 4) DEFAULT '0' NOT NULL,
	"shelf_life_days" integer,
	"allergens" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_stock_tracked" boolean DEFAULT true NOT NULL,
	"is_service" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "quotation_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quotation_version_id" uuid NOT NULL,
	"line_type" "quotation_line_type" NOT NULL,
	"description_ar" text NOT NULL,
	"description_en" text NOT NULL,
	"quantity" numeric(14, 4) NOT NULL,
	"unit_price" numeric(14, 3) NOT NULL,
	"line_total" numeric(14, 3) NOT NULL,
	"tax_rate_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quotation_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quotation_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"status" "quotation_status" DEFAULT 'draft' NOT NULL,
	"pricing_method" "pricing_method" NOT NULL,
	"cost_snapshot" jsonb NOT NULL,
	"pricing_snapshot" jsonb NOT NULL,
	"content_snapshot" jsonb NOT NULL,
	"estimated_cost" numeric(14, 3) NOT NULL,
	"subtotal" numeric(14, 3) NOT NULL,
	"discount_amount" numeric(14, 3) DEFAULT '0' NOT NULL,
	"tax_amount" numeric(14, 3) DEFAULT '0' NOT NULL,
	"total" numeric(14, 3) NOT NULL,
	"prices_include_tax" boolean DEFAULT false NOT NULL,
	"deposit_required" numeric(14, 3) DEFAULT '0' NOT NULL,
	"terms_ar" text,
	"terms_en" text,
	"valid_until" timestamp with time zone NOT NULL,
	"public_token_hash" text,
	"sent_at" timestamp with time zone,
	"first_viewed_at" timestamp with time zone,
	"accepted_at" timestamp with time zone,
	"rejected_at" timestamp with time zone,
	"rejection_reason" text,
	"decision_name" text,
	"decision_ip" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quotation_versions_amounts_nonneg" CHECK ("quotation_versions"."subtotal" >= 0 AND "quotation_versions"."discount_amount" >= 0 AND "quotation_versions"."tax_amount" >= 0 AND "quotation_versions"."total" >= 0 AND "quotation_versions"."deposit_required" >= 0)
);
--> statement-breakpoint
CREATE TABLE "quotations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text NOT NULL,
	"order_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recipe_version_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"recipe_version_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"quantity" numeric(14, 4) NOT NULL,
	"unit_id" uuid NOT NULL,
	"notes" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "recipe_version_items_qty_pos" CHECK ("recipe_version_items"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "recipe_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"recipe_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"status" "version_status" DEFAULT 'draft' NOT NULL,
	"yield_basis" "quantity_basis" DEFAULT 'per_guest' NOT NULL,
	"yield_quantity" numeric(14, 4) DEFAULT '1' NOT NULL,
	"prep_allowance_percent" numeric(7, 4) DEFAULT '0' NOT NULL,
	"notes" text,
	"effective_from" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recipe_versions_yield_pos" CHECK ("recipe_versions"."yield_quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "recipes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"cart_type_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "tax_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"rate_percent" numeric(7, 4) NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"effective_from" date NOT NULL,
	"effective_to" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_rates_range" CHECK ("tax_rates"."rate_percent" >= 0 AND "tax_rates"."rate_percent" < 100)
);
--> statement-breakpoint
CREATE TABLE "unit_conversions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid,
	"from_unit_id" uuid NOT NULL,
	"to_unit_id" uuid NOT NULL,
	"factor" numeric(20, 10) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unit_conversions_uq" UNIQUE NULLS NOT DISTINCT("product_id","from_unit_id","to_unit_id"),
	CONSTRAINT "unit_conversions_factor_pos" CHECK ("unit_conversions"."factor" > 0),
	CONSTRAINT "unit_conversions_distinct" CHECK ("unit_conversions"."from_unit_id" <> "unit_conversions"."to_unit_id")
);
--> statement-breakpoint
CREATE TABLE "units" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"dimension" "unit_dimension" NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cart_type_products" ADD CONSTRAINT "cart_type_products_cart_type_id_cart_types_id_fk" FOREIGN KEY ("cart_type_id") REFERENCES "public"."cart_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cart_type_products" ADD CONSTRAINT "cart_type_products_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_cart_packages" ADD CONSTRAINT "order_cart_packages_order_cart_id_order_carts_id_fk" FOREIGN KEY ("order_cart_id") REFERENCES "public"."order_carts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_cart_packages" ADD CONSTRAINT "order_cart_packages_package_version_id_package_versions_id_fk" FOREIGN KEY ("package_version_id") REFERENCES "public"."package_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_cart_id_order_carts_id_fk" FOREIGN KEY ("order_cart_id") REFERENCES "public"."order_carts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_recipe_version_id_recipe_versions_id_fk" FOREIGN KEY ("recipe_version_id") REFERENCES "public"."recipe_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_version_items" ADD CONSTRAINT "package_version_items_package_version_id_package_versions_id_fk" FOREIGN KEY ("package_version_id") REFERENCES "public"."package_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_version_items" ADD CONSTRAINT "package_version_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_version_items" ADD CONSTRAINT "package_version_items_recipe_version_id_recipe_versions_id_fk" FOREIGN KEY ("recipe_version_id") REFERENCES "public"."recipe_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_version_items" ADD CONSTRAINT "package_version_items_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_versions" ADD CONSTRAINT "package_versions_package_id_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."packages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_versions" ADD CONSTRAINT "package_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "packages" ADD CONSTRAINT "packages_cart_type_id_cart_types_id_fk" FOREIGN KEY ("cart_type_id") REFERENCES "public"."cart_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_categories" ADD CONSTRAINT "product_categories_parent_id_product_categories_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."product_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_product_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."product_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_purchase_unit_id_units_id_fk" FOREIGN KEY ("purchase_unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_inventory_unit_id_units_id_fk" FOREIGN KEY ("inventory_unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_recipe_unit_id_units_id_fk" FOREIGN KEY ("recipe_unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD CONSTRAINT "quotation_lines_quotation_version_id_quotation_versions_id_fk" FOREIGN KEY ("quotation_version_id") REFERENCES "public"."quotation_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD CONSTRAINT "quotation_lines_tax_rate_id_tax_rates_id_fk" FOREIGN KEY ("tax_rate_id") REFERENCES "public"."tax_rates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_versions" ADD CONSTRAINT "quotation_versions_quotation_id_quotations_id_fk" FOREIGN KEY ("quotation_id") REFERENCES "public"."quotations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_versions" ADD CONSTRAINT "quotation_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_version_items" ADD CONSTRAINT "recipe_version_items_recipe_version_id_recipe_versions_id_fk" FOREIGN KEY ("recipe_version_id") REFERENCES "public"."recipe_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_version_items" ADD CONSTRAINT "recipe_version_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_version_items" ADD CONSTRAINT "recipe_version_items_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_versions" ADD CONSTRAINT "recipe_versions_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_versions" ADD CONSTRAINT "recipe_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_cart_type_id_cart_types_id_fk" FOREIGN KEY ("cart_type_id") REFERENCES "public"."cart_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_conversions" ADD CONSTRAINT "unit_conversions_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_conversions" ADD CONSTRAINT "unit_conversions_from_unit_id_units_id_fk" FOREIGN KEY ("from_unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_conversions" ADD CONSTRAINT "unit_conversions_to_unit_id_units_id_fk" FOREIGN KEY ("to_unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_cart_packages_uq" ON "order_cart_packages" USING btree ("order_cart_id","package_version_id");--> statement-breakpoint
CREATE INDEX "order_items_order_idx" ON "order_items" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "package_version_items_version_idx" ON "package_version_items" USING btree ("package_version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "package_versions_uq" ON "package_versions" USING btree ("package_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "package_versions_one_active_uq" ON "package_versions" USING btree ("package_id") WHERE "package_versions"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "packages_code_uq" ON "packages" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "product_categories_code_uq" ON "product_categories" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "products_sku_uq" ON "products" USING btree ("sku");--> statement-breakpoint
CREATE INDEX "products_category_idx" ON "products" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "quotation_lines_version_idx" ON "quotation_lines" USING btree ("quotation_version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "quotation_versions_uq" ON "quotation_versions" USING btree ("quotation_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "quotation_versions_token_uq" ON "quotation_versions" USING btree ("public_token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "quotation_versions_one_accepted_uq" ON "quotation_versions" USING btree ("quotation_id") WHERE "quotation_versions"."status" = 'accepted';--> statement-breakpoint
CREATE UNIQUE INDEX "quotations_number_uq" ON "quotations" USING btree ("number");--> statement-breakpoint
CREATE INDEX "quotations_order_idx" ON "quotations" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "recipe_version_items_version_idx" ON "recipe_version_items" USING btree ("recipe_version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "recipe_versions_uq" ON "recipe_versions" USING btree ("recipe_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "recipe_versions_one_active_uq" ON "recipe_versions" USING btree ("recipe_id") WHERE "recipe_versions"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "recipes_code_uq" ON "recipes" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "tax_rates_code_uq" ON "tax_rates" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "units_code_uq" ON "units" USING btree ("code");