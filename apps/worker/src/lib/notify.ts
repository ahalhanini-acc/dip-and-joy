import type { Database } from '@dj/db';
import { notifications } from '@dj/db';
import type { PermissionKey } from '@dj/shared';
import { sql } from 'drizzle-orm';

type Tx = Pick<Database, 'insert' | 'execute'>;

export interface NotificationInput {
  type: string;
  titleAr: string;
  titleEn: string;
  bodyAr?: string | null;
  bodyEn?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  /** Unique per event; the user id is appended, so re-running a job never duplicates a notification. */
  dedupeKey: string;
}

/** Active users who hold `permission` (role keys ∪ grants − denies; Owner wildcard included). */
export async function usersWithPermission(tx: Pick<Database, 'execute'>, permission: PermissionKey): Promise<string[]> {
  const res = await tx.execute(sql`
    select u.id from users u join roles r on r.id = u.role_id
    where u.is_active
      and not exists (select 1 from user_permission_overrides o where o.user_id = u.id and o.permission_key = ${permission} and o.effect = 'deny')
      and (r.is_wildcard
        or exists (select 1 from role_permissions rp where rp.role_id = r.id and rp.permission_key = ${permission})
        or exists (select 1 from user_permission_overrides o where o.user_id = u.id and o.permission_key = ${permission} and o.effect = 'grant'))`);
  return (res as unknown as { rows: { id: string }[] }).rows.map((r) => r.id);
}

export async function notifyUsers(tx: Tx, userIds: string[], n: NotificationInput) {
  const ids = [...new Set(userIds)];
  if (!ids.length) return 0;
  const rows = await tx
    .insert(notifications)
    .values(ids.map((userId) => ({ userId, type: n.type, titleAr: n.titleAr, titleEn: n.titleEn, bodyAr: n.bodyAr ?? null, bodyEn: n.bodyEn ?? null, entityType: n.entityType ?? null, entityId: n.entityId ?? null, dedupeKey: `${n.dedupeKey}:${userId}` })))
    .onConflictDoNothing()
    .returning({ id: notifications.id });
  return rows.length;
}

export async function notifyPermission(tx: Tx, permission: PermissionKey, n: NotificationInput) {
  return notifyUsers(tx, await usersWithPermission(tx, permission), n);
}
