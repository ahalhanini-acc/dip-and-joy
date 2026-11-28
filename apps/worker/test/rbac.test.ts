import { PERMISSION_KEYS } from '@dj/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ROUTE_REGISTRY } from '../src/lib/registry';
import { setup, type Harness } from './helpers';
import { rolePermissions } from '@dj/db';

let h: Harness;
beforeAll(async () => {
  h = await setup();
});
afterAll(async () => h.close());

const FAKE_ID = '00000000-0000-4000-8000-000000000000';
const concrete = (path: string) => path.replace(/:[a-zA-Z]+/g, FAKE_ID);
const protectedRoutes = () => ROUTE_REGISTRY.filter((r) => r.access.kind !== 'public');
const permissionRoutes = () => ROUTE_REGISTRY.filter((r) => r.access.kind === 'permission');

describe('route registry', () => {
  it('covers the Phase 1 API and every route declares a valid access level', () => {
    expect(ROUTE_REGISTRY.length).toBeGreaterThanOrEqual(25);
    for (const r of ROUTE_REGISTRY) {
      if (r.access.kind === 'permission') expect(PERMISSION_KEYS).toContain(r.access.key);
    }
    const publicRoutes = ROUTE_REGISTRY.filter((r) => r.access.kind === 'public').map((r) => `${r.method} ${r.path}`);
    // Explicit allowlist: any new public route must be added here deliberately.
    expect(publicRoutes.sort()).toEqual(['GET /api/health', 'GET /api/public/feedback/:token', 'GET /api/public/pages/:slug', 'GET /api/public/quotations/:token', 'GET /api/public/site', 'POST /api/auth/login', 'POST /api/auth/mfa/verify', 'POST /api/public/feedback/:token', 'POST /api/public/quotations/:token/accept', 'POST /api/public/quotations/:token/reject', 'POST /api/public/quote-requests']);
  });
});

describe('unauthenticated access (smoke check 0.7)', () => {
  it('every protected route returns 401 without a session', async () => {
    const results: string[] = [];
    for (const r of protectedRoutes()) {
      const res = await h.request(r.method, concrete(r.path), { body: r.method === 'GET' ? undefined : {} });
      if (res.status !== 401) results.push(`${r.method} ${r.path} → ${res.status}`);
    }
    expect(results).toEqual([]);
  });

  it('a forged cookie is treated as unauthenticated', async () => {
    const res = await h.request('GET', '/api/users', { cookie: 'dj_sid=' + 'A'.repeat(43) });
    expect(res.status).toBe(401);
  });
});

describe('backend permission enforcement (acceptance test 27)', () => {
  it('a user whose role holds no keys gets 403 on EVERY permission-gated route', async () => {
    const role = await h.createEmptyRole();
    const { call } = await h.as('driver', { roleId: role.id });
    const wrong: string[] = [];
    for (const r of permissionRoutes()) {
      const res = await call(r.method, concrete(r.path), r.method === 'GET' ? undefined : {});
      if (res.status !== 403 || res.json?.error?.code !== 'FORBIDDEN') wrong.push(`${r.method} ${r.path} → ${res.status}`);
    }
    expect(wrong).toEqual([]);
  });

  it('granting exactly one key opens exactly the routes guarded by that key', async () => {
    const keys = [...new Set(permissionRoutes().map((r) => (r.access as { key: string }).key))];
    for (const key of keys) {
      const role = await h.createEmptyRole();
      await h.db.insert(rolePermissions).values({ roleId: role.id, permissionKey: key });
      const { call } = await h.as('driver', { roleId: role.id });
      for (const r of permissionRoutes()) {
        const res = await call(r.method, concrete(r.path), r.method === 'GET' ? undefined : {});
        const guardedByKey = (r.access as { key: string }).key === key;
        const denied = res.status === 403 && res.json?.error?.code === 'FORBIDDEN';
        expect(denied, `${key}: ${r.method} ${r.path} → ${res.status}`).toBe(!guardedByKey);
      }
    }
  }, 900_000); // ~keys × routes requests (172 keys × ~330 routes); grows every phase — budget, not an assertion

  it('a per-user DENY override removes a role key immediately', async () => {
    const gm = await h.as('general_manager');
    expect((await gm.call('GET', '/api/audit-logs')).status).toBe(200);
    const owner = await h.as('owner');
    const res = await owner.call('PUT', `/api/users/${gm.user.id}/permissions`, {
      overrides: [{ permissionKey: 'audit.view', effect: 'deny', reason: 'test restriction' }],
    });
    expect(res.status).toBe(200);
    expect((await gm.call('GET', '/api/audit-logs')).status).toBe(403);
  });

  it('a per-user GRANT override adds a key to a staff user', async () => {
    const driver = await h.as('driver');
    expect((await driver.call('GET', '/api/users')).status).toBe(403);
    const owner = await h.as('owner');
    await owner.call('PUT', `/api/users/${driver.user.id}/permissions`, { overrides: [{ permissionKey: 'users.view', effect: 'grant', reason: 'covering' }] });
    expect((await driver.call('GET', '/api/users')).status).toBe(200);
  });

  it('removing a key from a role takes effect on the next request (no stale permissions)', async () => {
    const hr = await h.as('hr_officer');
    expect((await hr.call('GET', '/api/users')).status).toBe(200);
    const owner = await h.as('owner');
    const role = await owner.call('GET', `/api/roles/${h.roleIds.hr_officer}`);
    const keys = role.json.permissionKeys.filter((k: string) => k !== 'users.view');
    expect((await owner.call('PUT', `/api/roles/${h.roleIds.hr_officer}/permissions`, { permissionKeys: keys, reason: 'tighten' })).status).toBe(200);
    expect((await hr.call('GET', '/api/users')).status).toBe(403);
  });
});
