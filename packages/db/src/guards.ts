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
