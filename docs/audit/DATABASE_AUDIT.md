# Neon PostgreSQL Database Audit (Section 11, addendum U)

## Environments
- DEV branch endpoint `ep-wild-shadow-bhvi3vox` (pooled) — **read-only** inspection only: `npm run db:status` → 9/9 migrations applied, 133 tables, 19 triggers, 65 enums; `npm run db:drift` → "No drift: 133 tables match the Drizzle schema" (`evidence/dev-db-status-drift.log`). Limitation: the drift script compares table/column **names** only, not types, nullability, constraints or indexes.
- Production: **never accessed**. Isolation: see ENVIRONMENT_SAFETY_REPORT.md.
- Fresh install (addendum U): every product test builds a fresh PGlite DB from all 9 migrations; the reversibility test applies all 9 DOWN files to an empty schema (passes alone; flaky under load, DJ-AUDIT-0010). DEV was **not** reset.

## Schema facts (from migrations)
- 133 tables, 315 foreign keys, 184 indexes, 76 CHECK constraints, **0 float columns** (money `numeric(14,3)`, quantities `numeric(…,4)`, unit cost higher precision) — matches CLAUDE.md §11; product test "use numeric (never float) for every money/quantity column".
- Exclusion constraint `resource_reservations_no_overlap` (gist, `tstzrange [)`, status hold/confirmed) prevents double booking at DB level.
- 18 integrity triggers in `0008_integrity_guards.sql`: append-only `audit_logs` (+ no truncate), `login_events`, status histories, material issues/returns (+lines), `stock_movements` (+ no truncate), `payment_allocations`, `supplier_payment_allocations`, catalog versions; guards on `journal_entries`/`journal_entry_lines` (balanced + open period at post, immutable after), `payments`, `supplier_payments`.
- Verified by direct SQL in the audit (IMM): updates/deletes of posted journals, payments, stock movements and audit rows are rejected.

## Gaps
- **No DB guard on issued invoices / invoice lines** (DJ-AUDIT-0008), nor on accepted quotation versions, posted payroll lines, or depreciation runs — their immutability is application-level only [READ].
- `idempotency_keys.request_hash` stores the scope string, not a request hash (DJ-AUDIT-0004).
- Balances (`stock_balances`, `product_valuations`) are mutable materialised totals by design; the audit reconciled them to the ledger (pass) except the custody drift case (DJ-AUDIT-0006).

## Data-quality queries on DEV — EXECUTED (read-only)
`audit/tools/dev-data-quality.mts` → `evidence/dev-data-quality.json`. Guarded by `requireDevDatabase()` and run inside `BEGIN TRANSACTION READ ONLY` (a write probe was rejected by Postgres — proof of read-only). DEV holds 57 customers / 62 orders / 13 invoices / 31 payments / 95 stock movements / 130 posted journal entries. Results: **0** unbalanced posted entries, **0** entries without lines, trial-balance difference **0.000**, **0** negative stock balances or valuations, **0** invoices with negative outstanding or line/subtotal mismatch, **0** duplicate invoice numbers, **0** over-allocated payments, **0** duplicate active customers by normalized phone, **0** overlapping active cart reservations, **0** orders closed without a manager-approval step, AR control − open invoices = **0.000**; 16 fully-returned events, **0** with a non-zero custody GL balance (DJ-AUDIT-0006 has not occurred in DEV data — it needs an average-cost change during an event). A first version of the custody query was mislabelled (it counted fully-returned events, not drift) and was corrected before being reported.

## Connection handling
Pooled WebSocket `Pool` per request, closed via `waitUntil` (`app.ts:62-74`, `client.ts`) — Workers-compatible. One pool per request may add connection latency (see PERFORMANCE_AUDIT.md).
