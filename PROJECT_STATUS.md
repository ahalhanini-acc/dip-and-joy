# PROJECT_STATUS — DIP & JOY

_Last updated: 2026-11-27 · Phase 1 · state: **code complete, awaiting migration approval for the Neon dev branch**_

Legend: ✅ implemented & tested · 🟡 implemented, verification pending · ⏳ pending (this phase) · ⛔ externally blocked · 📋 later phase

## Phase 1 — foundation

| Area | Status | Notes |
|---|---|---|
| Repository, monorepo, `.gitignore` before first commit, `.dev.vars.example` | ✅ | npm workspaces; secrets never committed |
| Docs (SRS, architecture/ERD, schema plan, matrix, workflow, posting, screens, roadmap, testing, deployment, backup), `CLAUDE.md` with Section 0 | ✅ | matrix/tables/API docs generated from code |
| Full database schema — 133 tables, 65 enums, 9 migrations + DOWN files | ✅ on PGlite · ⏳ on Neon dev | **awaiting owner review of the SQL** before applying |
| DB integrity guards (overlap exclusion, append-only, balanced posting, closed periods) | ✅ on PGlite · ⏳ on Neon dev | |
| Guarded migration tooling (status / dry-run / apply / rollback-last / drift) | 🟡 | needs `.dev.vars` to run against Neon |
| Authentication (sessions, lockout, rate limit, forced password change, revocation, login history) | ✅ | |
| 10 roles + 165-key permission catalog, backend enforcement, Section 0.3 rules | ✅ | |
| Admin UI: users, roles matrix, overrides, sessions, audit log, login history, settings, account | ✅ build/typecheck · 🟡 E2E | |
| Arabic (default, RTL) + English (LTR), JOD 3dp, Asia/Amman | ✅ | |
| Design system (brand tokens, El Messiri, Fraunces Italic variable opsz), collapsible sidebar, PWA shell | ✅ | |
| CI workflow | ✅ written · ⏳ first run on GitHub | not pushed (owner instruction) |
| Playwright E2E | 🟡 written | runs after migrations are applied to dev |

## Test results (latest local run)

- Vitest: **111 passed, 0 failed** (11 files: shared 38 · db 17 · worker API 49 · web i18n 7)
- Typecheck: pass (all 4 workspaces) · ESLint: pass · Catalog guard: 165 keys, no removals · Smoke: pass (live 401 + drift parts skipped until a server/DB is available)
- Playwright: **not yet run** (requires Neon dev)

## Externally blocked / owner actions

- ⛔ `.dev.vars` with the Neon **dev** pooled `DATABASE_URL` (owner to provide)
- ⛔ Restore test of a Neon backup (needs owner's Neon access) — see `docs/backup-and-recovery.md`
- ⛔ Owner account security: 2FA on GitHub / Neon / Cloudflare, login alerts
- ⛔ Official logo (temporary wordmark in use)
- ⛔ Email provider for self-service password reset (admin reset implemented)

## Next steps

1. Owner reviews migration SQL and provides `.dev.vars` → dry-run → apply to dev → seed → bootstrap owner → drift check.
2. Run Playwright E2E, fix anything found, finalize this file, commit.
3. Phase 1 report → owner approval → Phase 2.
