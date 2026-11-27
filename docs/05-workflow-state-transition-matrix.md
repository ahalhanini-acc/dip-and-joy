# 05 — Operational workflow & state-transition matrix

> **Status: specification draft.** The order state machine is implemented in Phase 2 (statuses exist as DB enums now). Every transition will be validated server-side, recorded in `order_status_history` (append-only: previous, new, user, timestamp, notes, reason), and guarded by `orders.transition` plus the stage-specific key below. Users can never set a status field directly.

## Operational status (Section 11)

| From | To | Guard / precondition | Extra key |
|---|---|---|---|
| — | `new_request` / `draft` | Created from website request or internally | `orders.create` |
| `new_request` | `draft` | Sales picks it up | `orders.edit` |
| `draft` | `quotation_prepared` | Pricing complete, quotation version generated | `quotations.create` |
| `quotation_prepared` | `awaiting_customer_approval` | Quotation sent (secure link) | `quotations.send` |
| `awaiting_customer_approval` | `confirmed` | Customer accepted current version; optional deposit; resources reserved without conflict | — |
| `awaiting_customer_approval` | `quotation_prepared` | Material change → new version | `quotations.revise` |
| `confirmed` | `scheduled` | Carts/staff/vehicle reservations confirmed | `reservations.create` |
| `scheduled` | `preparing` | Preparation tasks generated | `events.prepare` |
| `preparing` | `ready_for_departure` | Materials issued to event custody | `events.materials.issue` |
| `ready_for_departure` | `departed` | **All mandatory departure checklist items complete** | `events.execution.record` |
| `departed` → `at_venue` → `in_service` → `service_completed` → `returning` → `returned` | | Execution timestamps recorded | `events.execution.record` |
| `returned` | `under_reconciliation` | Returns recorded | `events.materials.return` |
| `under_reconciliation` | `awaiting_manager_approval` | Every material line balanced; equipment checked; mandatory tasks done | `events.reconcile` |
| `awaiting_manager_approval` | `operationally_closed` | Manager approval (cannot be the same person who reconciled — to confirm) | `events.approve` |
| any pre-departure | `cancelled` | Reason required; reservations released; issued stock returned | `orders.cancel` |

Rescheduling (`orders.reschedule`) re-validates reservations and keeps history.

## Financial status (independent)

`not_invoiced` → `deposit_received` → `unpaid` → `partially_paid` → `fully_paid`; `overdue` (scheduled job, due date passed), `refunded`, `written_off` (approval). An unpaid balance never blocks operational closure after manager approval (Section 10 step 13).
