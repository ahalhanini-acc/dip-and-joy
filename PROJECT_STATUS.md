# PROJECT_STATUS — DIP & JOY

_Last updated: 2026-11-27 · **Phase 1 complete — awaiting owner approval to start Phase 2**_

Legend: ✅ implemented & tested · ⏳ pending · ⛔ externally blocked · 📋 later phase

## Phase 1 — foundation

| Area | Status | Notes |
|---|---|---|
| Repository, monorepo, `.gitignore` before first commit, `.dev.vars.example` | ✅ | secrets never committed (staged-file scan each commit) |
| Docs + `CLAUDE.md` (Section 0 verbatim) | ✅ | matrix / tables / API docs generated from code |
| Database schema — 133 tables, 65 enums, 19 triggers, 9 migrations + DOWN files | ✅ | **applied to Neon dev** after owner SQL approval; dry-run (up→verify→down→verify→rollback) clean; drift: none |
| Reference data on dev | ✅ | 165 permission keys, 10 roles, 15 settings, bootstrap Owner (must change password), 5 DEV-ONLY E2E accounts |
| Authentication, sessions, lockout, rate limit, forced password change, revocation, login history | ✅ | |
| 10 roles + permission catalog enforced in the backend, Section 0.3 rules | ✅ | |
| Admin UI, Arabic RTL / English LTR, design system, collapsible sidebar, PWA shell | ✅ | |
| CI workflow | ✅ written · ⏳ first GitHub run | not pushed (owner instruction) |

## Test results (2026-11-27)

| Suite | Result |
|---|---|
| Vitest (unit + PGlite integration) | **111 / 111 passed**. One intermittent failure seen once under heavy machine load (run 2.4× slower than normal); not reproduced in 4 later runs. Likely cause: a test that builds its own database hit the 30 s timeout — that test now has a 120 s budget. |
| Playwright E2E (system Chrome, `wrangler dev` + Neon dev) | **13 / 13 passed** (desktop 11, mobile 2) |
| Smoke (live) | pass: build + bundle hashes, 165 keys, critical functions unchanged, **29/29 protected routes → 401 unauthenticated**, no schema drift |
| Typecheck / lint / catalog guard | pass |

## Externally blocked / owner actions

- ⛔ Restore test of a Neon backup (owner's Neon access) — `docs/backup-and-recovery.md`
- ⛔ 2FA on GitHub / Neon / Cloudflare, login alerts (owner)
- ⛔ Official logo (temporary wordmark in use)
- ⛔ Email provider for self-service password reset (admin reset implemented)
- ⏳ Push to GitHub and first CI run (awaiting owner instruction)

## Next steps

1. Owner decides the open decisions in the Phase 1 report.
2. On approval: push (if instructed) and start Phase 2 (CRM, inquiries, customers, carts, calendar, booking engine).
