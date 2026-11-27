# Work plan — Phases 2 to 10

Source: `docs/DIP-AND-JOY-MASTER-PROMPT-V2.md` (re-read at the start of each phase). Rules: Section 0 + `CLAUDE.md`.
Per phase: build → migrations (dry-run, then DEV only) → typecheck · lint · catalog guard · Vitest · E2E all green → commit → push → CI → `PHASE-SUMMARIES.md` → `PROGRESS.md`.
Every route is registered through `route()` with its catalog key; the rbac suite automatically proves 401 / 403 / exactly-one-key for every new route.

Shared building blocks introduced as needed (reused by later phases):
- `apps/worker/src/lib/sequences.ts` — gap-free document numbers (`DJ-2026-000001`, `INV-…`) in the creating transaction.
- `apps/worker/src/lib/crud.ts` helpers — pagination, search, soft delete, audited update.
- `packages/shared/src/phone.ts` — Jordanian phone normalization (E.164).
- `apps/web/src/components/data/*` — DataTable (sort, filter, paging), status badges, form fields, Kanban, calendar grid.

---

## Phase 2 — CRM, inquiries, customers, carts, calendar, booking engine (spec §9, §11–13)

| | |
|---|---|
| Tables (exist) | customers, customer_contacts, inquiries, communication_logs, event_types, transportation_zones, cart_types, cart_units, cart_unit_status_history, orders, events, order_carts, order_status_history, resource_reservations, number_sequences |
| Migration | possibly none; any schema change via new migration + DOWN |
| Backend | customers CRUD/archive + duplicate warning by normalized phone; contacts; inquiries CRUD, status transitions, assign, follow-up date, convert → order (preserves history); communications log; event types & transport zones admin; cart types & units CRUD, unit status changes with history; orders: create draft with event info + carts, edit, reschedule, cancel (reason); **operational state machine** (validated transition table, history row per transition, guards pluggable per later phase); reservations: hold (expiry) / confirm / release with buffers (setup + travel + cleanup) — DB exclusion constraint → `409 RESOURCE_CONFLICT`; lazy hold expiry; calendar range API |
| Screens | Customers (list, detail with history), Inquiries (table + status filters, detail, convert), Cart types & units, Orders (list, Kanban by status, detail with timeline, create wizard steps 1–3), Calendar (month/week/day list) |
| Tests | phone normalization; duplicate detection; inquiry status rules; conversion keeps history; state machine rejects illegal/skipped transitions; reservation conflict incl. **simultaneous attempts**; reschedule/cancel preserve history; permission sweep; E2E: customer → inquiry → convert → reserve cart → conflicting reservation rejected |

## Phase 3 — Products, packages, recipes, costing, pricing engine, quotations (§14–16)

| | |
|---|---|
| Tables (exist) | units, unit_conversions, product_categories, products, tax_rates, recipes, recipe_versions, recipe_version_items, packages, package_versions, package_version_items, order_cart_packages, order_items, quotations, quotation_versions, quotation_lines, approval_requests |
| Backend | catalog CRUD; versioned recipes/packages (activate new version, old immutable); unit conversion resolver; quantity calculator (guest count × recipe ÷ yield × (1 + allowance), manual adjustment with reason); **pricing engine** (pure, bigint): manual, per guest, package, cost-plus markup, target margin, combined; minimums, extra hours, staff, transport zone, discount, tax incl./excl.; division-by-zero & invalid-margin guards; discount/low-margin thresholds → approval request; quotation versions with frozen cost/price/content snapshots; public link (random token, hash stored, expiry) → view / accept / reject; material change after acceptance → new version |
| Screens | Products, categories, units; Recipes & versions; Packages & versions; Order step 4 (costing, internal only) & step 5 (quotation); printable bilingual quotation page; public quotation page (no internal costs); Approvals inbox |
| Tests | markup vs margin math, rounding, zero/100 % margin rejected; snapshots immutable; token expiry; accept/reject records version + timestamp; public page never exposes cost; approval required above threshold; E2E: build quotation → open public link → accept |

## Phase 4 — Purchasing, warehouse, stock movements, reservations (§17, §20)

| | |
|---|---|
| Tables (exist) | suppliers, supplier_products, purchase_requests(+lines), purchase_orders(+lines), goods_receipts(+lines), supplier_invoices(+lines), purchase_returns(+lines), supplier_credit_notes, inventory_locations, inventory_batches, stock_movements, stock_balances, product_valuations, stock_reservations, stock_counts(+lines) |
| Backend | suppliers CRUD; PR → approve → PO → approve → goods receipt (batches, expiry, unit conversion, **moving weighted average**) → supplier invoice; partial receipts; purchase returns; **stock ledger service** (only way to change balances; idempotency key; no negative stock); adjustments via approval; stock counts → approved corrections; FEFO picking suggestion; reservations for orders; quarantine; low-stock & expiry queries |
| Screens | Suppliers; Purchase requests/orders/receipts/invoices; Stock balances & valuation; Movements ledger; Adjustments; Stock counts |
| Tests | WAC math; ledger immutability; negative stock rejected; duplicate posting rejected (idempotency); FEFO order; partial receipt; adjustment needs approval; E2E: PR → PO → receipt → balance visible |

