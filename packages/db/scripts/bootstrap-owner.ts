/**
 * Creates the first Owner account if no active Owner exists. Reads BOOTSTRAP_OWNER_EMAIL / BOOTSTRAP_OWNER_PASSWORD
 * from .dev.vars (never printed). The owner must change the password at first login.
 */
import { emailSchema, hashPassword, passwordSchema } from '@dj/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { auditLogs, createNeonDatabase, roles, users } from '../src';
import { requireDevDatabase, runMain } from './env';

void runMain(async () => {
  const { url, vars } = requireDevDatabase();
  const email = emailSchema.parse(vars.BOOTSTRAP_OWNER_EMAIL ?? '');
  const pw = passwordSchema.safeParse(vars.BOOTSTRAP_OWNER_PASSWORD ?? '');
  if (!pw.success || /change-me/.test(pw.data)) {
    throw new Error('BOOTSTRAP_OWNER_PASSWORD in .dev.vars is missing, a placeholder, or too weak (min 10 chars, letters + digits).');
  }
  const { db, close } = createNeonDatabase(url);
  try {
    const [ownerRole] = await db.select().from(roles).where(eq(roles.key, 'owner'));
    if (!ownerRole) throw new Error('Owner role missing — run `npm run db:seed` first.');
    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.roleId, ownerRole.id), eq(users.isActive, true), isNull(users.deletedAt)));
    if (existing.length) {
      console.log(`✓ An active Owner already exists (${existing.length}). Nothing to do.`);
      return;
    }
    const passwordHash = await hashPassword(pw.data);
    const [created] = await db
      .insert(users)
      .values({ email, fullName: 'Owner', passwordHash, roleId: ownerRole.id, mustChangePassword: true, locale: 'ar' })
      .returning({ id: users.id });
    await db.insert(auditLogs).values({
      action: 'user.bootstrap_owner',
      entityType: 'user',
      entityId: created!.id,
      summary: 'Initial Owner account created by bootstrap script',
      after: { email, role: 'owner' },
    });
    console.log('✓ Owner account created. Sign in with BOOTSTRAP_OWNER_EMAIL / BOOTSTRAP_OWNER_PASSWORD from .dev.vars; you will be asked to change the password.');
  } finally {
    await close();
  }
});
