import { users } from '@dj/db';
import { totp } from '@dj/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, setup, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => { h = await setup(); });
afterAll(async () => h.close());

describe('two-step verification (decision D1)', () => {
  it('password alone never creates a session for an enrolled account; a valid code does', async () => {
    const u = await h.createUser('general_manager');
    const step1 = await h.request('POST', '/api/auth/login', { body: { email: u.email, password: PASSWORD } });
    expect(step1.json).toMatchObject({ ok: false, mfaRequired: true });
    expect(step1.headers.get('set-cookie')).toBeNull();
    expect((await h.request('POST', '/api/auth/mfa/verify', { body: { mfaToken: step1.json.mfaToken, code: '000000' } })).json.error.code).toBe('MFA_CODE_INVALID');
    expect((await h.request('POST', '/api/auth/mfa/verify', { body: { mfaToken: `${step1.json.mfaToken}x`, code: await totp(h.totpSecrets.get(u.email)!) } })).status).toBe(401);
    const ok = await h.request('POST', '/api/auth/mfa/verify', { body: { mfaToken: step1.json.mfaToken, code: await totp(h.totpSecrets.get(u.email)!) } });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('set-cookie')).toContain('dj_sid');
  });

  it('wrong codes count toward the account lockout', async () => {
    const u = await h.createUser('operations_manager');
    let last = 0;
    for (let i = 0; i < 5; i++) {
      const s1 = await h.request('POST', '/api/auth/login', { body: { email: u.email, password: PASSWORD } });
      last = (await h.request('POST', '/api/auth/mfa/verify', { body: { mfaToken: s1.json.mfaToken, code: '111111' } })).status;
    }
    expect(last).toBe(401);
    const [row] = await h.db.select().from(users).where(eq(users.id, u.id));
    expect(row!.lockedUntil).not.toBeNull();
  });

  it('managers without MFA must enrol before doing anything else; staff are not forced', async () => {
    const gm = await h.as('general_manager', { mfa: false });
    expect((await gm.call('GET', '/api/customers')).json.error.code).toBe('MFA_ENROLLMENT_REQUIRED');
    expect((await gm.call('GET', '/api/auth/me')).json.mfa).toMatchObject({ enabled: false, enrollmentRequired: true });
    const setup1 = await gm.call('POST', '/api/auth/mfa/setup');
    expect(setup1.json.otpauthUri).toMatch(/^otpauth:\/\/totp\//);
    const [stored] = await h.db.select().from(users).where(eq(users.id, gm.user.id));
    expect(stored!.mfaSecretEncrypted).not.toContain(setup1.json.secret);
    expect((await gm.call('POST', '/api/auth/mfa/enable', { code: '123456' })).json.error.code).toBe('MFA_CODE_INVALID');
    expect((await gm.call('POST', '/api/auth/mfa/enable', { code: await totp(setup1.json.secret) })).status).toBe(200);
    expect((await gm.call('GET', '/api/customers')).status).toBe(200);
    expect((await gm.call('POST', '/api/auth/mfa/disable', { code: await totp(setup1.json.secret) })).json.error.code).toBe('MFA_REQUIRED_FOR_ROLE');
    const sales = await h.as('sales_cs');
    expect((await sales.call('GET', '/api/customers')).status).toBe(200);
    expect((await sales.call('GET', '/api/auth/me')).json.mfa.enrollmentRequired).toBe(false);
  });

  it('only the Owner may reset a manager\'s MFA; the target is signed out', async () => {
    const owner = await h.as('owner');
    const gm = await h.as('general_manager');
    const gm2 = await h.as('general_manager');
    expect((await gm.call('POST', `/api/users/${gm2.user.id}/mfa/reset`, { reason: 'lost phone' })).json.error.code).toBe('PRIVILEGED_ACCOUNT_OWNER_ONLY');
    expect((await owner.call('POST', `/api/users/${gm2.user.id}/mfa/reset`, { reason: 'lost phone' })).status).toBe(200);
    expect((await gm2.call('GET', '/api/auth/me')).status).toBe(401);
    const [row] = await h.db.select().from(users).where(eq(users.id, gm2.user.id));
    expect(row).toMatchObject({ mfaEnabled: false, mfaSecretEncrypted: null });
  });
});
