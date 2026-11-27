-- 0008_integrity_guards — hand-written. Database-level protections Drizzle cannot express.
-- Section 0.4 ("nothing is ever silently lost") and Section 12/24 (DB-level conflict & ledger protection).
-- Reversible: see migrations/down/0008_integrity_guards.down.sql

-- 1) Overlap prevention for physical resources (carts, vehicles, employees, equipment).
CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
ALTER TABLE "resource_reservations"
  ADD CONSTRAINT "resource_reservations_no_overlap"
  EXCLUDE USING gist (
    "resource_type" WITH =,
    "resource_id" WITH =,
    tstzrange("starts_at", "ends_at", '[)') WITH &&
  ) WHERE ("status" IN ('hold', 'confirmed'));
--> statement-breakpoint

-- 2) Append-only tables: any UPDATE or DELETE raises.
CREATE OR REPLACE FUNCTION dj_forbid_modification() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'DJ_IMMUTABLE: % on % is not allowed; record a reversing/adjusting entry instead', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER audit_logs_immutable BEFORE UPDATE OR DELETE ON "audit_logs" FOR EACH ROW EXECUTE FUNCTION dj_forbid_modification();
--> statement-breakpoint
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON "audit_logs" FOR EACH STATEMENT EXECUTE FUNCTION dj_forbid_modification();
--> statement-breakpoint
CREATE TRIGGER login_events_immutable BEFORE UPDATE OR DELETE ON "login_events" FOR EACH ROW EXECUTE FUNCTION dj_forbid_modification();
--> statement-breakpoint
CREATE TRIGGER permission_catalog_versions_immutable BEFORE UPDATE OR DELETE ON "permission_catalog_versions" FOR EACH ROW EXECUTE FUNCTION dj_forbid_modification();
--> statement-breakpoint
CREATE TRIGGER order_status_history_immutable BEFORE UPDATE OR DELETE ON "order_status_history" FOR EACH ROW EXECUTE FUNCTION dj_forbid_modification();
--> statement-breakpoint
CREATE TRIGGER cart_unit_status_history_immutable BEFORE UPDATE OR DELETE ON "cart_unit_status_history" FOR EACH ROW EXECUTE FUNCTION dj_forbid_modification();
--> statement-breakpoint
CREATE TRIGGER stock_movements_immutable BEFORE UPDATE OR DELETE ON "stock_movements" FOR EACH ROW EXECUTE FUNCTION dj_forbid_modification();
--> statement-breakpoint
CREATE TRIGGER stock_movements_no_truncate BEFORE TRUNCATE ON "stock_movements" FOR EACH STATEMENT EXECUTE FUNCTION dj_forbid_modification();
--> statement-breakpoint
CREATE TRIGGER event_material_issues_immutable BEFORE UPDATE OR DELETE ON "event_material_issues" FOR EACH ROW EXECUTE FUNCTION dj_forbid_modification();
--> statement-breakpoint
CREATE TRIGGER event_material_issue_lines_immutable BEFORE UPDATE OR DELETE ON "event_material_issue_lines" FOR EACH ROW EXECUTE FUNCTION dj_forbid_modification();
--> statement-breakpoint
CREATE TRIGGER event_material_returns_immutable BEFORE UPDATE OR DELETE ON "event_material_returns" FOR EACH ROW EXECUTE FUNCTION dj_forbid_modification();
--> statement-breakpoint
CREATE TRIGGER event_material_return_lines_immutable BEFORE UPDATE OR DELETE ON "event_material_return_lines" FOR EACH ROW EXECUTE FUNCTION dj_forbid_modification();
--> statement-breakpoint
CREATE TRIGGER payment_allocations_immutable BEFORE UPDATE OR DELETE ON "payment_allocations" FOR EACH ROW EXECUTE FUNCTION dj_forbid_modification();
--> statement-breakpoint
CREATE TRIGGER supplier_payment_allocations_immutable BEFORE UPDATE OR DELETE ON "supplier_payment_allocations" FOR EACH ROW EXECUTE FUNCTION dj_forbid_modification();
--> statement-breakpoint

