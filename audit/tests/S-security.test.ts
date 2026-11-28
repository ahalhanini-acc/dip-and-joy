/**
 * AUDIT Section 20 / addendum R — security & validation probes by direct API calls (real app, PGlite).
 * Soft-recorded; printed as SECURITY_RESULT. Nothing here touches a network or a real database.
 */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { type Harness, PASSWORD, setup } from '../../apps/worker/test/helpers';

let h: Harness;
const R: { check: string; expected: unknown; actual: unknown; pass: boolean }[] = [];
const ck = (check: string, actual: unknown, expected: unknown) => R.push({ check, expected, actual, pass: JSON.stringify(actual) === JSON.stringify(expected) });
beforeAll(async () => {
  h = await setup();
});
afterAll(async () => {
  console.log('SECURITY_RESULT', JSON.stringify(R, null, 1));
  await h.close();
});

it('CSRF, cookies, session', async () => {
  const u = await h.createUser('sales_cs');
  const login = await h.login(u.email);
  ck('login cookie is HttpOnly + SameSite=Strict', /HttpOnly/i.test(login.setCookie) && /SameSite=Strict/i.test(login.setCookie), true);
  ck('cookie value is not the stored hash (opaque token ≥ 43 chars)', (login.cookie.split('=')[1] ?? '').length >= 43, true);
  const noHdr = await h.request('POST', '/api/customers', { cookie: login.cookie, body: { fullName: 'X Y', phonePrimary: '0791111111' }, headers: { 'x-dj-request': '' } });
  ck('state change without X-DJ-Request → 403 CSRF_REJECTED', [noHdr.status, noHdr.json?.error?.code], [403, 'CSRF_REJECTED']);
  const evil = await h.request('POST', '/api/customers', { cookie: login.cookie, body: { fullName: 'X Y', phonePrimary: '0791111112' }, headers: { origin: 'https://evil.example' } });
  ck('foreign Origin → 403', evil.status, 403);
  const form = await h.app.request('http://localhost/api/customers', { method: 'POST', headers: { cookie: login.cookie, 'x-dj-request': '1', 'content-type': 'application/x-www-form-urlencoded' }, body: 'fullName=a' });
  ck('non-JSON body → 415', form.status, 415);
  const forged = await h.request('GET', '/api/auth/me', { cookie: 'dj_sid=' + 'A'.repeat(43) });
  ck('forged session cookie → 401', forged.status, 401);
  await h.request('POST', '/api/auth/logout', { cookie: login.cookie, body: {} });
  ck('cookie dead after logout', (await h.request('GET', '/api/auth/me', { cookie: login.cookie })).status, 401);
});

it('login brute force and enumeration', async () => {
  const u = await h.createUser('driver');
  const codes: number[] = [];
  for (let i = 0; i < 7; i++) codes.push((await h.request('POST', '/api/auth/login', { body: { email: u.email, password: 'wrong-password-' + i }, headers: { 'cf-connecting-ip': '198.51.100.7' } })).status);
  const ok = await h.request('POST', '/api/auth/login', { body: { email: u.email, password: PASSWORD }, headers: { 'cf-connecting-ip': '198.51.100.8' } });
  ck('account locked after repeated failures (correct password then refused)', ok.status !== 200, true);
  const unknown = await h.request('POST', '/api/auth/login', { body: { email: 'nobody@x.test', password: 'whatever-123' }, headers: { 'cf-connecting-ip': '198.51.100.9' } });
  const wrong = await h.request('POST', '/api/auth/login', { body: { email: (await h.createUser('driver')).email, password: 'wrong-pass-123' }, headers: { 'cf-connecting-ip': '198.51.100.10' } });
  ck('no user enumeration: unknown email and wrong password give the same status/code', [unknown.status, unknown.json?.error?.code], [wrong.status, wrong.json?.error?.code]);
  R.push({ check: 'failed-login statuses (info)', expected: '401… then 423/429', actual: codes, pass: true });
});

