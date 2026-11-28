import type { RoleTier } from './roles';

/**
 * Pure authorization policy (Section 0.2 / 0.3). The Worker enforces these on every request;
 * the frontend may use them only to decide what to SHOW — never as the security boundary.
 */

export interface Actor {
  readonly userId: string;
  readonly tier: RoleTier;
  /** Only the Owner role is wildcard. */
  readonly wildcard: boolean;
  readonly permissions: ReadonlySet<string>;
}

export interface TargetAccount {
  readonly userId: string;
  readonly tier: RoleTier;
}

export interface RoleRef {
  readonly tier: RoleTier;
  readonly wildcard: boolean;
}

export type PolicyErrorCode =
  | 'SELF_ACTION_FORBIDDEN'
  | 'PRIVILEGED_ACCOUNT_OWNER_ONLY'
  | 'PRIVILEGED_ROLE_OWNER_ONLY'
  | 'WILDCARD_ROLE_IMMUTABLE'
  | 'PERMISSION_ESCALATION_FORBIDDEN';

export type Decision = { ok: true } | { ok: false; code: PolicyErrorCode; detail?: readonly string[] };

const ALLOW: Decision = { ok: true };
const deny = (code: PolicyErrorCode, detail?: readonly string[]): Decision =>
  detail ? { ok: false, code, detail } : { ok: false, code };

export function hasPermission(actor: Actor, key: string): boolean {
  return actor.wildcard || actor.permissions.has(key);
}

const isPrivileged = (tier: RoleTier) => tier === 'owner' || tier === 'manager';

/**
 * May `actor` perform an administrative action on `target`'s account
 * (edit, deactivate, reset password, change permissions, revoke sessions)?
 * The caller must ALSO check the action's own permission key.
 */
export function canManageAccount(actor: Actor, target: TargetAccount): Decision {
  // Admin actions on one's own account are not allowed (use the self-service account page instead).
  // This blocks self-escalation and accidental self-lockout.
  if (actor.userId === target.userId) return deny('SELF_ACTION_FORBIDDEN');
  // Section 0.3: only the Owner may act on Owner- or Manager-tier accounts. Managers cannot act on peers.
  if (isPrivileged(target.tier) && actor.tier !== 'owner') return deny('PRIVILEGED_ACCOUNT_OWNER_ONLY');
  return ALLOW;
}

/** May `actor` give a user this role (on create or role change)? */
export function canAssignRole(actor: Actor, role: RoleRef): Decision {
  if ((role.wildcard || isPrivileged(role.tier)) && actor.tier !== 'owner') {
    return deny('PRIVILEGED_ROLE_OWNER_ONLY');
  }
  return ALLOW;
}

/**
 * No privilege escalation: a non-owner may only grant or remove permission keys they themselves hold.
 * `changedKeys` = keys being added OR removed.
 */
export function canChangePermissionKeys(actor: Actor, changedKeys: Iterable<string>): Decision {
  if (actor.wildcard) return ALLOW;
  const missing = [...changedKeys].filter((k) => !actor.permissions.has(k));
  return missing.length ? deny('PERMISSION_ESCALATION_FORBIDDEN', missing.sort()) : ALLOW;
}

/** May `actor` edit this role's permission template? (caller also checks `roles.manage`) */
export function canEditRole(actor: Actor, role: RoleRef): Decision {
  if (role.wildcard) return deny('WILDCARD_ROLE_IMMUTABLE');
  if (isPrivileged(role.tier) && actor.tier !== 'owner') return deny('PRIVILEGED_ROLE_OWNER_ONLY');
  return ALLOW;
}

/**
 * Moving a user from one role to another grants the new role's keys and removes the old role's keys
 * (DJ-AUDIT-0003). The same no-escalation rule as direct overrides applies to every key that changes.
 * For a new account `fromKeys` is empty. Wildcard roles are represented by the full catalog.
 */
export function canMoveBetweenRoles(actor: Actor, fromKeys: Iterable<string>, toKeys: Iterable<string>): Decision {
  const from = new Set(fromKeys);
  const to = new Set(toKeys);
  const changed = [...[...to].filter((k) => !from.has(k)), ...[...from].filter((k) => !to.has(k))];
  return canChangePermissionKeys(actor, changed);
}
