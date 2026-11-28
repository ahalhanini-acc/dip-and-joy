# Cloudflare, GitHub & Deployment Audit (Sections 25, 26, 28; addendum M)

**Live Cloudflare: BLOCKED** (not connected; no deploys performed). Everything below is configuration review.

## wrangler.jsonc
- One Worker serves `/api/*` (run_worker_first) and the SPA (`not_found_handling: single-page-application`). compatibility_date 2026-11-01. Observability enabled. Cron `*/15 * * * *` → `runScheduledJobs`.
- Environments: top-level `dip-and-joy-dev` (APP_ENV development), `staging`, `production`, each with its own R2 bucket (`dip-and-joy-sensitive-{dev,staging,production}`). No secrets in config ✔.
- **Risk:** the top-level (default) environment is the dev Worker; `wrangler deploy` without `--env` deploys a Worker named `dip-and-joy-dev` to the real account. Whatever `DATABASE_URL` secret that Worker holds is guarded only by the one-entry denylist (DJ-AUDIT-0001).
- No Queues configured (spec REQ-3-03 missing). R2 used only for sensitive documents; signed 5-minute links (`lib/files.ts`).
- Static headers in `apps/web/public/_headers`; API security headers in `middleware/security.ts` (CSP `default-src 'none'` on API, HSTS over HTTPS, nosniff, frame DENY).
- Not verifiable without the account: custom domains, secrets actually set, R2 bucket privacy, WAF/rate-limit rules, Neon PITR window.

## GitHub Actions (`.github/workflows/ci.yml`)
- Triggers: `push` to `main`, all `pull_request`. Jobs: typecheck, lint, catalog guard, Vitest (PGlite, no secrets), PWA build, `wrangler deploy --dry-run`. `permissions: contents: read`. **No deployment, no migrations, no secrets** → pushing `audit/v1` cannot deploy or touch any database ✔.
- E2E is not run in CI (commented out pending a CI Neon branch). CI therefore never exercises the real Worker + Postgres + browser path.
- No deployment workflow exists; production deploy/migration is a manual owner step (matches Section 0.5). Branch protection / required reviews / environment protection **cannot be verified** without repository admin access.

## Backup & recovery (Section 28)
`docs/backup-and-recovery.md` documents Neon PITR/branch restore and Worker rollback. **No restore was tested** (would need Neon console/API access to create a restore branch). Status: documented, NOT TESTED.
