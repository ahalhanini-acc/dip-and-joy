# Test Execution Report (Section 29, addendum V)

Audited commit `372b7d2` · branch `audit/v1` · machine: macOS 13, Node 24.20.0 · 2026-11-28.

## Static gates (product)
| Command | Exit | Notes |
|---|---|---|
| `npm run typecheck` | 0 | |
| `npm run lint` | 0 | (an intermediate run failed only on audit-test files; fixed in the audit files — product code unchanged) |
| `npm run check:catalog` | 0 | 172 keys, v7 |
| `npm run build` | 0 | 904 kB main chunk warning |
| `npm audit` | 1 | 0 critical / 0 high / 8 moderate |
| Static scans | — | 0 explicit `any`, 0 empty catch, 0 `.catch(()=>{})`, 0 real TODO/FIXME, floats only in ratios |

## Product test suites (claims verified independently)
| Suite | Discovered | Executed | Passed | Failed | Skipped | Notes |
|---|---|---|---|---|---|---|
| Vitest (unit + PGlite integration) | 256 | 256 | **255** | **1** | 0 | failure = DOWN-migration test timeout (30 s) under load; **passes when run alone** → flaky (DJ-AUDIT-0010). The "256 tests pass" claim is reproducible only without load. |
| Playwright product E2E | 28 | 0 | — | — | — | **Not re-run** (writes business data to DEV). |

## Audit suites (new, `audit/`)
| Suite | Tests / checks | Result | Verification level |
|---|---|---|---|
| F-isolation | 42 tests | 42 pass — 40 safe behaviours proven, **2 unsafe behaviours confirmed** (DJ-AUDIT-0001/0002), 1 risk documented | automated (mocked connections) |
| A-authorization | 23 tests (thousands of API calls) | 23 pass — 0 leaks in 10-role matrix; **escalation confirmed** (A4 → DJ-AUDIT-0003) | API integration |
| C-accounting-inventory | 5 tests / **101 checks** | **95 pass / 6 fail** (all 6 are defects 0004, 0006 ×2, 0007, 0008, 0004/GRN) | API + independent SQL |
| S-security | 5 tests / 27 checks | 26 pass / 1 fail (DJ-AUDIT-0030) | API integration |
| Mutation | 18 mutations | **14 killed / 4 survived** | mutation testing |
| UI walk | 1 test / 137 visits | pass; 0 overflow, 0 nav errors; CSP font error on all pages | browser E2E (DEV) |
| DEV read-only | 17 queries | all clean | DB inspection |

Code coverage: **not measured** (no coverage provider installed; installing one would change dependencies).

## Coverage percentages (denominators stated)
1. **Requirements implemented**: RTM 256 rows → VERIFIED 26 + IMPLEMENTED-UNVERIFIED 160 + PARTIAL 40 + BROKEN 1 = 227/256 = **88.7 %** have code (fully implemented incl. unverified: 186/256 = **72.7 %**).
2. **Verification coverage of implemented requirements** (dynamically verified by the audit): 26 verified + 1 broken + 7 partial-with-test-evidence = 34/227 = **15 %**. The rest is source inspection or the product's own tests.
3. **Passed among executed checks** (audit API/DB/browser checks, excluding mutation): 95 + 26 + 40 (F safe) + 22 (A safe) + 1 (walk) + 17 (DEV) = 201 of 211 = **95 %**; product Vitest 255/256 = **99.6 %**.
4. **Critical business rules (§13, 19 rules)**: independently verified by audit **11** (overlapping booking*, checklist blocks departure, open until reconciliation, manager approval mandatory, unpaid doesn't block closure, unpaid in receivables, payment status independent, no double return, no double payment (same key), journal not double posted/reversed, approval bypass blocked) — *booking via product test + mutation M04; covered only by existing product tests **5** (buffers, maintenance blocking, quotation price history, recipe versions, missing equipment); **not verified 3** (employee overlap, vehicle overlap, closed events not silently modified).
5. **Missing requirements**: 20/256 = **7.8 %**.
6. **Blocked requirements**: 9/256 = **3.5 %**.

## API & UI coverage
- API routes: authorization tested 318/318; functional ≈60/318 (≈19 %).
- UI routes: 46/60 defined routes visited in the browser (39 static authenticated + 7 public/link; plus an unknown route). Not visited: `:id` detail pages, `/quotations/:id/print`, `/login`-adjacent flows other than login, `/mfa-setup`, `/change-password`.
