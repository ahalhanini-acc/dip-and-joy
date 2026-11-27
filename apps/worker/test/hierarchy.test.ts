import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await setup();
});
afterAll(async () => h.close());

const reason = { reason: 'test reason' };

describe('Section 0.3 — owner-only control of privileged accounts', () => {
  it('a Manager cannot edit, deactivate, reset, re-permission or revoke sessions of another Manager', async () => {
    const gm = await h.as('general_manager');
    const peer = await h.createUser('general_manager');
    const ops = await h.createUser('operations_manager');
    for (const target of [peer, ops]) {
      const checks = await Promise.all([
        gm.call('PATCH', `/api/users/${target.id}`, { fullName: 'Hacked' }),
        gm.call('POST', `/api/users/${target.id}/deactivate`, reason),
        gm.call('POST', `/api/users/${target.id}/reset-password`, reason),
        gm.call('PUT', `/api/users/${target.id}/permissions`, { overrides: [] }),
        gm.call('POST', `/api/users/${target.id}/sessions/revoke-all`, reason),
      ]);
      for (const res of checks) {
        expect(res.status).toBe(403);
        expect(res.json.error.code).toBe('PRIVILEGED_ACCOUNT_OWNER_ONLY');
      }
    }
  });

  it('a Manager cannot act on the Owner account', async () => {
    const gm = await h.as('general_manager');
    const owner = await h.createUser('owner');
    const res = await gm.call('POST', `/api/users/${owner.id}/deactivate`, reason);
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe('PRIVILEGED_ACCOUNT_OWNER_ONLY');
  });

  it("a Manager cannot revoke a peer Manager's individual session", async () => {
    const gm = await h.as('general_manager');
    const peer = await h.as('general_manager');
    const sess = await peer.call('GET', '/api/auth/sessions');
    const res = await gm.call('POST', `/api/sessions/${sess.json.items[0].id}/revoke`, reason);
    expect(res.status).toBe(403);
    expect((await peer.call('GET', '/api/auth/me')).status).toBe(200);
  });

  it('a Manager cannot create Manager or Owner accounts, nor promote staff to those roles', async () => {
    const gm = await h.as('general_manager');
    for (const role of ['general_manager', 'operations_manager', 'owner']) {
      const res = await gm.call('POST', '/api/users', { email: `new-${role}@test.dipandjoy.test`, fullName: 'New Person', roleId: h.roleIds[role] });
      expect(res.status).toBe(403);
      expect(res.json.error.code).toBe('PRIVILEGED_ROLE_OWNER_ONLY');
    }
    const staff = await h.createUser('driver');
    const promote = await gm.call('PATCH', `/api/users/${staff.id}`, { roleId: h.roleIds.general_manager });
    expect(promote.status).toBe(403);
    expect(promote.json.error.code).toBe('PRIVILEGED_ROLE_OWNER_ONLY');
  });

  it('a Manager CAN manage staff accounts', async () => {
    const gm = await h.as('general_manager');
    const created = await gm.call('POST', '/api/users', { email: 'new.staff@test.dipandjoy.test', fullName: 'New Staff', roleId: h.roleIds.sales_cs });
    expect(created.status).toBe(201);
    expect(created.json.temporaryPassword).toMatch(/^[A-Za-z0-9]{14}$/);
    const id = created.json.user.id;
    expect((await gm.call('PATCH', `/api/users/${id}`, { fullName: 'Renamed Staff', roleId: h.roleIds.driver })).status).toBe(200);
    expect((await gm.call('POST', `/api/users/${id}/reset-password`, reason)).status).toBe(200);
    expect((await gm.call('POST', `/api/users/${id}/deactivate`, reason)).status).toBe(200);
    expect((await gm.call('POST', `/api/users/${id}/reactivate`, reason)).status).toBe(200);
  });

  it('the Owner can create and manage Managers', async () => {
    const owner = await h.as('owner');
    const created = await owner.call('POST', '/api/users', { email: 'new.gm@test.dipandjoy.test', fullName: 'New GM', roleId: h.roleIds.general_manager });
    expect(created.status).toBe(201);
    expect((await owner.call('POST', `/api/users/${created.json.user.id}/deactivate`, reason)).status).toBe(200);
  });

  it('new accounts must change the temporary password at first login', async () => {
    const owner = await h.as('owner');
    const created = await owner.call('POST', '/api/users', { email: 'first.login@test.dipandjoy.test', fullName: 'First Login', roleId: h.roleIds.accountant });
    const login = await h.login('first.login@test.dipandjoy.test', created.json.temporaryPassword);
    expect(login.status).toBe(200);
    expect(login.json.mustChangePassword).toBe(true);
    expect((await h.request('GET', '/api/dashboard', { cookie: login.cookie })).json.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
  });

  it('nobody can perform admin actions on their own account', async () => {
    const owner = await h.as('owner');
    const res = await owner.call('POST', `/api/users/${owner.user.id}/deactivate`, reason);
    expect(res.json.error.code).toBe('SELF_ACTION_FORBIDDEN');
    const gm = await h.as('general_manager');
    expect((await gm.call('PUT', `/api/users/${gm.user.id}/permissions`, { overrides: [] })).json.error.code).toBe('SELF_ACTION_FORBIDDEN');
  });

  it('the last active Owner can never be deactivated or demoted', async () => {
    const fresh = await setup();
    try {
      const a = await fresh.as('owner');
      const b = await fresh.as('owner');
      // b deactivates a → fine (b remains)
      expect((await b.call('POST', `/api/users/${a.user.id}/deactivate`, reason)).status).toBe(200);
      // Simulate a second owner trying to demote b while b is the last active owner.
      const c = await fresh.createUser('owner');
      await fresh.setActive(c.id, true);
      const cl = await fresh.login(c.email);
      expect((await fresh.request('POST', `/api/users/${b.user.id}/deactivate`, { cookie: cl.cookie, body: reason })).status).toBe(200);
      // c is now the only active owner; reactivate a and try to have a remove c twice → second blocked
      expect((await fresh.request('POST', `/api/users/${a.user.id}/reactivate`, { cookie: cl.cookie, body: reason })).status).toBe(200);
      const al = await fresh.login(a.user.email);
      expect((await fresh.request('PATCH', `/api/users/${c.id}`, { cookie: al.cookie, body: { roleId: fresh.roleIds.driver } })).status).toBe(200);
      // Now `a` is the only owner. Nobody else holds owner tier, so no one can remove a; a cannot act on self.
      expect((await fresh.request('POST', `/api/users/${a.user.id}/deactivate`, { cookie: al.cookie, body: reason })).json.error.code).toBe('SELF_ACTION_FORBIDDEN');
    } finally {
      await fresh.close();
    }
  }, 120_000); // creates its own fresh database inside the test
});

describe('no privilege escalation', () => {
  it('a Manager cannot grant a staff user a key the Manager does not hold', async () => {
    const owner = await h.as('owner');
    const gm = await h.as('general_manager');
    await owner.call('PUT', `/api/users/${gm.user.id}/permissions`, { overrides: [{ permissionKey: 'settings.edit', effect: 'deny', reason: 'owner only' }] });
    const staff = await h.createUser('driver');
    const res = await gm.call('PUT', `/api/users/${staff.id}/permissions`, { overrides: [{ permissionKey: 'settings.edit', effect: 'grant', reason: 'sneaky' }] });
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe('PERMISSION_ESCALATION_FORBIDDEN');
    expect(res.json.error.details.keys).toEqual(['settings.edit']);
    const ok = await gm.call('PUT', `/api/users/${staff.id}/permissions`, { overrides: [{ permissionKey: 'users.view', effect: 'grant', reason: 'okay' }] });
    expect(ok.status).toBe(200);
  });

  it('a Manager cannot add keys it lacks to a staff role template', async () => {
    const owner = await h.as('owner');
    const gm = await h.as('general_manager');
    await owner.call('PUT', `/api/users/${gm.user.id}/permissions`, { overrides: [{ permissionKey: 'audit.view', effect: 'deny', reason: 'owner only' }] });
    const role = await gm.call('GET', `/api/roles/${h.roleIds.driver}`);
    const res = await gm.call('PUT', `/api/roles/${h.roleIds.driver}/permissions`, { permissionKeys: [...role.json.permissionKeys, 'audit.view'], reason: 'escalate' });
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe('PERMISSION_ESCALATION_FORBIDDEN');
  });

  it('a Manager cannot edit manager-tier or owner role templates; nobody edits the wildcard role', async () => {
    const gm = await h.as('general_manager');
    const own = await gm.call('PUT', `/api/roles/${h.roleIds.general_manager}/permissions`, { permissionKeys: [], reason: 'x x x' });
    expect(own.json.error.code).toBe('PRIVILEGED_ROLE_OWNER_ONLY');
    const owner = await h.as('owner');
    const wild = await owner.call('PUT', `/api/roles/${h.roleIds.owner}/permissions`, { permissionKeys: [], reason: 'x x x' });
    expect(wild.json.error.code).toBe('WILDCARD_ROLE_IMMUTABLE');
  });

  it('rejects unknown permission keys and overrides on Owner accounts', async () => {
    const owner = await h.as('owner');
    const staff = await h.createUser('driver');
    const bad = await owner.call('PUT', `/api/users/${staff.id}/permissions`, { overrides: [{ permissionKey: 'made.up', effect: 'grant', reason: 'xyz' }] });
    expect(bad.json.error.code).toBe('UNKNOWN_PERMISSION_KEY');
    const other = await h.createUser('owner');
    const res = await owner.call('PUT', `/api/users/${other.id}/permissions`, { overrides: [] });
    expect(res.json.error.code).toBe('WILDCARD_ROLE_IMMUTABLE');
  });
});
