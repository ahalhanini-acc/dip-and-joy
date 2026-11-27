# CLAUDE.md — DIP & JOY permanent project rules

This file is the permanent record of project rules and architecture decisions. Read it fully before any work.
The full product specification lives in the owner's master prompt (V2.0); Section 0 below is copied verbatim and overrides everything else.

## Section 0 — Governing principles (verbatim from the master prompt)

0. GOVERNING PRINCIPLES AND EXECUTION DISCIPLINE (READ FIRST — THESE RULES OVERRIDE EVERYTHING BELOW)

These principles are hard-won from a sister production system and are mandatory. They govern HOW you build every section of this specification. When any instruction later in this document appears to conflict with this section, this section wins.

0.1 Incremental, phase-by-phase execution — never build everything at once.
- Build in the controlled phases defined in Section 37, strictly in order.
- Complete ONE phase fully — implemented, tested, documented, committed, and pushed — then STOP and produce a concise report, and WAIT for the owner's explicit approval before starting the next phase.
- Within a phase, do not stop after only producing documentation: finish the working, tested code for that phase. "Do not stop after docs" means inside a phase, not across phases.
- Never jump ahead to a later phase's modules. A half-built system spanning many modules is a failure; a small, fully working, tested slice is the goal.
- One unit of work finishes and is merged before the next begins.

0.2 Every feature, action, and report has its own permission key ("كل اشي بصلاحيات").
- Maintain a single central PERMISSION CATALOG: an explicit, versioned list of permission keys (for example users.view, users.manage, orders.create, orders.approve, pricing.override, reports.financial.view, inventory.adjust, settings.edit, audit.view).
- EVERY new feature, action, screen, and report you add in any phase must introduce its own toggleable permission key in this catalog and enforce it on the backend.
- Role templates map to explicit sets of these keys. Keys are assignable/removable per role and per user through the admin interface — never hardcoded into components or buried in code.
- Enforce permissions on the BACKEND (server-side middleware/helper), never by only hiding frontend buttons.
- Keep a count of catalog keys and verify it does not silently shrink between releases.

0.3 Owner-only control of privileged accounts.
- Owner / Super Admin is the SOLE wildcard (implicit all-permissions) role.
- Only the Owner / Super Admin may create, disable, or modify Owner-level or Manager-level accounts and their permissions.
- A Manager must NOT be able to control, disable, or change another Manager's account or an Owner account. Peer-admin control is forbidden and must be blocked server-side.

0.4 Nothing is ever silently lost ("ما يضيع إشي").
- Use soft deletion for master data; never hard-delete records a user might need.
- Never delete or silently modify posted financial or inventory transactions; corrections use controlled reversal/adjustment entries only.
- Destructive or sensitive actions (deletions, write-offs, large discounts, permission changes) require explicit authorization and leave an audit trail. Where appropriate, require an approval step rather than an immediate irreversible action.
- Every migration and data change is reversible or recorded. Never overwrite balances without a recorded transaction.

0.5 Migrate-first database discipline.
- Development uses a dedicated Neon branch named `dev`. Production is a separate Neon branch. Keep development and production databases strictly separate.
- NEVER run migrations or any write against the production branch without the owner's explicit, per-change approval.
- Review every migration before running it. Prefer a dry-run against `dev` (apply, verify, roll back) before applying for real.
- Never auto-run destructive migrations in CI/CD. Migrations against production are a deliberate, reviewed, owner-approved step.

0.6 Secrets discipline.
- The database connection string and all API tokens/keys are secrets. Locally they live ONLY in `.dev.vars` (gitignored). In production they live ONLY as encrypted Cloudflare secrets.
- Never place a secret in committed code, config, documentation, logs, or the frontend bundle. Commit a `.dev.vars.example` with placeholders only.
- Maintain a thorough `.gitignore` (node_modules, `.dev.vars`, build output, `.wrangler`, local caches, etc.).
- Account-level 2FA on GitHub, Neon, and Cloudflare is the owner's personal responsibility (it binds to the owner's phone); document it as a required owner step but do not attempt to configure it from code.

