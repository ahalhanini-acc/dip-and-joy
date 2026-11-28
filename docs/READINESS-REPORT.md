# DIP & JOY — Readiness report (Phase 10)

Date: 2026-11-28 · Branch: `main` · Environment used: Neon **DEV** branch only (`ep-wild-shadow-bhvi3vox`, fingerprint pinned). Production was never connected to; nothing was deployed.

## 1. Phase status

| Phase | Scope | State |
|---|---|---|
| 1 | Foundation: auth, sessions, RBAC catalog, roles, users, audit, settings, PWA shell, DB integrity guards | ✅ approved by owner |
| 2 | CRM, inquiries, customers, carts, calendar, booking engine | ✅ done, CI green |
| 3 | Products, recipes, packages, costing, pricing, quotations, customer approval link | ✅ done, CI green |
| 4 | Purchasing, warehouse, immutable stock ledger, weighted average, reservations | ✅ done, CI green |
| 5 | Event execution, checklists, material issue/return reconciliation | ✅ done, CI green |
| 6 | Double-entry accounting, invoices, payments, receivables/payables, financial reports | ✅ done, CI green |
| 7 | HR, payroll, private documents, staff/transport scheduling, assets, depreciation, tasks | ✅ done, CI green |
| 8 | Public website, quote requests, feedback, complaints, notifications, WhatsApp, scheduler | ✅ done, CI green |
| 9 | Two-step verification, management reports & CSV, offline drafts, security review | ✅ done, CI green |
| 10 | §38 acceptance (lifecycle + scenarios), tablet/mobile RTL, readiness | ✅ done — see §2 |

## 2. Verification (final gate)

| Check | Result |
|---|---|
| TypeScript (all workspaces) | ✅ clean |
| ESLint | ✅ 0 errors |
| Permission catalog guard | ✅ v7, **172 keys**, lock 172, none removed |
| Vitest (unit + integration on Postgres 17 / PGlite) | ✅ **29 files, 256 tests** — incl. the §38 lifecycle (steps 1–27), additional scenarios, every-key × every-route RBAC sweep |
| Playwright (Chrome; desktop + phone + tablet, Neon DEV) | ✅ **30 tests** — incl. browser lifecycle, MFA, RTL layouts on phone & tablet |
| Schema drift (DEV) | ✅ 133 tables match the Drizzle schema |
| Read-only smoke check (§0.7) | ✅ passed |
| `npm audit --omit=dev` | ✅ 0 vulnerabilities (8 moderate dev/build-only — docs/11) |
| GitHub Actions CI | ✅ green on every phase commit (Phase 10: run 46105776465) |

Acceptance coverage per item: **docs/12-acceptance-matrix.md**. Security review: **docs/11-security-review.md**.

## 3. Externally blocked / owner steps before go-live

| Item | Why blocked | Owner action |
|---|---|---|
| Deployment to Cloudflare | Hard rule: no deploy | Review, then `wrangler deploy --env production` (owner-run) |
| Production database | Hard rule: never connect | Run migrations 0000–0008 against the production branch via the owner-approved script; bootstrap the first Owner |
| Secrets | Must not leave this machine | `wrangler secret put` for `DATABASE_URL`, `FILE_SIGNING_KEY`, `MFA_ENCRYPTION_KEY` (keep it safe — losing it forces every manager to re-enrol), optional `WHATSAPP_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID` |
| R2 private bucket | Cloudflare account access | Create `dip-and-joy-sensitive-production` (private, no public access) |
| WhatsApp Cloud API | Needs Meta business verification & credentials | Provide credentials; submit message templates for approval. Until then the app records "not sent" and offers manual wa.me links |
| E-mail notifications | No provider chosen | Choose a provider (P8-11) |
| Accountant review | Professional sign-off | Chart of accounts, posting matrix (docs/06), tax treatment, year-end close (P6-1, P6-14) |
| Payroll statutory rules | Jordan SSC % / income tax need confirmation | Confirm with the accountant; configure as deduction items (P7-8) |
| Backup restore test | Needs Neon project access | Perform and record in docs/backup-and-recovery.md |
| Official logo & brand assets | Not supplied | Replace the temporary wordmark (components/brand/Logo.tsx) |
| Account 2FA on GitHub / Neon / Cloudflare | Personal to the owner (§0.6) | Enable on all three |
| Custom domain for the public site | DNS | Point the domain; public site lives at `/site` (P8-1) |

## 4. Known limitations / follow-ups (not blocking)

- TOTP replay inside the same 30-second window isn't blocked; no recovery codes yet (Owner reset covers lost phones).
- Locale files load eagerly (~160 kB raw); main bundle 277 kB gzip after code splitting.
- Dev-only `npm audit` advisories (drizzle-kit/esbuild, workbox/glob); production dependencies: 0.
- Landed costs are recorded on supplier invoices, not re-allocated into stock value (P4-8).
- No year-end closing entries yet (P6-14).

## 5. Decisions awaiting the owner's review

All autonomous decisions are in **docs/DECISIONS-FOR-REVIEW.md**: Phase 2 (10), 3 (13), 4 (11), 5 (12), 6 (15), 7 (14), 8 (11), 9 (9), 10 (3) — **98 decisions**, each with options, choice, reason and how hard it is to change. Most important to review first:

1. **P6-1 / P6-14** — default chart of accounts and no year-end close yet (accountant).
2. **P6-2 / P6-3** — inventory accounting via GRNI, postings in the same transaction as stock movements.
3. **P6-4** — order invoices can only be issued after the service is completed.
4. **P7-5 / P7-6 / P7-8** — payroll basis, event-labour allocation, statutory deductions.
5. **P5-3 / P5-6** — strict reconciliation; missing quantities posted as waste.
6. **P8-1 / P8-2** — public site at `/site`, no prices shown.
7. **P9-1 / P9-3** — TOTP for Owner + Managers; Owner-only reset, no recovery codes yet.
8. **P4-2 / P4-5** — never negative stock; reservations per product at the main warehouse.
