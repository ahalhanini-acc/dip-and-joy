# Backup, recovery & restore testing

> **Status (2026-12-01):** runbook written; verification tooling built and tested (Vitest on PGlite); read-only
> self-check run against the **DEV** branch ✓. The full point-in-time drill (`neon` mode) is ready and waits only for a
> Neon API key from the owner (see "Owner steps"). Production has never been touched by any of this.

## What is protected

- **Database:** Neon point-in-time restore (PITR) within the project's history retention. Recommended: ≥ 7 days
  (financial data may justify longer — Neon → Project settings → Storage → History retention).
- **Code & migrations:** GitHub (with DOWN files for every migration).
- **Files (R2):** to be covered by an R2 lifecycle/replication policy — decision pending.

## How a restore is verified

`packages/db/src/restore-check.ts` (read-only):

- `takeSnapshot` — for every table in `public`: row count + an order-independent checksum of every row
  (`md5` of each row's text, sorted, hashed). `rate_limit_buckets` is skipped (technical data).
- `compareSnapshots` — lists every table that is missing, extra, or differs in count or checksum.
- `validateDrillPlan` — refuses anything that is not a temporary child of the pinned DEV branch, and any URL on the
  production denylist (or with an endpoint override).

## Commands (DEV only — every command passes the `.dev.vars` guards: DB_TARGET=dev, pinned fingerprint, denylist)

| Command | What it does |
|---|---|
| `npm run db:restore-drill -- self-check` | Snapshots DEV twice and compares. Proves connectivity, guards, stable checksums. Read-only. |
| `npm run db:restore-drill -- snapshot` | Saves a read-only DEV snapshot to `backups/drill/` (gitignored). |
| `npm run db:restore-drill -- neon` | **Full drill:** snapshot DEV → create a temporary branch from DEV *at that exact time* (PITR) → verify table by table → **always delete** the temporary branch. |

`neon` mode needs three extra lines in `.dev.vars` (never committed):
`NEON_API_KEY`, `NEON_PROJECT_ID`, `DEV_NEON_BRANCH_ID="br-super-bonus-bhqt1lck"` (the DEV branch, confirmed 2026-11-27).

## Restore runbook (real incident) — production is restored ONLY by the owner

1. **Never overwrite production.** In Neon → Branches → production → *Restore* → choose "to a new branch" at the
   timestamp just before the problem (PITR). Name it `restore-YYYYMMDD-HHMM`.
2. Point the **staging** Worker at the new branch: `npx wrangler secret put DATABASE_URL --env staging`, and pin its
   fingerprint (`DEV_DB_FINGERPRINT`) the same way as DEV.
3. Verify read-only: `SMOKE_DRIFT=1 npm run smoke`, row counts of critical tables, trial balance = 0, open the app on
   staging and check the last orders/invoices you remember.
4. If the owner approves: promote with Neon's *Restore branch* (keeps the old state as a backup branch automatically),
   or switch the production `DATABASE_URL` secret to the restored branch.
5. Record the restore in the table below (who, from where, which time, result).

## Drill log

| Date | Source | Point in time | Mode | Verified by | Result |
|---|---|---|---|---|---|
| 2026-12-01 | DEV (`ep-wild-shadow-bhvi3vox`) | now | self-check (read-only) | Claude | ✓ 132 tables, 9 702 rows identical |
| _pending_ | DEV → temporary branch | drill time | neon (PITR) | | needs NEON_API_KEY |
