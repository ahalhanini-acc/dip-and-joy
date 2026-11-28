-- 0009_invoice_lock — hand-written (DJ-AUDIT-0008). Once an invoice or credit note leaves 'draft', its amounts,
-- parties, dates and lines are frozen at the database level. Corrections go through credit notes, payments,
-- write-offs or cancellation (Section 0.4). Reversible: see migrations/down/0009_invoice_lock.down.sql

-- 1) Invoice header: a non-draft invoice is never deleted and never returns to draft; only the settlement
--    columns, collector, notes, status progress and updated_at may change.
CREATE OR REPLACE FUNCTION dj_invoice_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  mutable constant text[] := ARRAY['status', 'amount_paid', 'amount_credited', 'amount_written_off', 'collector_user_id', 'notes', 'updated_at'];
BEGIN
  IF OLD.status = 'draft' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'DJ_IMMUTABLE: invoice % is % and cannot be deleted; cancel it or issue a credit note', OLD.number, OLD.status
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status = 'draft' THEN
    RAISE EXCEPTION 'DJ_IMMUTABLE: invoice % cannot return to draft', OLD.number USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - mutable) IS DISTINCT FROM (to_jsonb(OLD) - mutable) THEN
    RAISE EXCEPTION 'DJ_IMMUTABLE: invoice % is % — amounts, parties, dates and numbering are locked; use a credit note', OLD.number, OLD.status
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER invoices_lock BEFORE UPDATE OR DELETE ON "invoices" FOR EACH ROW EXECUTE FUNCTION dj_invoice_guard();
--> statement-breakpoint

-- 2) Invoice lines: editable only while the invoice is a draft. A document created directly as issued (credit
--    note) may receive its lines inside the same transaction that created it (created_at = transaction start).
CREATE OR REPLACE FUNCTION dj_invoice_line_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  ids uuid[];
  inv record;
BEGIN
  IF TG_OP = 'INSERT' THEN ids := ARRAY[NEW.invoice_id];
  ELSIF TG_OP = 'DELETE' THEN ids := ARRAY[OLD.invoice_id];
  ELSE ids := ARRAY[OLD.invoice_id, NEW.invoice_id];
  END IF;
  FOR inv IN SELECT number, status, created_at FROM invoices WHERE id = ANY(ids) LOOP
    IF inv.status <> 'draft' AND NOT (TG_OP = 'INSERT' AND inv.created_at = transaction_timestamp()) THEN
      RAISE EXCEPTION 'DJ_IMMUTABLE: lines of invoice % (%) are locked; use a credit note', inv.number, inv.status
        USING ERRCODE = 'restrict_violation';
    END IF;
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER invoice_lines_lock BEFORE INSERT OR UPDATE OR DELETE ON "invoice_lines" FOR EACH ROW EXECUTE FUNCTION dj_invoice_line_guard();
--> statement-breakpoint
CREATE TRIGGER invoice_lines_no_truncate BEFORE TRUNCATE ON "invoice_lines" FOR EACH STATEMENT EXECUTE FUNCTION dj_forbid_modification();
--> statement-breakpoint
CREATE TRIGGER invoices_no_truncate BEFORE TRUNCATE ON "invoices" FOR EACH STATEMENT EXECUTE FUNCTION dj_forbid_modification();
