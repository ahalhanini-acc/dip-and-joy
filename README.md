# DIP & JOY

Business management platform for **DIP & JOY** — mobile event-catering & hospitality carts (Jordan).
Arabic-first (RTL) bilingual PWA on **Cloudflare Workers + Neon Postgres**.

> Built phase by phase. **Current: Phase 1** (foundation). See [`PROJECT_STATUS.md`](PROJECT_STATUS.md) and [`CLAUDE.md`](CLAUDE.md).

## Stack

React 19 · TypeScript · Vite · Tailwind v4 · shadcn/ui-style components (Radix) · Hono on Cloudflare Workers · Neon PostgreSQL · Drizzle ORM · Zod · Vitest · Playwright · PWA (Workbox).

## Quick start (development)

```bash
npm install
cp .dev.vars.example .dev.vars        # then put your Neon DEV branch pooled URL in DATABASE_URL (never commit it)

npm run db:status                     # see migrations (guarded: DB_TARGET must be "dev")
npm run db:dry-run                    # apply + verify + roll back inside one transaction
npm run db:migrate -- --confirm       # apply to the DEV branch
npm run db:seed                       # permission catalog, 10 roles, default settings (no fake data)
npm run db:bootstrap-owner            # first Owner from BOOTSTRAP_OWNER_* in .dev.vars

npm run dev:api                       # Worker (http://localhost:8787)
npm run dev                           # Vite (http://localhost:5173, proxies /api)
```

## Tests

```bash
npm test               # Vitest: unit + integration on in-memory Postgres (PGlite) — no credentials needed
npm run test:e2e       # Playwright: real Worker + Neon dev (needs .dev.vars and Google Chrome)
npm run typecheck && npm run lint && npm run check:catalog
npm run smoke          # read-only release smoke check
```

## Documentation

| Doc | |
|---|---|
| [01 SRS](docs/01-software-requirements-specification.md) | requirements by module & phase |
| [02 Architecture](docs/02-architecture.md) | runtime, request lifecycle, ERD, decisions |
| [03 Schema plan](docs/03-database-erd-and-schema-plan.md) · [03b Tables](docs/03b-database-tables.md) | conventions, DB protections · generated column reference |
| [04 Role & permission matrix](docs/04-role-permission-matrix.md) | generated from the catalog |
| [05 Workflow](docs/05-workflow-state-transition-matrix.md) · [06 Posting matrix](docs/06-accounting-posting-matrix.md) | specs for Phases 2–6 |
| [07 Screens & routes](docs/07-screens-and-routes.md) · [API routes](docs/api-routes.md) | |
| [08 Roadmap](docs/08-implementation-roadmap.md) · [09 Testing](docs/09-testing-strategy.md) · [10 Deployment](docs/10-deployment-strategy.md) · [Backup](docs/backup-and-recovery.md) | |
