import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import { PERMISSIONS } from '@dj/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { syncReferenceData, syncPermissionCatalog, CatalogShrinkError, type Database } from '../src';
import { MIGRATIONS_FOLDER, createTestDatabase } from '../src/testing';

let db: Database;
let pg: PGlite;
let close: () => Promise<void>;

const q = (sql: string, params: unknown[] = []) => pg.query(sql, params);
const one = async <T>(sql: string, params: unknown[] = []) => (await pg.query<T>(sql, params)).rows[0]!;

async function seedUser(): Promise<string> {
  const role = await one<{ id: string }>(`SELECT id FROM roles WHERE key='owner'`);
  const u = await one<{ id: string }>(
    `INSERT INTO users (email, full_name, password_hash, role_id) VALUES ($1, 'T', 'x', $2) RETURNING id`,
    [`t${Math.random().toString(36).slice(2)}@x.test`, role.id],
  );
  return u.id;
}

beforeAll(async () => {
  ({ db, client: pg, close } = await createTestDatabase());
});
afterAll(async () => close());

describe('migrations', () => {
  it('create all 133 domain tables', async () => {
    const r = await one<{ n: number }>(`SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'`);
    expect(r.n).toBe(133);
  });

  it('use numeric (never float) for every money/quantity column', async () => {
    const r = await pg.query<{ c: string }>(
      `SELECT table_name||'.'||column_name c FROM information_schema.columns WHERE table_schema='public' AND data_type IN ('real','double precision')`,
    );
    expect(r.rows).toEqual([]);
  });

  it('reference sync is idempotent and seeds catalog, 10 roles, settings', async () => {
    const again = await syncReferenceData(db);
    expect(again.added).toEqual([]);
    expect(again.rolesCreated).toEqual([]);
    expect((await one<{ n: number }>(`SELECT count(*)::int n FROM permissions`)).n).toBe(PERMISSIONS.length);
    expect((await one<{ n: number }>(`SELECT count(*)::int n FROM roles`)).n).toBe(10);
    expect((await one<{ n: number }>(`SELECT count(*)::int n FROM roles WHERE is_wildcard`)).n).toBe(1);
    expect((await one<{ n: number }>(`SELECT count(*)::int n FROM business_settings`)).n).toBeGreaterThan(5);
  });

  it('refuses to sync if the database holds a key the catalog dropped', async () => {
    await q(`INSERT INTO permissions (key, module, phase, name_ar, name_en, first_catalog_version) VALUES ('ghost.key','users',1,'x','x',1)`);
    await expect(syncPermissionCatalog(db)).rejects.toBeInstanceOf(CatalogShrinkError);
    await q(`DELETE FROM permissions WHERE key='ghost.key'`);
  });

  it('only an owner-tier role can be wildcard (check constraint)', async () => {
    await expect(q(`INSERT INTO roles (key, name_ar, name_en, tier, is_wildcard) VALUES ('bad','x','x','manager',true)`)).rejects.toThrow(/roles_wildcard_owner_only/);
  });

  it('emails are stored lower-case only', async () => {
    const role = await one<{ id: string }>(`SELECT id FROM roles WHERE key='driver'`);
    await expect(q(`INSERT INTO users (email, full_name, password_hash, role_id) VALUES ('Upper@X.test','x','x',$1)`, [role.id])).rejects.toThrow(/users_email_lowercase/);
  });
});

describe('append-only history (Section 0.4)', () => {
  it('audit_logs cannot be updated, deleted or truncated', async () => {
    const a = await one<{ id: string }>(`INSERT INTO audit_logs (action, entity_type) VALUES ('t','t') RETURNING id`);
    await expect(q(`UPDATE audit_logs SET action='x' WHERE id=$1`, [a.id])).rejects.toThrow(/DJ_IMMUTABLE/);
    await expect(q(`DELETE FROM audit_logs WHERE id=$1`, [a.id])).rejects.toThrow(/DJ_IMMUTABLE/);
    await expect(q(`TRUNCATE audit_logs`)).rejects.toThrow(/DJ_IMMUTABLE/);
  });

  it('login_events cannot be modified', async () => {
    const e = await one<{ id: string }>(`INSERT INTO login_events (email_attempted, success) VALUES ('a@b.test', false) RETURNING id`);
    await expect(q(`DELETE FROM login_events WHERE id=$1`, [e.id])).rejects.toThrow(/DJ_IMMUTABLE/);
  });
});

