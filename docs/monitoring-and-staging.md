# Error monitoring & the staging environment

## Error monitoring (no paid service)

- `apps/worker/src/lib/error-reporter.ts` writes every unexpected error as one JSON log line with `event: "dj.error"`,
  a 12-character reference (`ref`), the source (`http`, `cron`, `queue`, `guard`), the route with ids removed, and a
  scrubbed message (connection strings, Neon ids, tokens, cookies, e-mails and phone numbers are removed first).
- Wired into: every API 500 (the response carries only `{ code: "INTERNAL_ERROR", ref }`), failed cron runs, failed
  queue batches, and a refused database target (misconfigured deployment).
- **Where to look:** Cloudflare dashboard → Workers & Pages → the Worker → *Observability* → filter `event = dj.error`
  (logs are enabled for every environment in `wrangler.jsonc`). A user quoting a `ref` finds the exact line.
- **Alerts (optional, free):** set the secret `ALERT_WEBHOOK_URL` to any HTTPS incoming-webhook (Slack, Discord, Google
  Chat, Teams). The same error alerts at most once per 5 minutes per Worker instance; repeats are counted. A failing
  webhook never affects users. Non-HTTPS URLs are ignored.
- Tests: `apps/worker/test/error-reporter.test.ts`.

## Staging (configured, NOT deployed)

`wrangler.jsonc` → `env.staging`: Worker `dip-and-joy-staging`, `APP_ENV=staging`, compile-time build env `staging`,
its own private bucket `dip-and-joy-sensitive-staging`, its own queues `dj-whatsapp-staging` / `dj-whatsapp-dlq-staging`,
cron and observability on. A staging build is a non-production build, so the database guard applies: it must have a
pinned `DEV_DB_FINGERPRINT` and can never reach a production endpoint. Separation is tested in
`packages/db/test/protection.test.ts`.

### Owner steps to bring staging up (once, when wanted)

```bash
npx wrangler login
npx wrangler queues create dj-whatsapp-staging
npx wrangler queues create dj-whatsapp-dlq-staging
npx wrangler r2 bucket create dip-and-joy-sensitive-staging
npx wrangler secret put DATABASE_URL --env staging        # a Neon branch made for staging (never production)
npx wrangler secret put DEV_DB_FINGERPRINT --env staging  # fingerprint of that branch
npx wrangler secret put FILE_SIGNING_KEY --env staging
npx wrangler secret put MFA_ENCRYPTION_KEY --env staging
npx wrangler secret put ALERT_WEBHOOK_URL --env staging   # optional
npm run build && npx wrangler deploy --env staging
```
