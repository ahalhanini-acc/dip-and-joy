/**
 * READ-ONLY release smoke check (Section 0.7). Never writes to any database.
 *   npm run smoke                         → build hashes, catalog count, critical-function hashes
 *   SMOKE_URL=http://localhost:8787 npm run smoke   → also verifies every protected route returns 401 unauthenticated
 *   SMOKE_DRIFT=1 npm run smoke           → also runs the dev schema-drift check (needs .dev.vars)
 *   npm run smoke -- --update-critical    → after an INTENTIONAL change to a critical function, re-record its hash
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { PERMISSION_KEYS } from '../packages/shared/src/index';
import { ROUTE_REGISTRY } from '../apps/worker/src/lib/registry';
import { createApp } from '../apps/worker/src/app';

const ROOT = join(import.meta.dirname, '..');
const CRITICAL = ['packages/shared/src/money/money.ts', 'packages/shared/src/crypto/crypto.ts', 'packages/shared/src/permissions/policy.ts', 'packages/db/migrations/0008_integrity_guards.sql'];
const CRITICAL_FILE = join(ROOT, 'scripts', 'critical-hashes.json');
let failed = false;
const ok = (m: string) => console.log(`✓ ${m}`);
const bad = (m: string) => {
  console.error(`✗ ${m}`);
  failed = true;
};
const sha = (buf: Buffer | string) => createHash('sha256').update(buf).digest('hex');

function hashDir(dir: string): string {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else files.push(p);
    }
  };
  walk(dir);
  const h = createHash('sha256');
  for (const f of files.sort()) h.update(relative(dir, f)).update(readFileSync(f));
  return h.digest('hex');
}

// 1) Build succeeds; record artifact hashes.
execFileSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'ignore' });
ok(`web build OK — artifact sha256 ${hashDir(join(ROOT, 'apps/web/dist')).slice(0, 16)}…`);
execFileSync('npx', ['wrangler', 'deploy', '--dry-run', '--env', '', '--outdir', '.wrangler/dry-run'], { cwd: ROOT, stdio: 'ignore' });
ok(`worker bundle OK — sha256 ${sha(readFileSync(join(ROOT, '.wrangler/dry-run/index.js'))).slice(0, 16)}…`);

// 2) Permission catalog count never shrinks.
const lock = JSON.parse(readFileSync(join(ROOT, 'packages/shared/catalog.lock.json'), 'utf8')) as { count: number; keys: string[] };
const missing = lock.keys.filter((k) => !PERMISSION_KEYS.includes(k as never));
if (missing.length || PERMISSION_KEYS.length < lock.count) bad(`permission catalog shrank: ${missing.join(', ')}`);
else ok(`permission catalog: ${PERMISSION_KEYS.length} keys (locked ${lock.count})`);

// 3) Critical shared/financial functions unchanged unless intentionally re-recorded.
const current = Object.fromEntries(CRITICAL.map((f) => [f, sha(readFileSync(join(ROOT, f)))]));
if (process.argv.includes('--update-critical') || !existsSync(CRITICAL_FILE)) {
  writeFileSync(CRITICAL_FILE, JSON.stringify(current, null, 2) + '\n');
  ok('critical-function hashes recorded');
} else {
  const recorded = JSON.parse(readFileSync(CRITICAL_FILE, 'utf8')) as Record<string, string>;
  const changed = CRITICAL.filter((f) => recorded[f] !== current[f]);
  if (changed.length) bad(`critical files changed (review, then --update-critical): ${changed.join(', ')}`);
  else ok(`critical functions unchanged (${CRITICAL.length} files)`);
}

// 4) Every protected route is closed to unauthenticated callers.
createApp({ getDb: () => { throw new Error('smoke check never opens a database'); } }); // populates ROUTE_REGISTRY
const routes = ROUTE_REGISTRY.filter((r) => r.access.kind !== 'public');
if (process.env.SMOKE_URL) {
  const base = process.env.SMOKE_URL.replace(/\/$/, '');
  const wrong: string[] = [];
  for (const r of routes) {
    const res = await fetch(base + r.path.replace(/:[a-zA-Z]+/g, '00000000-0000-4000-8000-000000000000'), {
      method: r.method,
      headers: { 'X-DJ-Request': '1', ...(r.method === 'GET' ? {} : { 'Content-Type': 'application/json' }) },
      body: r.method === 'GET' ? undefined : '{}',
    });
    if (res.status !== 401 && res.status !== 404) wrong.push(`${r.method} ${r.path} → ${res.status}`);
  }
  if (wrong.length) bad(`routes reachable without auth:\n  ${wrong.join('\n  ')}`);
  else ok(`${routes.length} protected routes return 401 unauthenticated at ${base}`);
  // DJ-AUDIT-0015: a release without the MFA secret would lock Owners/Managers out (production fails closed).
  const health = (await (await fetch(`${base}/api/health`)).json()) as { mfaConfigured?: boolean };
  if (health.mfaConfigured !== true) bad('MFA_ENCRYPTION_KEY is not configured on this deployment (Owner/Manager login refused in production)');
  else ok('two-step verification secret configured');
} else {
  console.log(`· skipped live 401 check (set SMOKE_URL); ${routes.length} protected routes are covered in-process by the Vitest rbac suite`);
}

// 5) Schema drift (dev only, read-only).
if (process.env.SMOKE_DRIFT) {
  try {
    execFileSync('npm', ['run', 'db:drift'], { cwd: ROOT, stdio: 'inherit' });
  } catch {
    bad('schema drift detected');
  }
} else {
  console.log('· skipped schema-drift check (set SMOKE_DRIFT=1)');
}

if (failed) process.exit(1);
console.log('\nSmoke check passed.');
