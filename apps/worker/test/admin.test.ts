import { CURRENT_PHASE, PERMISSIONS } from '@dj/shared';
import { auditLogs } from '@dj/db';
import { desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await setup();
});
afterAll(async () => h.close());

describe('settings', () => {
  it('lists settings with JOD / 3 decimals / Asia/Amman read-only', async () => {
    const owner = await h.as('owner');
    const res = await owner.call('GET', '/api/settings');
    const byKey = Object.fromEntries(res.json.items.map((i: { key: string }) => [i.key, i]));
    expect(byKey['localization.currency']).toMatchObject({ value: 'JOD', readOnly: true });
    expect(byKey['localization.currency_decimals']).toMatchObject({ value: 3, readOnly: true });
    expect(byKey['localization.timezone']).toMatchObject({ value: 'Asia/Amman', readOnly: true });
    expect(byKey['localization.default_locale'].value).toBe('ar');
  });

  it('updates editable settings with an audit trail including before/after and reason', async () => {
    const owner = await h.as('owner');
    const res = await owner.call('PATCH', '/api/settings', { values: { 'company.phone': '+962790000000', 'security.login_max_failures': 6 }, reason: 'initial setup' });
    expect(res.status).toBe(200);
    expect(res.json.changed.sort()).toEqual(['company.phone', 'security.login_max_failures']);
    const [log] = await h.db.select().from(auditLogs).where(eq(auditLogs.action, 'settings.updated')).orderBy(desc(auditLogs.occurredAt)).limit(1);
    expect(log!.summary).toBe('initial setup');
    expect(log!.after).toMatchObject({ 'company.phone': '+962790000000', 'security.login_max_failures': 6 });
    expect(log!.before).toMatchObject({ 'company.phone': '' });
    expect(log!.actorUserId).toBe(owner.user.id);
  });

  it('rejects read-only, unknown and invalid settings', async () => {
    const owner = await h.as('owner');
    expect((await owner.call('PATCH', '/api/settings', { values: { 'localization.currency': 'USD' }, reason: 'try' })).json.error.code).toBe('SETTING_READ_ONLY');
    expect((await owner.call('PATCH', '/api/settings', { values: { 'nope.key': 1 }, reason: 'try' })).json.error.code).toBe('UNKNOWN_SETTING');
    expect((await owner.call('PATCH', '/api/settings', { values: { 'security.login_max_failures': 1 }, reason: 'try' })).json.error.code).toBe('VALIDATION_FAILED');
    expect((await owner.call('PATCH', '/api/settings', { values: { 'company.phone': '1' } })).status).toBe(400);
  });

  it('staff without settings.edit cannot change settings', async () => {
    const acc = await h.as('accountant');
    expect((await acc.call('PATCH', '/api/settings', { values: { 'company.phone': '1' }, reason: 'try it' })).status).toBe(403);
  });
});

describe('audit trail for user administration', () => {
  it('records user creation, role change, password reset and deactivation — without secrets', async () => {
    const owner = await h.as('owner');
    const created = await owner.call('POST', '/api/users', { email: 'audited@test.dipandjoy.test', fullName: 'Audited Person', roleId: h.roleIds.driver });
    const id = created.json.user.id;
    await owner.call('PATCH', `/api/users/${id}`, { roleId: h.roleIds.sales_cs });
    const reset = await owner.call('POST', `/api/users/${id}/reset-password`, { reason: 'forgot it' });
    await owner.call('POST', `/api/users/${id}/deactivate`, { reason: 'left company' });
    const res = await owner.call('GET', `/api/audit-logs?entityType=user&entityId=${id}`);
    expect(res.status).toBe(200);
    const actions = res.json.items.map((i: { action: string }) => i.action);
    expect(actions).toEqual(expect.arrayContaining(['user.created', 'user.role_changed', 'user.password_reset', 'user.deactivated']));
    const roleChange = res.json.items.find((i: { action: string }) => i.action === 'user.role_changed');
    expect(roleChange.before.role).toBe('driver');
    expect(roleChange.after.role).toBe('sales_cs');
    const dump = JSON.stringify(await h.db.select().from(auditLogs));
    expect(dump).not.toContain(created.json.temporaryPassword);
    expect(dump).not.toContain(reset.json.temporaryPassword);
    expect(dump).not.toContain('pbkdf2');
  });

  it('role permission changes are audited with added/removed keys', async () => {
    const owner = await h.as('owner');
    const role = await owner.call('GET', `/api/roles/${h.roleIds.driver}`);
    await owner.call('PUT', `/api/roles/${h.roleIds.driver}/permissions`, { permissionKeys: [...role.json.permissionKeys, 'calendar.view'], reason: 'drivers see calendar' });
    const res = await owner.call('GET', `/api/audit-logs?entityType=role&entityId=${h.roleIds.driver}`);
    expect(res.json.items[0].metadata).toMatchObject({ added: ['calendar.view'], removed: [] });
    expect(res.json.items[0].summary).toBe('drivers see calendar');
  });
});

describe('catalog & roles API', () => {
  it('exposes the full catalog with phase/active flags and the 10 roles', async () => {
    const owner = await h.as('owner');
    const cat = await owner.call('GET', '/api/permissions');
    expect(cat.json.items.length).toBe(PERMISSIONS.length);
    expect(cat.json.items.filter((p: { active: boolean }) => p.active).length).toBe(PERMISSIONS.filter((p) => p.phase <= CURRENT_PHASE && !('deprecated' in p && p.deprecated)).length); // DJ-AUDIT-0009: 2 keys deprecated
    const roles = await owner.call('GET', '/api/roles');
    expect(roles.json.items).toHaveLength(10);
    expect(roles.json.items.find((r: { key: string }) => r.key === 'owner').canEdit).toBe(false);
  });

  it('dashboard returns only real figures, gated per permission', async () => {
    const owner = await h.as('owner');
    const d = await owner.call('GET', '/api/dashboard');
    expect(d.json.widgets.activeUsers).toBeGreaterThan(0);
    expect(typeof d.json.widgets.activeSessions).toBe('number');
    const driver = await h.as('driver');
    const dd = await driver.call('GET', '/api/dashboard');
    expect(dd.status).toBe(200);
    expect(dd.json.widgets).toEqual({});
  });

  it('users list supports search, status filter and pagination', async () => {
    const owner = await h.as('owner');
    await h.createUser('driver', { email: 'findme.zzz@test.dipandjoy.test' });
    const res = await owner.call('GET', '/api/users?search=findme.zzz&pageSize=5');
    expect(res.json.total).toBe(1);
    expect(res.json.items[0].email).toBe('findme.zzz@test.dipandjoy.test');
    expect((await owner.call('GET', '/api/users?pageSize=1000')).status).toBe(400);
  });
});
