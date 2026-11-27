import { auditLogs, loginEvents, sessions, users } from '@dj/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, setup, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await setup();
});
afterAll(async () => h.close());

describe('login', () => {
  it('sets an HttpOnly, SameSite=Strict session cookie; the token is stored only as a hash', async () => {
    const u = await h.createUser('sales_cs');
    const res = await h.login(u.email);
    expect(res.status).toBe(200);
    expect(res.setCookie).toMatch(/HttpOnly/i);
    expect(res.setCookie).toMatch(/SameSite=Strict/i);
    expect(res.setCookie).toMatch(/Path=\//);
    const token = res.cookie.split('=')[1]!;
    const rows = await h.db.select().from(sessions).where(eq(sessions.userId, u.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).not.toBe(token);
    expect(rows[0]!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('uses a Secure __Host- cookie over HTTPS', async () => {
    const u = await h.createUser('driver');
    const res = await h.app.request('https://app.example.test/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-dj-request': '1' },
      body: JSON.stringify({ email: u.email, password: PASSWORD }),
    });
    expect(res.status).toBe(200);
    const sc = res.headers.get('set-cookie')!;
    expect(sc).toMatch(/^__Host-dj_sid=/);
    expect(sc).toMatch(/Secure/i);
    expect(res.headers.get('strict-transport-security')).toMatch(/max-age/);
  });

  it('accepts e-mail case-insensitively', async () => {
    const u = await h.createUser('driver');
    expect((await h.login(u.email.toUpperCase())).status).toBe(200);
  });

  it('rejects wrong passwords and unknown e-mails with the same generic error, and records them', async () => {
    const u = await h.createUser('driver');
    const bad = await h.login(u.email, 'wrong-password-1');
    const unknown = await h.login('nobody@test.dipandjoy.test');
    expect(bad.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(bad.json.error.code).toBe('INVALID_CREDENTIALS');
    expect(unknown.json.error.code).toBe('INVALID_CREDENTIALS');
    expect(bad.setCookie).toBe('');
    const events = await h.db.select().from(loginEvents).where(eq(loginEvents.emailAttempted, u.email));
    expect(events.some((e) => !e.success && e.failureReason === 'bad_password')).toBe(true);
  });

  it('locks the account after 5 consecutive failures, even for the right password', async () => {
    const u = await h.createUser('driver');
    for (let i = 0; i < 5; i++) await h.login(u.email, 'wrong-password-1');
    const locked = await h.login(u.email);
    expect(locked.status).toBe(423);
    expect(locked.json.error.code).toBe('ACCOUNT_LOCKED');
  });

  it('refuses deactivated accounts', async () => {
    const u = await h.createUser('driver');
    await h.setActive(u.id, false);
    const res = await h.login(u.email);
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe('ACCOUNT_DISABLED');
  });

  it('never stores or returns the password in audit or login records', async () => {
    const all = JSON.stringify(await h.db.select().from(auditLogs)) + JSON.stringify(await h.db.select().from(loginEvents));
    expect(all).not.toContain(PASSWORD);
    expect(all).not.toContain('wrong-password-1');
  });
});

describe('session lifecycle', () => {
  it('/me returns the user, role, permissions and localisation settings', async () => {
    const { call } = await h.as('general_manager');
    const me = await call('GET', '/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.json.user.roleKey).toBe('general_manager');
    expect(me.json.user.tier).toBe('manager');
    expect(me.json.permissions).toContain('users.create');
    expect(me.json.settings).toMatchObject({ currency: 'JOD', currencyDecimals: 3, timezone: 'Asia/Amman', defaultLocale: 'ar' });
    expect(me.json.user.passwordHash).toBeUndefined();
  });

  it('logout revokes the session server-side', async () => {
    const { call, cookie } = await h.as('driver');
    expect((await call('POST', '/api/auth/logout')).status).toBe(200);
    expect((await h.request('GET', '/api/auth/me', { cookie })).status).toBe(401);
  });

  it('a revoked session is rejected immediately', async () => {
    const { user, cookie } = await h.as('driver');
    await h.db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.userId, user.id));
    expect((await h.request('GET', '/api/auth/me', { cookie })).status).toBe(401);
  });

  it('an expired session is rejected', async () => {
    const { user, cookie } = await h.as('driver');
    await h.db.update(sessions).set({ idleExpiresAt: new Date(Date.now() - 1000) }).where(eq(sessions.userId, user.id));
    expect((await h.request('GET', '/api/auth/me', { cookie })).status).toBe(401);
  });

  it('deactivating a user kills existing sessions', async () => {
    const { user, cookie } = await h.as('driver');
    await h.setActive(user.id, false);
    expect((await h.request('GET', '/api/auth/me', { cookie })).status).toBe(401);
  });

  it('users can list and revoke their own sessions only', async () => {
    const a = await h.as('driver');
    const second = await h.login(a.user.email);
    const list = await a.call('GET', '/api/auth/sessions');
    expect(list.json.items).toHaveLength(2);
    const other = list.json.items.find((s: { current: boolean }) => !s.current);
    expect((await a.call('POST', `/api/auth/sessions/${other.id}/revoke`)).status).toBe(200);
    expect((await h.request('GET', '/api/auth/me', { cookie: second.cookie })).status).toBe(401);
    const b = await h.as('driver');
    const bList = await b.call('GET', '/api/auth/sessions');
    expect((await a.call('POST', `/api/auth/sessions/${bList.json.items[0].id}/revoke`)).status).toBe(404);
  });
});

describe('forced password change', () => {
  it('blocks everything except me/logout/change-password until the password is changed', async () => {
    const { user, cookie, call } = await h.as('general_manager', { mustChangePassword: true });
    expect((await call('GET', '/api/auth/me')).status).toBe(200);
    const blocked = await call('GET', '/api/users');
    expect(blocked.status).toBe(403);
    expect(blocked.json.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect((await call('POST', '/api/auth/change-password', { currentPassword: 'nope', newPassword: 'Brand-new-pass-1' })).json.error.code).toBe('CURRENT_PASSWORD_INCORRECT');
    expect((await call('POST', '/api/auth/change-password', { currentPassword: PASSWORD, newPassword: 'short' })).status).toBe(400);
    expect((await call('POST', '/api/auth/change-password', { currentPassword: PASSWORD, newPassword: PASSWORD })).json.error.code).toBe('PASSWORD_REUSE');
    expect((await call('POST', '/api/auth/change-password', { currentPassword: PASSWORD, newPassword: 'Brand-new-pass-1' })).status).toBe(200);
    expect((await h.request('GET', '/api/users', { cookie })).status).toBe(200);
    const [u] = await h.db.select().from(users).where(eq(users.id, user.id));
    expect(u!.mustChangePassword).toBe(false);
    expect((await h.login(user.email, 'Brand-new-pass-1')).status).toBe(200);
  });

  it('changing the password signs out other sessions', async () => {
    const a = await h.as('driver');
    const other = await h.login(a.user.email);
    expect((await a.call('POST', '/api/auth/change-password', { currentPassword: PASSWORD, newPassword: 'Another-pass-22' })).status).toBe(200);
    expect((await h.request('GET', '/api/auth/me', { cookie: other.cookie })).status).toBe(401);
    expect((await a.call('GET', '/api/auth/me')).status).toBe(200);
  });
});

describe('CSRF & request hygiene', () => {
  it('rejects state-changing requests without the X-DJ-Request header', async () => {
    const res = await h.app.request('http://localhost/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'a@b.test', password: 'x' }),
    });
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('CSRF_REJECTED');
  });

  it('rejects cross-origin state-changing requests', async () => {
    const { cookie } = await h.as('driver');
    const res = await h.request('POST', '/api/auth/logout', { cookie, headers: { origin: 'https://evil.example' } });
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe('CSRF_REJECTED');
  });

  it('rejects non-JSON bodies', async () => {
    const res = await h.app.request('http://localhost/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-dj-request': '1' },
      body: 'email=a&password=b',
    });
    expect(res.status).toBe(415);
  });

  it('sets security headers and returns JSON 404 for unknown API routes', async () => {
    const res = await h.request('GET', '/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-security-policy')).toMatch(/default-src 'none'/);
  });
});
