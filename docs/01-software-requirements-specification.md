# 01 — Software Requirements Specification (SRS)

**Product:** DIP & JOY — business management platform for a mobile event-catering & hospitality-cart business (Jordan).
**Source of truth:** owner's Master Development Prompt V2.0 (Sections 1–40) and Section 0 governing principles (copied in `CLAUDE.md`).
**Status:** Phase 1 implemented; later sections are specified here and detailed when their phase begins.

## 1. Scope

Two connected applications on one backend and database:

1. **Internal business management system** (authenticated PWA) — CRM, orders/events, carts, products & recipes, pricing & quotations, warehouse & inventory, event execution & reconciliation, double-entry accounting, invoicing & receivables, purchasing & payables, HR & payroll, transport, assets, tasks, notifications, reporting.
2. **Public customer website** (Phase 8) — bilingual marketing pages and quotation requests that create real CRM inquiries (never auto-confirmed bookings).

Design for one chocolate cart today and dozens of cart types/units tomorrow — everything (cart types, products, packages, recipes, taxes, prices, checklists) is data managed in the admin UI, never code.

## 2. Users and roles

Ten predefined roles (Owner/Super Admin, General Manager, Sales & Customer Service, Operations Manager, Warehouse Keeper, Accountant, HR Officer, Event Supervisor, Event Employee, Driver), each mapped to explicit keys of the central permission catalog. Owner is the sole wildcard. See `04-role-permission-matrix.md`.

## 3. Functional requirements by module (phase)

| # | Module | Key requirements (abridged from spec section) | Phase |
|---|---|---|---|
| FR-1 | Authentication & RBAC (§7) | Secure login, sessions, revocation, login history, audit, password reset, optional MFA; permission keys enforced server-side; Section 0.3 privileged-account rules | **1 ✔** |
| FR-2 | Localization (§5) | Arabic default (RTL), English (LTR), instant switch, JOD 3dp, Asia/Amman, UTC storage, centralized translations | **1 ✔** |
| FR-3 | Design system & PWA shell (§6, §35) | Responsive, collapsible sidebar, breadcrumbs, loading/empty/error states, confirmation dialogs, accessible components, installable PWA, connection indicator | **1 ✔** (search, notification centre, kanban, calendar arrive with their modules) |
| FR-4 | Settings (§34) | Centralized, validated, audited settings | **1 ✔** (company/localization/security); rest per module |
| FR-5 | Dashboard (§8) | Role-specific widgets from real records only | 1 (system widgets) → each phase adds its widgets |
| FR-6 | CRM & inquiries (§9) | Customers, duplicate detection by normalized phone, inquiry statuses, follow-ups, communication history, conversion preserving history | 2 |
| FR-7 | Orders & events (§10–11) | 14-step workflow, DJ-YYYY-NNNNNN references, separate operational & financial state machines, full transition history | 2–6 |
| FR-8 | Calendar & reservations (§12) | Buffers, holds with expiry, DB-level conflict prevention | 2 |
| FR-9 | Carts (§13) | Cart types vs physical units, statuses, maintenance | 2 |
| FR-10 | Products, packages, recipes (§14) | Versioned recipes/packages, unit conversions, guest-based quantities | 3 |
| FR-11 | Pricing engine (§15) | 6 methods, markup ≠ margin, decimal-safe, snapshots, approval thresholds | 3 |
| FR-12 | Quotations (§16) | Bilingual PDF, secure expiring links, versioned acceptance | 3 |
| FR-13 | Purchasing & warehouse (§17, §20) | Approval chain, batches/FEFO, weighted average, immutable ledger, no unauthorized negatives | 4 |
| FR-14 | Event execution & reconciliation (§18–19) | Checklists blocking transitions, issue/return balance equation, food safety | 5 |
| FR-15 | Accounting, invoicing, receivables (§24–26) | Genuine double entry, posting matrix, periods, reversals only, idempotency | 6 |
| FR-16 | HR, transport, assets, tasks (§21–23, §27) | Compensation models, assignment conflicts, depreciation, mandatory tasks | 7 |
| FR-17 | Website, feedback, notifications, WhatsApp (§28–30) | Official API only, consent, confirmed-delivery semantics, idempotent jobs | 8 |
| FR-18 | Reporting (§31) | Each report has its own key, PDF/Excel export | 6 & 9 |

## 4. Non-functional requirements

- **Security (§33):** server-side authorization, password hashing, CSRF, secure cookies, rate limiting, CSP, private/signed file access, audit logging, secrets only in `.dev.vars` / Cloudflare secrets, no secrets in logs.
- **Integrity (§0.4, §24):** soft delete for master data; posted financial/inventory records immutable; corrections by reversal; idempotency keys; DB constraints for conflicts and balance.
- **Runtime (§3):** Cloudflare Workers (no long-running Node server), Neon serverless Postgres (pooled), Drizzle, R2, Queues, Cron.
- **Quality:** typed end-to-end (TypeScript strict), Zod validation, Vitest + Playwright, CI on every change, phase-gated delivery.
- **Usability:** usable by staff with limited technical experience; mobile-first checklists; Arabic typography (El Messiri).

## 5. Out of scope / constraints

- No fake online payment gateway; card data never stored (§25).
- No fake statistics; production contains no seed customers/transactions (§32).
- Tax and accounting configuration to be reviewed by a qualified Jordanian accountant before production (§24).
