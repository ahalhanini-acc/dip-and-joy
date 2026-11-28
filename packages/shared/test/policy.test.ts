import { describe, expect, it } from 'vitest';
import { type Actor, canAssignRole, canChangePermissionKeys, canEditRole, canManageAccount, canMoveBetweenRoles, hasPermission } from '../src';

const owner: Actor = { userId: 'o1', tier: 'owner', wildcard: true, permissions: new Set() };
const gm: Actor = { userId: 'm1', tier: 'manager', wildcard: false, permissions: new Set(['users.edit', 'users.view']) };
const staffAdmin: Actor = { userId: 's1', tier: 'staff', wildcard: false, permissions: new Set(['users.edit']) };

describe('policy: Section 0.3 privileged-account control', () => {
  it('Owner can manage managers, staff and other owners', () => {
    expect(canManageAccount(owner, { userId: 'm1', tier: 'manager' }).ok).toBe(true);
    expect(canManageAccount(owner, { userId: 's1', tier: 'staff' }).ok).toBe(true);
    expect(canManageAccount(owner, { userId: 'o2', tier: 'owner' }).ok).toBe(true);
  });

  it('a Manager cannot act on another Manager (peer control forbidden)', () => {
    expect(canManageAccount(gm, { userId: 'm2', tier: 'manager' })).toEqual({ ok: false, code: 'PRIVILEGED_ACCOUNT_OWNER_ONLY' });
  });

  it('a Manager cannot act on an Owner', () => {
    expect(canManageAccount(gm, { userId: 'o1', tier: 'owner' })).toEqual({ ok: false, code: 'PRIVILEGED_ACCOUNT_OWNER_ONLY' });
  });

  it('a Manager can manage staff', () => {
    expect(canManageAccount(gm, { userId: 's9', tier: 'staff' }).ok).toBe(true);
  });

  it('staff with user keys still cannot touch privileged accounts', () => {
    expect(canManageAccount(staffAdmin, { userId: 'm1', tier: 'manager' }).ok).toBe(false);
    expect(canManageAccount(staffAdmin, { userId: 'o1', tier: 'owner' }).ok).toBe(false);
  });

  it('nobody performs admin actions on their own account (incl. owner)', () => {
    expect(canManageAccount(owner, { userId: 'o1', tier: 'owner' })).toEqual({ ok: false, code: 'SELF_ACTION_FORBIDDEN' });
    expect(canManageAccount(gm, { userId: 'm1', tier: 'manager' })).toEqual({ ok: false, code: 'SELF_ACTION_FORBIDDEN' });
  });

  it('only the Owner may assign owner/manager-tier roles', () => {
    expect(canAssignRole(gm, { tier: 'manager', wildcard: false }).ok).toBe(false);
    expect(canAssignRole(gm, { tier: 'owner', wildcard: true }).ok).toBe(false);
    expect(canAssignRole(gm, { tier: 'staff', wildcard: false }).ok).toBe(true);
    expect(canAssignRole(owner, { tier: 'manager', wildcard: false }).ok).toBe(true);
    expect(canAssignRole(owner, { tier: 'owner', wildcard: true }).ok).toBe(true);
  });

  it('no privilege escalation: non-owners can only change keys they hold', () => {
    expect(canChangePermissionKeys(gm, ['users.edit']).ok).toBe(true);
    expect(canChangePermissionKeys(gm, ['users.edit', 'settings.edit', 'audit.view'])).toEqual({
      ok: false,
      code: 'PERMISSION_ESCALATION_FORBIDDEN',
      detail: ['audit.view', 'settings.edit'],
    });
    expect(canChangePermissionKeys(owner, ['anything']).ok).toBe(true);
  });

  it('role editing: wildcard immutable; privileged roles owner-only', () => {
    expect(canEditRole(owner, { tier: 'owner', wildcard: true })).toEqual({ ok: false, code: 'WILDCARD_ROLE_IMMUTABLE' });
    expect(canEditRole(owner, { tier: 'manager', wildcard: false }).ok).toBe(true);
    expect(canEditRole(gm, { tier: 'manager', wildcard: false })).toEqual({ ok: false, code: 'PRIVILEGED_ROLE_OWNER_ONLY' });
    expect(canEditRole(gm, { tier: 'staff', wildcard: false }).ok).toBe(true);
  });

  it('hasPermission: wildcard holds everything; others only explicit keys', () => {
    expect(hasPermission(owner, 'settings.edit')).toBe(true);
    expect(hasPermission(gm, 'users.edit')).toBe(true);
    expect(hasPermission(gm, 'settings.edit')).toBe(false);
  });
});

describe('role moves obey the no-escalation rule (DJ-AUDIT-0003)', () => {
  const staffAdmin = { userId: 'a', tier: 'staff' as const, wildcard: false, permissions: new Set(['users.edit', 'orders.view']) };
  const owner = { userId: 'o', tier: 'owner' as const, wildcard: true, permissions: new Set<string>() };
  it('refuses a move that grants or removes keys the actor does not hold, listing them', () => {
    expect(canMoveBetweenRoles(staffAdmin, ['orders.view'], ['orders.view', 'accounting.journal.post'])).toEqual({ ok: false, code: 'PERMISSION_ESCALATION_FORBIDDEN', detail: ['accounting.journal.post'] });
    expect(canMoveBetweenRoles(staffAdmin, ['orders.view', 'payroll.post'], ['orders.view'])).toEqual({ ok: false, code: 'PERMISSION_ESCALATION_FORBIDDEN', detail: ['payroll.post'] });
  });
  it('allows moves that only touch held keys, and anything for the wildcard Owner', () => {
    expect(canMoveBetweenRoles(staffAdmin, [], ['orders.view'])).toEqual({ ok: true });
    expect(canMoveBetweenRoles(owner, [], ['accounting.periods.manage'])).toEqual({ ok: true });
  });
});