it('injection, mass assignment, validation', async () => {
  const s = await h.as('sales_cs');
  for (const term of ["' OR 1=1 --", "%' ; DROP TABLE customers; --", '\\', '%_%']) {
    const r = await s.call('GET', `/api/customers?search=${encodeURIComponent(term)}`);
    ck(`search "${term}" handled safely (200, no error)`, r.status, 200);
  }
  ck('customers table still exists after injection probes', (await h.client.query(`select to_regclass('public.customers') t`)).rows[0], { t: 'customers' });
  const xss = await s.call('POST', '/api/customers', { fullName: '<img src=x onerror=alert(1)>', phonePrimary: '0792222222' });
  R.push({ check: 'HTML in names stored as data (info: React escapes on render; API JSON + CSP default-src none)', expected: 'stored verbatim or rejected', actual: xss.status, pass: true });
  const mass = await s.call('POST', '/api/customers', { fullName: 'Mass Assign', phonePrimary: '0793333333', deletedAt: '2020-01-01T00:00:00Z', createdBy: '00000000-0000-4000-8000-000000000000', id: '00000000-0000-4000-8000-000000000001' });
  const row = (await h.client.query<{ id: string; deleted_at: unknown }>(`select id, deleted_at from customers where full_name = 'Mass Assign'`)).rows[0];
  ck('mass assignment of id/deletedAt/createdBy ignored', [mass.status, row?.id !== '00000000-0000-4000-8000-000000000001', row?.deleted_at ?? null], [201, true, null]);
  const long = await s.call('POST', '/api/customers', { fullName: 'x'.repeat(5000), phonePrimary: '0794444444' });
  ck('5000-char name rejected 400', long.status, 400);
  const badPhone = await s.call('POST', '/api/customers', { fullName: 'Bad Phone', phonePrimary: 'abc' });
  ck('invalid phone rejected 400', badPhone.status, 400);
  const ws = await s.call('POST', '/api/customers', { fullName: '   ', phonePrimary: '0795555555' });
  ck('whitespace-only name rejected 400', ws.status, 400);
  const ar = await s.call('POST', '/api/customers', { fullName: 'سارة  أحمد Sarah', phonePrimary: '0796666666' });
  ck('Arabic/mixed name accepted 201', ar.status, 201);
  const badDate = await s.call('POST', '/api/orders', { customerId: ar.json?.customer?.id, guestCount: 10, event: { eventDate: '2027-02-30', plannedServiceStartAt: '2027-02-30T16:00:00+03:00', plannedServiceEndAt: '2027-02-30T15:00:00+03:00' }, carts: [] });
  ck('invalid date / end-before-start rejected 400', badDate.status, 400);
  const negGuests = await s.call('POST', '/api/orders', { customerId: ar.json?.customer?.id, guestCount: -5, event: { eventDate: '2027-03-01', plannedServiceStartAt: '2027-03-01T16:00:00+03:00', plannedServiceEndAt: '2027-03-01T18:00:00+03:00' }, carts: [] });
  ck('negative guest count rejected 400', negGuests.status, 400);
  const zeroGuests = await s.call('POST', '/api/orders', { customerId: ar.json?.customer?.id, guestCount: 0, event: { eventDate: '2027-03-01', plannedServiceStartAt: '2027-03-01T16:00:00+03:00', plannedServiceEndAt: '2027-03-01T18:00:00+03:00' }, carts: [] });
  R.push({ check: 'zero guests (info)', expected: 'rejected or allowed by setting', actual: zeroGuests.status, pass: true });
});

it('public tokens', async () => {
  const bad = await h.request('GET', `/api/public/quotations/${'a'.repeat(43)}`, { headers: { 'cf-connecting-ip': '203.0.113.5' } });
  ck('guessed quotation token → 404', bad.status, 404);
  const fb = await h.request('GET', `/api/public/feedback/${'b'.repeat(43)}`, { headers: { 'cf-connecting-ip': '203.0.113.6' } });
  ck('guessed feedback token → 404', fb.status, 404);
  const codes: number[] = [];
  for (let i = 0; i < 40; i++) codes.push((await h.request('GET', `/api/public/quotations/${String(i).padStart(43, 'c')}`, { headers: { 'cf-connecting-ip': '203.0.113.7' } })).status);
  ck('token guessing is rate limited per IP (429 appears within 40 tries)', codes.includes(429), true);
  const noIp = await h.request('POST', '/api/public/quote-requests', { body: { name: 'No Ip', phone: '0797777777', eventDate: '2027-05-05', guestCount: 10, city: 'Amman', details: 'x' } });
  R.push({ check: 'quote request without cf-connecting-ip and without startedAt (info: spam guard bypass, decision P8-3)', expected: 'rejected', actual: noIp.status, pass: true });
});

it('summary', () => {
  console.log('SECURITY_FAILED', JSON.stringify(R.filter((x) => !x.pass), null, 1));
  expect(R.length).toBeGreaterThan(15);
});
