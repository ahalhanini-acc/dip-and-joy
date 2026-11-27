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
