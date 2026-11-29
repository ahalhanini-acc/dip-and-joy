import type { Database } from '@dj/db';
import { permissions, rolePermissions, userPermissionOverrides } from '@dj/db';
import { PERMISSION_KEYS, isPermissionKey } from '@dj/shared';
import { and, eq, isNull } from 'drizzle-orm';

export interface EffectivePermissions {
  roleKeys: string[];
  grants: string[];
  denies: string[];
  effective: string[];
}

/**
 * Effective permissions = role template keys ∪ user grants − user denies, excluding deprecated keys.
 * Loaded from the database on EVERY request, so revocations take effect immediately.
 * The wildcard (Owner) role implicitly holds every active catalog key.
 */
/** Role keys ∪ grants − denies (wildcard: every active key, overrides ignored). Shared by the one-query session load. */
export function combineEffective(wildcard: boolean, roleKeys: readonly string[], overrides: readonly { key: string; effect: string }[]): EffectivePermissions {
  if (wildcard) {
    const keys = roleKeys.filter(isPermissionKey);
    return { roleKeys: keys, grants: [], denies: [], effective: keys.length ? keys : [...PERMISSION_KEYS] };
  }
  const grants = overrides.filter((r) => r.effect === 'grant').map((r) => r.key);
  const denies = overrides.filter((r) => r.effect === 'deny').map((r) => r.key);
  const set = new Set([...roleKeys, ...grants]);
  for (const d of denies) set.delete(d);
  return { roleKeys: [...roleKeys].sort(), grants: grants.sort(), denies: denies.sort(), effective: [...set].sort() };
}

export async function loadEffectivePermissions(db: Database, userId: string, roleId: string, wildcard: boolean): Promise<EffectivePermissions> {
  if (wildcard) {
    const active = await db.select({ key: permissions.key }).from(permissions).where(isNull(permissions.deprecatedAt));
    const keys = active.map((r) => r.key).filter(isPermissionKey);
    return { roleKeys: keys, grants: [], denies: [], effective: keys.length ? keys : [...PERMISSION_KEYS] };
  }
  const roleRows = await db
    .select({ key: rolePermissions.permissionKey })
    .from(rolePermissions)
    .innerJoin(permissions, eq(permissions.key, rolePermissions.permissionKey))
    .where(and(eq(rolePermissions.roleId, roleId), isNull(permissions.deprecatedAt)));
  const overrideRows = await db
    .select({ key: userPermissionOverrides.permissionKey, effect: userPermissionOverrides.effect })
    .from(userPermissionOverrides)
    .innerJoin(permissions, eq(permissions.key, userPermissionOverrides.permissionKey))
    .where(and(eq(userPermissionOverrides.userId, userId), isNull(permissions.deprecatedAt)));
  const roleKeys = roleRows.map((r) => r.key);
  const grants = overrideRows.filter((r) => r.effect === 'grant').map((r) => r.key);
  const denies = overrideRows.filter((r) => r.effect === 'deny').map((r) => r.key);
  const set = new Set([...roleKeys, ...grants]);
  for (const d of denies) set.delete(d);
  return { roleKeys: roleKeys.sort(), grants: grants.sort(), denies: denies.sort(), effective: [...set].sort() };
}
