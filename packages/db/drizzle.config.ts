import { defineConfig } from 'drizzle-kit';

/**
 * `generate` never connects to a database. Migrations are applied ONLY via scripts/migrate.ts,
 * which enforces the DB_TARGET=dev guard. DJ_SCHEMA_FILES lets scripts/generate.ts emit one
 * reviewable migration per domain for the initial schema.
 */
const schema = process.env.DJ_SCHEMA_FILES
  ? process.env.DJ_SCHEMA_FILES.split(',')
  : ['./src/schema/index.ts'];

export default defineConfig({
  dialect: 'postgresql',
  schema,
  out: './migrations',
  strict: true,
  verbose: true,
});
