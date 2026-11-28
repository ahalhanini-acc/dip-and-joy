# Prioritized Repair Plan (Section 34)

Recommendations only — **nothing was fixed during the audit.** Each fix should land as its own small PR with the listed regression test (most tests already exist in `audit/tests/` and only need their expectation flipped). Complexity: S < 1 day, M 1–3 days, L > 3 days.

## Phase A — data integrity, security, critical financial (do first)
| # | Defect | Fix | Test | Cx |
|---|---|---|---|---|
| A1 | DJ-AUDIT-0004 idempotency replays different content | store sha256(canonical body)+userId in `idempotency_keys.request_hash`; mismatch → 409 `IDEMPOTENCY_KEY_REUSED` | C suite PAY/GRN checks | S |
| A2 | DJ-AUDIT-0005 goods-receipt UI reuses key | one key per submit attempt; show replay | Playwright: two receipts in one session | S (after A1) |
| A3 | DJ-AUDIT-0001/0002 Worker isolation | fail-closed allowlist for non-production (fingerprint like scripts); don't trust `APP_ENV` from `.dev.vars` | F4 flipped | S |
| A4 | DJ-AUDIT-0003 escalation via role assignment | `canAssignRole` must also require role-key delta ⊆ actor keys | A4 flipped + policy unit test | S |
| A5 | DJ-AUDIT-0006 custody valuation drift | carry issue cost on event material lines; post consumption/waste/return at that cost; custody must clear to 0 | SB-drift | M — needs accountant sign-off of costing method |
| A6 | DJ-AUDIT-0008 issued invoices mutable in DB | trigger blocking amount/line edits on non-draft invoices | IMM check | S |
| A7 | DJ-AUDIT-0015 MFA fails open without key | refuse privileged login in production when MFA key missing; add to smoke | unit test | S |

## Phase B — inventory & operational workflow
- DJ-AUDIT-0007 post transport costs to the GL (accrual or supplier invoice tagged with orderId); compute event profitability from the GL only (M; accountant).
- DJ-AUDIT-0013 payroll proration / one run per calendar month (M; owner + accountant).
- DJ-AUDIT-0014 credit notes on paid invoices → customer credit/refund (M; accountant).
- DJ-AUDIT-0026 landed cost & GRNI price variance policy (M; accountant).

## Phase C — API reliability & silent failures
- DJ-AUDIT-0021/0022/0023 frontend: distinguish error vs empty, await + toast every mutation, busy state on all money/stock buttons, save-then-submit stock counts, confirmation + reason for payroll cancel (M).
- DJ-AUDIT-0016 WhatsApp consent check + retry job (S).
- DJ-AUDIT-0011/0012 guard fail-closed on parse errors and endpoint options (S).

## Phase D — missing functionality & broken controls
Dashboard KPIs (0017), customer/supplier statements & payment receipts (0018), unenforced keys (0009: enforce `orders.view_financials`, deprecate or build merge/budget), attachments/photos, global search, PDF report export (RTM MISSING rows). Each new feature needs its own catalog key (Section 0.2).

## Phase E — UX, localization, responsive
FE-10…FE-29 (P3), findings in UI_UX_AUDIT.md and RESPONSIVE_AND_LOCALIZATION_AUDIT.md; Asia/Amman default dates (FE-18); clear drafts on logout (FE-23).

## Phase F — performance & infrastructure
Split the 904 kB main chunk; consider connection reuse; enable E2E in CI on a disposable Neon branch; Neon restore drill; document deploy with explicit `--env`.

## Phase G — regression & readiness
- Add tests for surviving mutations (MUTATION_TEST_REPORT.md).
- Fix flaky DOWN-migration test timeout (0010).
- True-concurrency tests on a Neon branch (payments, allocations, issuance, reservations).
- Re-run this audit's suites (`npx vitest run --config audit/vitest.audit.config.ts`) — target: all checks pass with flipped expectations.
- Jordanian accountant review of tax/JoFotara/payroll (0019) before go-live.

Dependencies: A2 after A1; A5 needs the accountant decision; B-items touching postings need A1 first (retries); Phase G last.