describe('resource reservations: DB-level overlap prevention', () => {
  it('rejects overlapping active reservations of the same cart, allows adjacent/released ones', async () => {
    const cart = 'aaaaaaaa-0000-4000-8000-000000000001';
    const ins = (s: string, e: string, status = 'confirmed') =>
      q(`INSERT INTO resource_reservations (resource_type, resource_id, status, starts_at, ends_at, hold_expires_at) VALUES ('cart_unit',$1,$2,$3,$4, now() + interval '1 hour')`, [cart, status, s, e]);
    await ins('2026-12-01T10:00:00Z', '2026-12-01T16:00:00Z');
    await expect(ins('2026-12-01T15:00:00Z', '2026-12-01T18:00:00Z')).rejects.toThrow(/resource_reservations_no_overlap/);
    await expect(ins('2026-12-01T12:00:00Z', '2026-12-01T13:00:00Z', 'hold')).rejects.toThrow(/resource_reservations_no_overlap/);
    await ins('2026-12-01T16:00:00Z', '2026-12-01T18:00:00Z'); // adjacent: [) ranges don't overlap
    await ins('2026-12-01T11:00:00Z', '2026-12-01T12:00:00Z', 'released'); // inactive rows are ignored
    // A different cart at the same time is fine.
    await q(`INSERT INTO resource_reservations (resource_type, resource_id, status, starts_at, ends_at) VALUES ('cart_unit','aaaaaaaa-0000-4000-8000-000000000002','confirmed','2026-12-01T10:00:00Z','2026-12-01T16:00:00Z')`);
  });

  it('requires an expiry for temporary holds', async () => {
    await expect(
      q(`INSERT INTO resource_reservations (resource_type, resource_id, status, starts_at, ends_at) VALUES ('vehicle','aaaaaaaa-0000-4000-8000-000000000003','hold','2026-12-02T10:00:00Z','2026-12-02T12:00:00Z')`),
    ).rejects.toThrow(/resource_reservations_hold_expiry/);
  });
});

