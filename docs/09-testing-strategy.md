# 09 — Testing strategy

| Layer | Tool | Where | Runs without credentials? |
|---|---|---|---|
| Unit | Vitest | `packages/shared/test` — money, dates, catalog/templates, policy, crypto | yes |
| DB integrity | Vitest + PGlite (Postgres 17 WASM) | `packages/db/test` — migrations, no floats, sync idempotency, triggers, exclusion constraint, journal guards, DOWN reversibility | yes |
| API integration | Vitest + PGlite + Hono `app.request` | `apps/worker/test` — auth, sessions, CSRF, **every route 401 unauthenticated, 403 without its key, opened by exactly its key**, Section 0.3 hierarchy, escalation, settings, audit | yes |
| UI contract | Vitest | `apps/web/test` — ar/en key parity, placeholders, every error/setting/audit action translated, no Arabic literals in components | yes |
| End-to-end | Playwright (system Chrome) | `e2e/` — RTL/LTR switch, login/logout, cookie flags, create/deactivate user + audit, roles matrix, settings, driver forbidden + API 403, GM peer control blocked via API, mobile drawer & no horizontal scroll, PWA manifest/SW/CSP | needs `.dev.vars` (Neon dev) |
| Release smoke | `npm run smoke` | build + bundle hashes, catalog count, critical-function hashes, optional live 401 sweep and drift | yes (live parts optional) |

Rules: tests are written with the feature; acceptance tests of Section 38 are added as their modules land; failures are reported honestly in `PROJECT_STATUS.md`. Each permission key gets a backend test when its route ships (the rbac suite does this automatically from the route registry).
