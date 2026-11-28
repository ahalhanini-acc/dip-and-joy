/**
 * AUDIT addendum F / L — regression of the 2026-11-27 incident.
 * Proves (or disproves) that no db script or non-production Worker can reach a production endpoint.
 * NO NETWORK: the Neon Pool and createNeonDatabase are replaced with recorders BEFORE any module loads;
 * `.dev.vars` is replaced with an in-memory string via a node:fs mock. The real .dev.vars is never read.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync as realRead } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const PROD_HOST = 'ep-cool-shape-bh5vvjzf-pooler.c-10.eu-central-1.aws.neon.tech'; // denylisted id (synthetic URL, fake creds)
const UNLISTED_PROD_HOST = 'ep-fake-newprod-000000-pooler.c-10.eu-central-1.aws.neon.tech'; // a production endpoint NOT on the denylist
const DEV_HOST = 'ep-wild-shadow-bhvi3vox-pooler.c-10.eu-central-1.aws.neon.tech';
const url = (host: string, q = '') => `postgresql://audit_user:audit_fake_pw@${host}/neondb?sslmode=require${q}`;
const fp = (u: string) => {
  const x = new URL(u);
  return createHash('sha256').update(`${x.hostname}/${x.pathname}`).digest('hex').slice(0, 12);
};

// ---- recorders -----------------------------------------------------------------------------------------
const poolCalls: string[] = [];
let fakeDevVars = '';

vi.mock('@neondatabase/serverless', () => {
  class Pool {
    constructor(cfg: { connectionString: string }) {
      poolCalls.push(cfg.connectionString);
      throw new Error('AUDIT_POOL_CONSTRUCTED'); // never allow a real connection attempt
    }
  }
  return { Pool, neonConfig: {} };
});

vi.mock('node:fs', async (orig) => {
  const real = (await orig()) as typeof import('node:fs');
  const isDevVars = (p: unknown) => typeof p === 'string' && p.endsWith('.dev.vars');
  return {
    ...real,
    default: real,
    existsSync: (p: string) => (isDevVars(p) ? fakeDevVars !== '' : real.existsSync(p)),
    readFileSync: (p: string, ...rest: unknown[]) => (isDevVars(p) ? fakeDevVars : (real.readFileSync as (...a: unknown[]) => unknown)(p, ...rest)),
  };
});

function vars(v: Record<string, string | undefined>) {
  fakeDevVars = Object.entries(v)
    .filter(([, val]) => val !== undefined)
    .map(([k, val]) => `${k}="${val}"`)
    .join('\n');
}

beforeEach(() => {
  poolCalls.length = 0;
  vi.resetModules();
});
afterEach(() => {
  fakeDevVars = '';
  delete process.env.DATABASE_URL;
});

// ---- 1. requireDevDatabase (shared by every db script) --------------------------------------------------
describe('F1 requireDevDatabase rejects unsafe configs before any connection', () => {
  const cases: [string, Record<string, string | undefined>][] = [
    ['no .dev.vars at all', {}],
    ['DB_TARGET missing', { DATABASE_URL: url(DEV_HOST), DEV_DB_FINGERPRINT: fp(url(DEV_HOST)) }],
    ['DB_TARGET=prod', { DB_TARGET: 'prod', DATABASE_URL: url(DEV_HOST), DEV_DB_FINGERPRINT: fp(url(DEV_HOST)) }],
    ['DB_TARGET=Dev (case)', { DB_TARGET: 'Dev', DATABASE_URL: url(DEV_HOST), DEV_DB_FINGERPRINT: fp(url(DEV_HOST)) }],
    ['APP_ENV=production', { DB_TARGET: 'dev', APP_ENV: 'production', DATABASE_URL: url(DEV_HOST), DEV_DB_FINGERPRINT: fp(url(DEV_HOST)) }],
    ['denylisted prod endpoint even with its own matching fingerprint', { DB_TARGET: 'dev', DATABASE_URL: url(PROD_HOST), DEV_DB_FINGERPRINT: fp(url(PROD_HOST)) }],
    ['denylisted prod endpoint, direct (non-pooler) host', { DB_TARGET: 'dev', DATABASE_URL: url(PROD_HOST.replace('-pooler', '')), DEV_DB_FINGERPRINT: fp(url(PROD_HOST.replace('-pooler', ''))) }],
    ['unlisted endpoint, fingerprint missing', { DB_TARGET: 'dev', DATABASE_URL: url(UNLISTED_PROD_HOST) }],
    ['unlisted endpoint, fingerprint empty string', { DB_TARGET: 'dev', DATABASE_URL: url(UNLISTED_PROD_HOST), DEV_DB_FINGERPRINT: '' }],
    ['unlisted endpoint, malformed fingerprint', { DB_TARGET: 'dev', DATABASE_URL: url(UNLISTED_PROD_HOST), DEV_DB_FINGERPRINT: 'not-a-hash!!' }],
    ['unlisted endpoint, the DEV fingerprint (mismatch)', { DB_TARGET: 'dev', DATABASE_URL: url(UNLISTED_PROD_HOST), DEV_DB_FINGERPRINT: fp(url(DEV_HOST)) }],
    ['unlisted endpoint, uppercase fingerprint', { DB_TARGET: 'dev', DATABASE_URL: url(UNLISTED_PROD_HOST), DEV_DB_FINGERPRINT: fp(url(DEV_HOST)).toUpperCase() }],
    ['malformed DATABASE_URL', { DB_TARGET: 'dev', DATABASE_URL: 'not a url', DEV_DB_FINGERPRINT: 'abc' }],
    ['placeholder DATABASE_URL', { DB_TARGET: 'dev', DATABASE_URL: ['postgresql:/', 'USER:PASSWORD@ep-xxxx-pooler.x', 'neondb'].join('/'), DEV_DB_FINGERPRINT: 'abc' }],
    ['dev host but different database path', { DB_TARGET: 'dev', DATABASE_URL: url(DEV_HOST).replace('/neondb', '/otherdb'), DEV_DB_FINGERPRINT: fp(url(DEV_HOST)) }],
  ];
  for (const [name, v] of cases) {
    it(`refuses: ${name}`, async () => {
      vars(v);
      const { requireDevDatabase } = await import('../../packages/db/scripts/env');
      expect(() => requireDevDatabase()).toThrow();
      expect(poolCalls).toEqual([]);
    });
  }

  it('accepts only the pinned dev config, and ignores a production DATABASE_URL in process.env', async () => {
    process.env.DATABASE_URL = url(PROD_HOST); // shell override must not win
    vars({ DB_TARGET: 'dev', DATABASE_URL: url(DEV_HOST), DEV_DB_FINGERPRINT: fp(url(DEV_HOST)) });
    const { requireDevDatabase } = await import('../../packages/db/scripts/env');
    expect(requireDevDatabase().url).toBe(url(DEV_HOST));
  });

  it('RISK: a Neon `options=endpoint=` override on the dev host is NOT detected (fingerprint ignores the query string)', async () => {
    const u = url(DEV_HOST, '&options=endpoint%3Dep-cool-shape-bh5vvjzf');
    vars({ DB_TARGET: 'dev', DATABASE_URL: u, DEV_DB_FINGERPRINT: fp(u) });
    const { requireDevDatabase } = await import('../../packages/db/scripts/env');
    // Documented (not asserted as safe): the guard accepts this URL. Whether Neon would route it to the
    // production endpoint was NOT tested (that would require a real connection) — see ENVIRONMENT_SAFETY_REPORT.
    expect(requireDevDatabase().url).toBe(u);
  });
});

// ---- 2. Every real script entry point, run end-to-end with a production-like config ------------------------
describe('F2 every db script refuses a production endpoint before constructing a Pool', () => {
  const scripts = ['migrate.ts', 'seed.ts', 'seed-e2e.ts', 'bootstrap-owner.ts', 'drift.ts', 'sync-role.ts'];
  const configs: [string, Record<string, string>][] = [
    ['denylisted prod endpoint', { DB_TARGET: 'dev', DATABASE_URL: url(PROD_HOST), DEV_DB_FINGERPRINT: fp(url(PROD_HOST)) }],
    ['unlisted prod endpoint, dev fingerprint', { DB_TARGET: 'dev', DATABASE_URL: url(UNLISTED_PROD_HOST), DEV_DB_FINGERPRINT: fp(url(DEV_HOST)) }],
    ['unlisted prod endpoint, no fingerprint', { DB_TARGET: 'dev', DATABASE_URL: url(UNLISTED_PROD_HOST) }],
  ];
  for (const s of scripts) {
    for (const [name, v] of configs) {
      it(`${s} — ${name}`, async () => {
        vars(v);
        const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
        const err = vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
        const origArgv = process.argv;
        process.argv = [origArgv[0]!, s, s === 'migrate.ts' ? 'status' : 'x', '--confirm'];
        try {
          await import(`../../packages/db/scripts/${s}`).catch(() => {});
          await new Promise((r) => setTimeout(r, 300)); // runMain is async
        } finally {
          process.argv = origArgv;
        }
        expect(poolCalls).toEqual([]);
        expect(exit).toHaveBeenCalledWith(1);
        // the error printed must not contain the credential
        for (const c of err.mock.calls) expect(String(c[0])).not.toContain('audit_fake_pw');
        vi.restoreAllMocks();
      });
    }
  }
});

describe('F2b positive control: the recorder does observe a connection when the config is the pinned dev one', () => {
  it('migrate.ts status with the pinned dev config reaches new Pool (recorded, not connected)', async () => {
    vars({ DB_TARGET: 'dev', DATABASE_URL: url(DEV_HOST), DEV_DB_FINGERPRINT: fp(url(DEV_HOST)) });
    vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const a = process.argv;
    process.argv = [a[0]!, 'migrate.ts', 'status'];
    try {
      await import('../../packages/db/scripts/migrate.ts').catch(() => {});
      await new Promise((r) => setTimeout(r, 300));
    } finally {
      process.argv = a;
    }
    expect(poolCalls).toEqual([url(DEV_HOST)]);
    vi.restoreAllMocks();
  });
});

// ---- 3. Static: no connection path bypasses the guard ----------------------------------------------------
describe('F3 static scan of connection paths', () => {
  function walk(dir: string, out: string[] = []): string[] {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (['node_modules', 'dist', '.wrangler', 'test-results', 'playwright-report', 'audit', 'docs'].includes(e.name)) continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p, out);
      else if (/\.(ts|mts|tsx|js|mjs)$/.test(e.name) && !/\.test\./.test(e.name)) out.push(p);
    }
    return out;
  }
  const files = walk(ROOT).map((f) => ({ f: f.slice(ROOT.length + 1), src: realRead(f, 'utf8') }));

  it('only known files construct a Neon Pool / connection', () => {
    const hits = files.filter((x) => /new Pool\(|createNeonDatabase\(|\bneon\(|new Client\(/.test(x.src)).map((x) => x.f).sort();
    expect(hits).toEqual(
      [
        'apps/worker/src/index.ts',
        'packages/db/scripts/bootstrap-owner.ts',
        'packages/db/scripts/drift.ts',
        'packages/db/scripts/migrate.ts',
        'packages/db/scripts/prod-cleanup.ts',
        'packages/db/scripts/seed-e2e.ts',
        'packages/db/scripts/seed.ts',
        'packages/db/scripts/sync-role.ts',
        'packages/db/src/client.ts',
      ].sort(),
    );
  });

  it('every db script except the owner-run prod-cleanup calls requireDevDatabase before connecting', () => {
    for (const x of files.filter((y) => y.f.startsWith('packages/db/scripts/') && /new Pool\(|createNeonDatabase\(/.test(y.src))) {
      if (x.f.endsWith('prod-cleanup.ts')) continue;
      const g = x.src.indexOf('requireDevDatabase()');
      const c = Math.min(...[x.src.indexOf('new Pool('), x.src.indexOf('createNeonDatabase(')].filter((i) => i >= 0));
      expect(g, x.f).toBeGreaterThan(0);
      expect(g, x.f).toBeLessThan(c);
    }
  });

  it('prod-cleanup reads its URL only from process.env.PROD_CLEANUP_URL and is pinned to one endpoint', () => {
    const src = files.find((x) => x.f.endsWith('prod-cleanup.ts'))!.src;
    expect(src).toContain('process.env.PROD_CLEANUP_URL');
    expect(src).not.toMatch(/\.dev\.vars|loadDevVars|DATABASE_URL/);
  });
});

// ---- 4. Worker guard (wrangler dev / staging / Playwright webServer) --------------------------------------
describe('F4 non-production Worker guard', () => {
  async function loadWorker() {
    const calls: string[] = [];
    vi.doMock('@dj/db', async (orig) => ({
      ...((await orig()) as object),
      createNeonDatabase: (u: string) => {
        calls.push(u);
        throw new Error('AUDIT_WORKER_CONNECT');
      },
    }));
    const mod = (await import('../../apps/worker/src/index')).default;
    const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
    return { mod, calls, ctx };
  }
  afterEach(() => vi.doUnmock('@dj/db'));

  it('development Worker + denylisted endpoint → no connection (fetch and cron)', async () => {
    const { mod, calls, ctx } = await loadWorker();
    const env = { APP_ENV: 'development', DATABASE_URL: url(PROD_HOST) } as never;
    const res = await mod.fetch(new Request('http://localhost/api/health'), env, ctx);
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(() => mod.scheduled({} as never, env, ctx)).toThrow(/Refusing/);
    expect(calls).toEqual([]);
    expect(await res.text()).not.toContain('audit_fake_pw');
  });

  it('DEFECT DJ-AUDIT-0001: development Worker connects to ANY production endpoint not on the denylist (no fingerprint/allowlist)', async () => {
    const { mod, calls, ctx } = await loadWorker();
    await mod.fetch(new Request('http://localhost/api/health'), { APP_ENV: 'development', DATABASE_URL: url(UNLISTED_PROD_HOST) } as never, ctx);
    // Expected safe behaviour: calls === []. Actual: the Worker attempts the connection.
    expect(calls).toEqual([url(UNLISTED_PROD_HOST)]);
  });

  it('DEFECT DJ-AUDIT-0002: APP_ENV="production" (e.g. set in .dev.vars, which overrides wrangler vars in `wrangler dev`) disables the guard entirely', async () => {
    const { mod, calls, ctx } = await loadWorker();
    await mod.fetch(new Request('http://localhost/api/health'), { APP_ENV: 'production', DATABASE_URL: url(PROD_HOST) } as never, ctx);
    expect(calls).toEqual([url(PROD_HOST)]);
  });
});