## Phase 5 — Event execution & reconciliation (§10 steps 7–12, §18–19)

| | |
|---|---|
| Tables (exist) | checklist_templates/versions/items/instances/instance_items, event_material_lines, event_material_issues(+lines), event_material_returns(+lines), events |
| Backend | checklist templates (versioned) per cart type & stage; instances copied into orders; mandatory items block transitions (departure etc.); material plan from order items; issue to event custody (FEFO, ledger movement); execution timestamps; returns with food-safety status; **reconciliation equation** enforced; manager approval → operationally closed; state-machine guards for these stages |
| Screens | Checklist templates; Event execution board (preparation → departure → service → return → reconciliation → approval); mobile-friendly checklist |
| Tests | incomplete mandatory checklist blocks departure; completed permits; unbalanced reconciliation rejected; unsafe food cannot return to stock; duplicate return rejected; approval required before close; E2E: issue → depart → return → reconcile → approve |

## Phase 6 — Accounting, invoicing, payments, receivables, payables, financial reports (§24–26, §31 financial)

| | |
|---|---|
| Tables (exist) | accounts, accounting_periods, journal_entries(+lines), posting_account_mappings, cash_bank_accounts, payment_methods, invoices(+lines), payments, payment_allocations, receivable_follow_ups, receivable_write_offs, supplier_payments(+allocations), budget_lines |
| Backend | default chart of accounts (editable, `system_key`s); periods (open/close/lock); **posting service** (balanced, idempotent, reversal-only corrections) implementing `docs/06-accounting-posting-matrix.md`; postings for stock movements, supplier invoices/payments (back-fills Phase 4 docs idempotently); invoices from orders (revenue on service completion); deposits, payments, allocations, refunds, credit notes; financial status updates; receivables aging, collection follow-ups, write-off with approval; reports: trial balance, P&L, balance sheet, general ledger, cash/bank, AR/AP aging, tax |
| Screens | Chart of accounts; Periods; Journal (manual + reversal); Invoices; Payments; Receivables & collections; Payables; Financial reports |
| Tests | every posting balanced; duplicate payment rejected; closed period rejected; reversal leaves net zero; partial → full payment; unpaid amount in receivables after closure; trial balance = 0; E2E: invoice → partial payment → final payment |

## Phase 7 — HR, payroll, transportation, assets, maintenance, tasks (§21–23, §27)

| | |
|---|---|
| Tables (exist) | employees(+…), attendance_records, shifts, timesheets(+entries), event_assignments, leave_requests, employee_advances, payroll_runs/lines, employee_payments, performance_records, vehicles, transport_providers, transportation_assignments, asset_categories, fixed_assets, maintenance_*, asset_transfers, depreciation_runs/entries, tasks(+…), recurring_task_definitions, workflow_task_templates |
| Backend | employees (compensation gated by `employees.view_compensation`); attendance; leave approval; assignments with conflict check (reservations); advances; payroll run (monthly / hourly / per-event, no double counting of event labour) + posting; vehicles & transport assignments with conflict check; fixed assets, straight-line depreciation run + posting; maintenance; tasks (own/all), workflow-generated tasks, mandatory tasks block event closure |
| Screens | Employees; Attendance; Leave; Payroll; Vehicles & transport; Assets & maintenance; Tasks (list + Kanban) |
| Tests | compensation hidden without key; assignment conflict; depreciation math & posting; payroll posting balanced; mandatory task blocks closure |

## Phase 8 — Public website, feedback, WhatsApp, notifications (§28–30)

| | |
|---|---|
| Tables (exist) | website_pages, website_faqs, website_gallery_items, feedback_requests/responses, complaints, notifications, notification_deliveries, whatsapp_templates, rate_limit_buckets |
| Backend | public routes (no auth): pages, FAQs, cart types/packages (no costs), **quotation request** → CRM inquiry (rate-limited, honeypot spam protection, never auto-confirmed) + notify sales; feedback link (token) → ratings; complaints; in-app notification center (idempotent dedupe keys); WhatsApp: provider interface, shows **unconfigured** + manual share link when no credentials, never claims sent without provider confirmation; scheduled job (Cron) for reminders & hold expiry |
| Screens | Public site (bilingual, SEO meta): home, carts, packages, FAQ, request quote, contact, privacy, terms; website content admin; notification bell; feedback & complaints |
| Tests | public form creates inquiry, rate limit, spam rejected; no internal data on public pages; feedback token expiry; dedupe; WhatsApp unconfigured never marks sent |

## Phase 9 — Reporting, PWA improvements, security review (§31, §35, §33)

Sales, operational, inventory, event-profitability and satisfaction reports (each its own key), CSV/Excel-compatible export (`reports.export`); offline draft entry for selected forms (no offline posting); TOTP MFA (decision D1); security review checklist; CSP/headers recheck; dependency audit; code-split bundle.

## Phase 10 — End-to-end validation & readiness review (§38)

Playwright + integration test of the full lifecycle (§38 steps 1–27) plus the extra scenarios (cancellation, refunds, reschedule, simultaneous booking, expired links, duplicate payments/returns, unbalanced entries, closed periods, expired inventory, missing equipment, failed WhatsApp, RTL, mobile); readiness report listing what remains externally blocked (deployment, WhatsApp credentials, email, backups restore test, accountant review).