0.7 Read-only smoke check on every release.
- Before considering any release done, run a read-only verification: the build succeeds and its artifact hash is recorded; protected API routes return 401/404 when unauthenticated; the permission-catalog key count matches expectations; critical shared/financial functions are unchanged unless intentionally modified; and there is no unintended schema drift between code and the database.

0.8 Decisions are presented as explicit options, and small decisions use configurable defaults.
- When a decision materially affects correctness, security, accounting, or architecture and is genuinely ambiguous, STOP and present the owner with clearly labeled options to choose from (not an open-ended question).
- For minor unresolved business preferences, choose a sensible configurable default, implement it as an editable setting, and document the assumption. Do not block on small choices.

0.9 Living status and clear state labeling.
- Maintain PROJECT_STATUS.md as a living document updated after every phase: what is implemented, tested, pending, and externally blocked — clearly distinguished.
- Work in small commits with clear messages. Keep CLAUDE.md as the permanent record of project rules and architecture decisions (including this Section 0).

0.10 Sensitive document isolation.
- Store sensitive documents (employee documents, IDs, contracts, confidential attachments) in a separate, private object-storage location with scoped access keys and short-lived signed links — never a public URL. Access is permission-gated and audited.

## Brand (exact tokens — never change without owner approval)

| Token | Hex | Use |
|---|---|---|
| Cream | `#FBF6EF` | main background |
| Rose | `#F2D4CF` | soft surfaces |
| Berry | `#8E2C48` | primary, logo, headings |
| Ink | `#2B2A33` | text |
| Pistachio | `#A9BB8E` | small accents |
| Dark Berry | `#6E1F36` | support (hover/pressed) |
| Light Wood | `#C9A27A` | support |
| Dark Wood | `#9C7450` | support |

- Fonts: **El Messiri** (variable, self-hosted via `@fontsource-variable/el-messiri`) for all Arabic text and headings (and UI text generally).
  **Fraunces Italic VARIABLE with the `opsz` axis** (`@fontsource-variable/fraunces/opsz-italic.css`) ONLY for the English brand name and short English words — via the `font-brand` utility. Never a static Fraunces file.
- Tokens live in `apps/web/src/styles.css` (`@theme`). Components use semantic tokens (`bg-primary`, `text-heading`…), never raw hex.
- Currency **JOD, 3 decimals**. Timezone **Asia/Amman**. Arabic is the default language (RTL); English secondary (LTR).

## Architecture decisions (Phase 1)

1. **Monorepo (npm workspaces)**: `packages/shared` (catalog, policy, money, dates, schemas, crypto), `packages/db` (Drizzle schema, migrations, scripts), `apps/worker` (Hono API on Cloudflare Workers), `apps/web` (React + Vite PWA). Workspace packages are consumed as TypeScript source.
2. **One Worker** serves `/api/*` (worker-first) and the built PWA as static assets (`wrangler.jsonc` at repo root, so `.dev.vars` sits at the root).
3. **Database**: Neon Postgres via `@neondatabase/serverless` Pool (WebSocket) + `drizzle-orm/neon-serverless`, one pool per request closed with `waitUntil`. Use the **pooled** connection string.
4. **Migrations** are generated per domain (reviewable), plus hand-written `0008_integrity_guards.sql`. Every migration has a DOWN file in `packages/db/migrations/down/`. Scripts refuse to run unless `.dev.vars` has `DB_TARGET="dev"`; optional `DEV_DB_FINGERPRINT` pins the exact endpoint. `npm run db:dry-run` = BEGIN → up → verify → down → verify → ROLLBACK.
   **Production guard (incident 2026-11-27):** `packages/db/src/guards.ts` denylists production endpoints for every db script and every non-production Worker; `DEV_DB_FINGERPRINT` is mandatory and must match. Never remove an endpoint from the denylist. Before ANY database action, confirm the endpoint with the owner — a URL alone does not prove which branch it is. Production changes only via an owner-approved, owner-run one-off script.
