import { auditLogs, loginEvents, users } from '@dj/db';
import { paginationSchema } from '@dj/shared';
import { and, count, desc, eq, gte, ilike, lte, type SQL } from 'drizzle-orm';
import type { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { parseValue } from '../lib/errors';
import { perm, route } from '../lib/registry';

const auditQuery = paginationSchema.extend({
  entityType: z.string().max(50).optional(),
  entityId: z.string().max(100).optional(),
  actorUserId: z.uuid().optional(),
  action: z.string().max(100).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});

const loginQuery = paginationSchema.extend({
  email: z.string().max(254).optional(),
  success: z.enum(['true', 'false']).optional(),
});

export function registerAuditRoutes(app: Hono<AppEnv>) {
  route(app, 'GET', '/api/audit-logs', perm('audit.view'), async (c) => {
    const db = c.get('db');
    const q = parseValue(auditQuery, c.req.query());
    const conds: SQL[] = [];
    if (q.entityType) conds.push(eq(auditLogs.entityType, q.entityType));
    if (q.entityId) conds.push(eq(auditLogs.entityId, q.entityId));
    if (q.actorUserId) conds.push(eq(auditLogs.actorUserId, q.actorUserId));
    if (q.action) conds.push(eq(auditLogs.action, q.action));
    if (q.from) conds.push(gte(auditLogs.occurredAt, new Date(q.from)));
    if (q.to) conds.push(lte(auditLogs.occurredAt, new Date(q.to)));
    const where = conds.length ? and(...conds) : undefined;
    const [{ total }] = (await db.select({ total: count() }).from(auditLogs).where(where)) as [{ total: number }];
    const rows = await db
      .select({ log: auditLogs, actorName: users.fullName, actorEmail: users.email })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.actorUserId))
      .where(where)
      .orderBy(desc(auditLogs.occurredAt))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize);
    return c.json({
      items: rows.map((r) => ({ ...r.log, actor: r.log.actorUserId ? { id: r.log.actorUserId, fullName: r.actorName, email: r.actorEmail } : null })),
      page: q.page,
      pageSize: q.pageSize,
      total,
    });
  });

  route(app, 'GET', '/api/login-history', perm('login_history.view'), async (c) => {
    const db = c.get('db');
    const q = parseValue(loginQuery, c.req.query());
    const conds: SQL[] = [];
    if (q.email) conds.push(ilike(loginEvents.emailAttempted, `%${q.email.replace(/[%_\\]/g, (m) => `\\${m}`)}%`));
    if (q.success) conds.push(eq(loginEvents.success, q.success === 'true'));
    const where = conds.length ? and(...conds) : undefined;
    const [{ total }] = (await db.select({ total: count() }).from(loginEvents).where(where)) as [{ total: number }];
    const rows = await db
      .select()
      .from(loginEvents)
      .where(where)
      .orderBy(desc(loginEvents.createdAt))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize);
    return c.json({ items: rows, page: q.page, pageSize: q.pageSize, total });
  });
}
