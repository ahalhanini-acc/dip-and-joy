# Backup, recovery & restore testing

> **Status: documented, restore NOT yet tested** (requires Neon project access by the owner — scheduled before production readiness, Phase 9/10).

## What is protected

- **Database:** Neon point-in-time restore (PITR) within the project's history retention. Recommended: ≥ 7 days on the plan used; financial data may justify longer.
- **Code & migrations:** GitHub (with DOWN files for every migration).
- **Files (R2, Phase 3+):** to be covered by an R2 lifecycle/replication policy — decision pending.

## Restore procedure (Neon)

1. In Neon, create a **new branch** from the production branch at the desired timestamp (PITR) — never overwrite production directly.
2. Point a staging Worker at the restored branch (`wrangler secret put DATABASE_URL --env staging`).
3. Run read-only verification: `SMOKE_DRIFT=1` drift check, row counts of critical tables, trial balance = 0 (Phase 6+).
4. If approved by the owner, promote (Neon branch restore) or switch the production secret.

## Restore test (to perform and record here)

| Date | Branch restored from | Point in time | Verified by | Result |
|---|---|---|---|---|
| _pending_ | | | | |
