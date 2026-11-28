/**
 * HARD SAFETY GUARD (added after the 2026-11-27 incident in which dev scripts ran against the
 * production branch because .dev.vars held the production URL).
 *
 * Endpoints listed here are PRODUCTION. No dev script, seed, migration, test or local Worker may ever
 * connect to them. The only code allowed to target a production endpoint is the one-off,
 * owner-approved scripts/prod-cleanup.ts, which reads its URL from PROD_CLEANUP_URL (never a file).
 */
export const PRODUCTION_ENDPOINT_DENYLIST: readonly string[] = ['ep-cool-shape-bh5vvjzf'];

/** Neon endpoint id from a connection string host, without the "-pooler" suffix. */
export function neonEndpointId(connectionString: string): string {
  const host = new URL(connectionString).hostname;
  return host.split('.')[0]!.replace(/-pooler$/, '');
}

export function isDeniedEndpoint(connectionString: string): boolean {
  try {
    return PRODUCTION_ENDPOINT_DENYLIST.includes(neonEndpointId(connectionString));
  } catch {
    return false;
  }
}

/** Same value as packages/db/scripts/env.ts `fingerprint()` (sha256 of host/path, 12 hex), computed with WebCrypto. */
export async function databaseFingerprint(connectionString: string): Promise<string> {
  const u = new URL(connectionString);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${u.hostname}/${u.pathname}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
}

export type DeployEnv = 'development' | 'staging' | 'production';
export type TargetDecision = { ok: true } | { ok: false; reason: string };

/**
 * Worker-side guard (DJ-AUDIT-0001/0002). FAIL CLOSED:
 *  - Only a Worker BUILT for production (`DEPLOY_ENV`, a compile-time constant that `.dev.vars` cannot change) and
 *    running with APP_ENV=production may connect without a pin.
 *  - Every other build (development, staging, tests) must never touch a denylisted endpoint, must not claim
 *    APP_ENV=production, and must connect only to the database whose fingerprint is pinned in DEV_DB_FINGERPRINT.
 */
export async function checkWorkerDatabaseTarget(input: { deployEnv: DeployEnv; appEnv: string | undefined; url: string | undefined; pinnedFingerprint: string | undefined }): Promise<TargetDecision> {
  const { deployEnv, appEnv, url, pinnedFingerprint } = input;
  if (!url) return { ok: false, reason: 'DATABASE_URL is not configured' };
  let fp: string;
  try {
    fp = await databaseFingerprint(url);
  } catch {
    return { ok: false, reason: 'DATABASE_URL is not a valid URL' };
  }
  if (deployEnv === 'production') {
    return appEnv === 'production' ? { ok: true } : { ok: false, reason: 'production build running with a non-production APP_ENV' };
  }
  if (appEnv === 'production') return { ok: false, reason: `a ${deployEnv} build must not run with APP_ENV=production` };
  if (isDeniedEndpoint(url)) return { ok: false, reason: 'production endpoint (denylist)' };
  if (!pinnedFingerprint) return { ok: false, reason: 'DEV_DB_FINGERPRINT is not pinned' };
  if (pinnedFingerprint !== fp) return { ok: false, reason: 'database fingerprint does not match DEV_DB_FINGERPRINT' };
  return { ok: true };
}
