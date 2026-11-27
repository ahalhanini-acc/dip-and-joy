-- DOWN for 0008_integrity_guards.sql (hand-written).
DROP TRIGGER IF EXISTS journal_entries_post_check ON "journal_entries";
--> statement-breakpoint
DROP TRIGGER IF EXISTS journal_entry_lines_guard ON "journal_entry_lines";
--> statement-breakpoint
DROP TRIGGER IF EXISTS journal_entries_guard ON "journal_entries";
--> statement-breakpoint
DROP TRIGGER IF EXISTS supplier_payments_guard ON "supplier_payments";
--> statement-breakpoint
DROP TRIGGER IF EXISTS payments_guard ON "payments";
--> statement-breakpoint
DROP TRIGGER IF EXISTS supplier_payment_allocations_immutable ON "supplier_payment_allocations";
--> statement-breakpoint
DROP TRIGGER IF EXISTS payment_allocations_immutable ON "payment_allocations";
--> statement-breakpoint
DROP TRIGGER IF EXISTS event_material_return_lines_immutable ON "event_material_return_lines";
--> statement-breakpoint
DROP TRIGGER IF EXISTS event_material_returns_immutable ON "event_material_returns";
--> statement-breakpoint
DROP TRIGGER IF EXISTS event_material_issue_lines_immutable ON "event_material_issue_lines";
--> statement-breakpoint
DROP TRIGGER IF EXISTS event_material_issues_immutable ON "event_material_issues";
--> statement-breakpoint
DROP TRIGGER IF EXISTS stock_movements_no_truncate ON "stock_movements";
--> statement-breakpoint
DROP TRIGGER IF EXISTS stock_movements_immutable ON "stock_movements";
--> statement-breakpoint
DROP TRIGGER IF EXISTS cart_unit_status_history_immutable ON "cart_unit_status_history";
--> statement-breakpoint
DROP TRIGGER IF EXISTS order_status_history_immutable ON "order_status_history";
--> statement-breakpoint
DROP TRIGGER IF EXISTS permission_catalog_versions_immutable ON "permission_catalog_versions";
--> statement-breakpoint
DROP TRIGGER IF EXISTS login_events_immutable ON "login_events";
--> statement-breakpoint
DROP TRIGGER IF EXISTS audit_logs_no_truncate ON "audit_logs";
--> statement-breakpoint
DROP TRIGGER IF EXISTS audit_logs_immutable ON "audit_logs";
--> statement-breakpoint
DROP FUNCTION IF EXISTS dj_journal_entry_post_check();
--> statement-breakpoint
DROP FUNCTION IF EXISTS dj_journal_line_guard();
--> statement-breakpoint
DROP FUNCTION IF EXISTS dj_journal_entry_guard();
--> statement-breakpoint
DROP FUNCTION IF EXISTS dj_payment_guard();
--> statement-breakpoint
DROP FUNCTION IF EXISTS dj_forbid_modification();
--> statement-breakpoint
ALTER TABLE "resource_reservations" DROP CONSTRAINT IF EXISTS "resource_reservations_no_overlap";
--> statement-breakpoint
-- btree_gist is left installed (harmless, may be shared).
SELECT 1;
