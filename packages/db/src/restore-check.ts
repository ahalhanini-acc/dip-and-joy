/**
 * Backup/restore drill (docs/backup-and-recovery.md). READ-ONLY helpers:
 *  - `takeSnapshot` records, for every table in `public`, its row count and an order-independent checksum of all rows.
 *  - `compareSnapshots` lists every table whose count or checksum differs.
 *  - `validateDrillPlan` refuses any drill that is not a temporary branch of the pinned DEV branch.
 * Nothing here writes to a database.
 */
import { sql } from 'drizzle-orm';
import { isDeniedEndpoint } from './guards';

type Exec = { execute: (q: ReturnType<typeof sql>) => Promise<unknown> };
const rowsOf = <T>(r: unknown) => (r as { rows: T[] }).rows;

export interface TableSnapshot {
  rows: number;
  checksum: string;
}
export interface Snapshot {
  takenAt: string;
  tables: Record<string, TableSnapshot>;
}

/** Technical tables that legitimately change on their own and say nothing about business data. */
export const DRILL_IGNORED_TABLES: readonly string[] = ['rate_limit_buckets'];

export async function takeSnapshot(db: Exec, now = new Date()): Promise<Snapshot> {
  const names = rowsOf<{ t: string }>(await db.execute(sql`select table_name as t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`)).map((r) => r.t);
  const tables: Record<string, TableSnapshot> = {};
  for (const t of names) {
    if (DRILL_IGNORED_TABLES.includes(t)) continue;
    const id = sql.identifier(t);
    const [r] = rowsOf<{ n: number | string; c: string | null }>(await db.execute(sql`select count(*)::int as n, md5(coalesce(string_agg(h, '' order by h), '')) as c from (select md5(x::text) as h from ${id} x) s`));
    tables[t] = { rows: Number(r!.n), checksum: r!.c ?? '' };
  }
  return { takenAt: now.toISOString(), tables };
}

export interface SnapshotDiff {
  table: string;
  problem: 'missing_in_restored' | 'extra_in_restored' | 'row_count' | 'checksum';
  expected?: number;
  actual?: number;
}

export function compareSnapshots(source: Snapshot, restored: Snapshot): SnapshotDiff[] {
  const out: SnapshotDiff[] = [];
  for (const [t, s] of Object.entries(source.tables)) {
    const r = restored.tables[t];
    if (!r) out.push({ table: t, problem: 'missing_in_restored' });
    else if (r.rows !== s.rows) out.push({ table: t, problem: 'row_count', expected: s.rows, actual: r.rows });
    else if (r.checksum !== s.checksum) out.push({ table: t, problem: 'checksum' });
  }
  for (const t of Object.keys(restored.tables)) if (!source.tables[t]) out.push({ table: t, problem: 'extra_in_restored' });
  return out;
}

export interface DrillPlan {
  /** Branch the restore is taken FROM — must be the pinned DEV branch. */
  parentBranchId: string;
  pinnedDevBranchId: string | undefined;
  /** Connection string of the restored (temporary) branch. */
  restoredUrl?: string;
}

/** Throws unless the drill only ever touches a temporary child of the pinned DEV branch. */
export function validateDrillPlan(p: DrillPlan) {
  if (!p.pinnedDevBranchId) throw new Error('Refusing: DEV_NEON_BRANCH_ID is not pinned in .dev.vars.');
  if (!/^br-[a-z0-9-]+$/.test(p.pinnedDevBranchId)) throw new Error('Refusing: DEV_NEON_BRANCH_ID is not a Neon branch id.');
  if (p.parentBranchId !== p.pinnedDevBranchId) throw new Error('Refusing: the drill may only restore from the pinned DEV branch.');
  if (p.restoredUrl !== undefined && isDeniedEndpoint(p.restoredUrl)) throw new Error('Refusing: the restored branch URL is a production endpoint (or overrides the endpoint).');
}
