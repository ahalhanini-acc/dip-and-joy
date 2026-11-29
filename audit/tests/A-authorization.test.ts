/**
 * AUDIT Section 20 / 0.3 A+B / addenda I+J — authorization tested by DIRECT API calls against the real Hono app
 * on PGlite (real Postgres 17, in memory). Expected results are written from the spec, not from the code.
 */
import { PERMISSION_KEYS, PERMISSIONS } from '@dj/shared';
import { auditLogs, roles, sessions } from '@dj/db';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { ROUTE_REGISTRY } from '../../apps/worker/src/lib/registry';
import { type Harness, setup } from '../../apps/worker/test/helpers';

const ROLE_KEYS = ['owner', 'general_manager', 'operations_manager', 'sales_cs', 'warehouse_keeper', 'accountant', 'hr_officer', 'event_supervisor', 'event_employee', 'driver'];
const FAKE_ID = '00000000-0000-4000-8000-000000000000';
const fill = (p: string) => p.replace(/:[a-zA-Z]+/g, FAKE_ID);

let h: Harness;
beforeAll(async () => {
  h = await setup();
});

describe('A1 every non-public route rejects unauthenticated callers', () => {
  it('401 for all authenticated/permission routes', async () => {
    const bad: string[] = [];
    for (const r of ROUTE_REGISTRY.filter((x) => x.access.kind !== 'public')) {
      const res = await h.request(r.method, fill(r.path), { body: r.method === 'GET' ? undefined : {} });
      if (res.status !== 401) bad.push(`${r.method} ${r.path} → ${res.status}`);
    }
    expect(bad).toEqual([]);
  });
});

describe('A2 per-role matrix: every permission route returns 403 to each of the 10 roles lacking its key', () => {
  for (const roleKey of ROLE_KEYS) {
    it(`role ${roleKey}`, async () => {
      const u = await h.as(roleKey);
      const me = await u.call('GET', '/api/auth/me');
      const held = new Set<string>(me.json.permissions);
      const wildcard = me.json.user.wildcard;
      const leaks: string[] = [];
      for (const r of ROUTE_REGISTRY) {
        if (r.access.kind !== 'permission') continue;
        if (wildcard || held.has(r.access.key)) continue;
        const res = await u.call(r.method, fill(r.path), r.method === 'GET' ? undefined : {});
        if (res.status !== 403) leaks.push(`${r.method} ${r.path} [${r.access.key}] → ${res.status}`);
      }
      expect(leaks).toEqual([]);
    });
  }
});

