# 06 — Accounting posting matrix

> **Status: implemented (Phase 6)** in `apps/worker/src/lib/posting.ts`. The schema already enforces: balanced postings, open periods only, immutable posted entries, one reversal per entry, unique idempotency key per business event, postable accounts only. Configuration is to be **reviewed by a qualified Jordanian accountant** before production (Section 24).

Accounts are referenced by stable `system_key` (configurable via `posting_account_mappings`), never by hard-coded codes.

| Business event (source_type) | Debit | Credit | Idempotency key |
|---|---|---|---|
| Customer deposit (`payment:deposit`) | Cash / Bank (`cash_bank_accounts.account_id`) | Customer advances (`customer_deposits`) | `payment:<id>` |
| Goods receipt (`stock_movement` purchase_receipt) | Inventory (`inventory`) | Goods received not invoiced (`grni`) | `stock_movement:<id>` |
| Supplier invoice (`supplier_invoice`) | GRNI (stock lines) / General expenses (other lines) + Purchase & freight (`purchase_expenses`, landed costs) + Input tax (`input_tax`) | Accounts payable (`accounts_payable`) | `supplier_invoice:<id>` |
| Purchase return to supplier | GRNI | Inventory | `stock_movement:<id>` |
| Opening balance | Inventory | Opening balance equity (`opening_balance_equity`) | `stock_movement:<id>` |
| Adjustment / count correction | Inventory ↔ Inventory adjustments (`inventory_adjustment`) | | `stock_movement:<id>` |
| Issue to event (`event_issuance`) | Event inventory custody (`event_custody`) | Inventory | `stock_movement:<id>` |
| Usable return | Inventory | Event custody | `stock_movement:<id>` |
| Consumption | Cost of materials consumed (`cogs`) | Event custody (or Inventory) | `stock_movement:<id>` |
| Waste / damage / missing | Waste & damage (`waste_expense`) | Event custody (or Inventory) | `stock_movement:<id>` |
| Warehouse ↔ quarantine | — (same account, no posting) | | |
| Credit note (`credit_note`) | Event revenue + Output tax (pro-rata) | Accounts receivable | `credit_note:<id>` |
| Service completed — revenue (`invoice`) | Accounts receivable (`accounts_receivable`) | Event revenue (`event_revenue`) + Output tax (`tax_payable`) | `invoice:<id>` |
| Apply deposit (`payment_allocation`) | Customer advances | Accounts receivable | `allocation:<id>` |
| Customer payment (`payment`) | Cash / Bank | Accounts receivable | `payment:<id>` |
| Refund (`payment:refund`) | Customer advances / AR | Cash / Bank | `payment:<id>` |
| Supplier payment (`supplier_payment`) | Accounts payable | Cash / Bank | `supplier_payment:<id>` |
| Depreciation (`depreciation_run`) | Depreciation expense | Accumulated depreciation | `depreciation:<period>:<asset>` |
| Payroll (`payroll_run`) | Salaries expense (net of event labour already charged) | Payroll liabilities | `payroll:<id>` |
| Write-off (`receivable_write_off`, approved) | Bad-debt expense | Accounts receivable | `write_off:<id>` |
| Correction | Mirror of the original (reversal entry, `reversal_of_id`) | | `reversal:<entry_id>` |

Revenue is recognised when the service obligation is fulfilled, independent of payment status.

Every stock movement posts its journal **in the same database transaction** as the movement, so the stock ledger and the general ledger cannot disagree. Documents recorded before Phase 6 are posted by the idempotent back-fill (`POST /api/accounting/backfill`, key `accounting.journal.post`).