5. **Integrity in the database**, not only in code: exclusion constraint against overlapping resource reservations; append-only triggers on audit/login/status-history/stock-ledger/material docs/allocations; posted journal entries immutable; posting requires a balanced entry in an open period; one-sided journal lines; numeric types only for money.
6. **Auth**: DB-backed sessions. Random 256-bit token in an `HttpOnly; SameSite=Strict` cookie (`__Host-dj_sid; Secure` over HTTPS); only its SHA-256 is stored. Idle + absolute expiry (configurable), revocation, per-account lockout, per-IP failure rate limit, login history. Passwords: PBKDF2-SHA256 100k (Workers' WebCrypto maximum) with `needsRehash` upgrade path. Forced password change for new/reset accounts.
7. **CSRF**: SameSite=Strict + mandatory `X-DJ-Request: 1` header + Origin check + JSON-only bodies on every state-changing request.
8. **Authorization**: every API route is registered through `route()` (`apps/worker/src/lib/registry.ts`) with `public`, `authenticated` or `permission(<key>)`. Effective permissions are loaded from the DB on every request (role keys ∪ grants − denies). Section 0.3 rules are pure functions in `packages/shared/src/permissions/policy.ts` and enforced server-side: owner-only control of owner/manager-tier accounts and roles, no self-administration, no privilege escalation (non-owners only grant/remove keys they hold), last active Owner protected, Owner role immutable wildcard.
9. **Permission catalog**: `packages/shared/src/permissions/catalog.ts` is the single source. Keys are never removed (deprecate instead); `catalog.lock.json` + `npm run check:catalog` + tests fail if the count shrinks or keys change without a version bump. New keys are auto-granted on sync only to roles whose template includes them; admin removals are never undone.
10. **i18n**: all UI text in `apps/web/src/i18n/locales/{ar,en}.json` (tests enforce key parity and that components contain no Arabic literals). Backend returns error **codes**, translated in the UI.
11. **Money**: integer fils (`bigint`) in code, `numeric(14,3)` in the DB, never floats; half-up rounding helpers.
12. **Tests**: Vitest (unit + integration on PGlite — real Postgres 17 in WASM, no credentials needed) and Playwright E2E against `wrangler dev` + Neon dev using the system Google Chrome (`channel: 'chrome'`; bundled Chromium is unsupported on macOS 13).

## Conventions

- Every new feature/action/screen/report: add a catalog key → bump `PERMISSION_CATALOG_VERSION` → `npm run check:catalog -- --update` → guard the route with `perm('<key>')` → add translations → tests.
- Every sensitive action requires a reason and writes an audit record (never secrets, passwords or tokens).
- Master data: soft delete (`deleted_at`). Posted financial/inventory records: never updated/deleted — reverse or adjust.
- Small, clear commits. Update `PROJECT_STATUS.md` at every phase boundary. Regenerate docs with `npm run docs:generate`.
- Never print or log secrets/connection strings; scripts redact them.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` / `npm run dev:api` | Vite (5173, proxies /api) / Worker via `wrangler dev` (8787) |
| `npm test` | Vitest (unit + PGlite integration) |
| `npm run test:e2e` | Playwright E2E (needs `.dev.vars`; builds the app and starts `wrangler dev`) |
| `npm run typecheck` · `npm run lint` | TypeScript · ESLint |
| `npm run check:catalog` | Permission-catalog shrink/version guard |
| `npm run smoke` | Read-only release smoke check (Section 0.7) |
| `npm run db:status` · `db:dry-run` · `db:migrate -- --confirm` | Dev migrations (guarded) |
| `npm run db:seed` · `db:bootstrap-owner` · `db:seed:e2e` · `db:drift` | Reference data · first Owner · DEV-only E2E accounts · drift check |
| `npm run db:prod-cleanup -- print\|plan\|execute --go` | ONE-OFF production cleanup (incident); reads `PROD_CLEANUP_URL` from env only; owner runs it |
| `npm run docs:generate` | Regenerate matrix / table / API docs from code |
