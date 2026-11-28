# Mutation Test Report (addenda C, S)

**Method:** `audit/mutation/run-mutations.mjs` ran in an APFS copy-on-write clone of `audit/v1` in the session scratchpad, with `.dev.vars` deleted (no credentials; PGlite only). For each mutation it applied one exact-match edit (refusing if the string was not unique), ran the targeted product tests, restored the original bytes, verified the sha256 and `git diff --quiet`, and re-ran the same tests. A mutation is **KILLED** only when named tests fail on the mutant **and** pass after restoration. Baseline: the same files pass on the unmutated code (restored runs, and `evidence/baseline-vitest.log`). Raw data: `evidence/mutation-results.json`, `evidence/mutation-run.log`.

**Result: 18 mutations · 14 KILLED · 4 SURVIVED · 0 invalid · 18/18 restored (hash + git clean) · audited tree never mutated.**

| ID | Rule broken | Verdict | Killing test (first) |
|---|---|---|---|
| M01 | Manager may act on peer Manager/Owner (policy) | KILLED | hierarchy.test.ts › a Manager cannot edit, deactivate, … another Manager |
| M02 | Non-owner may grant keys they don't hold | KILLED | hierarchy.test.ts › no privilege escalation |
| M03 | Backend permission check removed | KILLED | rbac.test.ts › no keys gets 403 on EVERY route |
| M04 | Double booking (app check **and** DB exclusion constraint removed) | KILLED | booking.test.ts › rejects a conflicting booking |
| M05 | Idempotency disabled (double payment/receipt) | KILLED | accounting.test.ts › invoice → deposit → …; hr-ops payroll replay |
| M06 | DB trigger accepts unbalanced journal | KILLED | integrity.test.ts › rejects posting an unbalanced entry |
| M07 | Posting service accepts unbalanced lines (app layer) | **SURVIVED** | — (DB trigger still rejects at commit; app-layer check untested) |
| M08 | Negative stock allowed | KILLED | inventory.test.ts › cannot return more than on hand |
| M09 | Reconciliation invariant not checked | KILLED | events.test.ts › full lifecycle |
| M10 | Same material line returnable twice | KILLED | events.test.ts › nothing-remaining confirmation … |
| M11 | Reconciler may approve own closure | KILLED | events.test.ts, lifecycle.test.ts |
| M12 | Departure allowed without checklist | KILLED | events.test.ts, lifecycle.test.ts |
| M13 | Deposit posted as revenue | KILLED | accounting.test.ts, lifecycle.test.ts |
| M14 | Write-off executed at approval may exceed the invoice outstanding (`billing.ts:154`, write-off executor) | **SURVIVED** | — **no test** *(corrected 2026-11-28: originally mislabelled as deposit allocation, which is enforced separately by `OVERPAYMENT` in `applyToInvoice` and was verified by the C suite)* |
| M15 | Last active Owner may be deactivated/demoted (`users.ts:73`) | **SURVIVED** | — **no test** in admin/hierarchy/auth |
| M16 | Requester may approve own approval request | KILLED | quotes.test.ts › requester cannot approve own request |
| M17 | Closed period accepts postings (app layer) | **SURVIVED** | — (DB trigger still rejects; app-layer check untested) |
| M18 | Customer payment credits revenue instead of AR | KILLED | accounting.test.ts, lifecycle.test.ts |

## Interpretation
- The product test suite **does** catch 14 of 18 critical-rule violations, including all authorization, double-booking, deposit/revenue, four-eyes, checklist and inventory rules tried. The "256 tests" claim is substantively meaningful (but see DJ-AUDIT-0010 flaky test).
- **M14 and M15 are real coverage gaps** (M14 = write-off approved after a partial payment) (DJ-AUDIT-0027, DJ-AUDIT-0028): if a future change removed those checks, nothing would fail and no database rule would stop it. M15 could lock the business out of its only Owner account.
- **M07 and M17** survive because the database triggers provide a second layer (proved separately by M06 and the product's integrity tests). Rules remain enforced; only the friendly app-layer error path is untested (DJ-AUDIT-0029, P3).

Note: in M04 both layers were removed deliberately — removing only the app check would be caught by the exclusion constraint (not run).
