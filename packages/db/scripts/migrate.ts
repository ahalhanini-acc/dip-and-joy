/**
 * Migration runner (dev only — see env.ts guard).
 *   status                  list migrations and whether they are applied
 *   dry-run                 BEGIN → apply pending UP → verify → apply DOWN (reverse) → verify → ROLLBACK
 *   apply --confirm         apply pending migrations for real (drizzle migrator, transactional)
 *   rollback-last --confirm run the DOWN file of the last applied migration and unrecord it
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool, neonConfig, type PoolClient } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import { migrate } from 'drizzle-orm/neon-serverless/migrator';
import { requireDevDatabase, runMain } from './env';

neonConfig.webSocketConstructor ??= WebSocket;

const MIGRATIONS = join(import.meta.dirname, '..', 'migrations');

interface JournalEntry {
  idx: number;
  when: number;
  tag: string;
}

function journal(): JournalEntry[] {
  return (JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as { entries: JournalEntry[] }).entries;
}

const statements = (file: string) =>
  readFileSync(file, 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter((s) => s.replace(/--.*$/gm, '').trim().length > 0);

async function appliedSet(client: PoolClient): Promise<Set<number>> {
  const exists = await client.query(`SELECT to_regclass('drizzle.__drizzle_migrations') AS t`);
  if (!exists.rows[0]?.t) return new Set();
  const res = await client.query(`SELECT created_at FROM drizzle.__drizzle_migrations`);
  return new Set(res.rows.map((r: { created_at: string }) => Number(r.created_at)));
}

async function counts(client: PoolClient) {
  const t = await client.query(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`);
  const g = await client.query(`SELECT count(*)::int AS n FROM pg_trigger WHERE NOT tgisinternal`);
  const e = await client.query(`SELECT count(*)::int AS n FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typtype = 'e' AND n.nspname = 'public'`);
  return { tables: t.rows[0].n as number, triggers: g.rows[0].n as number, enums: e.rows[0].n as number };
}

async function main() {
  const [cmd, flag] = process.argv.slice(2);
  const { url } = requireDevDatabase();
  const pool = new Pool({ connectionString: url });
  const client = await pool.connect();
  try {
    const entries = journal();
    const applied = await appliedSet(client);
    const pending = entries.filter((e) => !applied.has(e.when));

    if (cmd === 'status') {
      for (const e of entries) console.log(`${applied.has(e.when) ? '✓ applied ' : '· pending '} ${e.tag}`);
      console.log(`\n${entries.length - pending.length} applied, ${pending.length} pending.`);
      console.log('Current:', await counts(client));
      return;
    }

    if (cmd === 'dry-run') {
      if (!pending.length) return console.log('Nothing pending.');
      console.log(`Dry-run of ${pending.length} pending migration(s) inside a transaction that will be ROLLED BACK.`);
      await client.query('BEGIN');
      try {
        const before = await counts(client);
        for (const e of pending) {
          const stmts = statements(join(MIGRATIONS, `${e.tag}.sql`));
          for (const s of stmts) await client.query(s);
          console.log(`  ↑ up   ${e.tag} (${stmts.length} statements)`);
        }
        const afterUp = await counts(client);
        console.log('  verify after UP:', afterUp);
        for (const e of [...pending].reverse()) {
          const stmts = statements(join(MIGRATIONS, 'down', `${e.tag}.down.sql`));
          for (const s of stmts) await client.query(s);
          console.log(`  ↓ down ${e.tag} (${stmts.length} statements)`);
        }
        const afterDown = await counts(client);
        console.log('  verify after DOWN:', afterDown);
        if (afterDown.tables !== before.tables || afterDown.enums !== before.enums || afterDown.triggers !== before.triggers) {
          throw new Error(`DOWN migrations did not restore the original state: before=${JSON.stringify(before)} after=${JSON.stringify(afterDown)}`);
        }
        console.log('✓ Dry-run OK: UP applied and verified, DOWN restored the original state.');
      } finally {
        await client.query('ROLLBACK');
        console.log('  transaction rolled back — database unchanged.');
      }
      return;
    }

    if (cmd === 'apply') {
      if (flag !== '--confirm') throw new Error('Pass --confirm to apply migrations to the DEV database.');
      if (!pending.length) return console.log('Nothing pending.');
      console.log(`Applying ${pending.length} migration(s): ${pending.map((e) => e.tag).join(', ')}`);
      await migrate(drizzle({ client: pool }), { migrationsFolder: MIGRATIONS });
      console.log('✓ Applied.', await counts(client));
      return;
    }

    if (cmd === 'rollback-last') {
      if (flag !== '--confirm') throw new Error('Pass --confirm to roll back the last migration on the DEV database.');
      const last = [...entries].reverse().find((e) => applied.has(e.when));
      if (!last) return console.log('Nothing applied.');
      await client.query('BEGIN');
      try {
        for (const s of statements(join(MIGRATIONS, 'down', `${last.tag}.down.sql`))) await client.query(s);
        await client.query('DELETE FROM drizzle.__drizzle_migrations WHERE created_at = $1', [last.when]);
        await client.query('COMMIT');
        console.log(`✓ Rolled back ${last.tag}.`);
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
      return;
    }

    throw new Error('Usage: migrate.ts status | dry-run | apply --confirm | rollback-last --confirm');
  } finally {
    client.release();
    await pool.end();
  }
}

void runMain(main);
