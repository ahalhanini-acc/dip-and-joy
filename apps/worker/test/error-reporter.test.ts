/**
 * Protection A — error monitoring. Unexpected errors are written as one structured JSON line (Cloudflare Workers
 * Observability indexes these), optionally forwarded to an alert webhook, ALWAYS redacted, throttled per fingerprint,
 * and a failing webhook can never break the request. The client only receives a reference id.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createErrorReporter, scrub } from '../src/lib/error-reporter';
import { setup, type Harness } from './helpers';

describe('scrub', () => {
  it('removes connection strings, Neon passwords, bearer tokens, cookies, emails and phone numbers', () => {
    const s = scrub(`db postgresql://u:npg_abcDEF123@ep-x.neon.tech/db?sslmode=require failed; Authorization: Bearer abc.def.ghi cookie __Host-dj_sid=0123456789abcdef; user a.b@example.com phone 0790123456 / +962790123456`);
    expect(s).not.toMatch(/npg_|ep-x|abc\.def|0123456789abcdef|a\.b@example\.com|0790123456|962790123456/);
    expect(s).toContain('[REDACTED]');
  });
});

describe('createErrorReporter', () => {
  const lines: string[] = [];
  const log = (l: string) => lines.push(l);

  it('logs one JSON line with source, route, error name and a short reference id — no stack secrets', async () => {
    lines.length = 0;
    const r = createErrorReporter({ appEnv: 'staging', log });
    const ref = await r.report({ source: 'http', error: new Error(`boom postgresql://x:y@h/db`), method: 'POST', path: '/api/orders/123e4567-e89b-12d3-a456-426614174000/hold' });
    expect(ref).toMatch(/^[0-9a-f]{12}$/);
    expect(lines).toHaveLength(1);
    const j = JSON.parse(lines[0]!);
    expect(j).toMatchObject({ level: 'error', event: 'dj.error', ref, source: 'http', env: 'staging', method: 'POST', route: '/api/orders/:id/hold', name: 'Error' });
    expect(j.message).toContain('[REDACTED]');
    expect(JSON.stringify(j)).not.toContain('x:y@h');
  });

  it('forwards to the alert webhook when configured (redacted), and throttles repeats of the same error', async () => {
    const calls: { url: string; body: any }[] = [];
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init?.body)) });
      return new Response('ok');
    });
    let now = 1_000_000;
    const r = createErrorReporter({ appEnv: 'production', webhookUrl: 'https://alerts.example.test/hook', fetcher, log, now: () => now });
    await r.report({ source: 'cron', error: new Error('job failed for a.b@example.com') });
    await r.report({ source: 'cron', error: new Error('job failed for a.b@example.com') });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://alerts.example.test/hook');
    expect(calls[0]!.body.text).toContain('[DIP & JOY production]');
    expect(JSON.stringify(calls[0]!.body)).not.toContain('a.b@example.com');
    now += 5 * 60_000 + 1;
    await r.report({ source: 'cron', error: new Error('job failed for a.b@example.com') });
    expect(calls).toHaveLength(2);
    expect(calls[1]!.body.repeats).toBe(1); // one suppressed repeat is reported with the next alert
  });

  it('a failing or slow webhook never throws', async () => {
    const r = createErrorReporter({ appEnv: 'staging', webhookUrl: 'https://alerts.example.test/hook', fetcher: async () => { throw new Error('network down'); }, log });
    await expect(r.report({ source: 'queue', error: 'string error' })).resolves.toMatch(/^[0-9a-f]{12}$/);
  });

  it('ignores a non-https webhook (never sends errors in clear text)', async () => {
    const fetcher = vi.fn(async () => new Response('ok'));
    const r = createErrorReporter({ appEnv: 'staging', webhookUrl: 'http://insecure.example.test', fetcher, log });
    await r.report({ source: 'http', error: new Error('x') });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('wired into the API', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await setup();
  });
  afterAll(async () => h.close());

  it('an unexpected error returns INTERNAL_ERROR with a reference id that matches the log line', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.app.get('/api/__boom', () => {
      throw new Error('kaboom postgresql://secret@host/db');
    });
    const res = await h.request('GET', '/api/__boom');
    expect(res.status).toBe(500);
    expect(res.json.error.code).toBe('INTERNAL_ERROR');
    expect(res.json.error.ref).toMatch(/^[0-9a-f]{12}$/);
    const logged = spy.mock.calls.map((c) => String(c[0])).find((l) => l.includes('"dj.error"'));
    expect(logged).toBeDefined();
    expect(JSON.parse(logged!).ref).toBe(res.json.error.ref);
    expect(logged).not.toContain('secret@host');
    spy.mockRestore();
  });
});
