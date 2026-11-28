# Cross-Module Consistency Report (addendum T)

| Pair | Result | Evidence |
|---|---|---|
| Invoice balance ↔ receivables list ↔ AR control account | consistent (200.000 → 125.000 → 0) | Scenario A + GL checks |
| Customer payments ↔ revenue | consistent (payments add no revenue) | Scenario A |
| Inventory balance ↔ stock movement ledger ↔ inventory GL | consistent in Scenario B; **inconsistent** after an average-cost change (custody GL −20.000, 0 kg) | SB, SB-drift — DJ-AUDIT-0006 |
| Event custody ↔ reconciliation | consistent when cost unchanged | SB |
| Event costs ↔ profitability report ↔ general ledger / P&L | **inconsistent**: report 130.000 vs ledger 145.000 (transport off-ledger) | SA — DJ-AUDIT-0007 |
| Journal entries ↔ trial balance / balance sheet / P&L | consistent (independent SQL = app reports) | GL checks |
| Quotation ↔ accepted order ↔ invoice | consistent (250.000 throughout) | SA |
| Operational status ↔ financial status | independent as specified (`operationally_closed` + `partially_paid`) | SA |
| Payment ↔ idempotency record | **inconsistent** when a key is reused with a different body (client told "success", nothing stored) | DJ-AUDIT-0004 |
| Order ↔ calendar, cart availability ↔ reservations, assignments ↔ schedule, assets ↔ maintenance | NOT re-tested by audit; covered by existing product tests (booking, hr-ops) | existing tests pass |
| Stale data / cache invalidation / logout-login in the browser | NOT TESTED (no browser run) | limitations |
