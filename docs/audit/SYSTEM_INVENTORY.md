# System Inventory (Section 5)

Audited commit `372b7d2` on `main` (clean); audit branch `audit/v1`.

## Repository
npm-workspaces monorepo (CLAUDE.md §1):

| Part | Tech | Size |
|---|---|---|
| `apps/worker` | Hono 4.13 on Cloudflare Workers (wrangler 4.169), one Worker serving `/api/*` + SPA assets | 45 files / 7,858 lines |
| `apps/web` | React 19.3, react-router 8.5, TanStack Query 5, Tailwind 4, Vite 8, vite-plugin-pwa 2 | 92 files / 10,605 lines; 60 routes |
| `packages/shared` | permission catalog (172 keys, v7), policy, money (bigint fils), dates (Asia/Amman), zod schemas, crypto, TOTP | 23 files / 2,524 lines |
| `packages/db` | Drizzle 0.45 schema, 9 UP + 9 DOWN migrations, guarded scripts, PGlite test DB | 16 src files / 3,640 lines; migrations 3,119 lines |
| Tests | Vitest (29 files, 256 tests), Playwright (17 files, 28 tests) | |

## Runtime architecture
- Auth: DB sessions, SHA-256 of a random token, `HttpOnly; SameSite=Strict` cookie (`__Host-` on HTTPS), idle + absolute expiry, lockout, per-IP rate limit, TOTP 2FA for owner/manager tiers.
- Authorization: `route()` registry with `public | authenticated | permission(key)`; permissions loaded from DB per request; Section 0.3 rules in `packages/shared/src/permissions/policy.ts`.
- DB: Neon pooled WebSocket `Pool` per request (`client.ts`), PGlite in tests.
- Background jobs: Cloudflare cron `*/15 * * * *` → `runScheduledJobs` (hold expiry, recurring tasks, reminders) — `lib/jobs.ts:15`. No Queues.
- External integrations: WhatsApp Cloud API (optional; unconfigured here), R2 private bucket for sensitive files. No email/SMS, no JoFotara, no payment gateway.
- Environment variables: `DATABASE_URL`, `APP_ENV`, `ALLOWED_ORIGINS`, `FILE_SIGNING_KEY`, `MFA_ENCRYPTION_KEY`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` (Worker); scripts add `DB_TARGET`, `DEV_DB_FINGERPRINT`, `BOOTSTRAP_OWNER_*`, `E2E_*`; `PROD_CLEANUP_URL` for the one-off owner script.

## API surface
318 routes, 193 mutating (see API_AUDIT.md, `evidence/route-access-inventory.txt`). Largest modules: orders 26, events 14, users 13, reports 13, auth 12, customers 10.

## Database
133 tables, 315 FKs, 184 indexes, 76 CHECKs, 1 exclusion constraint, 18 integrity triggers named in `0008_integrity_guards.sql` (DEV reports 19 non-internal triggers; the 19th was not identified by the audit), 65 enums; 0 float columns.

## Built vs not built (scope control, Section 0.1)
From `REQUIREMENTS_TRACEABILITY_MATRIX.csv` (256 requirement rows, source inspection): 191 implemented-unverified, 36 partial, **20 missing**, 9 blocked by external dependency, 0 placeholder pages. Missing modules/features (each with grep evidence in the RTM): Cloudflare Queues, global search, business dashboard widgets (REQ-8-02..06), customer/event/task attachments & photos, cart/product images, supplier statements, customer statements, payment receipts, most §28 notification types, cart-detail/gallery/event-type public pages, PDF report export, brand/numbering/template settings, camera capture. Eight tables have no route (shifts, timesheets, performance, employee roles, supplier credit notes, budget, gallery, password-reset tokens).
