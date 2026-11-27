# 02 — System architecture

## Runtime

```mermaid
flowchart LR
  subgraph Browser["Browser / installed PWA"]
    UI["React 19 + Vite PWA<br/>(Arabic RTL default)"]
    SW["Service worker<br/>(app shell only, never /api)"]
  end
  subgraph CF["Cloudflare"]
    ASSETS["Workers Static Assets<br/>apps/web/dist + _headers (CSP)"]
    W["Worker: Hono API<br/>apps/worker  (/api/*, worker-first)"]
    R2[("R2 — public / private / sensitive buckets<br/>(Phase 3+)")]
    Q["Queues + Cron<br/>(Phase 8)"]
  end
  subgraph Neon["Neon Postgres"]
    DEV[("dev branch")]
    PROD[("production branch")]
  end
  UI -- "same-origin fetch<br/>X-DJ-Request + session cookie" --> W
  UI --> ASSETS
  W -- "Pool (WebSocket, pooled URL)<br/>one per request" --> DEV
  W -. "production only via reviewed deploy" .-> PROD
  W --> R2
  W --> Q
```

## Monorepo

| Path | Responsibility |
|---|---|
| `packages/shared` | Permission catalog & role templates, authorization policy (pure), money (bigint fils), dates (Asia/Amman), Zod schemas, error codes, settings registry, WebCrypto hashing/tokens. Used by worker **and** web. |
| `packages/db` | Drizzle schema (8 domains, 133 tables), migrations + DOWN files, guarded scripts (status, dry-run, migrate, seed, bootstrap owner, E2E seed, drift), PGlite test harness. |
| `apps/worker` | Hono app: middleware (security headers, request meta, CSRF, DB per request), auth/session resolution, route registry with permission enforcement, routes. |
| `apps/web` | React app: design system (Tailwind v4 tokens + shadcn-style components on Radix), i18n, auth context, pages, PWA. |
| `e2e` | Playwright specs (real Worker + Neon dev). |
| `scripts` | Catalog guard, docs generator, smoke check, icon renderer. |

## Request lifecycle (API)

1. `securityHeaders` → `requestMeta` (CF-Connecting-IP, UA) → `csrfGuard` (non-GET: `X-DJ-Request: 1`, Origin match, JSON only).
2. DB handle created for the request; closed via `ctx.waitUntil` after the response.
3. Route chain from the registry: `requireAuth` (cookie → SHA-256 → session row join user+role; checks revoked/expired/idle/active; slides idle expiry ≤ 1/min; loads **effective permissions from the DB**) → `requirePermission(key)` → handler.
4. Handlers enforce Section 0.3 policy (`canManageAccount`, `canAssignRole`, `canChangePermissionKeys`, `canEditRole`, last-owner protection), validate with Zod, write in a transaction with an audit record.
5. Errors → `{ error: { code } }`; Postgres constraint/trigger violations → `409 CONFLICT`; unexpected errors logged **redacted**, returned as `INTERNAL_ERROR`.

## Data model overview (ERD — core of Phase 1)

```mermaid
erDiagram
  roles ||--o{ users : "role_id"
  roles ||--o{ role_permissions : ""
  permissions ||--o{ role_permissions : "permission_key"
  users ||--o{ user_permission_overrides : ""
  permissions ||--o{ user_permission_overrides : ""
  users ||--o{ sessions : ""
  users ||--o{ login_events : ""
  users ||--o{ audit_logs : "actor"
  users ||--o{ password_reset_tokens : ""
  permissions ||--o{ approval_requests : "required_permission"
  users ||--o{ approval_requests : "requested_by / decided_by"
  users ||--o{ business_settings : "updated_by"
  users ||--o{ attachments : "uploaded_by"
```

Domain map (full column-level reference: `03b-database-tables.md`, generated):

```mermaid
flowchart TB
  A["A · core/auth/audit (16)"] --> B["B · CRM, carts, orders/events, reservations (14)"]
  B --> C["C · products, recipes, packages, quotations (17)"]
  C --> D["D · suppliers, purchasing, inventory ledger (21)"]
  D --> E["E · checklists, event materials (10)"]
  B --> F["F · HR, payroll, transport, assets, tasks (30)"]
  D --> G["G · accounting, invoices, payments, AR/AP (16)"]
  F --> G
  B --> H["H · feedback, notifications, website (9)"]
```

Foreign keys only point to the same or earlier domains, so each domain is its own migration. Accounting links to operational records through `journal_entries.source_type/source_id` + a unique `idempotency_key` (prevents duplicate postings).

## Key design decisions

| # | Decision | Why |
|---|---|---|
| D1 | Single Worker serves API + assets | One deploy unit, same origin (no CORS), strict cookies |
| D2 | DB sessions (not JWT) | Immediate revocation, login history, idle expiry, Section 7 |
| D3 | PBKDF2-SHA256 100k | Native in Workers WebCrypto (Argon2/scrypt are not); `needsRehash` gives an upgrade path |
| D4 | Permissions loaded per request | Revocations effective immediately; no stale tokens |
| D5 | Full catalog incl. future phases | Role templates reviewable now; keys inactive until their module ships |
| D6 | Integrity in Postgres (constraints/triggers) | "Do not rely solely on frontend validation"; protects against bugs and direct SQL |
| D7 | PGlite for integration tests | Real Postgres semantics (triggers, exclusion constraints) with zero credentials; CI-friendly |
| D8 | Per-domain migrations + DOWN files + transactional dry-run | Reviewable, reversible (Section 0.4/0.5) |
