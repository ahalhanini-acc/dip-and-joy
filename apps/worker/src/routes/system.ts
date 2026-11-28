import { loginEvents, sessions, users } from '@dj/db';
import { hasPermission } from '@dj/shared';
import { and, count, eq, gt, isNull } from 'drizzle-orm';
import type { Hono } from 'hono';
import type { AppEnv } from '../env';
import { PUBLIC, perm, route } from '../lib/registry';

export function registerSystemRoutes(app: Hono<AppEnv>) {
  /** Liveness only — no database call, no version details that help an attacker. */
  // `mfaConfigured` lets the release smoke check catch a deployment without the MFA secret (DJ-AUDIT-0015). It reveals
  // nothing exploitable: without the secret a production build refuses Owner/Manager logins (fail closed).
  route(app, 'GET', '/api/health', PUBLIC, async (c) => c.json({ ok: true, mfaConfigured: !!c.get('mfaKey') }));

  /**
   * Phase 1 dashboard: only REAL figures that exist in Phase 1 (users, sessions, login failures).
   * Each widget is included only when the caller holds the permission for the underlying data.
   */
  route(app, 'GET', '/api/dashboard', perm('dashboard.view'), async (c) => {
    const db = c.get('db');
    const actor = c.get('auth').actor;
    const now = new Date();
    const widgets: Record<string, number> = {};
    if (hasPermission(actor, 'users.view')) {
      const [{ n }] = (await db.select({ n: count() }).from(users).where(and(eq(users.isActive, true), isNull(users.deletedAt)))) as [{ n: number }];
      widgets.activeUsers = n;
    }
    if (hasPermission(actor, 'sessions.view')) {
      const [{ n }] = (await db
        .select({ n: count() })
        .from(sessions)
        .where(and(isNull(sessions.revokedAt), gt(sessions.expiresAt, now), gt(sessions.idleExpiresAt, now)))) as [{ n: number }];
      widgets.activeSessions = n;
    }
    if (hasPermission(actor, 'login_history.view')) {
      const [{ n }] = (await db
        .select({ n: count() })
        .from(loginEvents)
        .where(and(eq(loginEvents.success, false), gt(loginEvents.createdAt, new Date(now.getTime() - 86_400_000))))) as [{ n: number }];
      widgets.failedLogins24h = n;
    }
    return c.json({ widgets, generatedAt: now.toISOString() });
  });
}
