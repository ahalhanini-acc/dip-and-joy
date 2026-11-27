# 06 — Accounting posting matrix

> **Status: specification.** Implemented in Phase 6. The schema already enforces: balanced postings, open periods only, immutable posted entries, one reversal per entry, unique idempotency key per business event, postable accounts only. Configuration is to be **reviewed by a qualified Jordanian accountant** before production (Section 24).

Accounts are referenced by stable `system_key` (configurable via `posting_account_mappings`), never by hard-coded codes.

| Business event (source_type) | Debit | Credit | Idempotency key |
|---|---|---|---|
| Customer deposit (`payment:deposit`) | Cash / Bank (`cash_bank_accounts.account_id`) | Customer advances (`customer_deposits`) | `payment:<id>` |
| Credit purchase of inventory (`supplier_invoice`) | Inventory (`inventory`) [+ input tax] | Accounts payable (`accounts_payable`) | `supplier_invoice:<id>` |
| Issue to event (`event_material_issue`) | Event inventory custody (`event_custody`) | Inventory (`inventory`) | `material_issue:<id>` |
| Usable return (`event_material_return`) | Inventory | Event custody | `material_return:<id>:usable` |
| Consumption | Cost of goods sold (`cogs`) | Event custody | `material_return:<id>:consumed` |
| Waste / damage / missing | Waste & damage expense (`waste_expense`) | Event custody | `material_return:<id>:waste` |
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
