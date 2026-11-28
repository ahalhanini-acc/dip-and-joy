# PROJECT_STATUS — DIP & JOY

_Last updated: 2026-11-28 · **Phase 1 complete on the Neon dev branch — awaiting owner approval to start Phase 2**_

Legend: ✅ implemented & tested · ⏳ pending · ⛔ externally blocked · 📋 later phase

## Incident 2026-11-27 — dev scripts ran against the production branch

- **What happened:** `.dev.vars` held the **production** endpoint (`ep-cool-shape-bh5vvjzf`) while labelled `DB_TARGET="dev"`. The guard only checked that label, so the Phase 1 dry-run, migrations (133 tables), reference seed, bootstrap Owner and 5 DEV-ONLY E2E accounts were applied to production (~18:29–18:40 UTC). The assistant had noted the URL could not prove it was the dev branch but proceeded instead of stopping to confirm.
- **Impact:** none on real data — production was empty before that day; only Phase 1 schema, reference data and test accounts were written. Nothing was deployed or pushed.
- **Cleanup: VERIFIED.** Owner-approved one-off `npm run db:prod-cleanup` (all DOWN migrations in reverse + `drizzle` journal schema + `btree_gist`, one transaction), executed by the owner in their own terminal on 2026-11-28. Owner-reported result, verified before and after COMMIT: "✓ Production is completely empty again: 0 tables / 0 triggers / 0 enums, no drizzle schema, no btree_gist."
- **Fix:** production endpoint denylist (`packages/db/src/guards.ts`) enforced by every db script **and** by any non-production Worker; `DEV_DB_FINGERPRINT` is now **mandatory** and pinned to the confirmed dev branch (`br-super-bonus-bhqt1lck`, endpoint `ep-wild-shadow-bhvi3vox`). Scripts print the endpoint id + pin status on every run.
- **Related (same session):** a Playwright failure snapshot exposed the dev-only `E2E_PASSWORD` in the assistant's output. It was rotated, the 5 E2E accounts re-seeded, artifacts deleted; the login form now clears the password field on submit and Playwright traces are opt-in (`PW_TRACE=1`).

## Phase 1 — foundation

| Area | Status | Notes |
|---|---|---|
| Repository, monorepo, `.gitignore` before first commit, `.dev.vars.example` | ✅ | secrets never committed |
| Docs + `CLAUDE.md` (Section 0 verbatim) | ✅ | matrix / tables / API docs generated from code |
| Database schema — 133 tables, 65 enums, 19 triggers, 9 migrations + DOWN files | ✅ | on **dev** (`ep-wild-shadow-bhvi3vox`): dry-run clean, applied, no drift |
| Reference data on dev | ✅ | 165 keys, 10 roles, 15 settings, bootstrap Owner (must change password), 5 DEV-ONLY E2E accounts |
| Auth, sessions, lockout, rate limit, forced password change, revocation, login history | ✅ | |
| 10 roles + permission catalog enforced in the backend, Section 0.3 rules | ✅ | |
| Admin UI, Arabic RTL / English LTR, design system, collapsible sidebar, PWA shell | ✅ | |
| Production safety guard + one-off cleanup script | ✅ | |
| CI workflow | ✅ written · ⏳ first GitHub run | not pushed (owner instruction) |

## Test results (2026-11-28, dev branch)

| Suite | Result |
|---|---|
| Vitest | **113 / 113 passed, 3 consecutive runs** (42–46 s each). The single earlier intermittent failure did not reappear; its test name was never captured, so its cause (suspected timeout of a test that builds its own database) is unconfirmed. |
| Playwright E2E | **13 / 13 passed** on rerun. First run on dev: 12/13 — the mobile test timed out waiting 5 s after login. Measured login 0.85–1.6 s + `/me` ~0.6 s (Neon round trips from this machine); post-login wait raised to 20 s. |
| Typecheck / lint / catalog guard / smoke | pass |

## Externally blocked / owner actions

- ⛔ Restore test of a Neon backup — `docs/backup-and-recovery.md`
- ⛔ 2FA on GitHub / Neon / Cloudflare, login alerts
- ⛔ Email provider for self-service password reset
- ✅ Official logo pack wired in (2026-11-28, `apps/web/public/brand`): favicons, PWA icons, sidebar/website headers, login, quotation document + footer. No invoice print/PDF view exists yet, so the invoice logo waits for that feature.
- ⏳ Push to GitHub / first CI run (awaiting instruction)

## Next steps

1. Owner decides open decisions A–G (Phase 1 report).
2. On approval: Phase 2 (CRM, inquiries, customers, carts, calendar, booking engine).
