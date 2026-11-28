# Inventory & Warehouse Audit (Section 15, Scenario B §18)

Evidence: `audit/tests/C-accounting-inventory.test.ts` (Scenario B blocks) → `evidence/C-accounting-inventory.results.json`.

## Scenario B — chocolate, 10 kg issued @5.000 — **PASS**
| Expectation | Result |
|---|---|
| Issued 10 kg | PASS |
| Second issue call with a **new** idempotency key does not double-issue (stays 10 kg) | PASS (server state check; mitigates FE-03) |
| Returning 11 kg against 10 issued → rejected | PASS |
| Valid reconciliation 2 usable / 7 consumed / 1 waste | PASS |
| COGS +35.000, waste expense +5.000, inventory net −40.000, custody 0 | PASS |
| Stock: warehouse 2 kg, custody 0 | PASS |
| Duplicate reconciliation with a new key → rejected (4xx; the exact code was not asserted — the guard is `ALREADY_RETURNED` at `routes/events.ts:382`); same key → replay (200); stock unchanged | PASS |
| Invariant issued 10 = usable 2 + consumed 7 + waste 1 (independent SQL on `stock_movements`) | PASS |

"Repeat for fruits, marshmallows, plates, sticks": **NOT executed** — the same code path is product-agnostic (no product-specific logic found); executing it would add no new path coverage. Marked NOT TESTED.

## Valuation drift — **DJ-AUDIT-0006 (P1), CONFIRMED**
Issue 5 kg @4.000 (custody +20.000) → receive 5 kg @16.000 (company average moves to 8.000) → consume 5 kg: consumption posted **40.000** instead of 20.000; custody GL **−20.000** with **0 kg** in custody. Root cause: outflows from custody use the company-wide moving average at return time (`lib/stock.ts:60-61`) while the custody location carries no issue cost. Matches decision P5-11 (marked NO by the decision review). Accountant decision needed on the costing method; the custody account must in any case clear to zero.

## Other inventory rules
- Negative stock blocked (`INSUFFICIENT_STOCK`, `lib/stock.ts:65,81,116`; DB check `product_valuations_nonneg`) — covered by mutation M08.
- FEFO, expired batches skipped, quarantine, stock counts with four-eyes approval, purchase returns ≤ on hand, unit conversion (24 pcs @0.500) — covered by **existing** product tests (`apps/worker/test/inventory.test.ts`, passing); not re-derived independently by the audit.
- Goods receipt idempotency: **same key + different lines silently replayed** (DJ-AUDIT-0004) and the UI reuses the key (DJ-AUDIT-0005) → second receipt lost.
- Low-stock / expiry alerts: source only (jobs.ts); not executed.
- Simultaneous issuance on real Postgres: BLOCKED (PGlite single connection) — see concurrency report.
