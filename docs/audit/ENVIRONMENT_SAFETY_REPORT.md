# Environment Safety Report (addenda L, F, M, N)

Audit run `AUDIT-20261128-090634-24072` · branch `audit/v1` · audited commit `372b7d2` · 2026-11-28

## 1. Preflight result

| Check | Result | Evidence |
|---|---|---|
| Branch / commit | `main` @ `372b7d2`, working tree clean; audit work on new branch `audit/v1` | git status at start |
| Uncommitted user changes | none existed; nothing to preserve | `git status --short` empty |
| Approved DEV endpoint | `.dev.vars` DATABASE_URL → `ep-wild-shadow-bhvi3vox` (pooled), not on denylist | `evidence/preflight-devvars-check.json` (computed locally; no secret printed) |
| Pinned fingerprint | `DEV_DB_FINGERPRINT` matches sha256(host/path) of the dev URL | same file, `pinnedMatches: true` |
| DB_TARGET / APP_ENV | `"dev"` / `"development"` | same file |
| External comms | no `WHATSAPP_TOKEN` in `.dev.vars` → provider `null`; tests use a fake provider | `apps/worker/src/index.ts:18`, preflight file |
| Cron jobs | `wrangler dev` does not fire cron triggers unless `--test-scheduled`; none started | `wrangler.jsonc` |
| CI push safety | `ci.yml` runs only on `push: main` and `pull_request`; no deploy step, no secrets, `wrangler deploy --dry-run` only | `.github/workflows/ci.yml` |
| Production accessed? | **No.** No command in this audit connected to any Neon endpoint. All DB tests used PGlite (in-memory). | this report, AUDIT_PROGRESS.md |
| DEV database writes | **None** (all dynamic testing ran on PGlite) | AUDIT_PROGRESS.md |

Verdict: **safe to run dynamic tests on PGlite**. Neon DEV was not needed and was not touched; therefore no DEV data was at risk and no baseline counts/cleanup were required.

## 2. Every connection path (static scan, test F3)

Only these files construct a database connection: `apps/worker/src/index.ts` (via `createNeonDatabase`), `packages/db/src/client.ts`, and the db scripts `bootstrap-owner, drift, migrate, seed, seed-e2e, sync-role, prod-cleanup`. Every script except `prod-cleanup.ts` calls `requireDevDatabase()` **before** connecting. `prod-cleanup.ts` reads only `process.env.PROD_CLEANUP_URL`, never `.dev.vars`. Vitest uses PGlite (`packages/db/src/testing.ts`) and needs no credentials. Playwright: `globalSetup` runs `db:seed:e2e` (guarded) and `webServer` runs `wrangler dev` (**Worker guard only — see §4**).

Env precedence: scripts read `.dev.vars` from the repo root only; a `DATABASE_URL` exported in the shell is ignored (proved in F1).

## 3. Incident regression (2026-11-27) — tests `audit/tests/F-isolation.test.ts` (42 pass)

No network: Neon `Pool` and `createNeonDatabase` are replaced by recorders that throw; `.dev.vars` is replaced in memory.

- **F1 (16 cases)** `requireDevDatabase` refuses before any connection: missing file, missing/other/case-variant `DB_TARGET`, `APP_ENV=production`, denylisted endpoint (pooled and direct, even with its own matching fingerprint), unlisted endpoint with missing / empty / malformed / mismatched / uppercase fingerprint, malformed URL, placeholder URL, dev host with a different database path. A production URL in `process.env` is ignored.
- **F2 (18 cases)** every real script entry point (`migrate, seed, seed-e2e, bootstrap-owner, drift, sync-role`) run end-to-end with three production-like configs → exits 1, **no Pool constructed**, credential not echoed. **F2b positive control**: with the pinned dev config the recorder does observe a Pool → the recorder works.
- **F3** static: no unexpected connection paths; guard precedes connection in every script.
- **F4 Worker**:
  - development Worker + denylisted endpoint → refused for `fetch` and `scheduled` ✔
  - **DJ-AUDIT-0001 (P1)**: development Worker + a production endpoint **not on the denylist** → connection attempted (Worker has no fingerprint/allowlist).
  - **DJ-AUDIT-0002 (P1)**: `APP_ENV="production"` (which `.dev.vars` can set for `wrangler dev`) disables the guard → connection attempted to the denylisted endpoint.
- **Risk (DJ-AUDIT-0012, suspected)**: a dev-host URL carrying `options=endpoint%3D<prod>` passes the script guard. Whether Neon would route it to prod was **not tested** (would require a real connection).

Conclusion: **scripts, seeds, migrations and Vitest are proven isolated**. **The Worker path (wrangler dev, Playwright E2E web server, staging) is NOT proven isolated** for any production endpoint other than `ep-cool-shape-bh5vvjzf`.

## 4. Mutation-test isolation (addendum S)
Mutations ran in an APFS copy-on-write clone in the session scratchpad with `.dev.vars` deleted (no credentials at all). The runner refuses to run in the audited tree. See MUTATION_TEST_REPORT.md for per-mutation restoration hashes.

## 5. Final integrity (addendum Z) — see AUDIT_PROGRESS.md "Final integrity check".
