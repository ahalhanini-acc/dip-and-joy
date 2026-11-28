# Audit Limitations & Blockers

| Area | Status | Why | What would unblock it |
|---|---|---|---|
| Cloudflare live (deploy, secrets, R2 privacy, custom domain, cron on platform, CPU limits) | **BLOCKED BY EXTERNAL DEPENDENCY** | Cloudflare not connected (owner) | Connected account + staging environment |
| WhatsApp live delivery, templates, webhooks | **BLOCKED** | Not connected; no approved test recipient | Sandbox number + consented test recipient |
| JoFotara e-invoicing | **BLOCKED / MISSING** | No integration exists | Requirements from accountant + JoFotara sandbox |
| True concurrency on Postgres | **BLOCKED (by choice)** | PGlite is single-connection; parallel write load against Neon DEV was not generated, to keep DEV data untouched | Disposable Neon branch for load tests |
| Neon backup restore drill | **NOT TESTED** | Needs Neon console/API access | Owner-run restore to a new branch |
| Production configuration | **NOT VERIFIABLE** | Production never accessed (by rule) | Owner-run read-only smoke on production |
| Network-interruption tests in the browser (Section 23) | **NOT TESTED** | Time | Playwright `route.abort()` scenarios |
| Owner usability walkthrough with data entry (addendum H) | **PARTIAL** | Navigation walk only (see UI_UX_AUDIT.md); full inquiry→payment on a phone not executed in the browser (the same flow was executed via API in Scenario A) | Guided session with the owner |
| Performance at 1k/10k customers | **NOT TESTED** | No synthetic bulk load created (would write thousands of rows to DEV) | Disposable Neon branch |
| Regulatory compliance (GST 16%, Social Security, income tax, invoice numbering, Arabic invoice content) | **NOT CERTIFIED** | Requires a qualified Jordanian accountant / legal review | Professional review |
| GitHub branch protection / environment rules | **NOT VERIFIABLE** | Requires repo admin | Owner checks Settings → Branches |
| Scenario B for fruits / marshmallows / plates / sticks | **NOT TESTED** | Same product-agnostic code path as chocolate | — |
| Sub-review findings (decisions, RTM, frontend) | **SOURCE INSPECTION ONLY** | Produced by read-only review agents; items not re-executed are labelled SUSPECTED/READ | Targeted tests |

General: dynamic results come from PGlite (real Postgres 17 in WASM) through the real Hono app — not from workerd + Neon. Platform-specific behaviour (WebSocket pooling, Workers runtime limits, `cf-connecting-ip`) is therefore only covered by the browser walk (if executed) and existing E2E, not by the audit's API suites.
