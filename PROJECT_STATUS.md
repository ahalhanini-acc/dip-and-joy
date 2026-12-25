# PROJECT_STATUS — DIP & JOY

_Last updated: 2026-12-01 · **Protection + daily operations (below); audit repairs and the Phase 1–10 history follow**_

Legend: ✅ implemented & tested · ⏳ pending · ⛔ externally blocked · 📋 later phase

## Protection & daily operations (2026-12-01)

| Group | Branch / PR | What | Status |
|---|---|---|---|
| Batch G | `fix/batch-g` · PR #10 | WhatsApp consent/retries, A4 print, Amman-day and running-balance tests | CI green; waits for merge |
| A — Protection | `feat/protection` · PR #11 | CI E2E job (skips cleanly without the Neon key), `dj.error` error monitoring + optional alert webhook, restore drill (`db:restore-drill`, self-check ✓ on DEV), staging env tested (not deployed) | ✅ tests; PR open |
| B — Daily ops | `feat/daily-ops` · PR #12 | Calendar cart availability per day; supplies from guest count (migration **0010_supply_rules**, applied to **DEV** only) + checklist; WhatsApp "send again" for dead-lettered messages; automatic day-before reminder + feedback request (OFF by default, consent only). Catalog v11: 184 keys (+6) | ✅ tests; PR open |
| Waits for the owner | — | Merge PRs #10 → #11 → #12; Neon API key (CI E2E + full restore drill); migration 0010 on production (owner-run, after approval); WhatsApp provider secrets; switch on automatic messages and set the public app address | ⛔ |
| Skipped (needs the accountant) | — | tax/JoFotara, payroll, credit notes, landed cost | ⛔ |

## Audit repair status (2026-11-28)

| Step | Branch / PR | What | Status |
|---|---|---|---|
| Repair A | `fix/phase-a` · PR #1 | P1 defects 0001–0007, last-Owner and invoice-balance tests | ✅ merged |
| Brand | `brand/logo` · PR #2 | official logo pack wired in; temporary logo removed | ✅ merged |
| Repair A2 | `fix/phase-a2` · PR #3 | 0008 invoice lock (migration 0009, applied to **DEV** only), 0015 MFA fail-closed in production, 0030 public-link rate limit | ✅ merged |
| Repair B–F (part) | `fix/phase-b-f` | FE-18 Amman dates, FE-23 drafts wiped on logout/expire, bundle split (906 → 197 kB entry), 0010 test timing, tests for surviving mutations M07/M17, CI E2E documented | see PR |
| Waits for the accountant | — | 0013 payroll proration, 0014 credit notes on paid invoices, 0026 landed cost/GRNI, 0019 Jordan tax/JoFotara/payroll; confirm PA-4 and PA-5 | ⛔ |
| Waits for the owner | — | Neon API key for CI E2E (`docs/ci-e2e.md`); `DEV_DB_FINGERPRINT` on staging when created; `MFA_ENCRYPTION_KEY` in production before go-live; migration 0009 on production (owner-run) | ⛔ |
| Not started (features) | — | 0009 unenforced keys, 0011/0012 guard parsing, 0016 WhatsApp consent/retry, 0017 dashboard KPIs, 0018 statements/receipts, 0021–0023 frontend silent failures, invoice print view, other FE P3 items | ⏳ |

Audit suite: 79/79 tests; accounting checks 101/101; security checks 28/28. All 4 mutations that survived the audit are now killed.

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
