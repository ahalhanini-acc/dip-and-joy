/**
 * TEST-ONLY: in-memory PostgreSQL (PGlite, real Postgres 17 compiled to WASM) with all migrations applied.
 * Lets unit/integration tests run without any credentials or network. Never imported by the Worker.
 */
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type { Database } from './client';
import * as schema from './schema';
import { syncReferenceData } from './sync';

export const MIGRATIONS_FOLDER = join(import.meta.dirname, '..', 'migrations');

export async function createTestDatabase(opts: { seed?: boolean } = {}): Promise<{ db: Database; client: PGlite; close: () => Promise<void> }> {
  const client = new PGlite({ extensions: { btree_gist } });
  const db = drizzle({ client, schema }) as unknown as Database;
  await migrate(drizzle({ client }), { migrationsFolder: MIGRATIONS_FOLDER });
  if (opts.seed !== false) await syncReferenceData(db);
  return { db, client, close: () => client.close() };
}
