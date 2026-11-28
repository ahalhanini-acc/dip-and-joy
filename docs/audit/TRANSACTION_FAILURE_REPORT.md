# Transaction Failure Injection Report (addendum P)

Method: controlled, data-level failure injection on PGlite (no code changes), then DB state inspected with SQL.

| Injection | Operation | Expected | Result |
|---|---|---|---|
| `accounts_receivable` account set inactive before posting | Invoice issue (needs Dr AR / Cr revenue) | request fails, invoice remains draft, no journal | **PASS** — 4xx, status `draft`, 0 journal entries for the invoice |
| Mandatory departure checklist missing | Event departure | refused, no execution record | **PASS** — 409 PREREQUISITE_MISSING |
| Reconciliation does not balance (11 kg vs 10 issued) | Material return | refused atomically, no stock movement | **PASS** — 4xx; later valid return produced exactly the expected movements |
| Posting into a closed period | Manual journal | refused | **PASS** — 409 |

Structural evidence [READ, sampled — not every route was read]: the multi-step writes inspected (payments, invoice creation, journal post/reverse, period close, user admin, material return, cart holds) run inside one `db.transaction(...)`; journal posting happens inside the same transaction as the business row (`lib/posting.ts` is called with `tx`); DB triggers re-check balance/period at commit (deferred), so a code path that forgot a check still cannot commit an unbalanced entry (mutation M07 checks this).

Not injected (NOT TESTED): failures between stock movement and stock-balance update inside `lib/stock.ts`, network loss mid-transaction on Neon, Worker CPU-limit aborts, partial R2 upload. These need code-level fault injection or the real platform.
