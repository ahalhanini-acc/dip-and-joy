# Principle Checks (Section 0.3 / addenda I, J, K)

Audited commit `372b7d2` · tests run on the real Hono app over PGlite · AUDIT_RUN_ID `AUDIT-20261128-090634-24072`

## A. Permission-key completeness — **PARTIAL PASS (3 gaps + 1 escalation path)**

- Central catalog: `packages/shared/src/permissions/catalog.ts`, **version 7, 172 keys**; `npm run check:catalog` exit 0 (`evidence/baseline-exitcodes.txt`).
- Route registry: **318 API routes** = 291 permission-gated · 16 authenticated-only · 11 public (`evidence/route-access-inventory.txt`).
- **Backend enforcement verified by direct calls** (A-authorization.test.ts):
  - A1: all 307 non-public routes → 401 without a session. **PASS**
  - A2: for each of the 10 predefined roles, every permission route whose key the role lacks was called directly → **0 leaks** (all 403). **PASS**
- 16 authenticated-only routes reviewed: all are self-service (`/api/auth/*` own sessions/history/profile/MFA, own notifications, own assignments, `/api/lookups`, signed file download). IDOR checked: revoking another user's session via `/api/auth/sessions/:id/revoke` → 404 (A5). Notifications update is scoped by `user_id` (`engagement.ts:134`). Profile PATCH schema allows only `fullName`, `locale` (zod strips others).
- 11 public routes: health, login, MFA verify, public quotation view/accept/reject (256-bit tokens), public site/pages, quote request, feedback view/submit. Rate-limited per IP (existing tests).
- **Gaps (defects):**
  - DJ-AUDIT-0009: `customers.merge`, `orders.view_financials`, `reports.budget.view` are in the catalog but **enforced nowhere** (features missing; `GET /api/orders/:id` returns `financialStatus` to any `orders.view` holder such as warehouse keeper/event supervisor).
  - 12 more keys are enforced inside handlers rather than as route guards (field-level: `customers.view_contact`, `products.view_cost`, `pricing.view_margins`, `inventory.view_valuation`, `employees.view_compensation`, …) — acceptable design, confirmed by source.
  - DJ-AUDIT-0020 (P3): signed file download re-checks permission only for employee documents.

## B. Owner-only control of privileged accounts — **PASS for direct account actions; FAIL for role-assignment escalation**

Direct API attacks as a General Manager against a peer GM, an Operations Manager and the Owner (A3), **all refused with 403 and no change persisted**: edit, demote, deactivate, reset password, reset MFA, set permission overrides, revoke all sessions, revoke an individual Owner session; create Owner/Manager-tier accounts; promote staff to Owner/Manager roles; edit Owner/Manager role templates; any self-administration; granting the GM-excluded key `accounting.periods.manage` to a staff user or role. Owner wildcard role is immutable even for the Owner. Positive control: the Owner can perform these actions and each writes an audit record. Permission removals and deactivation take effect on the very next request (A5).

**Defect DJ-AUDIT-0003 (P1):** `canAssignRole` checks only the role **tier**, not its **keys**. A non-owner holding `users.edit` can move a staff user into any staff role, granting keys the actor does not hold (demonstrated: HR officer with `users.edit` → driver becomes Accountant, **47 keys** HR lacks, incl. `accounting.journal.post/reverse`). With defaults only the GM holds `users.edit`, so it is latent — but it lets a GM grant any GM-excluded key that the Owner places in a staff role, which defeats decision B2.

Also: GM holds `users.mfa.reset` by default (DJ-AUDIT-0025, P3, owner decision).

## C. Nothing silently lost — **MOSTLY PASS; 3 defects**

- Soft delete: master tables use `deleted_at`; user deactivation is a flag + audit (source; A3/A5 tests).
- Audit trail: user/role/permission/period/journal actions verified to write `audit_logs` (A3 positive control; admin tests). `audit_logs`, `login_events` are append-only at DB level (product integrity tests + IMM check).
- Posted records immutable **at DB level** (IMM, direct SQL): UPDATE/DELETE of posted journal lines & entries, stock movements, payments, audit rows → **all rejected**. Corrections are reversal entries (reversal once only — JRN).
- **Defects:** DJ-AUDIT-0008 (issued invoice totals are editable by SQL); DJ-AUDIT-0004/0005 (a reused idempotency key silently drops a different payment or goods receipt and reports success); DJ-AUDIT-0006 (custody value silently drifts).

## D. Secrets discipline — **PASS**

- `.dev.vars` is gitignored and untracked; `.dev.vars.example` holds placeholders only.
- Pattern scan of every tracked file and of the **full git history** (`git log --all -p`): 0 Neon passwords (`npg_…`), 0 private keys; the only `postgres://` match is the placeholder in `.dev.vars.example`; `EAA…` matches are base64 PNG test fixtures.
- Built client bundle `apps/web/dist`: no connection strings or secret names. Service worker: `runtimeCaching: []`, `/api` on the navigate-fallback denylist (frontend review) → API responses are not cached.
- `playwright-report/`, `test-results/` are gitignored and untracked. Lint rule blocks hard-coded connection strings (it flagged an audit test placeholder, proving it works).
- Production endpoint **ids** (not credentials) appear in history by design (denylist).

## E. Migrate-first / isolation guard — **PASS for scripts, FAIL for the Worker**

See ENVIRONMENT_SAFETY_REPORT.md: 42 isolation tests. Scripts are fail-closed with a pinned fingerprint. The Worker relies on a one-entry denylist and on `APP_ENV` (DJ-AUDIT-0001, DJ-AUDIT-0002, P1). Migrations: 9 UP + 9 DOWN files; product test applies all DOWN files to an empty schema (passes in isolation; flaky under load — DJ-AUDIT-0010). CI never runs migrations.
