CREATE TYPE "public"."cart_unit_status" AS ENUM('available', 'reserved', 'preparing', 'deployed', 'cleaning', 'under_maintenance', 'out_of_service', 'retired');--> statement-breakpoint
CREATE TYPE "public"."communication_channel" AS ENUM('phone', 'whatsapp', 'instagram', 'email', 'in_person', 'website', 'other');--> statement-breakpoint
CREATE TYPE "public"."communication_direction" AS ENUM('inbound', 'outbound', 'internal_note');--> statement-breakpoint
CREATE TYPE "public"."contact_source" AS ENUM('instagram', 'whatsapp', 'phone_call', 'website', 'referral', 'other');--> statement-breakpoint
CREATE TYPE "public"."customer_type" AS ENUM('individual', 'company');--> statement-breakpoint
CREATE TYPE "public"."inquiry_kind" AS ENUM('inquiry', 'booking_request');--> statement-breakpoint
CREATE TYPE "public"."inquiry_status" AS ENUM('new', 'contacted', 'follow_up_required', 'interested', 'converted', 'lost', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."order_financial_status" AS ENUM('not_invoiced', 'deposit_received', 'unpaid', 'partially_paid', 'fully_paid', 'overdue', 'refunded', 'written_off');--> statement-breakpoint
CREATE TYPE "public"."order_operational_status" AS ENUM('new_request', 'draft', 'quotation_prepared', 'awaiting_customer_approval', 'confirmed', 'scheduled', 'preparing', 'ready_for_departure', 'departed', 'at_venue', 'in_service', 'service_completed', 'returning', 'returned', 'under_reconciliation', 'awaiting_manager_approval', 'operationally_closed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."reservation_purpose" AS ENUM('event', 'maintenance', 'cleaning', 'other');--> statement-breakpoint
CREATE TYPE "public"."reservation_status" AS ENUM('hold', 'confirmed', 'released', 'expired', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."resource_type" AS ENUM('cart_unit', 'vehicle', 'employee', 'equipment');--> statement-breakpoint
CREATE TYPE "public"."order_status_kind" AS ENUM('operational', 'financial');--> statement-breakpoint
CREATE TABLE "cart_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"description_ar" text,
	"description_en" text,
	"default_staff_count" integer DEFAULT 1 NOT NULL,
	"default_service_minutes" integer DEFAULT 120 NOT NULL,
	"setup_minutes" integer DEFAULT 60 NOT NULL,
	"cleanup_minutes" integer DEFAULT 60 NOT NULL,
	"setup_requirements_ar" text,
	"setup_requirements_en" text,
	"base_price" numeric(14, 3),
	"extra_hour_price" numeric(14, 3),
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 100 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "cart_unit_status_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cart_unit_id" uuid NOT NULL,
	"from_status" "cart_unit_status",
	"to_status" "cart_unit_status" NOT NULL,
	"reason" text,
	"changed_by" uuid,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cart_units" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"asset_code" text NOT NULL,
	"cart_type_id" uuid NOT NULL,
	"serial_number" text,
	"purchase_date" date,
	"purchase_cost" numeric(14, 3),
	"condition" text,
	"current_location" text,
	"status" "cart_unit_status" DEFAULT 'available' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "communication_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid,
	"inquiry_id" uuid,
	"order_id" uuid,
	"channel" "communication_channel" NOT NULL,
	"direction" "communication_direction" NOT NULL,
	"summary" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" text,
	"phone" text,
	"phone_normalized" text,
	"email" text,
	"is_primary" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"customer_type" "customer_type" DEFAULT 'individual' NOT NULL,
	"full_name" text NOT NULL,
	"company_name" text,
	"phone_primary" text NOT NULL,
	"phone_primary_normalized" text NOT NULL,
	"phone_secondary" text,
	"phone_secondary_normalized" text,
	"whatsapp" text,
	"whatsapp_normalized" text,
	"whatsapp_consent" boolean DEFAULT false NOT NULL,
	"whatsapp_consent_at" timestamp with time zone,
	"email" text,
	"city" text,
	"area" text,
	"address" text,
	"contact_source" "contact_source" DEFAULT 'other' NOT NULL,
	"assigned_user_id" uuid,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "event_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 100 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"event_date" date NOT NULL,
	"planned_setup_start_at" timestamp with time zone,
	"planned_departure_at" timestamp with time zone,
	"planned_service_start_at" timestamp with time zone NOT NULL,
	"planned_service_end_at" timestamp with time zone NOT NULL,
	"planned_return_at" timestamp with time zone,
	"actual_departure_at" timestamp with time zone,
	"actual_arrival_at" timestamp with time zone,
	"setup_completed_at" timestamp with time zone,
	"actual_service_start_at" timestamp with time zone,
	"actual_service_end_at" timestamp with time zone,
	"actual_return_at" timestamp with time zone,
	"additional_hours" numeric(6, 2) DEFAULT '0' NOT NULL,
	"incident_notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "events_service_window" CHECK ("events"."planned_service_end_at" > "events"."planned_service_start_at")
);
--> statement-breakpoint
CREATE TABLE "inquiries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text NOT NULL,
	"customer_id" uuid,
	"kind" "inquiry_kind" DEFAULT 'inquiry' NOT NULL,
	"status" "inquiry_status" DEFAULT 'new' NOT NULL,
	"source" "contact_source" DEFAULT 'other' NOT NULL,
	"contact_name" text,
	"contact_phone" text,
	"contact_phone_normalized" text,
	"event_type_id" uuid,
	"event_date" date,
	"preferred_time" text,
	"guest_count" integer,
	"city" text,
	"address" text,
	"details" text,
	"assigned_user_id" uuid,
	"next_follow_up_at" timestamp with time zone,
	"lost_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "inquiries_guest_count_pos" CHECK ("inquiries"."guest_count" IS NULL OR "inquiries"."guest_count" > 0)
);
--> statement-breakpoint
CREATE TABLE "order_carts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"cart_type_id" uuid NOT NULL,
	"cart_unit_id" uuid,
	"service_minutes" integer NOT NULL,
	"extra_hours" numeric(6, 2) DEFAULT '0' NOT NULL,
	"staff_count" integer DEFAULT 1 NOT NULL,
	"equipment_notes" text,
	"transportation_notes" text,
	"notes" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_carts_service_pos" CHECK ("order_carts"."service_minutes" > 0)
);
--> statement-breakpoint
CREATE TABLE "order_status_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"kind" "order_status_kind" NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"changed_by" uuid,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"notes" text,
	"reason" text
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"inquiry_id" uuid,
	"event_type_id" uuid,
	"operational_status" "order_operational_status" DEFAULT 'draft' NOT NULL,
	"financial_status" "order_financial_status" DEFAULT 'not_invoiced' NOT NULL,
	"guest_count" integer,
	"adults_count" integer,
	"children_count" integer,
	"city" text,
	"area" text,
	"address" text,
	"venue_name" text,
	"venue_contact_name" text,
	"venue_contact_phone" text,
	"special_instructions" text,
	"allergy_notes" text,
	"transportation_zone_id" uuid,
	"sales_owner_id" uuid,
	"supervisor_user_id" uuid,
	"currency" text DEFAULT 'JOD' NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"manager_approved_by" uuid,
	"manager_approved_at" timestamp with time zone,
	"operationally_closed_at" timestamp with time zone,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_guest_count_pos" CHECK ("orders"."guest_count" IS NULL OR "orders"."guest_count" > 0),
	CONSTRAINT "orders_currency_jod" CHECK ("orders"."currency" = 'JOD')
);
--> statement-breakpoint
CREATE TABLE "resource_reservations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"resource_type" "resource_type" NOT NULL,
	"resource_id" uuid NOT NULL,
	"order_id" uuid,
	"order_cart_id" uuid,
	"purpose" "reservation_purpose" DEFAULT 'event' NOT NULL,
	"status" "reservation_status" DEFAULT 'hold' NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"hold_expires_at" timestamp with time zone,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"released_at" timestamp with time zone,
	"released_by" uuid,
	"release_reason" text,
	CONSTRAINT "resource_reservations_window" CHECK ("resource_reservations"."ends_at" > "resource_reservations"."starts_at"),
	CONSTRAINT "resource_reservations_hold_expiry" CHECK ("resource_reservations"."status" <> 'hold' OR "resource_reservations"."hold_expires_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "transportation_zones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"fee" numeric(14, 3) DEFAULT '0' NOT NULL,
	"estimated_travel_minutes" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "transportation_zones_fee_nonneg" CHECK ("transportation_zones"."fee" >= 0)
);
--> statement-breakpoint
ALTER TABLE "cart_unit_status_history" ADD CONSTRAINT "cart_unit_status_history_cart_unit_id_cart_units_id_fk" FOREIGN KEY ("cart_unit_id") REFERENCES "public"."cart_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cart_unit_status_history" ADD CONSTRAINT "cart_unit_status_history_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cart_units" ADD CONSTRAINT "cart_units_cart_type_id_cart_types_id_fk" FOREIGN KEY ("cart_type_id") REFERENCES "public"."cart_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "communication_logs" ADD CONSTRAINT "communication_logs_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "communication_logs" ADD CONSTRAINT "communication_logs_inquiry_id_inquiries_id_fk" FOREIGN KEY ("inquiry_id") REFERENCES "public"."inquiries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "communication_logs" ADD CONSTRAINT "communication_logs_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "communication_logs" ADD CONSTRAINT "communication_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_contacts" ADD CONSTRAINT "customer_contacts_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_assigned_user_id_users_id_fk" FOREIGN KEY ("assigned_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_event_type_id_event_types_id_fk" FOREIGN KEY ("event_type_id") REFERENCES "public"."event_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_assigned_user_id_users_id_fk" FOREIGN KEY ("assigned_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_carts" ADD CONSTRAINT "order_carts_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_carts" ADD CONSTRAINT "order_carts_cart_type_id_cart_types_id_fk" FOREIGN KEY ("cart_type_id") REFERENCES "public"."cart_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_carts" ADD CONSTRAINT "order_carts_cart_unit_id_cart_units_id_fk" FOREIGN KEY ("cart_unit_id") REFERENCES "public"."cart_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_inquiry_id_inquiries_id_fk" FOREIGN KEY ("inquiry_id") REFERENCES "public"."inquiries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_event_type_id_event_types_id_fk" FOREIGN KEY ("event_type_id") REFERENCES "public"."event_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_transportation_zone_id_transportation_zones_id_fk" FOREIGN KEY ("transportation_zone_id") REFERENCES "public"."transportation_zones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_sales_owner_id_users_id_fk" FOREIGN KEY ("sales_owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_supervisor_user_id_users_id_fk" FOREIGN KEY ("supervisor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_manager_approved_by_users_id_fk" FOREIGN KEY ("manager_approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_reservations" ADD CONSTRAINT "resource_reservations_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_reservations" ADD CONSTRAINT "resource_reservations_order_cart_id_order_carts_id_fk" FOREIGN KEY ("order_cart_id") REFERENCES "public"."order_carts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_reservations" ADD CONSTRAINT "resource_reservations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resource_reservations" ADD CONSTRAINT "resource_reservations_released_by_users_id_fk" FOREIGN KEY ("released_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cart_types_code_uq" ON "cart_types" USING btree ("code");--> statement-breakpoint
CREATE INDEX "cart_unit_status_history_unit_idx" ON "cart_unit_status_history" USING btree ("cart_unit_id","changed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "cart_units_asset_code_uq" ON "cart_units" USING btree ("asset_code");--> statement-breakpoint
CREATE INDEX "cart_units_type_idx" ON "cart_units" USING btree ("cart_type_id");--> statement-breakpoint
CREATE INDEX "communication_logs_customer_idx" ON "communication_logs" USING btree ("customer_id","occurred_at");--> statement-breakpoint
CREATE INDEX "communication_logs_inquiry_idx" ON "communication_logs" USING btree ("inquiry_id");--> statement-breakpoint
CREATE INDEX "communication_logs_order_idx" ON "communication_logs" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "customer_contacts_customer_idx" ON "customer_contacts" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "customer_contacts_phone_idx" ON "customer_contacts" USING btree ("phone_normalized");--> statement-breakpoint
CREATE UNIQUE INDEX "customers_code_uq" ON "customers" USING btree ("code");--> statement-breakpoint
CREATE INDEX "customers_phone_primary_norm_idx" ON "customers" USING btree ("phone_primary_normalized");--> statement-breakpoint
CREATE INDEX "customers_phone_secondary_norm_idx" ON "customers" USING btree ("phone_secondary_normalized");--> statement-breakpoint
CREATE INDEX "customers_whatsapp_norm_idx" ON "customers" USING btree ("whatsapp_normalized");--> statement-breakpoint
CREATE INDEX "customers_assigned_idx" ON "customers" USING btree ("assigned_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_types_code_uq" ON "event_types" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "events_order_uq" ON "events" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "events_date_idx" ON "events" USING btree ("event_date");--> statement-breakpoint
CREATE UNIQUE INDEX "inquiries_reference_uq" ON "inquiries" USING btree ("reference");--> statement-breakpoint
CREATE INDEX "inquiries_status_idx" ON "inquiries" USING btree ("status");--> statement-breakpoint
CREATE INDEX "inquiries_customer_idx" ON "inquiries" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "inquiries_follow_up_idx" ON "inquiries" USING btree ("next_follow_up_at");--> statement-breakpoint
CREATE INDEX "order_carts_order_idx" ON "order_carts" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "order_status_history_order_idx" ON "order_status_history" USING btree ("order_id","changed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_reference_uq" ON "orders" USING btree ("reference");--> statement-breakpoint
CREATE INDEX "orders_customer_idx" ON "orders" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "orders_op_status_idx" ON "orders" USING btree ("operational_status");--> statement-breakpoint
CREATE INDEX "orders_fin_status_idx" ON "orders" USING btree ("financial_status");--> statement-breakpoint
CREATE INDEX "resource_reservations_resource_idx" ON "resource_reservations" USING btree ("resource_type","resource_id","starts_at");--> statement-breakpoint
CREATE INDEX "resource_reservations_order_idx" ON "resource_reservations" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "transportation_zones_code_uq" ON "transportation_zones" USING btree ("code");