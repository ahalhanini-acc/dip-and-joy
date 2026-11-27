import { describe, expect, it } from 'vitest';
import { PRODUCTION_ENDPOINT_DENYLIST, isDeniedEndpoint, neonEndpointId } from '../src/guards';

const url = (host: string) => `postgresql://u:p@${host}/neondb?sslmode=require`;

describe('production endpoint denylist (incident guard)', () => {
  it('denies the production endpoint, pooled or direct, in any region suffix', () => {
    expect(PRODUCTION_ENDPOINT_DENYLIST).toContain('ep-cool-shape-bh5vvjzf');
    expect(isDeniedEndpoint(url('ep-cool-shape-bh5vvjzf-pooler.c-10.eu-central-1.aws.neon.tech'))).toBe(true);
    expect(isDeniedEndpoint(url('ep-cool-shape-bh5vvjzf.c-10.eu-central-1.aws.neon.tech'))).toBe(true);
  });

  it('allows other endpoints and tolerates garbage', () => {
    expect(isDeniedEndpoint(url('ep-wild-shadow-bhvi3vox-pooler.c-10.eu-central-1.aws.neon.tech'))).toBe(false);
    expect(isDeniedEndpoint('not a url')).toBe(false);
    expect(neonEndpointId(url('ep-abc-pooler.x.y'))).toBe('ep-abc');
  });
});
