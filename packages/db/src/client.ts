import { Pool, neonConfig } from '@neondatabase/serverless';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/neon-serverless';
import * as schema from './schema';

export { schema };
export type Schema = typeof schema;

/** Driver-agnostic Drizzle database type (Neon in Workers/scripts, PGlite in tests). */
export type Database = PgDatabase<PgQueryResultHKT, Schema>;

/**
 * Create a Neon (pooled, WebSocket) connection. In Workers, create one per request and
 * call `close()` via ctx.waitUntil. Use the "-pooler" connection string.
 */
export function createNeonDatabase(connectionString: string): { db: Database; close: () => Promise<void> } {
  if (typeof WebSocket !== 'undefined' && !neonConfig.webSocketConstructor) {
    neonConfig.webSocketConstructor = WebSocket;
  }
  const pool = new Pool({ connectionString });
  const db = drizzle({ client: pool, schema }) as unknown as Database;
  return { db, close: () => pool.end() };
}
