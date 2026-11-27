import { auditLogs } from '@dj/db';
import type { Context } from 'hono';
import type { AppEnv } from '../env';

type Executor = Pick<AppEnv['Variables']['db'], 'insert'>;

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string | null;
  summary?: string;
  before?: unknown;
  after?: unknown;
  metadata?: unknown;
}

/** Append-only audit record. Never include passwords, tokens or secrets in before/after/metadata. */
export async function audit(c: Context<AppEnv>, entry: AuditEntry, executor?: Executor) {
  const db = executor ?? c.get('db');
  let actorUserId: string | null = null;
  try {
    actorUserId = c.get('auth')?.user.id ?? null;
  } catch {
    actorUserId = null;
  }
  await db.insert(auditLogs).values({
    actorUserId,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    summary: entry.summary ?? null,
    before: entry.before ?? null,
    after: entry.after ?? null,
    metadata: entry.metadata ?? null,
    ip: c.get('ip'),
    userAgent: c.get('userAgent'),
  });
}
