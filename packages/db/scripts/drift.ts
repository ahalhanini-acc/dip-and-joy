/**
 * Read-only schema drift check (Section 0.7): compares tables/columns declared in the Drizzle schema
 * with what exists in the dev database. Exits 1 on drift.
 */
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createNeonDatabase, schema } from '../src';
import { requireDevDatabase, runMain } from './env';

void runMain(async () => {
  const { url } = requireDevDatabase();
  const { db, close } = createNeonDatabase(url);
  try {
    const declared = new Map<string, Set<string>>();
    for (const v of Object.values(schema)) {
      if (v instanceof PgTable) {
        const cfg = getTableConfig(v);
        declared.set(cfg.name, new Set(cfg.columns.map((c) => c.name)));
      }
    }
    const res = (await db.execute(sql`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`)) as unknown as { rows: { table_name: string; column_name: string }[] };
    const actual = new Map<string, Set<string>>();
    for (const r of res.rows) {
      if (!actual.has(r.table_name)) actual.set(r.table_name, new Set());
      actual.get(r.table_name)!.add(r.column_name);
    }
    const problems: string[] = [];
    for (const [t, cols] of declared) {
      const a = actual.get(t);
      if (!a) {
        problems.push(`missing table: ${t}`);
        continue;
      }
      for (const c of cols) if (!a.has(c)) problems.push(`missing column: ${t}.${c}`);
      for (const c of a) if (!cols.has(c)) problems.push(`extra column in DB: ${t}.${c}`);
    }
    for (const t of actual.keys()) if (!declared.has(t)) problems.push(`extra table in DB: ${t}`);
    if (problems.length) {
      console.error(`✗ Schema drift detected (${problems.length}):\n  ${problems.join('\n  ')}`);
      process.exit(1);
    }
    console.log(`✓ No drift: ${declared.size} tables match the Drizzle schema.`);
  } finally {
    await close();
  }
});
