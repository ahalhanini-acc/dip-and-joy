import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Reads the E2E password from .dev.vars (never printed). */
export function e2ePassword(): string {
  const text = readFileSync(join(import.meta.dirname, '..', '.dev.vars'), 'utf8');
  const m = /^E2E_PASSWORD\s*=\s*"?([^"\n]+)"?\s*$/m.exec(text);
  if (!m) throw new Error('E2E_PASSWORD missing from .dev.vars');
  return m[1]!;
}

export const ACCOUNTS = {
  owner: 'e2e.owner@dev.dipandjoy.test',
  gm: 'e2e.gm@dev.dipandjoy.test',
  gm2: 'e2e.gm2@dev.dipandjoy.test',
  sales: 'e2e.sales@dev.dipandjoy.test',
  driver: 'e2e.driver@dev.dipandjoy.test',
} as const;
