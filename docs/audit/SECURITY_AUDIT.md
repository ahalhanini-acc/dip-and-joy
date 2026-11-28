# Security & Authorization Audit (Section 20, addenda G, I, J)

Executed suites: `A-authorization.test.ts` (23 tests), `S-security.test.ts` (27 probes → `evidence/security-results.json`), `F-isolation.test.ts` (42). Real app on PGlite; authorized testing only; nothing external touched.

## Results
| Area | Result | Evidence |
|---|---|---|
| Authentication | PBKDF2-SHA256 100k (source), lockout after 5 failures (423), per-IP limit, no user enumeration (same 401 `INVALID_CREDENTIALS`) | S-security |
| Sessions | opaque ≥43-char token, only SHA-256 stored (source), `HttpOnly; SameSite=Strict`, `__Host-`+`Secure` over HTTPS (source), forged cookie 401, dead after logout, revoked on deactivate/reset/password change (source + A5) | S, A5 |
| CSRF | missing `X-DJ-Request` → 403; foreign Origin → 403; non-JSON → 415 | S |
| SQL injection | 4 probes on search → 200, table intact; Drizzle parameterises; ILIKE wildcards escaped | S |
| XSS | HTML stored as data; API sends JSON with CSP `default-src 'none'`; React escapes (no `dangerouslySetInnerHTML` found by frontend review) | S + READ |
| Mass assignment | `id`, `deletedAt`, `createdBy` in body ignored (zod strips) | S |
| Input validation | over-long, whitespace-only, invalid phone, invalid date, end-before-start, negative/zero guests, invalid money → 400; Arabic/mixed accepted | S, C |
| Access control | 401 on 307/307 protected routes; 10 roles × all permission routes → 0 leaks | A1, A2 |
| Privileged accounts (0.3) | all Manager→peer/Owner actions refused; **escalation via role assignment (DJ-AUDIT-0003, P1)** | A3, A4 |
| IDOR | other user's session revoke → 404; notifications scoped by user | A5, READ |
| Public tokens | 256-bit tokens, guessed → 404; **no rate limit on token GETs** and spam guard bypass (DJ-AUDIT-0030, P3) | S |
| Signed files | 5-min user-bound links; permission re-check only for employee docs (DJ-AUDIT-0020, P3) | READ |
| MFA | TOTP for owner/manager tiers; fails open when key missing (DJ-AUDIT-0015, suspected) | READ |
| Secrets | none in tracked files, history, bundle, SW cache | PRINCIPLE_CHECKS D |
| Dependencies | `npm audit`: 0 critical, 0 high, **8 moderate** (`evidence/baseline-npm-audit.json`) — not triaged per package | npm audit |
| Isolation | Worker guard gaps DJ-AUDIT-0001/0002 (P1) | F4 |

## Privacy (addendum G)
- Salaries/compensation: hidden without `employees.view_compensation` (`hr.ts:59,114,306`); only GM, HR officer (and Owner) hold it by default (`evidence/role-effective-permissions-sample.txt`).
- Customer phone numbers: full contact only with `customers.view_contact` (`crm.ts:40,100`; masked otherwise per source); held by GM, ops manager, sales, accountant.
- Employee documents: private R2 bucket + signed links + permission re-check + audit on download (`hr.ts:193-205`).
- National IDs: stored in employee records (schema); not exposed outside `employees.view` (source; not dynamically probed).
- Logs/errors: error responses carry codes only; scripts redact connection strings (`env.ts:68`); API error handler uses `redact` (`app.ts`).
- Playwright artifacts: `test-results/`, `playwright-report/` gitignored, traces off by default (they would record passwords). Audit browser screenshots (if any) contain only DEV synthetic data.
- Offline drafts in `localStorage` survive logout and one contains a visitor's name+phone (FE-23, P3).

No P0 security defect was found.