-- 3) Payments: never deleted; the only permitted change is status posted → reversed.
CREATE OR REPLACE FUNCTION dj_payment_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'DJ_IMMUTABLE: payments cannot be deleted (%); post a reversal', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - 'status') IS DISTINCT FROM (to_jsonb(OLD) - 'status')
     OR NOT (OLD.status = 'posted' AND NEW.status = 'reversed') THEN
    RAISE EXCEPTION 'DJ_IMMUTABLE: only posted → reversed status change is allowed on %', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER payments_guard BEFORE UPDATE OR DELETE ON "payments" FOR EACH ROW EXECUTE FUNCTION dj_payment_guard();
--> statement-breakpoint
CREATE TRIGGER supplier_payments_guard BEFORE UPDATE OR DELETE ON "supplier_payments" FOR EACH ROW EXECUTE FUNCTION dj_payment_guard();
--> statement-breakpoint

-- 4) Journal entries: posted entries are immutable; draft entries may be edited.
CREATE OR REPLACE FUNCTION dj_journal_entry_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'posted' THEN
    RAISE EXCEPTION 'DJ_IMMUTABLE: posted journal entry % cannot be % — post a reversal', OLD.entry_number, TG_OP
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_entries_guard BEFORE UPDATE OR DELETE ON "journal_entries" FOR EACH ROW EXECUTE FUNCTION dj_journal_entry_guard();
--> statement-breakpoint

-- Lines of a posted entry cannot be inserted, changed or removed. Lines may only hit postable, active accounts.
CREATE OR REPLACE FUNCTION dj_journal_line_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  entry_status text;
  acct_ok boolean;
BEGIN
  SELECT status::text INTO entry_status FROM journal_entries
   WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.journal_entry_id ELSE NEW.journal_entry_id END;
  IF entry_status = 'posted' THEN
    RAISE EXCEPTION 'DJ_IMMUTABLE: lines of a posted journal entry cannot be %', TG_OP USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.journal_entry_id <> NEW.journal_entry_id THEN
    SELECT status::text INTO entry_status FROM journal_entries WHERE id = OLD.journal_entry_id;
    IF entry_status = 'posted' THEN
      RAISE EXCEPTION 'DJ_IMMUTABLE: lines of a posted journal entry cannot be moved' USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  SELECT is_postable AND is_active INTO acct_ok FROM accounts WHERE id = NEW.account_id;
  IF NOT coalesce(acct_ok, false) THEN
    RAISE EXCEPTION 'DJ_ACCOUNT_NOT_POSTABLE: account % is a header or inactive account', NEW.account_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_entry_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON "journal_entry_lines" FOR EACH ROW EXECUTE FUNCTION dj_journal_line_guard();
--> statement-breakpoint

-- 5) A journal entry can only become 'posted' if balanced (Σdebit = Σcredit > 0, ≥ 2 lines),
--    dated inside its period, and the period is open. Checked at COMMIT (deferred) so lines can be inserted first.
CREATE OR REPLACE FUNCTION dj_journal_entry_post_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  total_debit numeric;
  total_credit numeric;
  line_count integer;
  p_status text;
  p_start date;
  p_end date;
BEGIN
  IF NEW.status <> 'posted' THEN RETURN NULL; END IF;
  SELECT coalesce(sum(debit), 0), coalesce(sum(credit), 0), count(*)
    INTO total_debit, total_credit, line_count
    FROM journal_entry_lines WHERE journal_entry_id = NEW.id;
  IF line_count < 2 OR total_debit <> total_credit OR total_debit = 0 THEN
    RAISE EXCEPTION 'DJ_UNBALANCED_ENTRY: entry % debit=% credit=% lines=%', NEW.entry_number, total_debit, total_credit, line_count
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT status::text, start_date, end_date INTO p_status, p_start, p_end FROM accounting_periods WHERE id = NEW.period_id;
  IF p_status IS DISTINCT FROM 'open' THEN
    RAISE EXCEPTION 'DJ_PERIOD_CLOSED: cannot post entry % into a % period', NEW.entry_number, p_status USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.entry_date < p_start OR NEW.entry_date > p_end THEN
    RAISE EXCEPTION 'DJ_DATE_OUTSIDE_PERIOD: entry % date % not within period', NEW.entry_number, NEW.entry_date USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entries_post_check
  AFTER INSERT OR UPDATE ON "journal_entries"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION dj_journal_entry_post_check();
