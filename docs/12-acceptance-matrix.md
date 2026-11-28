# 12 — Acceptance matrix (spec §38)

Every acceptance item mapped to the automated tests that prove it. **Vitest** = API + real Postgres 17 (PGlite); **E2E** = Playwright against `wrangler dev` + Neon DEV in Google Chrome.

## Lifecycle steps 1–27

The whole chain runs in one test, step by step: **`apps/worker/test/lifecycle.test.ts`** (Vitest) and **`e2e/lifecycle.spec.ts`** (browser: public form → events UI → second-manager approval → invoice UI payments → reports).

| # | Step | Also covered in |
|---|---|---|
| 1 | Website quotation request | engagement.test.ts (spam, rate limit), e2e/phase8 |
| 2 | Sales receives it | engagement.test.ts (notification), e2e/phase8 (bell + submissions) |
| 3 | Customer created or matched | crm.test.ts (duplicate detection by phone) |
| 4 | Inquiry → order | crm.test.ts, e2e/phase2 |
| 5 | Event info & carts | booking.test.ts, e2e/phase2 |
| 6 | Cost & selling price | quotes.test.ts, shared pricing.test.ts |
| 7 | Quotation document & secure link | quotes.test.ts (no internal data on the link), e2e/phase3 |
| 8 | Customer accepts | quotes.test.ts, e2e/phase3 |
| 9 | Booking confirmed with/without deposit | lifecycle (deposit), quotes.test.ts (without) |
| 10 | Conflicting reservations rejected | booking.test.ts, scenarios.test.ts (simultaneous), DB exclusion constraint |
| 11 | Preparation tasks generated | hr-ops.test.ts (workflow templates, dedupe) |
| 12 | Materials issued | events.test.ts, e2e/phase5 |
| 13 | Incomplete checklist blocks departure | events.test.ts, e2e/lifecycle |
| 14 | Completed checklist permits departure | events.test.ts |
| 15 | Execution recorded | events.test.ts |
| 16 | Returns reconciled | events.test.ts (strict balance, food safety, nothing-remaining) |
| 17 | Usable back to stock | events.test.ts, inventory.test.ts |
| 18 | Waste & consumption recorded | events.test.ts (ledger + GL) |
| 19 | Manager approves reconciliation | events.test.ts (four-eyes, send-back) |
| 20 | Final invoice & postings | accounting.test.ts, events.test.ts |
| 21 | Order closes | events.test.ts |
| 22 | Unpaid in receivables | accounting.test.ts |
| 23 | Partial payment | accounting.test.ts, e2e/phase6 |
| 24 | Final payment settles | accounting.test.ts, e2e/phase6 |
| 25 | Profitability & statements reconcile | reports.test.ts, accounting.test.ts (trial balance, balance sheet) |
| 26 | Feedback link via notifications | engagement.test.ts (configured & unconfigured WhatsApp), lifecycle (configured fake provider), e2e/lifecycle (DEV unconfigured → manual link) |
| 27 | Unauthorized users blocked — **every key** | rbac.test.ts: each of 172 keys alone opens exactly the routes it guards; public allow-list; e2e/rbac |

## Additional scenarios

| Scenario | Tests |
|---|---|
| Cancellation before issuance | scenarios.test.ts (cart released, re-bookable), booking.test.ts |
| Cancellation after issuance | events.test.ts (blocked while materials are out) |
| Deposit refunds | scenarios.test.ts (refund → "refunded"), accounting.test.ts (limit to unapplied deposits) |
| Event rescheduling | booking.test.ts (moves reservations; clash rolls back) |
| Simultaneous booking attempts | scenarios.test.ts (parallel holds → exactly one wins) |
| Expired quotation links | quotes.test.ts |
| Duplicate payment requests | accounting.test.ts (idempotent replay + duplicate reference) |
| Duplicate inventory returns | events.test.ts (`ALREADY_RETURNED`), inventory.test.ts (idempotent receipts) |
| Unbalanced accounting entries | accounting.test.ts, integrity.test.ts (DB trigger) |
| Closed accounting periods | accounting.test.ts, integrity.test.ts |
| Expired inventory | inventory.test.ts (FEFO skips, alerts), scenarios.test.ts (never issued) |
| Missing equipment | events.test.ts (missing materials), scenarios.test.ts (damaged asset → maintenance) |
| Network interruptions | idempotency keys replayed safely: inventory.test.ts (receipt), accounting.test.ts (payment), events.test.ts (issue), hr-ops.test.ts (payroll pay); offline drafts e2e/phase9 |
| Failed WhatsApp delivery | engagement.test.ts (failed stays failed, retry idempotent; unconfigured never "sent") |
| Arabic RTL layouts | e2e/layout.spec (17 staff screens + public site, phone & tablet), e2e/auth (RTL default), web i18n.test.ts (no hard-coded Arabic, key parity) |
| Mobile and tablet layouts | e2e/layout.spec (projects `mobile` Pixel 7, `tablet` 820×1180), e2e/mobile |
| Backup restoration | **Externally blocked** — needs owner access to the Neon project; procedure in docs/backup-and-recovery.md |
