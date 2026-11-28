# Broken Links & Buttons (Section 9)

## Executed (browser, `audit/e2e/ui-walk.spec.ts`, Chrome → wrangler dev → Neon DEV, Owner account)
- **137 page visits**: 39 authenticated routes + an unknown route, in Arabic and English at 1366×768; 10 key routes at 360×800, 390×844, 768×1024, 1024×768, 1920×1080 (Arabic); 7 public/link routes at 390×844. Results: `evidence/ui/ui-walk-results.json`.
- **0 navigation errors, 0 blank pages, 0 infinite loaders** (every authenticated page rendered `#main` and its title within 30 s; p90 2.0 s).
- **0 failed `/api` calls** on authenticated pages. Public pages call `/api/auth/me` and get the expected 401 (anonymous) — harmless, but it adds a red console line on every public page.
- Unknown route → proper "page not found" card with "back to dashboard" button (screenshot `ar-1366x768-_this_route_does_not_exist.png`). The top bar still says "Dashboard" (P3).
- Invalid quotation / feedback link → clear "link is invalid" message; no logo or contact path for the customer (P3, UX).
- Console: one CSP font error on every page (DJ-AUDIT-0031).

## From source review (`evidence/frontend-static-findings.md`, read-only)
- Route table: 60 routes; all 40 sidebar entries and every static/templated `to=` link resolve to a route. **No dead links, no buttons without handlers, no TODO handlers, no placeholder pages** (the dashboard is functional but minimal — DJ-AUDIT-0017/0032).
- Controls with incomplete handling: FE-04 (backfill), FE-08 (contact delete, compensation deactivate: no try/catch, no confirm, no reason), FE-12 (payroll cancel without confirmation), FE-13/14 (false success), FE-17 (CSV link downloads an error as a file). → DJ-AUDIT-0021/0022/0023.
- FE-25: Tasks menu item and route guard use different keys.

## Not executed
Clicking every button/dialog/form (Section 9 full interaction list), pagination/sort/filter interactions, print/PDF, file upload, browser back/forward and refresh-during-submit. The audit walk was navigation-only to avoid creating business data in DEV. The product's own E2E suite (28 tests) covers many interactions but was **not re-run** by the audit.
