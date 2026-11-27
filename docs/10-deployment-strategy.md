# 10 — Deployment strategy

> Nothing has been deployed. Deployment is a deliberate, owner-approved step (Section 0.5).

## Environments

| Env | Worker name (`wrangler.jsonc`) | Database | Secrets |
|---|---|---|---|
| development | `dip-and-joy-dev` (local `wrangler dev`) | Neon **dev** branch | `.dev.vars` (gitignored) |
| staging | `dip-and-joy-staging` (`--env staging`) | Neon staging branch (to create) | `wrangler secret put DATABASE_URL --env staging` |
| production | `dip-and-joy-production` (`--env production`) | Neon production branch | `wrangler secret put DATABASE_URL --env production` |

## Release procedure (production)

1. CI green (typecheck, lint, unit+integration, build, catalog guard).
2. `npm run smoke` (+ `SMOKE_URL` against staging) — record artifact hashes.
3. Migrations: review SQL → dry-run against a **fresh branch of production** → owner approval per change → apply. Never auto-applied by CI.
4. `wrangler deploy --env production` by the owner (or a protected GitHub Environment with required reviewers).
5. Post-deploy read-only smoke (`SMOKE_URL=https://…`).

## Owner responsibilities (cannot be done from code)

- [ ] Enable **2FA** on GitHub, Neon and Cloudflare accounts (bound to the owner's phone).
- [ ] Confirm `DATABASE_URL` exists **only** as a Cloudflare secret / local `.dev.vars`.
- [ ] Enable Neon backups / point-in-time restore retention suitable for financial data.
- [ ] Enable login alerts on critical accounts.
- [ ] Create the production Neon branch and Cloudflare Worker routes/domain when ready.

See also [`backup-and-recovery.md`](backup-and-recovery.md).
