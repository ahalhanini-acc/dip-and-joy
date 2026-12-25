/**
 * Protection A — CI E2E job, CI-only .dev.vars, and environment separation in wrangler.jsonc.
 * These are configuration files, so the tests read them as text and check the safety properties that matter.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCiDevVars } from '../../../scripts/lib/ci-dev-vars';
const url = (rest: string) => `postgresql://u:p@${rest}`;

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

describe('CI workflow', () => {
  const ci = read('.github/workflows/ci.yml');
  const e2e = ci.slice(ci.indexOf('\n  e2e:'));

  it('runs typecheck, lint, catalog guard, Vitest and build on every pull request', () => {
    expect(ci).toMatch(/on:\s*\n\s*push:[\s\S]*pull_request:/);
    for (const step of ['npm run typecheck', 'npm run lint', 'npm run check:catalog', 'npm test', 'npm run build']) expect(ci).toContain(step);
  });

  it('E2E skips cleanly without the Neon variable, and only runs on pull requests after verify', () => {
    expect(e2e).toContain("if: github.event_name == 'pull_request' && vars.NEON_PROJECT_ID != ''");
    expect(e2e).toContain('needs: verify');
  });

  it('E2E uses a temporary branch from dev only, always deletes it, and never deploys', () => {
    expect(e2e).toContain('test "$PARENT_BRANCH" = "dev"');
    expect(e2e).toMatch(/branch_name: ci-e2e-\$\{\{ github\.run_id \}\}/);
    expect(e2e).toMatch(/Delete the temporary branch\s*\n\s*if: always\(\)/);
    expect(ci).not.toMatch(/wrangler deploy(?! --dry-run)/);
    expect(ci).not.toMatch(/wrangler (secret|queues|d1|r2)/);
    expect(ci).not.toContain('ep-cool-shape');
  });

  it('secrets are passed through env, never echoed', () => {
    expect(ci).not.toMatch(/echo .*secrets\./);
    expect(ci).not.toMatch(/run: .*\$\{\{ secrets\./);
  });
});

describe('CI-only .dev.vars', () => {
  const good = { url: url('ep-ci-123-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require'), parentBranch: 'dev', e2ePassword: 'x'.repeat(16), e2eTotpSecret: 'A'.repeat(32), mfaKey: 'k'.repeat(32) };

  it('pins DB_TARGET=dev and the fingerprint of exactly this branch', () => {
    const t = buildCiDevVars(good);
    expect(t).toContain('DB_TARGET="dev"');
    expect(t).toContain('APP_ENV="development"');
    expect(t).toMatch(/DEV_DB_FINGERPRINT="[0-9a-f]{12}"/);
  });
  it('refuses production, endpoint overrides, a non-dev parent, and missing secrets', () => {
    expect(() => buildCiDevVars({ ...good, url: url('ep-cool-shape-bh5vvjzf-pooler.x.neon.tech/db') })).toThrow(/PRODUCTION/);
    expect(() => buildCiDevVars({ ...good, url: `${good.url}&options=endpoint%3Dep-cool-shape-bh5vvjzf` })).toThrow(/overrides/);
    expect(() => buildCiDevVars({ ...good, parentBranch: 'main' })).toThrow(/dev/);
    expect(() => buildCiDevVars({ ...good, e2ePassword: '' })).toThrow(/E2E_PASSWORD/);
    expect(() => buildCiDevVars({ ...good, url: undefined })).toThrow();
  });
});

describe('wrangler.jsonc environments (staging configured, not deployed)', () => {
  const cfg = JSON.parse(read('wrangler.jsonc').replace(/^\s*\/\/.*$/gm, '')) as any;
  const envs = { development: cfg, staging: cfg.env.staging, production: cfg.env.production };

  it('each environment has its own Worker name, APP_ENV, build env, bucket and queues', () => {
    const names = Object.values(envs).map((e: any) => e.name);
    expect(new Set(names).size).toBe(3);
    for (const [k, e] of Object.entries(envs) as [string, any][]) {
      expect(e.vars.APP_ENV).toBe(k);
      expect(e.define.__DJ_DEPLOY_ENV__).toBe(JSON.stringify(k));
      const short = k === 'development' ? 'dev' : k;
      expect(e.r2_buckets[0].bucket_name).toMatch(new RegExp(`-${short}$`));
      for (const q of [...e.queues.producers, ...e.queues.consumers]) expect(q.queue).toMatch(new RegExp(`-${short}$`));
    }
  });
  it('staging never points at a production resource and has no secrets in plain vars', () => {
    expect(JSON.stringify(envs.staging)).not.toMatch(/production|ep-cool-shape/);
    for (const e of Object.values(envs) as any[]) expect(Object.keys(e.vars)).toEqual(['APP_ENV']);
    expect(read('wrangler.jsonc')).not.toMatch(/postgres(ql)?:\/\//);
  });
  it('observability (logs for error monitoring) and the cron trigger are on for every environment', () => {
    for (const e of Object.values(envs) as any[]) {
      expect(e.observability?.enabled ?? cfg.observability.enabled).toBe(true);
      expect(e.triggers?.crons ?? cfg.triggers.crons).toEqual(['*/15 * * * *']);
    }
  });
});
