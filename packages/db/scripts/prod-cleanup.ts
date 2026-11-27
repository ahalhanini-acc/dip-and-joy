/**
 * ONE-OFF, OWNER-APPROVED production cleanup after the 2026-11-27 incident (dev migrations/seeds were
 * applied to the production branch, which was empty before that day).
 *
 * Returns production to a completely empty state: all DOWN migrations in reverse, then the Drizzle
 * migration-journal schema and the btree_gist extension — in ONE transaction, verified before COMMIT.
 *
 *   print                       → print the exact SQL plan (no connection)
 *   plan                        → READ-ONLY inspection of production (BEGIN READ ONLY … ROLLBACK)
 *   execute --go                → run the plan; ROLLBACK unless everything verifies as empty
 *
 * The URL is read ONLY from the PROD_CLEANUP_URL environment variable (never from a file) and must be the
 * denylisted production endpoint — this script refuses any other target. It never prints the URL.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool, neonConfig, type PoolClient } from '@neondatabase/serverless';
import { PRODUCTION_ENDPOINT_DENYLIST, neonEndpointId } from '../src/guards';
import { redact } from './env';

neonConfig.webSocketConstructor ??= WebSocket;

const TARGET = 'ep-cool-shape-bh5vvjzf';
const MIGRATIONS = join(import.meta.dirname, '..', 'migrations');

function planStatements(): { label: string; sql: string }[] {
  const journal = (JSON.parse(readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8')) as { entries: { tag: string }[] }).entries;
  const out: { label: string; sql: string }[] = [];
  for (const { tag } of [...journal].reverse()) {
    const stmts = readFileSync(join(MIGRATIONS, 'down', `${tag}.down.sql`), 'utf8')
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter((s) => s.replace(/--.*$/gm, '').trim().length > 0);
    for (const sql of stmts) out.push({ label: `down ${tag}`, sql: sql.replace(/^--.*\n/gm, '').trim() });
  }
  out.push({ label: 'journal', sql: 'DROP SCHEMA IF EXISTS "drizzle" CASCADE;' });
  out.push({ label: 'extension', sql: 'DROP EXTENSION IF EXISTS btree_gist;' });
  return out;
}

async function inventory(c: PoolClient) {
  const one = async (sql: string) => Number((await c.query(sql)).rows[0].n);
  return {
    tables: await one(`SELECT count(*) n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'`),
    views: await one(`SELECT count(*) n FROM information_schema.views WHERE table_schema='public'`),
    sequences: await one(`SELECT count(*) n FROM information_schema.sequences WHERE sequence_schema='public'`),
    enums: await one(`SELECT count(*) n FROM pg_type t JOIN pg_namespace s ON s.oid=t.typnamespace WHERE t.typtype='e' AND s.nspname='public'`),
    triggers: await one(`SELECT count(*) n FROM pg_trigger WHERE NOT tgisinternal`),
    functions: await one(`SELECT count(*) n FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace WHERE s.nspname='public' AND p.prokind='f' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid=p.oid AND d.deptype='e')`),
    drizzleSchema: await one(`SELECT count(*) n FROM pg_namespace WHERE nspname='drizzle'`),
    btreeGist: await one(`SELECT count(*) n FROM pg_extension WHERE extname='btree_gist'`),
  };
}

const isEmpty = (i: Awaited<ReturnType<typeof inventory>>) => Object.values(i).every((v) => v === 0);

async function main() {
  const [mode, flag] = process.argv.slice(2);
  const plan = planStatements();

  if (mode === 'print') {
    plan.forEach((s, i) => console.log(`-- [${String(i + 1).padStart(3, ' ')}] ${s.label}\n${s.sql}`));
    console.log(`\n-- ${plan.length} statements, executed inside ONE transaction (BEGIN … verify … COMMIT, else ROLLBACK).`);
    return;
  }

  const url = process.env.PROD_CLEANUP_URL;
  if (!url) throw new Error('PROD_CLEANUP_URL is not set in this shell.');
  const endpoint = neonEndpointId(url);
  if (endpoint !== TARGET || !PRODUCTION_ENDPOINT_DENYLIST.includes(endpoint)) {
    throw new Error(`Refusing: this script only targets ${TARGET}; PROD_CLEANUP_URL points at ${endpoint}.`);
  }
  if (mode !== 'plan' && mode !== 'execute') throw new Error('Usage: prod-cleanup.ts print | plan | execute --go');
  if (mode === 'execute' && flag !== '--go') throw new Error('Pass --go to execute the production cleanup.');
  console.log(`Target: PRODUCTION endpoint ${endpoint} (one-off cleanup)`);

  const pool = new Pool({ connectionString: url });
  const c = await pool.connect();
  try {
    if (mode === 'plan') {
      await c.query('BEGIN READ ONLY');
      try {
        const inv = await inventory(c);
        console.log('Current state:', inv);
        if (inv.tables) {
          const ours = new Set(plan.flatMap((s) => [...s.sql.matchAll(/DROP TABLE IF EXISTS "([a-z0-9_]+)"/g)].map((m) => m[1]!)));
          const live = (await c.query(`SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'`)).rows.map((r: { table_name: string }) => r.table_name);
          const foreign = live.filter((t: string) => !ours.has(t));
          console.log(`Tables created by our migrations: ${live.length - foreign.length} · tables NOT from our migrations: ${foreign.length}${foreign.length ? ' → ' + foreign.join(', ') : ''}`);
          const rows = (await c.query(`SELECT (SELECT count(*) FROM users) users, (SELECT count(*) FROM sessions) sessions, (SELECT count(*) FROM audit_logs) audit_logs, (SELECT count(*) FROM login_events) login_events, (SELECT count(*) FROM roles) roles, (SELECT count(*) FROM permissions) permissions`)).rows[0];
          console.log('Rows that will be removed:', rows);
        }
        if (inv.drizzleSchema) {
          const applied = (await c.query(`SELECT count(*) n FROM drizzle.__drizzle_migrations`)).rows[0].n;
          console.log(`Drizzle journal: ${applied} migrations recorded`);
        }
        console.log(`Plan: ${plan.length} statements in one transaction (see \`print\`). Nothing was changed.`);
      } finally {
        await c.query('ROLLBACK');
      }
      return;
    }

    if (mode === 'execute') {
      console.log('Before:', await inventory(c));
      await c.query('BEGIN');
      try {
        for (const s of plan) await c.query(s.sql);
        const after = await inventory(c);
        console.log('Inside transaction, after plan:', after);
        if (!isEmpty(after)) throw new Error('Verification failed — production is not completely empty. ROLLING BACK; nothing was changed.');
        await c.query('COMMIT');
      } catch (e) {
        await c.query('ROLLBACK');
        throw e;
      }
      const final = await inventory(c);
      console.log('After COMMIT (fresh read):', final);
      if (!isEmpty(final)) throw new Error('Post-commit verification failed.');
      console.log('✓ Production is completely empty again: 0 tables / 0 triggers / 0 enums, no drizzle schema, no btree_gist.');
      return;
    }

    throw new Error('Usage: prod-cleanup.ts print | plan | execute --go');
  } finally {
    c.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(`✗ ${redact(err instanceof Error ? err.message : typeof (err as { message?: unknown })?.message === 'string' ? (err as { message: string }).message : 'connection error')}`);
  process.exit(1);
});
