/**
 * Builds the CI-only `.dev.vars` for the E2E job (docs/ci-e2e.md). The database is a TEMPORARY Neon branch created
 * from the DEV branch for this run. Every guard of packages/db/src/guards.ts still applies: a production endpoint or
 * an endpoint override is refused, DB_TARGET is "dev" and DEV_DB_FINGERPRINT is pinned to this exact branch.
 * Values are never printed.
 */
import { createHash, randomBytes } from 'node:crypto';
import { endpointOverride, isDeniedEndpoint, neonEndpointId } from '../../packages/db/src/guards';

export interface CiDevVarsInput {
  url: string | undefined;
  parentBranch: string | undefined;
  e2ePassword: string | undefined;
  e2eTotpSecret: string | undefined;
  mfaKey: string | undefined;
}

export function buildCiDevVars(input: CiDevVarsInput): string {
  const { url, parentBranch, e2ePassword, e2eTotpSecret, mfaKey } = input;
  if (parentBranch !== 'dev') throw new Error('Refusing: the E2E branch must be created from the "dev" branch (NEON_CI_PARENT_BRANCH=dev).');
  if (!url) throw new Error('Refusing: no database URL for the temporary branch.');
  let host: URL;
  try {
    host = new URL(url);
  } catch {
    throw new Error('Refusing: the temporary branch URL is not a valid URL.');
  }
  if (endpointOverride(url)) throw new Error('Refusing: the URL overrides the endpoint.');
  if (isDeniedEndpoint(url)) throw new Error(`Refusing: ${neonEndpointId(url)} is a PRODUCTION endpoint.`);
  for (const [k, v] of Object.entries({ E2E_PASSWORD: e2ePassword, E2E_TOTP_SECRET: e2eTotpSecret, CI_MFA_ENCRYPTION_KEY: mfaKey })) {
    if (!v) throw new Error(`Refusing: secret ${k} is missing.`);
  }
  const fp = createHash('sha256').update(`${host.hostname}/${host.pathname}`).digest('hex').slice(0, 12);
  const q = (v: string) => JSON.stringify(v);
  return [
    '# CI ONLY — temporary Neon branch created from dev for this run; deleted at the end of the job.',
    `DATABASE_URL=${q(url)}`,
    'DB_TARGET="dev"',
    'APP_ENV="development"',
    `DEV_DB_FINGERPRINT=${q(fp)}`,
    `E2E_PASSWORD=${q(e2ePassword!)}`,
    `E2E_TOTP_SECRET=${q(e2eTotpSecret!)}`,
    `MFA_ENCRYPTION_KEY=${q(mfaKey!)}`,
    `FILE_SIGNING_KEY=${q(randomBytes(32).toString('hex'))}`,
    '',
  ].join('\n');
}