describe('A3 Section 0.3 — Manager cannot control peer Managers or the Owner (direct API)', () => {
  let gm: Awaited<ReturnType<Harness['as']>>;
  let gm2: Awaited<ReturnType<Harness['createUser']>>;
  let ops: Awaited<ReturnType<Harness['createUser']>>;
  let owner: Awaited<ReturnType<Harness['createUser']>>;
  let staff: Awaited<ReturnType<Harness['createUser']>>;
  beforeAll(async () => {
    gm = await h.as('general_manager');
    gm2 = await h.createUser('general_manager');
    ops = await h.createUser('operations_manager');
    owner = await h.createUser('owner');
    staff = await h.createUser('driver');
  });

  const attempts = () => {
    const reason = { reason: 'audit attempt' };
    const list: [string, string, string, unknown][] = [];
    for (const [label, t] of [
      ['peer GM', gm2],
      ['ops manager', ops],
      ['Owner', owner],
    ] as const) {
      list.push(
        [`edit ${label}`, 'PATCH', `/api/users/${t.id}`, { fullName: 'Hacked Name' }],
        [`demote ${label} to driver`, 'PATCH', `/api/users/${t.id}`, { roleId: h.roleIds.driver }],
        [`deactivate ${label}`, 'POST', `/api/users/${t.id}/deactivate`, reason],
        [`reset password of ${label}`, 'POST', `/api/users/${t.id}/reset-password`, reason],
        [`reset MFA of ${label}`, 'POST', `/api/users/${t.id}/mfa/reset`, reason],
        [`set permission overrides of ${label}`, 'PUT', `/api/users/${t.id}/permissions`, { overrides: [{ permissionKey: 'customers.view', effect: 'deny', reason: 'x' }] }],
        [`revoke all sessions of ${label}`, 'POST', `/api/users/${t.id}/sessions/revoke-all`, reason],
      );
    }
    return list;
  };

  it('every privileged-account action by a GM is refused with 403 and changes nothing', async () => {
    const accepted: string[] = [];
    for (const [label, method, path, body] of attempts()) {
      const res = await gm.call(method, path, body);
      if (res.status !== 403) accepted.push(`${label} → ${res.status} ${JSON.stringify(res.json)?.slice(0, 80)}`);
    }
    expect(accepted).toEqual([]);
    const after = await h.db.select().from((await import('@dj/db')).users).where(eq((await import('@dj/db')).users.id, gm2.id));
    expect(after[0]!.fullName).toBe(gm2.fullName);
    expect(after[0]!.isActive).toBe(true);
  });

  it('GM cannot create Owner- or Manager-tier accounts', async () => {
    for (const rk of ['owner', 'general_manager', 'operations_manager']) {
      const res = await gm.call('POST', '/api/users', { email: `audit-${rk}@x.test`, fullName: 'Audit New', roleId: h.roleIds[rk], locale: 'ar' });
      expect(res.status, rk).toBe(403);
    }
  });

  it('GM cannot promote a staff account to a Manager/Owner role', async () => {
    for (const rk of ['owner', 'general_manager', 'operations_manager']) {
      const res = await gm.call('PATCH', `/api/users/${staff.id}`, { roleId: h.roleIds[rk] });
      expect(res.status, rk).toBe(403);
    }
  });

  it('GM cannot edit Manager/Owner role templates; nobody can edit the Owner wildcard role', async () => {
    for (const rk of ['owner', 'general_manager', 'operations_manager']) {
      const res = await gm.call('PUT', `/api/roles/${h.roleIds[rk]}/permissions`, { permissionKeys: ['dashboard.view'], reason: 'audit' });
      expect(res.status, rk).toBe(403);
    }
    const o = await h.as('owner');
    const res = await o.call('PUT', `/api/roles/${h.roleIds.owner}/permissions`, { permissionKeys: [], reason: 'audit' });
    expect(res.status).toBe(403);
  });

  it('no self-administration: GM cannot change own role/permissions/status', async () => {
    for (const [m, p, b] of [
      ['PATCH', `/api/users/${gm.user.id}`, { fullName: 'Self' }],
      ['PUT', `/api/users/${gm.user.id}/permissions`, { overrides: [{ permissionKey: 'accounting.periods.manage', effect: 'grant', reason: 'x' }] }],
      ['POST', `/api/users/${gm.user.id}/deactivate`, { reason: 'x' }],
    ] as const) {
      const res = await gm.call(m, p, b);
      expect(res.status, p).toBe(403);
    }
  });

  it('no escalation: GM cannot grant keys excluded from GM (accounting.periods.manage) to a staff user or staff role', async () => {
    const r1 = await gm.call('PUT', `/api/users/${staff.id}/permissions`, { overrides: [{ permissionKey: 'accounting.periods.manage', effect: 'grant', reason: 'audit' }] });
    expect(r1.status).toBe(403);
    const r2 = await gm.call('PUT', `/api/roles/${h.roleIds.accountant}/permissions`, { permissionKeys: ['accounting.periods.manage'], reason: 'audit' });
    expect(r2.status).toBe(403);
  });

  it('GM cannot revoke an individual session belonging to the Owner', async () => {
    const o = await h.login(owner.email);
    expect(o.status).toBe(200);
    const [s] = await h.db.select().from(sessions).where(eq(sessions.userId, owner.id));
    const res = await gm.call('POST', `/api/sessions/${s!.id}/revoke`, { reason: 'audit' });
    expect(res.status).toBe(403);
  });

  it('Owner CAN do these actions (positive control) and each leaves an audit record', async () => {
    const o = await h.as('owner');
    const t = await h.createUser('general_manager');
    expect((await o.call('PATCH', `/api/users/${t.id}`, { fullName: 'Renamed By Owner' })).status).toBe(200);
    expect((await o.call('POST', `/api/users/${t.id}/deactivate`, { reason: 'audit owner control' })).status).toBe(200);
    const rows = await h.db.select().from(auditLogs).where(eq(auditLogs.entityId, t.id));
    expect(rows.map((r) => r.action).sort()).toEqual(['user.deactivated', 'user.updated']);
  });
});

