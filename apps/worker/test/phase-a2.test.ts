/**
 * Repair Phase A2 regressions:
 *  - DJ-AUDIT-0015: in a production build, privileged (Owner/Manager) accounts must never fall back to password-only
 *    login when the MFA secret is missing. Development keeps working without the key.
 *  - DJ-AUDIT-0030: guessing public quotation / feedback tokens is rate limited per IP; quote requests must carry
 *    the form fill time (startedAt).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, setup, type Harness } from './helpers';

describe('DJ-AUDIT-0015 — production build without MFA key fails closed for privileged accounts', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await setup({ production: true });
  });
  afterAll(async () => h.close());

  it('an Owner/Manager not yet enrolled cannot log in with a password alone', async () => {
    h.mfa.key = MFA_OFF;
    for (const role of ['owner', 'general_manager']) {
      const u = await h.createUser(role, { mfa: false });
      const r = await h.request('POST', '/api/auth/login', { body: { email: u.email, password: PASSWORD } });
      expect(r.status, role).toBe(503);
      expect(r.json.error.code).toBe('MFA_NOT_CONFIGURED');
      expect(r.headers.get('set-cookie')).toBeNull();
    }
  });

  it('an enrolled Manager is refused too (no silent fallback)', async () => {
    h.mfa.key = MFA_OFF;
    const u = await h.createUser('general_manager', { mfa: true });
    const r = await h.request('POST', '/api/auth/login', { body: { email: u.email, password: PASSWORD } });
    expect(r.status).toBe(503);
    expect(r.headers.get('set-cookie')).toBeNull();
  });

  it('an existing privileged session stops working when the key disappears; staff are unaffected', async () => {
    h.mfa.key = KEY_ON;
    const gm = await h.as('general_manager');
    const staff = await h.as('sales_cs');
    expect((await gm.call('GET', '/api/customers')).status).toBe(200);
    h.mfa.key = MFA_OFF;
    const after = await gm.call('GET', '/api/customers');
    expect(after.status).toBe(503);
    expect(after.json.error.code).toBe('MFA_NOT_CONFIGURED');
    expect((await staff.call('GET', '/api/customers')).status).toBe(200);
    const s2 = await h.createUser('sales_cs');
    expect((await h.request('POST', '/api/auth/login', { body: { email: s2.email, password: PASSWORD } })).status).toBe(200);
  });
});

describe('DJ-AUDIT-0015 — development build keeps its current behaviour', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await setup({ production: false });
  });
  afterAll(async () => h.close());

  it('without a key, a not-enrolled manager can still log in on DEV (local E2E needs no secret)', async () => {
    h.mfa.key = MFA_OFF;
    const u = await h.createUser('general_manager', { mfa: false });
    expect((await h.request('POST', '/api/auth/login', { body: { email: u.email, password: PASSWORD } })).status).toBe(200);
  });
});

describe('DJ-AUDIT-0030 — public token lookups are rate limited', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await setup();
  });
  afterAll(async () => h.close());
  const ip = (n: number) => ({ 'cf-connecting-ip': `198.51.100.${n}` });

  it('guessing quotation tokens from one IP hits 429 within 15 tries', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 15; i++) codes.push((await h.request('GET', `/api/public/quotations/${String(i).padStart(43, 'q')}`, { headers: ip(1) })).status);
    expect(codes.slice(0, 10).every((c) => c === 404)).toBe(true);
    expect(codes).toContain(429);
  });

  it('guessing feedback tokens (GET and POST, malformed or not) shares the same limit', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await h.request('GET', `/api/public/feedback/${String(i).padStart(43, 'f')}`, { headers: ip(2) })).status);
    for (let i = 0; i < 4; i++) codes.push((await h.request('GET', `/api/public/feedback/short${i}`, { headers: ip(2) })).status);
    expect(codes.every((c) => c === 404)).toBe(true);
    expect((await h.request('GET', `/api/public/quotations/${'z'.repeat(43)}`, { headers: ip(2) })).status).toBe(429);
    expect((await h.request('POST', `/api/public/feedback/${'y'.repeat(43)}`, { headers: ip(2), body: {} })).status).toBe(429);
  });

  it('another IP is not affected', async () => {
    expect((await h.request('GET', `/api/public/quotations/${'x'.repeat(43)}`, { headers: ip(3) })).status).toBe(404);
  });

  it('a quote request without the form fill time is rejected', async () => {
    const r = await h.request('POST', '/api/public/quote-requests', { body: { name: 'No Time', phone: '0797777777', eventDate: '2027-05-05', guestCount: 10, city: 'Amman', details: 'x', locale: 'ar' }, headers: ip(4) });
    expect(r.status).toBe(400);
  });
});

const MFA_OFF = null;
const KEY_ON = 'test-only-mfa-key';

describe('DJ-AUDIT-0015 — health reports whether the MFA secret is configured (used by the smoke check)', () => {
  it('reports true with a key and false without', async () => {
    const h = await setup();
    try {
      expect((await h.request('GET', '/api/health')).json).toEqual({ ok: true, mfaConfigured: true });
      h.mfa.key = null;
      expect((await h.request('GET', '/api/health')).json).toEqual({ ok: true, mfaConfigured: false });
    } finally {
      await h.close();
    }
  });
});
