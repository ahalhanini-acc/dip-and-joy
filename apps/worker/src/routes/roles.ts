import { permissions, rolePermissions, roles, users } from '@dj/db';
import { CURRENT_PHASE, PERMISSION_CATALOG_VERSION, PERMISSION_MODULES, canChangePermissionKeys, canEditRole, setRolePermissionsSchema } from '@dj/shared';
import { and, asc, count, eq, inArray, isNull } from 'drizzle-orm';
import type { Hono } from 'hono';
import type { AppEnv } from '../env';
import { audit } from '../lib/audit';
import { ApiError, forbidden, notFound, parseJson, uuidParam } from '../lib/errors';
import { perm, route } from '../lib/registry';

export function registerRoleRoutes(app: Hono<AppEnv>) {
  route(app, 'GET', '/api/permissions', perm('roles.view'), async (c) => {
    const rows = await c.get('db').select().from(permissions).orderBy(asc(permissions.phase), asc(permissions.key));
    return c.json({
      catalogVersion: PERMISSION_CATALOG_VERSION,
      currentPhase: CURRENT_PHASE,
      modules: PERMISSION_MODULES,
      items: rows.map((p) => ({
        key: p.key,
        module: p.module,
        phase: p.phase,
        nameAr: p.nameAr,
        nameEn: p.nameEn,
        sensitive: p.isSensitive,
        deprecated: !!p.deprecatedAt,
        active: p.phase <= CURRENT_PHASE && !p.deprecatedAt,
      })),
    });
  });

  route(app, 'GET', '/api/roles', perm('roles.view'), async (c) => {
    const db = c.get('db');
    const list = await db.select().from(roles).where(isNull(roles.deletedAt)).orderBy(asc(roles.sortOrder));
    const permCounts = await db.select({ roleId: rolePermissions.roleId, n: count() }).from(rolePermissions).groupBy(rolePermissions.roleId);
    const userCounts = await db
      .select({ roleId: users.roleId, n: count() })
      .from(users)
      .where(and(eq(users.isActive, true), isNull(users.deletedAt)))
      .groupBy(users.roleId);
    const actor = c.get('auth').actor;
    return c.json({
      items: list.map((r) => ({
        id: r.id,
        key: r.key,
        nameAr: r.nameAr,
        nameEn: r.nameEn,
        descriptionAr: r.descriptionAr,
        descriptionEn: r.descriptionEn,
        tier: r.tier,
        isWildcard: r.isWildcard,
        permissionCount: permCounts.find((p) => p.roleId === r.id)?.n ?? 0,
        activeUserCount: userCounts.find((u) => u.roleId === r.id)?.n ?? 0,
        canEdit: canEditRole(actor, { tier: r.tier, wildcard: r.isWildcard }).ok,
      })),
    });
  });

  route(app, 'GET', '/api/roles/:id', perm('roles.view'), async (c) => {
    const db = c.get('db');
    const [r] = await db.select().from(roles).where(and(eq(roles.id, uuidParam(c, 'id')), isNull(roles.deletedAt)));
    if (!r) throw notFound();
    const keys = await db.select({ key: rolePermissions.permissionKey }).from(rolePermissions).where(eq(rolePermissions.roleId, r.id));
    const edit = canEditRole(c.get('auth').actor, { tier: r.tier, wildcard: r.isWildcard });
    return c.json({
      role: { id: r.id, key: r.key, nameAr: r.nameAr, nameEn: r.nameEn, descriptionAr: r.descriptionAr, descriptionEn: r.descriptionEn, tier: r.tier, isWildcard: r.isWildcard },
      permissionKeys: keys.map((k) => k.key).sort(),
      canEdit: edit.ok,
      editBlockedReason: edit.ok ? null : edit.code,
    });
  });

  route(app, 'PUT', '/api/roles/:id/permissions', perm('roles.manage'), async (c) => {
    const db = c.get('db');
    const actor = c.get('auth').actor;
    const [r] = await db.select().from(roles).where(and(eq(roles.id, uuidParam(c, 'id')), isNull(roles.deletedAt)));
    if (!r) throw notFound();
    const edit = canEditRole(actor, { tier: r.tier, wildcard: r.isWildcard });
    if (!edit.ok) throw forbidden(edit.code);
    const { permissionKeys, reason } = await parseJson(c, setRolePermissionsSchema);
    const wanted = [...new Set(permissionKeys)].sort();
    const current = (await db.select({ key: rolePermissions.permissionKey }).from(rolePermissions).where(eq(rolePermissions.roleId, r.id))).map((x) => x.key);
    if (wanted.length) {
      const known = await db.select().from(permissions).where(inArray(permissions.key, wanted));
      const unknown = wanted.filter((k) => !known.some((p) => p.key === k));
      if (unknown.length) throw new ApiError(400, 'UNKNOWN_PERMISSION_KEY', { keys: unknown });
      // A deprecated key can never be newly ADDED. A role may keep one it already holds (it grants nothing), so
      // saving a role's existing list still works after a key is deprecated (DJ-AUDIT-0009).
      const deprecated = known.filter((p) => p.deprecatedAt && !current.includes(p.key)).map((p) => p.key);
      if (deprecated.length) throw new ApiError(400, 'DEPRECATED_PERMISSION_KEY', { keys: deprecated });
    }
    const added = wanted.filter((k) => !current.includes(k));
    const removed = current.filter((k) => !wanted.includes(k));
    const decision = canChangePermissionKeys(actor, [...added, ...removed]);
    if (!decision.ok) throw forbidden(decision.code, { keys: decision.detail });
    if (!added.length && !removed.length) return c.json({ ok: true, added, removed });
    await db.transaction(async (tx) => {
      if (removed.length) await tx.delete(rolePermissions).where(and(eq(rolePermissions.roleId, r.id), inArray(rolePermissions.permissionKey, removed)));
      if (added.length) await tx.insert(rolePermissions).values(added.map((k) => ({ roleId: r.id, permissionKey: k, grantedBy: actor.userId })));
      await audit(c, { action: 'role.permissions_changed', entityType: 'role', entityId: r.id, summary: reason, metadata: { role: r.key, added, removed } }, tx);
    });
    return c.json({ ok: true, added, removed });
  });
}
