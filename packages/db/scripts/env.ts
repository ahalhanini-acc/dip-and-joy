/**
 * Loads .dev.vars (gitignored) WITHOUT printing any values, and enforces the dev-only guard.
 * Scripts refuse to run unless DB_TARGET="dev", the endpoint is not on the production denylist,
 * and DEV_DB_FINGERPRINT is pinned and matches (mandatory since the 2026-11-27 incident).
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { endpointOverride, isDeniedEndpoint, neonEndpointId } from '../src/guards';

export const REPO_ROOT = join(import.meta.dirname, '..', '..', '..');

export function loadDevVars(): Record<string, string> {
  const file = join(REPO_ROOT, '.dev.vars');
  if (!existsSync(file)) {
    throw new Error('.dev.vars not found at the repository root. Copy .dev.vars.example to .dev.vars and fill it in.');
  }
  const out: Record<string, string> = {};
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2]!.trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]!] = v;
  }
  return out;
}

/** Short non-reversible identifier of the target endpoint (safe to print). */
export function fingerprint(url: string): string {
  const u = new URL(url);
  return createHash('sha256').update(`${u.hostname}/${u.pathname}`).digest('hex').slice(0, 12);
}

export function requireDevDatabase(): { url: string; vars: Record<string, string> } {
  const vars = loadDevVars();
  if (vars.DB_TARGET !== 'dev') {
    throw new Error('Refusing to run: DB_TARGET in .dev.vars must be exactly "dev". These scripts never touch production.');
  }
  if ((vars.APP_ENV ?? '').toLowerCase() === 'production') {
    throw new Error('Refusing to run: APP_ENV=production in .dev.vars.');
  }
  const url = vars.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is missing in .dev.vars.');
  if (/USER:PASSWORD|ep-xxxx/.test(url)) throw new Error('DATABASE_URL in .dev.vars is still the placeholder.');
  let fp: string;
  try {
    fp = fingerprint(url);
  } catch {
    throw new Error('DATABASE_URL in .dev.vars is not a valid URL.');
  }
  const override = endpointOverride(url);
  if (override) {
    throw new Error(`REFUSING TO RUN: DATABASE_URL in .dev.vars overrides the endpoint (${override}) inside the connection string. Remove the endpoint option.`);
  }
  if (isDeniedEndpoint(url)) {
    throw new Error(`REFUSING TO RUN: endpoint ${neonEndpointId(url)} is a PRODUCTION endpoint (denylist in packages/db/src/guards.ts). Fix DATABASE_URL in .dev.vars.`);
  }
  if (!vars.DEV_DB_FINGERPRINT) {
    throw new Error(`Refusing to run: DEV_DB_FINGERPRINT is not pinned in .dev.vars. After the owner confirms endpoint ${neonEndpointId(url)} is the dev branch, add DEV_DB_FINGERPRINT="${fp}".`);
  }
  if (vars.DEV_DB_FINGERPRINT !== fp) {
    throw new Error(`Refusing to run: DATABASE_URL fingerprint ${fp} does not match DEV_DB_FINGERPRINT pinned in .dev.vars.`);
  }
  console.log(`Target: Neon DEV branch ${neonEndpointId(url)} (fingerprint ${fp}, pinned ✓)`);
  return { url, vars };
}

/** Strip anything that looks like a connection string from error output. */
export function redact(message: string): string {
  return message.replace(/postgres(ql)?:\/\/[^\s'"]+/gi, 'postgresql://[REDACTED]').replace(/npg_[A-Za-z0-9]+/g, '[REDACTED]');
}

export async function runMain(fn: () => Promise<void>) {
  try {
    await fn();
  } catch (err) {
    console.error(`✗ ${redact(err instanceof Error ? err.message : String(err))}`);
    process.exit(1);
  }
}
