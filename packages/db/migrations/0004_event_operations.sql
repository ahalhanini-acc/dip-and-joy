CREATE TYPE "public"."checklist_instance_status" AS ENUM('open', 'completed', 'approved');--> statement-breakpoint
CREATE TYPE "public"."checklist_item_type" AS ENUM('checkbox', 'quantity', 'text', 'photo', 'signature');--> statement-breakpoint
CREATE TYPE "public"."checklist_stage" AS ENUM('preparation', 'departure', 'venue_setup', 'service', 'return', 'cleaning', 'equipment_inspection');--> statement-breakpoint
CREATE TYPE "public"."food_safety_status" AS ENUM('safe_reusable', 'quarantine', 'unsafe_waste');--> statement-breakpoint
CREATE TYPE "public"."material_issue_kind" AS ENUM('planned', 'additional');--> statement-breakpoint
CREATE TABLE "checklist_instance_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" uuid NOT NULL,
	"template_item_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"label_ar" text NOT NULL,
	"label_en" text NOT NULL,
	"item_type" "checklist_item_type" NOT NULL,
	"is_mandatory" boolean NOT NULL,
	"requires_manager_approval" boolean DEFAULT false NOT NULL,
	"value" jsonb,
	"attachment_id" uuid,
	"completed_by" uuid,
	"completed_at" timestamp with time zone,
	"approved_by" uuid,
	"approved_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "checklist_instances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"template_version_id" uuid NOT NULL,
	"stage" "checklist_stage" NOT NULL,
	"status" "checklist_instance_status" DEFAULT 'open' NOT NULL,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "checklist_template_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"template_version_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"label_ar" text NOT NULL,
	"label_en" text NOT NULL,
	"item_type" "checklist_item_type" DEFAULT 'checkbox' NOT NULL,
	"is_mandatory" boolean DEFAULT true NOT NULL,
	"requires_manager_approval" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "checklist_template_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"template_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"is_active" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "checklist_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"cart_type_id" uuid,
	"stage" "checklist_stage" NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event_material_issue_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"issue_id" uuid NOT NULL,
	"material_line_id" uuid NOT NULL,
	"batch_id" uuid,
	"quantity" numeric(14, 4) NOT NULL,
	"unit_cost" numeric(18, 6) NOT NULL,
	"stock_movement_id" uuid,
	CONSTRAINT "event_material_issue_lines_qty_pos" CHECK ("event_material_issue_lines"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "event_material_issues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text NOT NULL,
	"order_id" uuid NOT NULL,
	"kind" "material_issue_kind" DEFAULT 'planned' NOT NULL,
	"responsible_user_id" uuid,
	"idempotency_key" text NOT NULL,
	"posted_by" uuid NOT NULL,
	"posted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event_material_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"batch_id" uuid,
	"unit_id" uuid NOT NULL,
	"planned_quantity" numeric(14, 4) DEFAULT '0' NOT NULL,
	"issued_quantity" numeric(14, 4) DEFAULT '0' NOT NULL,
	"additional_issued_quantity" numeric(14, 4) DEFAULT '0' NOT NULL,
	"returned_usable_quantity" numeric(14, 4) DEFAULT '0' NOT NULL,
	"quarantined_quantity" numeric(14, 4) DEFAULT '0' NOT NULL,
	"consumed_quantity" numeric(14, 4) DEFAULT '0' NOT NULL,
	"wasted_quantity" numeric(14, 4) DEFAULT '0' NOT NULL,
	"damaged_quantity" numeric(14, 4) DEFAULT '0' NOT NULL,
	"missing_quantity" numeric(14, 4) DEFAULT '0' NOT NULL,
	"unit_cost" numeric(18, 6),
	"nothing_remaining_confirmed" boolean DEFAULT false NOT NULL,
	"reconciled_at" timestamp with time zone,
	"reconciled_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_material_lines_uq" UNIQUE NULLS NOT DISTINCT("order_id","product_id","batch_id"),
	CONSTRAINT "event_material_lines_nonneg" CHECK ("event_material_lines"."planned_quantity" >= 0 AND "event_material_lines"."issued_quantity" >= 0 AND "event_material_lines"."additional_issued_quantity" >= 0 AND "event_material_lines"."returned_usable_quantity" >= 0 AND "event_material_lines"."quarantined_quantity" >= 0 AND "event_material_lines"."consumed_quantity" >= 0 AND "event_material_lines"."wasted_quantity" >= 0 AND "event_material_lines"."damaged_quantity" >= 0 AND "event_material_lines"."missing_quantity" >= 0),
	CONSTRAINT "event_material_lines_balanced_when_reconciled" CHECK ("event_material_lines"."reconciled_at" IS NULL OR ("event_material_lines"."issued_quantity" + "event_material_lines"."additional_issued_quantity" = "event_material_lines"."returned_usable_quantity" + "event_material_lines"."quarantined_quantity" + "event_material_lines"."consumed_quantity" + "event_material_lines"."wasted_quantity" + "event_material_lines"."damaged_quantity" + "event_material_lines"."missing_quantity")),
	CONSTRAINT "event_material_lines_nothing_remaining" CHECK ("event_material_lines"."reconciled_at" IS NULL OR "event_material_lines"."returned_usable_quantity" > 0 OR "event_material_lines"."nothing_remaining_confirmed")
);
--> statement-breakpoint
CREATE TABLE "event_material_return_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"return_id" uuid NOT NULL,
	"material_line_id" uuid NOT NULL,
	"batch_id" uuid,
	"returned_usable_quantity" numeric(14, 4) DEFAULT '0' NOT NULL,
	"quarantined_quantity" numeric(14, 4) DEFAULT '0' NOT NULL,
	"consumed_quantity" numeric(14, 4) DEFAULT '0' NOT NULL,
	"wasted_quantity" numeric(14, 4) DEFAULT '0' NOT NULL,
	"damaged_quantity" numeric(14, 4) DEFAULT '0' NOT NULL,
	"missing_quantity" numeric(14, 4) DEFAULT '0' NOT NULL,
	"food_safety_status" "food_safety_status",
	"notes" text,
	CONSTRAINT "event_material_return_lines_nonneg" CHECK ("event_material_return_lines"."returned_usable_quantity" >= 0 AND "event_material_return_lines"."quarantined_quantity" >= 0 AND "event_material_return_lines"."consumed_quantity" >= 0 AND "event_material_return_lines"."wasted_quantity" >= 0 AND "event_material_return_lines"."damaged_quantity" >= 0 AND "event_material_return_lines"."missing_quantity" >= 0),
	CONSTRAINT "event_material_return_lines_safe_return" CHECK ("event_material_return_lines"."returned_usable_quantity" = 0 OR "event_material_return_lines"."food_safety_status" = 'safe_reusable')
);
--> statement-breakpoint
CREATE TABLE "event_material_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text NOT NULL,
	"order_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"food_safety_checked_by" uuid,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"posted_by" uuid NOT NULL,
	"posted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "checklist_instance_items" ADD CONSTRAINT "checklist_instance_items_instance_id_checklist_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."checklist_instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_instance_items" ADD CONSTRAINT "checklist_instance_items_attachment_id_attachments_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."attachments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_instance_items" ADD CONSTRAINT "checklist_instance_items_completed_by_users_id_fk" FOREIGN KEY ("completed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_instance_items" ADD CONSTRAINT "checklist_instance_items_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_instances" ADD CONSTRAINT "checklist_instances_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_instances" ADD CONSTRAINT "checklist_instances_template_version_id_checklist_template_versions_id_fk" FOREIGN KEY ("template_version_id") REFERENCES "public"."checklist_template_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_template_items" ADD CONSTRAINT "checklist_template_items_template_version_id_checklist_template_versions_id_fk" FOREIGN KEY ("template_version_id") REFERENCES "public"."checklist_template_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_template_versions" ADD CONSTRAINT "checklist_template_versions_template_id_checklist_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."checklist_templates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_template_versions" ADD CONSTRAINT "checklist_template_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_templates" ADD CONSTRAINT "checklist_templates_cart_type_id_cart_types_id_fk" FOREIGN KEY ("cart_type_id") REFERENCES "public"."cart_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_material_issue_lines" ADD CONSTRAINT "event_material_issue_lines_issue_id_event_material_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."event_material_issues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_material_issue_lines" ADD CONSTRAINT "event_material_issue_lines_material_line_id_event_material_lines_id_fk" FOREIGN KEY ("material_line_id") REFERENCES "public"."event_material_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_material_issue_lines" ADD CONSTRAINT "event_material_issue_lines_batch_id_inventory_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."inventory_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_material_issue_lines" ADD CONSTRAINT "event_material_issue_lines_stock_movement_id_stock_movements_id_fk" FOREIGN KEY ("stock_movement_id") REFERENCES "public"."stock_movements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_material_issues" ADD CONSTRAINT "event_material_issues_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_material_issues" ADD CONSTRAINT "event_material_issues_responsible_user_id_users_id_fk" FOREIGN KEY ("responsible_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_material_issues" ADD CONSTRAINT "event_material_issues_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_material_lines" ADD CONSTRAINT "event_material_lines_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_material_lines" ADD CONSTRAINT "event_material_lines_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_material_lines" ADD CONSTRAINT "event_material_lines_batch_id_inventory_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."inventory_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_material_lines" ADD CONSTRAINT "event_material_lines_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_material_lines" ADD CONSTRAINT "event_material_lines_reconciled_by_users_id_fk" FOREIGN KEY ("reconciled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_material_return_lines" ADD CONSTRAINT "event_material_return_lines_return_id_event_material_returns_id_fk" FOREIGN KEY ("return_id") REFERENCES "public"."event_material_returns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_material_return_lines" ADD CONSTRAINT "event_material_return_lines_material_line_id_event_material_lines_id_fk" FOREIGN KEY ("material_line_id") REFERENCES "public"."event_material_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_material_return_lines" ADD CONSTRAINT "event_material_return_lines_batch_id_inventory_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."inventory_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_material_returns" ADD CONSTRAINT "event_material_returns_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_material_returns" ADD CONSTRAINT "event_material_returns_food_safety_checked_by_users_id_fk" FOREIGN KEY ("food_safety_checked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_material_returns" ADD CONSTRAINT "event_material_returns_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_material_returns" ADD CONSTRAINT "event_material_returns_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "checklist_instance_items_instance_idx" ON "checklist_instance_items" USING btree ("instance_id");--> statement-breakpoint
CREATE UNIQUE INDEX "checklist_instances_uq" ON "checklist_instances" USING btree ("order_id","template_version_id");--> statement-breakpoint
CREATE INDEX "checklist_instances_order_idx" ON "checklist_instances" USING btree ("order_id","stage");--> statement-breakpoint
CREATE INDEX "checklist_template_items_version_idx" ON "checklist_template_items" USING btree ("template_version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "checklist_template_versions_uq" ON "checklist_template_versions" USING btree ("template_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "checklist_template_versions_one_active_uq" ON "checklist_template_versions" USING btree ("template_id") WHERE "checklist_template_versions"."is_active";--> statement-breakpoint
CREATE UNIQUE INDEX "checklist_templates_code_uq" ON "checklist_templates" USING btree ("code");--> statement-breakpoint
CREATE INDEX "event_material_issue_lines_issue_idx" ON "event_material_issue_lines" USING btree ("issue_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_material_issues_number_uq" ON "event_material_issues" USING btree ("number");--> statement-breakpoint
CREATE UNIQUE INDEX "event_material_issues_idem_uq" ON "event_material_issues" USING btree ("idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "event_material_return_lines_material_uq" ON "event_material_return_lines" USING btree ("material_line_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_material_returns_number_uq" ON "event_material_returns" USING btree ("number");--> statement-breakpoint
CREATE UNIQUE INDEX "event_material_returns_idem_uq" ON "event_material_returns" USING btree ("idempotency_key");