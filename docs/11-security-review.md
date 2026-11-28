# 11 — Security review (Phase 9)

Date: 2026-11-28 · Scope: code in this repository (Worker API, PWA, database guards). Status legend: ✅ in place · ⚠️ owner/deploy step · 🔜 follow-up.

## Authentication & sessions
- ✅ PBKDF2-SHA256 (100k, Workers maximum) with rehash path; dummy hash for unknown e-mails (no account enumeration by timing).
- ✅ DB-backed sessions: 256-bit random token, only SHA-256 stored, `HttpOnly; SameSite=Strict`, `__Host-` + `Secure` over HTTPS; idle 12 h / absolute 7 d (decision C1); revocation; login history.
- ✅ Lockout per account (configurable) **including wrong MFA codes**; per-IP failure limit.
- ✅ **Two-step verification (TOTP, RFC 6238) required for Owner and Manager tiers** (decision D1, setting `security.mfa_required_for_managers`): password step returns a 5-minute HMAC challenge, no session until the code is verified; secrets AES-GCM encrypted with `MFA_ENCRYPTION_KEY`; enrolment forced before any other route; reset only via `users.mfa.reset` under the Section 0.3 policy (Owner-only for privileged accounts), target signed out.
- 🔜 TOTP replay within the same 30 s window is not blocked (no "last used step" column); acceptable for now, add with a migration later.
- 🔜 Recovery codes not implemented — a lost authenticator is recovered by the Owner reset; the last Owner's reset is an owner-run script (documented in `docs/backup-and-recovery.md`).

## Authorization
- ✅ Every route registered through `route()` with `public` / `authenticated` / `permission(key)`; test sweeps prove each key opens exactly its routes and the public allow-list is explicit (10 routes).
- ✅ Catalog v7, 172 keys, never shrinks (lock + test). Section 0.3 policy enforced server-side.
- ✅ Report exports need the report key **and** `reports.export`; every export audited.

## Input, output & web
- ✅ CSRF: SameSite=Strict + mandatory `X-DJ-Request` header + Origin check + JSON-only bodies.
- ✅ Zod validation on every body/query; errors are codes (no stack traces).
- ✅ API responses: `Content-Security-Policy: default-src 'none'`, `nosniff`, `DENY`, `no-store` on sensitive downloads.
- ✅ Static app (`_headers`): CSP `default-src 'self'` (no third-party scripts), `frame-ancestors 'none'`, HSTS, COOP, Permissions-Policy.
- ✅ CSV exports neutralise spreadsheet formulas (`= + - @`) and are UTF-8 with BOM.
- ✅ Public endpoints rate-limited; public quote form has honeypot + minimum fill time; public pages expose no prices, costs, margins, internal ids beyond what's needed, or full customer names.
- ✅ Phones masked without `customers.view_contact`; salaries hidden without `employees.view_compensation`; costs/margins hidden without pricing keys.

## Data integrity (Section 0.4)
- ✅ Append-only triggers on audit, login, status history, stock ledger, material docs, allocations; posted journal entries immutable; balanced-entry + open-period checks at commit; payments only `posted → reversed`; WhatsApp "submitted" requires a provider message id (DB check).
- ✅ Idempotency keys on receipts, returns, issues, payments, refunds, payroll pay, advances, messages.

## Secrets & files
- ✅ Secrets only in `.dev.vars` (gitignored) / Cloudflare secrets: `DATABASE_URL`, `FILE_SIGNING_KEY`, `MFA_ENCRYPTION_KEY`, optional `WHATSAPP_*`. `.dev.vars.example` has placeholders only. Commit hook check for credential-like strings run before every commit.
- ✅ Sensitive documents in a separate private R2 bucket, 5-minute user-bound signed links, permission re-checked and audited at download (Section 0.10).
- ⚠️ Production: create R2 bucket `dip-and-joy-sensitive-production`, set the secrets above, enable 2FA on GitHub / Neon / Cloudflare (owner, Section 0.6).

## Dependencies (`npm audit`, 2026-11-28)
- ✅ Production dependencies: **0 vulnerabilities** (`npm audit --omit=dev`).
- ⚠️ 8 moderate advisories in **dev/build-only** tools: `drizzle-kit` → old `esbuild` (dev-server CORS issue; we never run its dev server) and `vite-plugin-pwa` → `workbox-build` → `glob`/`minimatch` (ReDoS on build-time patterns we control). Fix requires forced major changes; revisit when upstream releases fixes.

## Performance / bundle
- ✅ Route-level code splitting (55 lazy screens): main bundle 1,307 kB → 901 kB (354 → 277 kB gzip).
- 🔜 Locale files (~160 kB raw) load eagerly so language switching stays instant; lazy-load the inactive locale later.
