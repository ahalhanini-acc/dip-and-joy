/**
 * DEV-ONLY: bring one system role's permissions in line with its code template (after an owner decision
 * changes the template). Shows the diff; with --apply removes/adds keys in one transaction with an audit record.
 *   npm run db:sync-role -- <role_key> [--apply]
 */
import { ROLE_TEMPLATES, expandTemplate } from '@dj/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { auditLogs, createNeonDatabase, rolePermissions, roles } from '../src';
import { requireDevDatabase, runMain } from './env';

void runMain(async () => {
  const [roleKey, flag] = process.argv.slice(2);
  const t = ROLE_TEMPLATES.find((r) => r.key === roleKey);
  if (!t || t.wildcard) throw new Error('Usage: sync-role <non-wildcard role_key> [--apply]');
  const { url } = requireDevDatabase();
  const { db, close } = createNeonDatabase(url);
  try {
    const [role] = await db.select().from(roles).where(eq(roles.key, t.key));
    if (!role) throw new Error(`role ${t.key} not found`);
    const current = (await db.select({ k: rolePermissions.permissionKey }).from(rolePermissions).where(eq(rolePermissions.roleId, role.id))).map((r) => r.k);
    const wanted: string[] = expandTemplate(t);
    const remove = current.filter((k) => !wanted.includes(k));
    const add = wanted.filter((k) => !current.includes(k));
    console.log(`${t.key}: ${current.length} keys now → ${wanted.length} by template · remove [${remove.join(', ')}] · add [${add.join(', ')}]`);
    if (flag !== '--apply' || (!remove.length && !add.length)) return;
    await db.transaction(async (tx) => {
      if (remove.length) await tx.delete(rolePermissions).where(and(eq(rolePermissions.roleId, role.id), inArray(rolePermissions.permissionKey, remove)));
      if (add.length) await tx.insert(rolePermissions).values(add.map((k) => ({ roleId: role.id, permissionKey: k })));
      await tx.insert(auditLogs).values({ action: 'role.permissions_changed', entityType: 'role', entityId: role.id, summary: 'Synced to code template after owner decision', metadata: { role: t.key, added: add, removed: remove } });
    });
    console.log('✓ applied (audited)');
  } finally {
    await close();
  }
});
