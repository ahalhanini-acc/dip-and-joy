# AUDIT PROGRESS — DIP & JOY audit V1.2

- **AUDIT_RUN_ID:** `AUDIT-20261128-090634-24072`
- **Branch:** `audit/v1` (created from `main` @ `372b7d2792d8f15f28b499bea49bc65f08eedd75`, working tree clean at start)
- **Audited commit:** `372b7d2792d8f15f28b499bea49bc65f08eedd75`
- **Started:** 2026-11-28T06:06Z (Asia/Amman 09:06)
- **Test environment:** local macOS 13, Node 24.20.0. Dynamic data tests run on PGlite (in-memory Postgres 17) via the real Hono app (`apps/worker/test/helpers.ts`). Neon DEV (`ep-wild-shadow-bhvi3vox`) only touched if/when recorded below.
- **Audit tests:** `audit/tests/*.test.ts`, run with `npx vitest run --config audit/vitest.audit.config.ts`

## Status by priority (Section 0.2)

| # | Item | Status | Evidence |
|---|---|---|---|
| L | Safety preflight | DONE | ENVIRONMENT_SAFETY_REPORT.md, audit/tests/F-isolation.test.ts |
| 2/F | Dev/prod isolation regression | DONE (42 tests) — 2 defects (DJ-AUDIT-0001/0002) | F-isolation.test.ts |
| 1 | Authorization & permission model | DONE (23 tests, 10-role × 291-route matrix, 0 leaks) — escalation via role assignment confirmed | audit/tests/A-authorization.test.ts |
| 3 | Accounting | DONE (101 checks, 95 pass / 6 real defects) | audit/tests/C-accounting-inventory.test.ts, evidence/C-accounting-inventory.results.json |
| 4 | Inventory | DONE (in C suite) — custody drift confirmed | same |
| 5 | Scenario A / B | DONE on PGlite via real API — A passes except GL contribution 145 vs 130 (transport not in GL) | same |
| 6 | Silent failures | DONE (API + source; browser network-failure tests not run) | SILENT_FAILURES_REPORT.md |
| 7/C | Mutation tests (≥10) | DONE — 18 run: 14 killed, 4 survived (M07, M14, M15, M17); all restored | MUTATION_TEST_REPORT.md |
| 8/D | 98 decisions | DONE by subagent (105 found) — row F corrected by me | OWNER_DECISIONS_REVIEW.csv |

## Confirmed defects so far
- DJ-AUDIT-0001 (P1) Worker guard is a denylist only; a non-production Worker connects to any production endpoint not on the list (no fingerprint pin like the scripts have).
- DJ-AUDIT-0002 (P1) Worker guard disabled entirely when `APP_ENV="production"` — `.dev.vars` overrides wrangler `vars` in `wrangler dev`.

## Additional confirmed defects
- Role-assignment escalation (A4): staff with users.edit assigns a staff role holding 47 keys they lack.
- Idempotency `once()` ignores request body and user: same key + different payment amount / receipt lines → silently replayed as success (PAY, GRN). With FE-01 (UI reuses the goods-receipt key) every 2nd+ receipt in a tab session is silently lost.
- Event custody valuation drift (P5-11): custody GL −20.000 with 0 qty; COGS 40.000 vs 20.000 at issue.
- Transport cost never posted to GL: order GL contribution 145.000 vs operational 130.000.
- Issued invoice `total` editable by direct SQL (no DB guard; journals/payments are guarded).
- 3 catalog keys enforced nowhere: customers.merge, orders.view_financials, reports.budget.view.
- Baseline: 255/256 product tests pass; the 1 failure (DOWN-migration reversibility) is a 30 s timeout under load — passes in isolation (flaky).

## Mutation restoration status
- Mutations run ONLY in an APFS clone in the session scratchpad (`mut-clone`, .dev.vars deleted). Audited tree never mutated; runner verifies sha256 restore + `git diff --quiet` per mutation.

## DEV database access
- 09:4x local: `npm run db:status`, `npm run db:drift` (SELECT-only) → evidence/dev-db-status-drift.log.
- `audit/tools/dev-data-quality.mts` inside `BEGIN TRANSACTION READ ONLY` (write probe rejected) → evidence/dev-data-quality.json.
- Browser walk started (audit/playwright.audit.config.ts): DEV writes limited to `db:seed:e2e` (resets the DEV-only `e2e.*@dev.dipandjoy.test` accounts) + their sessions/login events. No business records are created (navigation only).

## Browser walk
- 137 visits, 6 viewports, ar/en, 0 overflow, 0 navigation errors; CSP font error on all pages (DJ-AUDIT-0031). Evidence: evidence/ui/.

## Status: AUDIT COMPLETE (within stated limitations)
Defects: 32 (P0 0 · P1 6 · P2 17 · P3 9). Verdict: NOT READY FOR PRODUCTION. All 23 + 7 deliverables written.

## Final integrity check (addendum Z) — 2026-11-28
- Production accessed: **NO** (no command connected to any non-DEV endpoint; all DB scripts print the DEV endpoint id).
- Production deployment: **NO** (no `wrangler deploy` run; only the product build).
- Real customer communications: **NO** (no WhatsApp token configured; fake provider in tests).
- DEV data preserved: **YES** — DEV access was SELECT-only (status, drift, READ ONLY data-quality transaction with write probe rejected) except the browser walk: `db:seed:e2e` reset of the 5 DEV-only `e2e.*@dev.dipandjoy.test` accounts + their sessions/login events. No business records created, nothing deleted.
- Mutations reverted: **YES** — run only in a disposable clone (removed); 18/18 sha256-restored; audited tree diff vs main for apps/packages/e2e/scripts/configs/.github is EMPTY.
- Existing user changes preserved: there were none (clean tree at start); main untouched.
- Credentials in audit artifacts: **NONE** — every .dev.vars value (8) scanned across 93 audit files; only the non-secret 12-hex DEV fingerprint appears (printed by the product's own scripts by design).
- Sensitive personal data in evidence: screenshots show DEV synthetic/e2e data only (e.g. "E2E Owner"); no national IDs, salaries or real phone numbers.
- Every finding traceable: DEFECT_REGISTER.csv evidence column → files in evidence/ or audit/tests.
- audit/v1 contains only docs/audit/**, audit/** (tests, tools, mutation runner, audit Playwright config).

## Exact next action (if resumed)
- Owner review of EXECUTIVE_SUMMARY_AR.md; then Phase A of PRIORITIZED_REPAIR_PLAN.md (separate, owner-approved work — not part of this audit).
