/**
 * Regression for DJ-AUDIT-0001 / DJ-AUDIT-0002 (incident 2026-11-27 class): a non-production Worker must never open a
 * connection to a database other than the pinned DEV fingerprint, whatever APP_ENV says.
 * NO NETWORK: createNeonDatabase is replaced by a recorder; URLs are synthetic with fake credentials.
 */
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

const PROD = 'ep-cool-shape-bh5vvjzf-pooler.c-10.eu-central-1.aws.neon.tech';
const UNLISTED = 'ep-fake-newprod-000000-pooler.c-10.eu-central-1.aws.neon.tech';
const DEV = 'ep-wild-shadow-bhvi3vox-pooler.c-10.eu-central-1.aws.neon.tech';
const url = (host: string) => `postgresql://u:fake_pw@${host}/neondb?sslmode=require`;
const fp = (u: string) => {
  const x = new URL(u);
  return createHash('sha256').update(`${x.hostname}/${x.pathname}`).digest('hex').slice(0, 12);
};
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;

async function load(deployEnv: string) {
  vi.resetModules();
  const calls: string[] = [];
  vi.doMock('../src/build-env', () => ({ DEPLOY_ENV: deployEnv }));
  vi.doMock('@dj/db', async (orig) => ({
    ...((await orig()) as object),
    createNeonDatabase: (u: string) => {
      calls.push(u);
      throw new Error('TEST_NO_CONNECT');
    },
  }));
  const worker = (await import('../src/index')).default;
  return { worker, calls };
}
afterEach(() => {
  vi.doUnmock('../src/build-env');
  vi.doUnmock('@dj/db');
});

describe('non-production Worker database guard', () => {
  const refuse: [string, Record<string, string | undefined>][] = [
    ['denylisted production endpoint', { APP_ENV: 'development', DATABASE_URL: url(PROD), DEV_DB_FINGERPRINT: fp(url(PROD)) }],
    ['unlisted endpoint, dev fingerprint (DJ-AUDIT-0001)', { APP_ENV: 'development', DATABASE_URL: url(UNLISTED), DEV_DB_FINGERPRINT: fp(url(DEV)) }],
    ['unlisted endpoint, no fingerprint pinned (DJ-AUDIT-0001)', { APP_ENV: 'development', DATABASE_URL: url(UNLISTED) }],
    ['dev URL but fingerprint missing', { APP_ENV: 'development', DATABASE_URL: url(DEV) }],
    ['APP_ENV=production in a development build (DJ-AUDIT-0002)', { APP_ENV: 'production', DATABASE_URL: url(PROD) }],
    ['APP_ENV=production + matching fingerprint in a development build', { APP_ENV: 'production', DATABASE_URL: url(PROD), DEV_DB_FINGERPRINT: fp(url(PROD)) }],
    ['malformed URL', { APP_ENV: 'development', DATABASE_URL: 'not a url', DEV_DB_FINGERPRINT: 'abc' }],
  ];
  for (const [name, env] of refuse) {
    it(`refuses before connecting: ${name}`, async () => {
      const { worker, calls } = await load('development');
      const res = await worker.fetch(new Request('http://localhost/api/health'), env as never, ctx);
      expect(res.status).toBe(503);
      expect((await res.json()).error.code).toBe('DATABASE_TARGET_REFUSED');
      await expect(worker.scheduled({} as never, env as never, ctx)).rejects.toThrow(/DATABASE_TARGET_REFUSED/);
      expect(calls).toEqual([]);
    });
  }

  it('allows the pinned DEV database in a development build', async () => {
    const { worker, calls } = await load('development');
    await worker.fetch(new Request('http://localhost/api/health'), { APP_ENV: 'development', DATABASE_URL: url(DEV), DEV_DB_FINGERPRINT: fp(url(DEV)) } as never, ctx);
    expect(calls).toEqual([url(DEV)]);
  });

  it('a staging build is held to the same rule (pinned fingerprint required)', async () => {
    const { worker, calls } = await load('staging');
    const res = await worker.fetch(new Request('http://localhost/api/health'), { APP_ENV: 'staging', DATABASE_URL: url(UNLISTED) } as never, ctx);
    expect(res.status).toBe(503);
    expect(calls).toEqual([]);
  });

  it('only a production BUILD with APP_ENV=production may use a production endpoint', async () => {
    const { worker, calls } = await load('production');
    await worker.fetch(new Request('https://app.example/api/health'), { APP_ENV: 'production', DATABASE_URL: url(PROD) } as never, ctx);
    expect(calls).toEqual([url(PROD)]);
  });

  it('a production build with a non-production APP_ENV is refused (mismatch)', async () => {
    const { worker, calls } = await load('production');
    const res = await worker.fetch(new Request('https://app.example/api/health'), { APP_ENV: 'development', DATABASE_URL: url(PROD) } as never, ctx);
    expect(res.status).toBe(503);
    expect(calls).toEqual([]);
  });
});
