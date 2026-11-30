/**
 * Backup/restore drill — the verification that a restored branch holds exactly the data of the source.
 * Two independent PGlite databases stand in for "source" and "restored branch".
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compareSnapshots, takeSnapshot, validateDrillPlan } from '../src/restore-check';
import { createTestDatabase } from '../src/testing';
const url = (rest: string) => `postgresql://u:p@${rest}`;

let a: Awaited<ReturnType<typeof createTestDatabase>>;
let b: Awaited<ReturnType<typeof createTestDatabase>>;

beforeAll(async () => {
  [a, b] = await Promise.all([createTestDatabase(), createTestDatabase()]);
});
afterAll(async () => {
  await a.close();
  await b.close();
});

describe('restore verification', () => {
  it('a faithful copy matches table by table (row counts and checksums)', async () => {
    const s = await takeSnapshot(a.db);
    const r = await takeSnapshot(b.db);
    expect(Object.keys(s.tables).length).toBeGreaterThan(50);
    expect(s.tables.permissions!.rows).toBeGreaterThan(100);
    expect(s.tables).not.toHaveProperty('rate_limit_buckets');
    // ids/timestamps differ between two independent seeds: compare content-identical data the same way the drill does
    await a.db.execute(sql`create table drill_probe (k text primary key, v numeric(14,3))`);
    await b.db.execute(sql`create table drill_probe (k text primary key, v numeric(14,3))`);
    await a.db.execute(sql`insert into drill_probe values ('x', 1.5), ('y', 2.25)`);
    await b.db.execute(sql`insert into drill_probe values ('y', 2.25), ('x', 1.5)`); // insertion order does not matter
    expect((await takeSnapshot(b.db)).tables.drill_probe).toEqual((await takeSnapshot(a.db)).tables.drill_probe);
    expect(r.tables.permissions!.rows).toBe(s.tables.permissions!.rows);
    expect(compareSnapshots(s, s)).toEqual([]);
  });

  it('detects a lost row, a changed value, and a missing table', async () => {
    const before = await takeSnapshot(a.db);
    await a.db.execute(sql`update business_settings set value = '"changed"'::jsonb where key = (select key from business_settings order by key limit 1)`);
    const changed = await takeSnapshot(a.db);
    expect(compareSnapshots(before, changed)).toEqual([{ table: 'business_settings', problem: 'checksum' }]);

    await a.db.execute(sql`delete from business_settings where key = (select key from business_settings order by key limit 1)`);
    const lost = await takeSnapshot(a.db);
    expect(compareSnapshots(before, lost)).toEqual([{ table: 'business_settings', problem: 'row_count', expected: before.tables.business_settings!.rows, actual: before.tables.business_settings!.rows - 1 }]);

    const { business_settings: _gone, ...rest } = before.tables;
    expect(compareSnapshots(before, { ...before, tables: rest })).toEqual([{ table: 'business_settings', problem: 'missing_in_restored' }]);
  });

  it('snapshot is read-only (no row anywhere changes while taking it)', async () => {
    const x = await takeSnapshot(b.db);
    const y = await takeSnapshot(b.db);
    expect(compareSnapshots(x, y)).toEqual([]);
  });
});

describe('drill safety', () => {
  const dev = 'br-super-bonus-bhqt1lck';
  it('only a temporary child of the pinned DEV branch is allowed', () => {
    expect(() => validateDrillPlan({ parentBranchId: dev, pinnedDevBranchId: dev, restoredUrl: url('ep-drill-1-pooler.x.neon.tech/db') })).not.toThrow();
    expect(() => validateDrillPlan({ parentBranchId: 'br-production-1', pinnedDevBranchId: dev })).toThrow(/pinned DEV/);
    expect(() => validateDrillPlan({ parentBranchId: dev, pinnedDevBranchId: undefined })).toThrow(/not pinned/);
    expect(() => validateDrillPlan({ parentBranchId: dev, pinnedDevBranchId: dev, restoredUrl: url('ep-cool-shape-bh5vvjzf-pooler.x.neon.tech/db') })).toThrow(/production/);
    expect(() => validateDrillPlan({ parentBranchId: dev, pinnedDevBranchId: dev, restoredUrl: url('ep-drill-1.x.neon.tech/db?options=endpoint%3Dep-cool-shape-bh5vvjzf') })).toThrow(/production/);
  });
});