describe('double-entry accounting guards', () => {
  let periodOpen: string;
  let periodClosed: string;
  let cash: string;
  let revenue: string;
  let header: string;
  let userId: string;

  beforeAll(async () => {
    userId = await seedUser();
    periodOpen = (await one<{ id: string }>(`INSERT INTO accounting_periods (fiscal_year, period_number, start_date, end_date) VALUES (2026, 12, '2026-12-01', '2026-12-31') RETURNING id`)).id;
    periodClosed = (await one<{ id: string }>(`INSERT INTO accounting_periods (fiscal_year, period_number, start_date, end_date, status) VALUES (2026, 11, '2026-11-01', '2026-11-30', 'closed') RETURNING id`)).id;
    header = (await one<{ id: string }>(`INSERT INTO accounts (code, name_ar, name_en, account_type, is_postable) VALUES ('91000','أصول','Assets','asset',false) RETURNING id`)).id;
    cash = (await one<{ id: string }>(`INSERT INTO accounts (code, name_ar, name_en, account_type) VALUES ('91100','نقد','Cash','asset') RETURNING id`)).id;
    revenue = (await one<{ id: string }>(`INSERT INTO accounts (code, name_ar, name_en, account_type) VALUES ('94100','إيراد','Revenue','revenue') RETURNING id`)).id;
  });

  async function draftEntry(no: string, period = periodOpen, date = '2026-12-05') {
    return (await one<{ id: string }>(
      `INSERT INTO journal_entries (entry_number, entry_date, period_id, description, source_type, idempotency_key) VALUES ($1,$2,$3,'t','test',$1) RETURNING id`,
      [no, date, period],
    )).id;
  }
  const line = (je: string, n: number, acct: string, d: string, c: string) =>
    q(`INSERT INTO journal_entry_lines (journal_entry_id, line_number, account_id, debit, credit) VALUES ($1,$2,$3,$4,$5)`, [je, n, acct, d, c]);
  const post = (je: string) => q(`UPDATE journal_entries SET status='posted', posted_at=now(), posted_by=$2 WHERE id=$1`, [je, userId]);

  it('posts a balanced entry, then makes it immutable', async () => {
    const je = await draftEntry('JE-1');
    await line(je, 1, cash, '100.000', '0');
    await line(je, 2, revenue, '0', '100.000');
    await post(je);
    await expect(q(`UPDATE journal_entries SET description='x' WHERE id=$1`, [je])).rejects.toThrow(/DJ_IMMUTABLE/);
    await expect(q(`DELETE FROM journal_entries WHERE id=$1`, [je])).rejects.toThrow(/DJ_IMMUTABLE/);
    await expect(line(je, 3, cash, '1.000', '0')).rejects.toThrow(/DJ_IMMUTABLE/);
    await expect(q(`UPDATE journal_entry_lines SET debit='999' WHERE journal_entry_id=$1`, [je])).rejects.toThrow(/DJ_IMMUTABLE/);
  });

  it('rejects posting an unbalanced entry', async () => {
    const je = await draftEntry('JE-2');
    await line(je, 1, cash, '100.000', '0');
    await line(je, 2, revenue, '0', '99.999');
    await expect(post(je)).rejects.toThrow(/DJ_UNBALANCED_ENTRY/);
  });

  it('rejects a line with both debit and credit, or neither', async () => {
    const je = await draftEntry('JE-3');
    await expect(line(je, 1, cash, '5', '5')).rejects.toThrow(/journal_entry_lines_one_side/);
    await expect(line(je, 2, cash, '0', '0')).rejects.toThrow(/journal_entry_lines_one_side/);
  });

  it('rejects postings into a closed period and dates outside the period', async () => {
    const je = await draftEntry('JE-4', periodClosed, '2026-11-10');
    await line(je, 1, cash, '10', '0');
    await line(je, 2, revenue, '0', '10');
    await expect(post(je)).rejects.toThrow(/DJ_PERIOD_CLOSED/);
    const je2 = await draftEntry('JE-5', periodOpen, '2027-01-02');
    await line(je2, 1, cash, '10', '0');
    await line(je2, 2, revenue, '0', '10');
    await expect(post(je2)).rejects.toThrow(/DJ_DATE_OUTSIDE_PERIOD/);
  });

  it('rejects postings to header (non-postable) accounts', async () => {
    const je = await draftEntry('JE-6');
    await expect(line(je, 1, header, '10', '0')).rejects.toThrow(/DJ_ACCOUNT_NOT_POSTABLE/);
  });

  it('prevents duplicate postings via the idempotency key', async () => {
    await expect(draftEntry('JE-1')).rejects.toThrow(/journal_entries_(number|idempotency)_uq/);
  });
});

describe('reversibility: every DOWN migration restores the previous state', () => {
  it('applying all DOWN files in reverse leaves an empty public schema', async () => {
    const fresh = await createTestDatabase({ seed: false });
    try {
      const downs = readdirSync(join(MIGRATIONS_FOLDER, 'down')).filter((f) => f.endsWith('.down.sql')).sort().reverse();
      const ups = readdirSync(MIGRATIONS_FOLDER).filter((f) => f.endsWith('.sql'));
      expect(downs.length).toBe(ups.length);
      for (const f of downs) {
        const sql = readFileSync(join(MIGRATIONS_FOLDER, 'down', f), 'utf8');
        for (const stmt of sql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)) await fresh.client.exec(stmt);
      }
      const t = await fresh.client.query<{ n: number }>(`SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='public'`);
      const e = await fresh.client.query<{ n: number }>(`SELECT count(*)::int n FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE t.typtype='e' AND n.nspname='public'`);
      const fn = await fresh.client.query<{ n: number }>(`SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname LIKE 'dj_%'`);
      expect([t.rows[0]!.n, e.rows[0]!.n, fn.rows[0]!.n]).toEqual([0, 0, 0]);
    } finally {
      await fresh.close();
    }
  });
});
