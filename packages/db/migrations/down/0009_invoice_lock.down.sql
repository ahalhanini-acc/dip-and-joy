-- DOWN for 0009_invoice_lock
DROP TRIGGER IF EXISTS invoices_no_truncate ON "invoices";
--> statement-breakpoint
DROP TRIGGER IF EXISTS invoice_lines_no_truncate ON "invoice_lines";
--> statement-breakpoint
DROP TRIGGER IF EXISTS invoice_lines_lock ON "invoice_lines";
--> statement-breakpoint
DROP TRIGGER IF EXISTS invoices_lock ON "invoices";
--> statement-breakpoint
DROP FUNCTION IF EXISTS dj_invoice_line_guard();
--> statement-breakpoint
DROP FUNCTION IF EXISTS dj_invoice_guard();
