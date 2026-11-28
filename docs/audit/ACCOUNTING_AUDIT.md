# Accounting & Financial Audit (Section 16, Scenario A §17, addenda P/Q/T)

Evidence: `audit/tests/C-accounting-inventory.test.ts` → `evidence/C-accounting-inventory.results.json` (101 checks: **95 pass, 6 fail = real defects**). Real API on PGlite; expected values hard-coded from the brief; ledger figures recomputed with hand-written SQL over `journal_entries`/`journal_entry_lines` (posted only), never with the product's report code.

## Genuine double entry — VERIFIED
- Posting service rejects one-sided and unbalanced lines (`lib/posting.ts:71-77`); DB trigger rejects unbalanced entries and closed/locked periods at commit (`0008_integrity_guards.sql:138-143`).
- Independent SQL: **0 unbalanced posted entries**; total debits = total credits; Assets − (Liabilities + Equity + current earnings) = **0.000**; app trial balance and balance sheet report balanced.
- AR subledger (open invoice balances) = AR control account; AP subledger = AP control; inventory valuation (`product_valuations.total_value`) = inventory + event-custody GL; app P&L net profit = independent GL net income for the same range. **All PASS.**

## Scenario A — complete event (QA TEST CUSTOMER A, 100 guests, 250.000, deposit 50.000)
| Step / expectation | Result |
|---|---|
| Public inquiry 201; customer created; package quotation total **250.000**; public accept | PASS |
| Deposit 50.000 recorded; **not revenue** (event_revenue unchanged); credited to customer_deposits (liability) | PASS |
| Issue 16 kg (80.000) → event_custody, **not** expense | PASS |
| Departure blocked until mandatory checklist complete (found while building the scenario: 409 PREREQUISITE_MISSING) | PASS |
| Return (all consumed, with explicit "nothing remaining"), reconcile, four-eyes manager approval → `operationally_closed` | PASS |
| Payroll (labour 25.000) posted against the order by a different person | PASS |
| Invoice 250.000 issued; deposit applied → outstanding **200.000**; order closed while unpaid (`operationally_closed` + `partially_paid`) | PASS |
| Receivables include 200.000 | PASS |
| Event profitability report: revenue 250 / materials 80 / labour 25 / transport 15 / **profit 130.000** | PASS |
| GL: revenue 250.000, COGS 80.000, salaries 25.000, custody 0 | PASS |
| **GL contribution for the order = 130.000** | **FAIL — 145.000** (transport never posted; DJ-AUDIT-0007) |
| Payment 75.000 → outstanding 125.000; payment 125.000 → 0.000 `paid` | PASS |
| Payments created **no additional revenue**; AR back to pre-invoice level | PASS |

## Other verified rules
- Manual journals: unbalanced rejected (400); creator cannot post own entry (403, four-eyes); reversal once only (second → 409).
- Periods: GM cannot close (Owner-only, decision B2); posting into a closed period → 409.
- Immutability at DB level (direct SQL): UPDATE/DELETE of posted lines/entries, payments, stock movements, audit rows → all rejected. **Issued invoice `total` UPDATE succeeds → DJ-AUDIT-0008.**
- Over-allocation beyond outstanding rejected; allocation beyond payment amount rejected; zero/negative/4-decimal/huge amounts rejected (400).
- Failure injection: AR account made inactive → invoice issue fails and the invoice **stays draft with no journal** (atomic).
- Duplicate payment (same key, concurrent) → exactly 1 payment.
- **Same key + different amount → silently replayed as success (DJ-AUDIT-0004, P1).**

## Not verified / flagged
- Revenue recognition timing (at invoice issue after service), customer advances, credit notes for paid invoices (DJ-AUDIT-0014, suspected), landed-cost expensing and GRNI residuals (DJ-AUDIT-0026, open GRNI −270.000 in the run), depreciation catch-up, payroll proration (DJ-AUDIT-0013) — **accountant decisions** (OWNER_DECISIONS_REVIEW.csv lists 16 ACCOUNTANT + 4 BOTH items).
- Cash-flow report, tax report, depreciation and fixed-asset postings were **not** independently recomputed (source only).
- Jordan: no 16% GST rate seeded, no JoFotara, no Social Security / income-tax payroll logic, invoice-number year taken from current date (decision review). **No tax or regulatory compliance is certified** — requires a qualified Jordanian accountant.
- Concurrency on real Postgres (PGlite is single-connection) — see CONCURRENCY_AND_IDEMPOTENCY_REPORT.md.
