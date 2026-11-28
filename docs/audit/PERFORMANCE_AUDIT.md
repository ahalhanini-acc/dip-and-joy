# Performance Audit (Section 27)

## Measured
| Measure | Value | Source |
|---|---|---|
| Page navigation to network-idle, local wrangler dev → Neon DEV (Amman → eu-central-1), 137 visits | p50 **1.78 s**, p90 **2.02 s**, max 2.39 s | `evidence/ui/ui-walk-results.json` |
| Main JS chunk | **904 kB** raw / 278 kB gzip (Vite warns > 500 kB) | `evidence/baseline-build.log` |
| Fonts | Fraunces opsz-italic woff2 81 kB + 71 kB (brand name only) | build log |
| Product Vitest suite | 617 s on this machine (PGlite) | baseline-vitest.log |

These are local-dev numbers (no Cloudflare edge, no production DB); they are **not** production latency.

## Risks (estimated, not measured)
- One Neon `Pool` per request (`app.ts`, `client.ts`): connection setup on each request adds latency; consider Neon HTTP driver for simple reads or Hyperdrive.
- Permissions are loaded from the DB on every request (by design, for instant revocation) — an extra query per call.
- `GET /api/reports/*` aggregate over full date ranges with no caching; event profitability queries all GL lines for the selected orders (fine at current scale).
- The 904 kB main chunk slows first load on mid-range phones over 4G; route-level code splitting appears partial.

## Not executed
Synthetic datasets of 100 / 1,000 / 10,000 customers, large order/stock/journal histories, load tests, memory profiling — **NOT TESTED** (would require bulk writes; DEV kept clean; no disposable Neon branch available).
