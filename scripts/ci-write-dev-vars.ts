/** CI only (E2E job): writes .dev.vars for the temporary Neon branch. See scripts/lib/ci-dev-vars.ts. */
import { writeFileSync } from 'node:fs';
import { buildCiDevVars } from './lib/ci-dev-vars';

try {
  if (!process.env.CI) throw new Error('Refusing: this script only runs in CI.');
  const text = buildCiDevVars({
    url: process.env.URL,
    parentBranch: process.env.PARENT_BRANCH,
    e2ePassword: process.env.E2E_PASSWORD,
    e2eTotpSecret: process.env.E2E_TOTP_SECRET,
    mfaKey: process.env.MFA_KEY,
  });
  writeFileSync('.dev.vars', text, { mode: 0o600 });
  console.log('✓ CI .dev.vars written for the temporary dev-derived branch (values not shown).');
} catch (e) {
  console.error(`✗ ${(e as Error).message}`);
  process.exit(1);
}
