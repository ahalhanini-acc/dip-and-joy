# Concurrency & Idempotency Report (addendum O)

**Important limitation:** all executed tests ran on PGlite, which has a **single connection** — concurrent requests are serialized, so these results prove *logical* idempotency/state guards, **not** behaviour under true parallel transactions. True concurrency on Postgres (Neon DEV) was **not executed** (BLOCKED: would require running `wrangler dev` against DEV and generating parallel write traffic; deferred to keep DEV untouched).

| Scenario | Result | Level |
|---|---|---|
| Same payment submitted twice "concurrently" with the same key | exactly 1 payment; second response `replay:true` | API (serialized) |
| Server commits, client loses response, client retries with the **same** key | replay, no duplicate (payments, receipts, returns) | API |
| Retry with the same key but **different content** | **silently replayed as success — DJ-AUDIT-0004 (P1)** | API |
| Another user reusing the key | gets the first user's stored response (key not scoped to user) | API |
| Duplicate event issuance with a **new** key | no double issue (status guard) | API |
| Duplicate reconciliation with a new key | rejected | API |
| Double booking of the same cart | DB exclusion constraint `resource_reservations_no_overlap` (`0008:8-14`) + app check; product test "simultaneous attempts … exactly one wins" passes; mutation M04 removes both → see MUTATION_TEST_REPORT | API + DB constraint |
| Simultaneous manager approvals / multiple tabs editing | orders use `rowVersion` (`STALE_VERSION` 409, `orders.ts:170`); approvals lock with `FOR UPDATE` (`approvals.ts:30`) | READ + existing tests |
| Duplicate cron execution | jobs documented idempotent (`lib/jobs.ts`) | READ only |
| Duplicate webhook delivery | no WhatsApp delivery webhook endpoint exists | READ (feature gap) |
| Double-click in UI | several buttons without busy state (FE-11) — DJ-AUDIT-0022 | READ |

Recommended: hash the canonical body + user into `idempotency_keys.request_hash` and return 409 on mismatch; run a Neon-DEV parallel test (k6 or Promise.all over HTTP) for payments, allocations, issuance and reservations before go-live.
