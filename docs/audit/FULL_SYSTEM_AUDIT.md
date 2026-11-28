# DIP & JOY — Full System Audit V1.2 (technical report)

- Audited commit: `372b7d2792d8f15f28b499bea49bc65f08eedd75` (main, clean) · audit branch `audit/v1`
- AUDIT_RUN_ID `AUDIT-20261128-090634-24072` · 2026-11-28
- Environments: PGlite (real Postgres 17, in memory) through the real Hono app for all business tests; Chrome → `wrangler dev` → Neon DEV `ep-wild-shadow-bhvi3vox` for the navigation walk; DEV read-only SQL. **Production never accessed.**

## 1. Verdict
**NOT READY FOR PRODUCTION** — see PRODUCTION_READINESS_REPORT.md. No P0 defect was found; 6 P1 defects remain, critical areas are untested on the real platform (Cloudflare not connected, true concurrency, restore drill), and two P1s can silently lose financial/inventory transactions.

## 2. Defect totals (DEFECT_REGISTER.csv)
32 defects: **P0 0 · P1 6 · P2 17 · P3 9**. By confidence: **19 confirmed by execution** (tests, browser, mutation; 0005 = server part executed, UI part read), **8 confirmed by reading only**, **5 suspected** (from read-only sub-reviews, not re-executed). Plus 29 frontend findings (FE-01…FE-29) grouped into DJ-AUDIT-0005/0021–0024.

**P1:** 0001 Worker isolation denylist only · 0002 Worker guard off when `APP_ENV=production` · 0003 escalation via role assignment · 0004 idempotency replays different content · 0005 goods receipts silently dropped in UI · 0006 custody valuation drift.

## 3. What was verified (executed) vs only read
| Area | Executed evidence | Result |
|---|---|---|
| Dev/prod isolation (incident regression) | 42 mocked-connection tests | scripts safe; Worker unsafe (0001/0002) |
| Authorization | 401 sweep 307 routes; 10-role × route matrix; 0.3 attacks | 0 leaks; escalation path (0003) |
| Accounting | Scenario A, ledger recompute, immutability, periods, reversals, failure injection | sound double entry; 0006/0007/0008 |
| Inventory | Scenario B, invariant, duplicates, over-return, drift | sound except drift (0006) |
| Idempotency | same-key, different-content, cross-user | 0004 |
| Security | CSRF, cookies, lockout, enumeration, injection, mass assignment, validation, tokens | strong; 0030 minor |
| Test quality | 18 mutations | 14 killed; gaps 0027/0028/0029 |
| UI | 137 browser visits, 6 viewports, ar/en | 0 overflow, 0 nav errors; 0031/0032 |
| DEV data | 17 read-only integrity queries | all clean |
| Requirements | 256-row RTM (source) | 26 verified, 1 broken, 40 partial, 20 missing, 9 blocked |
| Decisions | 105 reviewed (source) | 96 as written, 6 partial, 1 no (P5-11 = 0006), 2 cannot verify; 16 accountant + 4 both + 9 owner |

Honest estimate: **about 15 % of implemented requirements were verified by execution in this audit**; the most critical ~30 % of business risk (authorization, money, stock, isolation) was executed deeply; everything else was read or relies on the product's own (mutation-validated) tests.

## 4. Scores (0–100)
Method: start from the share of the area's requirements that work, subtract per confirmed defect (P1 −10, P2 −4, P3 −1), cap by verification coverage — an area cannot score above 60 when < 30 % of it was executed. "Coverage" = how much of the area the audit executed.

| Area | Score | Coverage | Basis |
|---|---|---|---|
| Functional completeness | 70 | source (all rows) | 20 missing + 40 partial of 256 |
| Business workflow correctness | 78 | high for core lifecycle | Scenario A/B pass; 0007 |
| Code quality | 82 | static full | clean lint/type, 0 any/empty catch; flaky test |
| Database integrity | 80 | high | 18 triggers, exclusion constraint, DEV clean; 0008 |
| API reliability | 62 | medium | 0004, 0030, FE-21 |
| Accounting correctness | 66 | high for core | ledger reconciles; 0006, 0007, 0008, accountant items |
| Inventory correctness | 62 | medium-high | 0006, 0005 |
| Security | 70 | high | strong controls; 0001, 0002, 0003 |
| User experience | 55 | low (navigation only) | dashboard gap, step count, FE findings |
| Arabic/English localization | 78 | medium | RTL/LTR correct, parity; 0031, 0032, FE-18 |
| Mobile responsiveness | 80 | medium (10 routes × 6 sizes) | 0 overflow |
| Performance | N/A (insufficient evidence) | low | local timings only; 904 kB bundle |
| Automated testing | 74 | high | 255/256, 14/18 mutations killed, no E2E in CI |
| Infrastructure | 50 | config only | Cloudflare BLOCKED; Worker guard; no deploy pipeline |
| Production readiness | 45 | — | verdict rules (P1s, unverified platform) |

## 5. Section index
Isolation & safety → ENVIRONMENT_SAFETY_REPORT · Principles → PRINCIPLE_CHECKS · Accounting → ACCOUNTING_AUDIT · Inventory → INVENTORY_AUDIT · Security → SECURITY_AUDIT · API → API_AUDIT · DB → DATABASE_AUDIT · Silent failures → SILENT_FAILURES_REPORT · UI → BROKEN_LINKS_AND_BUTTONS, UI_UX_AUDIT, RESPONSIVE_AND_LOCALIZATION_AUDIT · Performance → PERFORMANCE_AUDIT · Infra → CLOUDFLARE_AND_DEPLOYMENT_AUDIT · Tests → TEST_EXECUTION_REPORT, MUTATION_TEST_REPORT · Concurrency/Failure/Consistency reports · Repair plan · Limitations · Evidence index.

## 6. Jordan specifics (flag only — not certified)
16 % general sales tax: tax rates are configurable but **none seeded**; tax-inclusive/exclusive supported in pricing (source). JoFotara: **absent**. Social Security and salary income tax: **absent** from payroll. Invoice numbering: sequential per year with draft numbers separate (`DRF-` then final) — gap-free numbering on issue not proven; number year taken from current date, not issue date. Arabic invoice content: bilingual invoice/quotation pages exist (print page not opened). **All require a qualified Jordanian accountant.**
