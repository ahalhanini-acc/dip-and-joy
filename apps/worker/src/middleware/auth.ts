import type { Database } from '@dj/db';
import { permissions, rolePermissions, roles, sessions, userPermissionOverrides, users } from '@dj/db';
import { hasPermission, sha256Hex, type PermissionKey } from '@dj/shared';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import type { AppEnv, AuthContext } from '../env';
import { ApiError, forbidden, unauthenticated } from '../lib/errors';
import { combineEffective } from '../lib/permissions';
import { getSettings } from '../lib/settings';
import { isPrivilegedTier } from '../lib/mfa';

export const SESSION_COOKIE_SECURE = '__Host-dj_sid';
export const SESSION_COOKIE_DEV = 'dj_sid';

/** Secure cookie (and __Host- prefix) whenever served over HTTPS; plain name only for http://localhost dev. */
export function sessionCookieName(c: Context): string {
  return new URL(c.req.url).protocol === 'https:' ? SESSION_COOKIE_SECURE : SESSION_COOKIE_DEV;
}

const TOUCH_INTERVAL_MS = 60_000;

/** Resolves the session cookie into an AuthContext, or null. Expired/revoked/inactive → null. */
export async function resolveSession(c: Context<AppEnv>): Promise<AuthContext | null> {
  const token = getCookie(c, sessionCookieName(c));
  if (!token || token.length < 32 || token.length > 128) return null;
  const db = c.get('db');
  const tokenHash = await sha256Hex(token);
  const now = new Date();
  // ONE round trip (Step 2): session + user + role + the role's keys + the user's overrides. Permissions are still
  // read from the database on every request, so a revocation takes effect immediately.
  const [row] = await db
    .select({
      session: sessions,
      user: users,
      role: roles,
      roleKeys: sql<string[] | null>`case when ${roles.isWildcard}
        then (select array_agg(p.key) from ${permissions} p where p.deprecated_at is null)
        else (select array_agg(rp.permission_key) from ${rolePermissions} rp join ${permissions} p on p.key = rp.permission_key and p.deprecated_at is null where rp.role_id = ${roles.id}) end`,
      overrides: sql<{ key: string; effect: string }[] | null>`(select json_agg(json_build_object('key', o.permission_key, 'effect', o.effect)) from ${userPermissionOverrides} o join ${permissions} p on p.key = o.permission_key and p.deprecated_at is null where o.user_id = ${users.id})`,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .innerJoin(roles, eq(roles.id, users.roleId))
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now),
        gt(sessions.idleExpiresAt, now),
        eq(users.isActive, true),
        isNull(users.deletedAt),
      ),
    );
  if (!row) return null;

  // Sliding idle expiry, written at most once a minute.
  if (now.getTime() - row.session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    const settings = await getSettings(db);
    const idle = new Date(now.getTime() + settings['security.session_idle_minutes'] * 60_000);
    await db
      .update(sessions)
      .set({ lastSeenAt: now, idleExpiresAt: idle < row.session.expiresAt ? idle : row.session.expiresAt })
      .where(eq(sessions.id, row.session.id));
  }

  const eff = combineEffective(row.role.isWildcard, row.roleKeys ?? [], row.overrides ?? []);
  return {
    sessionId: row.session.id,
    user: {
      id: row.user.id,
      email: row.user.email,
      fullName: row.user.fullName,
      locale: row.user.locale,
      mustChangePassword: row.user.mustChangePassword,
      roleId: row.role.id,
      roleKey: row.role.key,
      roleNameAr: row.role.nameAr,
      roleNameEn: row.role.nameEn,
      tier: row.role.tier,
      wildcard: row.role.isWildcard,
      mfaEnabled: row.user.mfaEnabled,
    },
    actor: {
      userId: row.user.id,
      tier: row.role.tier,
      wildcard: row.role.isWildcard,
      permissions: new Set(eff.effective),
    },
  };
}

export function requireAuth(opts: { allowWhilePasswordChangeRequired?: boolean } = {}): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const auth = await resolveSession(c);
    if (!auth) throw unauthenticated();
    if (auth.user.mustChangePassword && !opts.allowWhilePasswordChangeRequired) {
      throw new ApiError(403, 'PASSWORD_CHANGE_REQUIRED');
    }
    // DJ-AUDIT-0015: never let a privileged account fall back to password-only access in production.
    if (!opts.allowWhilePasswordChangeRequired && c.get('mfaFailClosed') && isPrivilegedTier(auth.user.tier)) throw new ApiError(503, 'MFA_NOT_CONFIGURED');
    // Decision D1: Owner and Manager accounts must enrol in two-step verification before doing anything else.
    if (!opts.allowWhilePasswordChangeRequired && c.get('mfaKey') && (await mfaEnrollmentRequired(c.get('db'), auth.user))) throw new ApiError(403, 'MFA_ENROLLMENT_REQUIRED');
    c.set('auth', auth);
    await next();
  };
}

/** Backend enforcement of a catalog permission key (Section 0.2). */
export function requirePermission(key: PermissionKey): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const auth = c.get('auth');
    if (!hasPermission(auth.actor, key)) throw forbidden('FORBIDDEN', { permission: key });
    await next();
  };
}

export async function mfaEnrollmentRequired(db: Database, user: { tier: string; mfaEnabled: boolean }) {
  if (user.mfaEnabled || !isPrivilegedTier(user.tier)) return false;
  return (await getSettings(db))['security.mfa_required_for_managers'];
}