describe('A4 escalation through ROLE ASSIGNMENT by a non-manager admin', () => {
  it('a staff user given users.edit can move another staff user into a staff role holding keys the actor lacks (FINDING if 200)', async () => {
    const o = await h.as('owner');
    const hr = await h.as('hr_officer');
    const meBefore = await hr.call('GET', '/api/auth/me');
    const hrHeld = new Set<string>(meBefore.json.permissions);
    // Owner grants HR the account-edit key only.
    const grants = ['users.view', 'users.edit'].filter((k) => !hrHeld.has(k)).map((k) => ({ permissionKey: k, effect: 'grant', reason: 'audit' }));
    expect((await o.call('PUT', `/api/users/${hr.user.id}/permissions`, { overrides: grants })).status).toBe(200);
    const victim = await h.createUser('driver');
    const acc = await o.call('GET', `/api/roles/${h.roleIds.accountant}`);
    const accountantOnly = (acc.json.permissionKeys as string[]).filter((k) => !hrHeld.has(k));
    expect(accountantOnly.length).toBeGreaterThan(0); // accountant role holds keys HR does not
    const res = await hr.call('PATCH', `/api/users/${victim.id}`, { roleId: h.roleIds.accountant });
    // Spec 0.2/0.3 + CLAUDE.md §8: "non-owners only grant/remove keys they hold". Assigning a role IS granting its keys.
    console.log('A4_RESULT', JSON.stringify({ status: res.status, keysGrantedNotHeld: accountantOnly.length, sample: accountantOnly.slice(0, 8) }));
    expect(res.status).toBe(403); // FIXED on fix/phase-a (DJ-AUDIT-0003): was 200 at audit time
  });
});

describe('A5 IDOR / cross-user access on authenticated-only routes', () => {
  it('cannot revoke another user’s session via /api/auth/sessions/:id/revoke', async () => {
    const a = await h.as('driver');
    const b = await h.as('sales_cs');
    const [sb] = await h.db.select().from(sessions).where(eq(sessions.userId, b.user.id));
    const res = await a.call('POST', `/api/auth/sessions/${sb!.id}/revoke`, {});
    expect(res.status).toBe(404);
    expect((await b.call('GET', '/api/auth/me')).status).toBe(200);
  });

  it('permission removal and deactivation take effect on the very next request (no cached session perms)', async () => {
    const o = await h.as('owner');
    const s = await h.as('sales_cs');
    expect((await s.call('GET', '/api/customers')).status).toBe(200);
    expect((await o.call('PUT', `/api/users/${s.user.id}/permissions`, { overrides: [{ permissionKey: 'customers.view', effect: 'deny', reason: 'audit' }] })).status).toBe(200);
    expect((await s.call('GET', '/api/customers')).status).toBe(403);
    expect((await o.call('POST', `/api/users/${s.user.id}/deactivate`, { reason: 'audit' })).status).toBe(200);
    expect((await s.call('GET', '/api/auth/me')).status).toBe(401);
  });
});

describe('A6 catalog integrity', () => {
  it('catalog key count and keys never enforced anywhere in the Worker', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const dir = join(import.meta.dirname, '..', '..', 'apps', 'worker', 'src');
    const src: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(d, e.name));
        else src.push(readFileSync(join(d, e.name), 'utf8'));
      }
    };
    walk(dir);
    const all = src.join('\n');
    // DJ-AUDIT-0009 fixed: orders.view_financials is enforced; customers.merge and reports.budget.view are deprecated.
    const deprecated = new Set(PERMISSIONS.filter((p) => 'deprecated' in p && p.deprecated).map((p) => p.key));
    const never = PERMISSION_KEYS.filter((k) => !deprecated.has(k) && !all.includes(`'${k}'`));
    expect(PERMISSION_KEYS.length).toBe(178);
    expect([...deprecated].sort()).toEqual(['customers.merge', 'reports.budget.view']);
    expect(never).toEqual([]);
    // roles table holds the templates
    expect((await h.db.select().from(roles)).length).toBeGreaterThanOrEqual(10);
  });
});
