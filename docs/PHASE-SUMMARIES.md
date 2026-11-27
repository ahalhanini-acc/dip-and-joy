# Phase summaries (owner)

## Phase 1 — Foundation ✅ (approved 2026-11-28)
- **Built:** monorepo; 133-table schema (9 migrations + DOWN files, DB integrity guards); secure login & sessions; 10 roles + 165-key catalog enforced on the backend with owner-only privileged control; Arabic RTL / English LTR; design system, collapsible sidebar, PWA shell.
- **Screens:** login, forced password change, dashboard, users, roles matrix, audit log, login history, settings, my account.
- **Tests:** Vitest 113, Playwright 13, smoke check.
- **Gaps:** MFA (Phase 9), self-service email reset (needs provider), official logo.
- **Incident:** dev scripts ran on the empty production branch; cleaned up (verified) and guarded — see `PROJECT_STATUS.md`.

## Phase 2 — CRM, inquiries, customers, carts, calendar, booking engine ✅
- **Built:** customers (duplicate warning by normalized Jordanian phone, contact masking, archive/restore, CSV export), contacts, communication log; inquiries (classification, validated statuses, assignment, follow-ups, auto-match by phone, conversion to order keeping history); event types & transport zones; cart types & physical carts with status history; orders (DJ-YYYY-NNNNNN, draft creation, editing with stale-version protection, cart lines, reschedule, cancel with reason) driven by a **validated state machine** with history; reservations (holds with expiry, buffers, maintenance blocks, release, confirmation rules) protected by the **database exclusion constraint** (simultaneous attempts: one wins); availability; calendar.
- **Screens:** Customers (list/detail), Inquiries (list/detail/convert), Orders (table + board, 3-step wizard, detail with timeline, reservations, next stages), Calendar (month + day), Carts (types/units/history/blocks), Reference lists, Booking settings.
- **Tests:** Vitest 164 (Phase 2 adds 51 incl. conflict/race/expiry/reschedule/state machine); Playwright 15 (adds customer→inquiry→order→hold→conflict flow).
- **Gaps / next:** quotation-driven transitions (Phase 3); customer merge tool; manual staff/vehicle reservations UI arrives with those modules (Phase 7).

## Phase 3 — Products, packages, recipes, costing, pricing, quotations ✅
- **Built:** units & conversions, categories, products (cost hidden without `products.view_cost`), tax rates (`pricing.taxes.manage`); **versioned recipes and packages** (drafts editable, active/retired immutable); quantity calculation by guests ÷ yield × (1 + allowance) with audited manual adjustment; **costing** (food, consumables, labour, transport, equipment, cart operating, other) with warnings for missing costs/conversions; **pure decimal-safe pricing engine** (6 methods, markup ≠ margin, min guests/booking value, extras, discount, tax incl./excl., deposit, invalid-margin guard) shared by server and live preview; **quotation versions** with frozen cost/pricing/content snapshots, discount/low-margin **approvals** (no self-approval), secure expiring **public link** (accept/reject, rate-limited, no internal data), acceptance → order confirmed + reservations confirmed, revision after acceptance.
- **Screens:** Catalog (products/categories/units/taxes), Recipes, Packages, order Pricing & quotation section (packages, quantities, internal costing, builder with live preview, versions, send/WhatsApp share, print), printable bilingual quotation, public customer quotation page, Approvals inbox, Pricing settings.
- **Tests:** Vitest 190 (Phase 3 adds 26 incl. engine math, versioning, costing conversion, approvals, public data leakage, expiry, rate limit); Playwright 16 (adds package → quotation → public accept → confirmed).
- **Gaps:** server-side PDF (printable page instead); tax rates must be configured by an accountant; WAC costing arrives with Phase 4.
