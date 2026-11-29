import { describe, expect, it } from 'vitest';
import { PRODUCTION_ENDPOINT_DENYLIST, checkWorkerDatabaseTarget, databaseFingerprint, endpointOverride, isDeniedEndpoint, neonEndpointId } from '../src/guards';

const url = (host: string) => `postgresql://u:p@${host}/neondb?sslmode=require`;

describe('production endpoint denylist (incident guard)', () => {
  it('denies the production endpoint, pooled or direct, in any region suffix', () => {
    expect(PRODUCTION_ENDPOINT_DENYLIST).toContain('ep-cool-shape-bh5vvjzf');
    expect(isDeniedEndpoint(url('ep-cool-shape-bh5vvjzf-pooler.c-10.eu-central-1.aws.neon.tech'))).toBe(true);
    expect(isDeniedEndpoint(url('ep-cool-shape-bh5vvjzf.c-10.eu-central-1.aws.neon.tech'))).toBe(true);
  });

  it('allows other endpoints; an unreadable address is DENIED (fail closed, DJ-AUDIT-0011)', () => {
    expect(isDeniedEndpoint(url('ep-wild-shadow-bhvi3vox-pooler.c-10.eu-central-1.aws.neon.tech'))).toBe(false);
    expect(isDeniedEndpoint('not a url')).toBe(true);
    expect(isDeniedEndpoint('')).toBe(true);
    expect(neonEndpointId(url('ep-abc-pooler.x.y'))).toBe('ep-abc');
  });
});

describe('endpoint overrides in the connection string (DJ-AUDIT-0012)', () => {
  const DEV = 'ep-wild-shadow-bhvi3vox-pooler.c-10.eu-central-1.aws.neon.tech';
  const withOptions = `postgresql://u:p@${DEV}/neondb?sslmode=require&options=endpoint%3Dep-cool-shape-bh5vvjzf`;
  const withPassword = `postgresql://u:endpoint%3Dep-cool-shape-bh5vvjzf%24p@${DEV}/neondb?sslmode=require`;
  const withSemicolon = `postgresql://u:endpoint%3Dep-other-000000%3Bp@${DEV}/neondb?sslmode=require`;

  it('detects Neon endpoint overrides in the options parameter and in the password', () => {
    expect(endpointOverride(withOptions)).toBe('ep-cool-shape-bh5vvjzf');
    expect(endpointOverride(withPassword)).toBe('ep-cool-shape-bh5vvjzf');
    expect(endpointOverride(withSemicolon)).toBe('ep-other-000000');
    expect(endpointOverride(url(DEV))).toBeNull();
  });

  it('any address carrying an override is denied, even when it names the dev host and its own fingerprint is pinned', async () => {
    for (const u of [withOptions, withPassword, withSemicolon]) {
      expect(isDeniedEndpoint(u), u).toBe(true);
      const d = await checkWorkerDatabaseTarget({ deployEnv: 'development', appEnv: 'development', url: u, pinnedFingerprint: await databaseFingerprint(u) });
      expect(d.ok, u).toBe(false);
    }
    const ok = await checkWorkerDatabaseTarget({ deployEnv: 'development', appEnv: 'development', url: url(DEV), pinnedFingerprint: await databaseFingerprint(url(DEV)) });
    expect(ok.ok).toBe(true);
  });
});
