# Silent Failures Report (Section 8)

Verification levels: **[API]** executed against the real API + DB state; **[READ]** source inspection only.

## Confirmed server-side silent failures
1. **[API] DJ-AUDIT-0004 (P1)** — `once()` replays the stored response for a reused key regardless of body or user. A 55.000 payment sent with an old key returns `200 {replay:true}` and **no payment exists**; another accountant reusing the key gets the first user's result. Same for goods receipts. (`lib/idempotency.ts:11-24`)
2. **[API+READ] DJ-AUDIT-0005 (P1)** — the goods-receipt page keeps one key per mount and ignores `replay`, so every receipt after the first in a tab session "succeeds" without being recorded (FE-01).
3. **[API] DJ-AUDIT-0006 (P1)** — custody value drifts without any error (custody GL −20.000 with 0 kg).
4. **[API] DJ-AUDIT-0007 (P2)** — transport cost appears in event profitability but silently never reaches the ledger/P&L.
5. **[READ] DJ-AUDIT-0016 (P2, suspected)** — WhatsApp failures get a `next_retry_at` but no job retries them.
6. **[READ] DJ-AUDIT-0015 (P2, suspected)** — MFA silently not enforced if the key is missing.

## Verified NOT silent (good)
- **[API]** Posting failure (inactive AR account) → invoice issue returns an error, invoice stays draft, no journal (atomic rollback).
- **[API]** Departure with incomplete checklist → explicit 409 `PREREQUISITE_MISSING`; zero-usable return without confirmation → 400 `NOTHING_REMAINING_NOT_CONFIRMED`; workflow prerequisites never silently pass (existing test "never silently passes").
- **[API]** Over-allocation / invalid amounts → explicit 4xx.
- **[API]** WhatsApp unconfigured → provider null, the API never claims a message was sent (existing lifecycle step 26 with fake provider).
- **[READ]** Service worker caches no `/api` responses; no offline queue/replay of financial or stock postings exists.

## Frontend [READ] (from `evidence/frontend-static-findings.md`, 29 findings)
- FE-05 (16 places) failed loads rendered as "no data"; FE-06 finance/stock panels vanish on error; FE-07 failed logout treated as success (server session alive); FE-08 async handlers without try/catch; FE-04 backfill without error handling; FE-09 stock-count submit drops unsaved quantities; FE-13/14 false success on dialog/copy; FE-16 outage looks like logout; FE-17 CSV export errors download as a file; FE-19 any public-page error shown as 404. → DJ-AUDIT-0021/0023/0024.

## Not executed
Browser network-interruption tests (Section 23), refresh-during-submit, background job failure reporting on a real scheduler — **NOT TESTED** (no browser run in this audit; see AUDIT_LIMITATIONS_AND_BLOCKERS.md).
