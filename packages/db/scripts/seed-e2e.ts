/**
 * DEV-ONLY end-to-end test accounts (clearly labeled, *.test domain). Never run against staging/production —
 * guarded by DB_TARGET=dev. Password comes from E2E_PASSWORD in .dev.vars (never printed).
 */
import { encryptSecret, hashPassword, passwordSchema } from '@dj/shared';
import { eq } from 'drizzle-orm';
import { auditLogs, createNeonDatabase, roleIdsByKey, sessions, userPermissionOverrides, users } from '../src';
import { requireDevDatabase, runMain } from './env';

export const E2E_ACCOUNTS = [
  { email: 'e2e.owner@dev.dipandjoy.test', fullName: 'E2E Owner', role: 'owner' },
  { email: 'e2e.gm@dev.dipandjoy.test', fullName: 'E2E General Manager', role: 'general_manager' },
  { email: 'e2e.gm2@dev.dipandjoy.test', fullName: 'E2E Second Manager', role: 'general_manager' },
  { email: 'e2e.sales@dev.dipandjoy.test', fullName: 'E2E Sales', role: 'sales_cs' },
  { email: 'e2e.driver@dev.dipandjoy.test', fullName: 'E2E Driver', role: 'driver' },
] as const;

void runMain(async () => {
  const { url, vars } = requireDevDatabase();
  const pw = passwordSchema.safeParse(vars.E2E_PASSWORD ?? '');
  if (!pw.success || /change-me/.test(pw.data)) throw new Error('E2E_PASSWORD in .dev.vars is missing, a placeholder, or too weak.');
  const { db, close } = createNeonDatabase(url);
  try {
    const roleIds = await roleIdsByKey(db, [...new Set(E2E_ACCOUNTS.map((a) => a.role))]);
    const passwordHash = await hashPassword(pw.data);
    // Decision D1: Owner/Manager accounts use two-step verification. The E2E ones share a DEV-only authenticator secret.
    const mfaKey = vars.MFA_ENCRYPTION_KEY;
    const totpSecret = vars.E2E_TOTP_SECRET;
    if (!mfaKey || !totpSecret) throw new Error('MFA_ENCRYPTION_KEY and E2E_TOTP_SECRET must be set in .dev.vars.');
    const privileged = new Set(['owner', 'general_manager', 'operations_manager']);
    for (const a of E2E_ACCOUNTS) {
      const roleId = roleIds[a.role];
      if (!roleId) throw new Error(`Role ${a.role} missing — run npm run db:seed first.`);
      const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, a.email));
      if (existing) {
        // Reset to a known state so tests are repeatable.
        await db.update(users).set({ passwordHash, roleId, isActive: true, mustChangePassword: false, failedLoginCount: 0, lockedUntil: null, deactivatedAt: null, deactivatedBy: null, deactivationReason: null, fullName: a.fullName, mfaEnabled: privileged.has(a.role), mfaSecretEncrypted: privileged.has(a.role) ? await encryptSecret(mfaKey, totpSecret) : null }).where(eq(users.id, existing.id));
        await db.delete(userPermissionOverrides).where(eq(userPermissionOverrides.userId, existing.id));
        await db.update(sessions).set({ revokedAt: new Date(), revokeReason: 'e2e reset' }).where(eq(sessions.userId, existing.id));
      } else {
        const [row] = await db.insert(users).values({ email: a.email, fullName: a.fullName, passwordHash, roleId, mustChangePassword: false, mfaEnabled: privileged.has(a.role), mfaSecretEncrypted: privileged.has(a.role) ? await encryptSecret(mfaKey, totpSecret) : null }).returning({ id: users.id });
        await db.insert(auditLogs).values({ action: 'user.e2e_seed', entityType: 'user', entityId: row!.id, summary: 'DEV-ONLY E2E account', after: { email: a.email, role: a.role } });
      }
    }
    console.log(`✓ ${E2E_ACCOUNTS.length} DEV-ONLY E2E accounts ready.`);
  } finally {
    await close();
  }
});
