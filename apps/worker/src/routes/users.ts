import type { Database } from '@dj/db';
import { loginEvents, permissions, rolePermissions, roles, sessions, userPermissionOverrides, users } from '@dj/db';
import {
  type Decision,
  PERMISSION_KEYS,
  canAssignRole,
  canMoveBetweenRoles,
  canChangePermissionKeys,
  canManageAccount,
  createUserSchema,
  generateTemporaryPassword,
  hashPassword,
  paginationSchema,
  reasonSchema,
  setUserOverridesSchema,
  updateUserSchema,
} from '@dj/shared';
import { and, count, desc, eq, gt, ilike, inArray, isNull, ne, or, type SQL } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { audit } from '../lib/audit';
import { ApiError, forbidden, notFound, parseJson, parseValue, uuidParam } from '../lib/errors';
import { loadEffectivePermissions } from '../lib/permissions';
import { perm, route } from '../lib/registry';
import { sessionDto } from './auth';

type Executor = Pick<Database, 'select'>;

function enforce(decision: Decision) {
  if (!decision.ok) throw forbidden(decision.code, decision.detail ? { keys: decision.detail } : undefined);
}

export function userDto(u: typeof users.$inferSelect, r: typeof roles.$inferSelect) {
  return {
    id: u.id,
    email: u.email,
    fullName: u.fullName,
    phone: u.phone,
    locale: u.locale,
    isActive: u.isActive,
    mustChangePassword: u.mustChangePassword,
    lockedUntil: u.lockedUntil,
    lastLoginAt: u.lastLoginAt,
    createdAt: u.createdAt,
    deactivatedAt: u.deactivatedAt,
    deactivationReason: u.deactivationReason,
    role: { id: r.id, key: r.key, nameAr: r.nameAr, nameEn: r.nameEn, tier: r.tier, isWildcard: r.isWildcard },
  };
}

async function loadTarget(db: Executor, id: string) {
  const [row] = await db
    .select({ user: users, role: roles })
    .from(users)
    .innerJoin(roles, eq(roles.id, users.roleId))
    .where(and(eq(users.id, id), isNull(users.deletedAt)));
  if (!row) throw notFound();
  return row;
}

/** Keys a role grants: the whole catalog for the wildcard Owner role, otherwise its role_permissions rows. */
async function roleKeys(db: Executor, role: typeof roles.$inferSelect): Promise<string[]> {
  if (role.isWildcard) return [...PERMISSION_KEYS];
  return (await db.select({ k: rolePermissions.permissionKey }).from(rolePermissions).where(eq(rolePermissions.roleId, role.id))).map((r) => r.k);
}

async function loadRole(db: Executor, roleId: string) {
  const [role] = await db.select().from(roles).where(and(eq(roles.id, roleId), isNull(roles.deletedAt)));
  if (!role) throw new ApiError(400, 'ROLE_NOT_FOUND');
  return role;
}

/** Section 0.3 + last-owner protection: there must always remain at least one active Owner. */
async function assertNotLastActiveOwner(db: Executor, targetUserId: string) {
  const [{ n }] = (await db
    .select({ n: count() })
    .from(users)
    .innerJoin(roles, eq(roles.id, users.roleId))
    .where(and(eq(roles.isWildcard, true), eq(users.isActive, true), isNull(users.deletedAt), ne(users.id, targetUserId)))) as [{ n: number }];
  if (n === 0) throw new ApiError(409, 'LAST_OWNER_PROTECTED');
}

async function targetForAction(c: Context<AppEnv>) {
  const target = await loadTarget(c.get('db'), uuidParam(c, 'id'));
  enforce(canManageAccount(c.get('auth').actor, { userId: target.user.id, tier: target.role.tier }));
  return target;
}

const listQuery = paginationSchema.extend({
  search: z.string().trim().max(100).optional(),
  status: z.enum(['active', 'inactive', 'all']).default('all'),
  roleId: z.uuid().optional(),
});

