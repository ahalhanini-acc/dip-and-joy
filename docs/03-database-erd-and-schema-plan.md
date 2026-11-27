# 03 — Database ERD & schema plan

- **Engine:** Neon PostgreSQL (dev branch for development; separate production branch). Extension: `btree_gist`.
- **ORM:** Drizzle (`packages/db/src/schema/*`). **133 tables, 9 migrations** (8 generated per domain + `0008_integrity_guards`).
- **Column-level reference:** [`03b-database-tables.md`](03b-database-tables.md) (generated from code). ERD diagrams: [`02-architecture.md`](02-architecture.md#data-model-overview-erd--core-of-phase-1).

## Conventions

| Concern | Rule |
|---|---|
| Keys | `uuid` PK `gen_random_uuid()`; human references (`DJ-2026-000001`, invoice numbers…) are separate unique columns fed by `number_sequences` inside the creating transaction |
| Money | `numeric(14,3)` (JOD). Quantities `numeric(14,4)`. Unit costs `numeric(18,6)`. Percent `numeric(7,4)`. **No float types** (test-enforced) |
| Time | `timestamptz` (UTC); business dates (`date`) computed in Asia/Amman |
| Soft delete | `deleted_at` on master data (users, customers, products, carts, suppliers, employees…) |
| Audit columns | `created_at`, `updated_at`, `created_by` where meaningful |
| Enums | Postgres enums for stable status sets (add values with `ALTER TYPE … ADD VALUE`) |
| Versioning | Recipes, packages, checklist templates and quotations are versioned; orders reference the version used |

## Database-level protections (`0008_integrity_guards.sql`)

| Protection | Mechanism |
|---|---|
| No overlapping bookings of the same cart/vehicle/employee/equipment | `EXCLUDE USING gist (resource_type =, resource_id =, tstzrange(starts_at, ends_at) &&) WHERE status IN ('hold','confirmed')` |
| Append-only history | `dj_forbid_modification()` triggers on `audit_logs` (+TRUNCATE), `login_events`, `permission_catalog_versions`, `order_status_history`, `cart_unit_status_history`, `stock_movements` (+TRUNCATE), event material issue/return docs & lines, payment allocations |
| Payments never deleted; only posted → reversed | `dj_payment_guard()` on `payments`, `supplier_payments` |
| Posted journal entries immutable (incl. lines) | `dj_journal_entry_guard()`, `dj_journal_line_guard()` |
| Only postable, active accounts receive lines | `dj_journal_line_guard()` |
| Posting requires Σdebit = Σcredit > 0, ≥ 2 lines, open period, date within period | deferred constraint trigger `dj_journal_entry_post_check()` |
| One-sided lines | check `journal_entry_lines_one_side` |
| Negative stock impossible | checks on `stock_balances`, `product_valuations` |
| Reconciliation equation | check `event_material_lines_balanced_when_reconciled` (+ explicit "nothing remaining" confirmation) |
| Duplicate postings/returns | unique idempotency keys; one return line per material line; one reversal per movement/entry |
| Only safe food returns to stock | check `event_material_return_lines_safe_return` |
| Owner sole wildcard | check `roles_wildcard_owner_only` |
| No self-approval | check `approval_requests_no_self_approval` |

All of the above are covered by `packages/db/test/integrity.test.ts` on real Postgres (PGlite).

## Migrations & reversibility

`packages/db/migrations/NNNN_*.sql` (up) and `migrations/down/NNNN_*.down.sql` (down). `npm run db:dry-run` applies pending ups and then the downs inside one transaction and rolls back, verifying the state is restored. A test applies every down file to a fully-migrated database and asserts an empty schema.