export function registerUserRoutes(app: Hono<AppEnv>) {
  route(app, 'GET', '/api/users', perm('users.view'), async (c) => {
    const db = c.get('db');
    const q = parseValue(listQuery, c.req.query());
    const conds: SQL[] = [isNull(users.deletedAt)];
    if (q.status === 'active') conds.push(eq(users.isActive, true));
    if (q.status === 'inactive') conds.push(eq(users.isActive, false));
    if (q.roleId) conds.push(eq(users.roleId, q.roleId));
    if (q.search) {
      const term = `%${q.search.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
      conds.push(or(ilike(users.fullName, term), ilike(users.email, term))!);
    }
    const where = and(...conds);
    const [{ total }] = (await db.select({ total: count() }).from(users).where(where)) as [{ total: number }];
    const rows = await db
      .select({ user: users, role: roles })
      .from(users)
      .innerJoin(roles, eq(roles.id, users.roleId))
      .where(where)
      .orderBy(roles.sortOrder, users.fullName)
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize);
    return c.json({ items: rows.map((r) => userDto(r.user, r.role)), page: q.page, pageSize: q.pageSize, total });
  });

  route(app, 'GET', '/api/users/:id', perm('users.view'), async (c) => {
    const target = await loadTarget(c.get('db'), uuidParam(c, 'id'));
    const actor = c.get('auth').actor;
    const manage = canManageAccount(actor, { userId: target.user.id, tier: target.role.tier });
    return c.json({ user: userDto(target.user, target.role), canManage: manage.ok, manageBlockedReason: manage.ok ? null : manage.code });
  });

  route(app, 'POST', '/api/users', perm('users.create'), async (c) => {
    const db = c.get('db');
    const actor = c.get('auth').actor;
    const input = await parseJson(c, createUserSchema);
    const role = await loadRole(db, input.roleId);
    enforce(canAssignRole(actor, { tier: role.tier, wildcard: role.isWildcard }));
    enforce(canMoveBetweenRoles(actor, [], await roleKeys(db, role)));
    const [dupe] = await db.select({ id: users.id }).from(users).where(eq(users.email, input.email));
    if (dupe) throw new ApiError(409, 'EMAIL_TAKEN');
    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    const created = await db.transaction(async (tx) => {
      const [u] = await tx
        .insert(users)
        .values({
          email: input.email,
          fullName: input.fullName,
          phone: input.phone || null,
          roleId: role.id,
          locale: input.locale,
          passwordHash,
          mustChangePassword: true,
          createdBy: actor.userId,
        })
        .returning();
      await audit(
        c,
        { action: 'user.created', entityType: 'user', entityId: u!.id, after: { email: u!.email, fullName: u!.fullName, role: role.key } },
        tx,
      );
      return u!;
    });
    // The temporary password is returned ONCE so the admin can hand it over; it is never stored or logged.
    return c.json({ user: userDto(created, role), temporaryPassword }, 201);
  });

  route(app, 'PATCH', '/api/users/:id', perm('users.edit'), async (c) => {
    const db = c.get('db');
    const actor = c.get('auth').actor;
    const target = await targetForAction(c);
    const input = await parseJson(c, updateUserSchema);
    let newRole = target.role;
    if (input.roleId && input.roleId !== target.role.id) {
      newRole = await loadRole(db, input.roleId);
      enforce(canAssignRole(actor, { tier: newRole.tier, wildcard: newRole.isWildcard }));
      enforce(canMoveBetweenRoles(actor, await roleKeys(db, target.role), await roleKeys(db, newRole)));
      if (target.role.isWildcard && !newRole.isWildcard) await assertNotLastActiveOwner(db, target.user.id);
    }
    const patch = {
      ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
      ...(input.phone !== undefined ? { phone: input.phone || null } : {}),
      ...(input.locale !== undefined ? { locale: input.locale } : {}),
      ...(newRole.id !== target.role.id ? { roleId: newRole.id } : {}),
    };
    if (!Object.keys(patch).length) return c.json({ user: userDto(target.user, target.role) });
    const updated = await db.transaction(async (tx) => {
      const [u] = await tx.update(users).set(patch).where(eq(users.id, target.user.id)).returning();
      await audit(
        c,
        {
          action: newRole.id !== target.role.id ? 'user.role_changed' : 'user.updated',
          entityType: 'user',
          entityId: target.user.id,
          before: { fullName: target.user.fullName, phone: target.user.phone, locale: target.user.locale, role: target.role.key },
          after: { fullName: u!.fullName, phone: u!.phone, locale: u!.locale, role: newRole.key },
        },
        tx,
      );
      return u!;
    });
    return c.json({ user: userDto(updated, newRole) });
  });

  route(app, 'POST', '/api/users/:id/deactivate', perm('users.deactivate'), async (c) => {
    const db = c.get('db');
    const actor = c.get('auth').actor;
    const target = await targetForAction(c);
    const { reason } = await parseJson(c, reasonSchema);
    if (!target.user.isActive) return c.json({ ok: true });
    if (target.role.isWildcard) await assertNotLastActiveOwner(db, target.user.id);
    await db.transaction(async (tx) => {
      const now = new Date();
      await tx.update(users).set({ isActive: false, deactivatedAt: now, deactivatedBy: actor.userId, deactivationReason: reason }).where(eq(users.id, target.user.id));
      await tx
        .update(sessions)
        .set({ revokedAt: now, revokedBy: actor.userId, revokeReason: 'user_deactivated' })
        .where(and(eq(sessions.userId, target.user.id), isNull(sessions.revokedAt)));
      await audit(c, { action: 'user.deactivated', entityType: 'user', entityId: target.user.id, summary: reason }, tx);
    });
    return c.json({ ok: true });
  });

  route(app, 'POST', '/api/users/:id/reactivate', perm('users.deactivate'), async (c) => {
    const db = c.get('db');
    const target = await targetForAction(c);
    const { reason } = await parseJson(c, reasonSchema);
    if (target.user.isActive) return c.json({ ok: true });
    await db.transaction(async (tx) => {
      await tx.update(users).set({ isActive: true, deactivatedAt: null, deactivatedBy: null, deactivationReason: null, failedLoginCount: 0, lockedUntil: null }).where(eq(users.id, target.user.id));
      await audit(c, { action: 'user.reactivated', entityType: 'user', entityId: target.user.id, summary: reason }, tx);
    });
    return c.json({ ok: true });
  });

  route(app, 'POST', '/api/users/:id/reset-password', perm('users.reset_password'), async (c) => {
    const db = c.get('db');
    const actor = c.get('auth').actor;
    const target = await targetForAction(c);
    const { reason } = await parseJson(c, reasonSchema);
    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    await db.transaction(async (tx) => {
      const now = new Date();
      await tx.update(users).set({ passwordHash, mustChangePassword: true, passwordChangedAt: now, failedLoginCount: 0, lockedUntil: null }).where(eq(users.id, target.user.id));
      await tx
        .update(sessions)
        .set({ revokedAt: now, revokedBy: actor.userId, revokeReason: 'password_reset_by_admin' })
        .where(and(eq(sessions.userId, target.user.id), isNull(sessions.revokedAt)));
      await audit(c, { action: 'user.password_reset', entityType: 'user', entityId: target.user.id, summary: reason }, tx);
    });
    return c.json({ temporaryPassword });
  });

  /** Lost authenticator: Owner (or an allowed admin, per Section 0.3 policy) clears MFA; the user must enrol again. */
  route(app, 'POST', '/api/users/:id/mfa/reset', perm('users.mfa.reset'), async (c) => {
    const db = c.get('db');
    const actor = c.get('auth').actor;
    const target = await targetForAction(c);
    const { reason } = await parseJson(c, reasonSchema);
    await db.transaction(async (tx) => {
      const now = new Date();
      await tx.update(users).set({ mfaEnabled: false, mfaSecretEncrypted: null }).where(eq(users.id, target.user.id));
      await tx.update(sessions).set({ revokedAt: now, revokedBy: actor.userId, revokeReason: 'mfa_reset_by_admin' }).where(and(eq(sessions.userId, target.user.id), isNull(sessions.revokedAt)));
      await audit(c, { action: 'user.mfa_reset', entityType: 'user', entityId: target.user.id, summary: reason }, tx);
    });
    return c.json({ ok: true });
  });

  route(app, 'GET', '/api/users/:id/permissions', perm('users.view'), async (c) => {
    const db = c.get('db');
    const target = await loadTarget(db, uuidParam(c, 'id'));
    const eff = await loadEffectivePermissions(db, target.user.id, target.role.id, target.role.isWildcard);
    const overrides = await db.select().from(userPermissionOverrides).where(eq(userPermissionOverrides.userId, target.user.id));
    return c.json({
      wildcard: target.role.isWildcard,
      roleKeys: eff.roleKeys,
      effective: eff.effective,
      overrides: overrides.map((o) => ({ permissionKey: o.permissionKey, effect: o.effect, reason: o.reason, createdAt: o.createdAt })),
    });
  });

  route(app, 'PUT', '/api/users/:id/permissions', perm('users.permissions.manage'), async (c) => {
    const db = c.get('db');
    const actor = c.get('auth').actor;
    const target = await targetForAction(c);
    if (target.role.isWildcard) throw forbidden('WILDCARD_ROLE_IMMUTABLE');
    const { overrides } = await parseJson(c, setUserOverridesSchema);
    const keys = [...new Set(overrides.map((o) => o.permissionKey))];
    if (keys.length !== overrides.length) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'overrides', code: 'duplicate_key' }]);
    const existing = await db.select().from(userPermissionOverrides).where(eq(userPermissionOverrides.userId, target.user.id));
    if (keys.length) {
      const known = await db.select().from(permissions).where(inArray(permissions.key, keys));
      const unknown = keys.filter((k) => !known.some((p) => p.key === k));
      if (unknown.length) throw new ApiError(400, 'UNKNOWN_PERMISSION_KEY', { keys: unknown });
      // A deprecated key may only stay as an EXISTING, unchanged override (it grants nothing); never a new one.
      const kept = new Set(existing.map((o) => `${o.permissionKey}:${o.effect}`));
      const deprecated = known.filter((p) => p.deprecatedAt).map((p) => p.key).filter((k) => !overrides.some((o) => o.permissionKey === k && kept.has(`${k}:${o.effect}`)));
      if (deprecated.length) throw new ApiError(400, 'DEPRECATED_PERMISSION_KEY', { keys: deprecated });
    }
    const sig = (o: { permissionKey: string; effect: string }) => `${o.permissionKey}:${o.effect}`;
    const before = new Set(existing.map(sig));
    const after = new Set(overrides.map(sig));
    const changedKeys = new Set<string>();
    for (const o of existing) if (!after.has(sig(o))) changedKeys.add(o.permissionKey);
    for (const o of overrides) if (!before.has(sig(o))) changedKeys.add(o.permissionKey);
    // No escalation: a non-owner may only grant/deny/remove keys they hold themselves.
    enforce(canChangePermissionKeys(actor, changedKeys));
    await db.transaction(async (tx) => {
      await tx.delete(userPermissionOverrides).where(eq(userPermissionOverrides.userId, target.user.id));
      if (overrides.length) {
        await tx.insert(userPermissionOverrides).values(
          overrides.map((o) => ({ userId: target.user.id, permissionKey: o.permissionKey, effect: o.effect, reason: o.reason, grantedBy: actor.userId })),
        );
      }
      await audit(
        c,
        {
          action: 'user.permissions_changed',
          entityType: 'user',
          entityId: target.user.id,
          before: existing.map((o) => ({ key: o.permissionKey, effect: o.effect })),
          after: overrides.map((o) => ({ key: o.permissionKey, effect: o.effect, reason: o.reason })),
          metadata: { changedKeys: [...changedKeys].sort() },
        },
        tx,
      );
    });
    return c.json({ ok: true });
  });

  route(app, 'GET', '/api/users/:id/sessions', perm('sessions.view'), async (c) => {
    const db = c.get('db');
    const target = await loadTarget(db, uuidParam(c, 'id'));
    const rows = await db
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, target.user.id), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())))
      .orderBy(desc(sessions.lastSeenAt));
    return c.json({ items: rows.map((s) => sessionDto(s, c.get('auth').sessionId)) });
  });

  route(app, 'POST', '/api/users/:id/sessions/revoke-all', perm('sessions.revoke'), async (c) => {
    const db = c.get('db');
    const actor = c.get('auth').actor;
    const target = await targetForAction(c);
    const { reason } = await parseJson(c, reasonSchema);
    const revoked = await db.transaction(async (tx) => {
      const rows = await tx
        .update(sessions)
        .set({ revokedAt: new Date(), revokedBy: actor.userId, revokeReason: reason })
        .where(and(eq(sessions.userId, target.user.id), isNull(sessions.revokedAt)))
        .returning({ id: sessions.id });
      await audit(c, { action: 'session.revoked_all', entityType: 'user', entityId: target.user.id, summary: reason, metadata: { count: rows.length } }, tx);
      return rows.length;
    });
    return c.json({ revoked });
  });

  route(app, 'POST', '/api/sessions/:id/revoke', perm('sessions.revoke'), async (c) => {
    const db = c.get('db');
    const actor = c.get('auth').actor;
    const id = uuidParam(c, 'id');
    const { reason } = await parseJson(c, reasonSchema);
    const [s] = await db.select().from(sessions).where(eq(sessions.id, id));
    if (!s) throw notFound();
    const target = await loadTarget(db, s.userId);
    enforce(canManageAccount(actor, { userId: target.user.id, tier: target.role.tier }));
    if (s.revokedAt) return c.json({ ok: true });
    await db.transaction(async (tx) => {
      await tx.update(sessions).set({ revokedAt: new Date(), revokedBy: actor.userId, revokeReason: reason }).where(eq(sessions.id, id));
      await audit(c, { action: 'session.revoked', entityType: 'session', entityId: id, summary: reason, metadata: { userId: s.userId } }, tx);
    });
    return c.json({ ok: true });
  });

  route(app, 'GET', '/api/users/:id/login-history', perm('login_history.view'), async (c) => {
    const db = c.get('db');
    const target = await loadTarget(db, uuidParam(c, 'id'));
    const rows = await db
      .select({ id: loginEvents.id, success: loginEvents.success, failureReason: loginEvents.failureReason, ip: loginEvents.ip, userAgent: loginEvents.userAgent, createdAt: loginEvents.createdAt })
      .from(loginEvents)
      .where(eq(loginEvents.userId, target.user.id))
      .orderBy(desc(loginEvents.createdAt))
      .limit(50);
    return c.json({ items: rows });
  });
}
