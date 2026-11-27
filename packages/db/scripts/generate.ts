/**
 * Generate migrations (no DB connection).
 *   npm run db:generate -- <name>     → one migration for the current full schema diff
 *   npm run db:generate -- --initial  → the initial schema split into one reviewable migration per domain
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const DOMAINS: { name: string; file: string }[] = [
  { name: 'core_auth_audit', file: './src/schema/core.ts' },
  { name: 'crm_carts_booking', file: './src/schema/booking.ts' },
  { name: 'products_pricing_quotations', file: './src/schema/catalog.ts' },
  { name: 'purchasing_inventory', file: './src/schema/inventory.ts' },
  { name: 'event_operations', file: './src/schema/event-ops.ts' },
  { name: 'hr_transport_assets_tasks', file: './src/schema/operations.ts' },
  { name: 'accounting_billing', file: './src/schema/accounting.ts' },
  { name: 'engagement_notifications_website', file: './src/schema/engagement.ts' },
];

function existingTags(): string[] {
  const journal = './migrations/meta/_journal.json';
  if (!existsSync(journal)) return [];
  return (JSON.parse(readFileSync(journal, 'utf8')) as { entries: { tag: string }[] }).entries.map((e) => e.tag);
}

function run(name: string, files?: string[]) {
  execFileSync('npx', ['drizzle-kit', 'generate', '--name', name], {
    stdio: 'inherit',
    env: files ? { ...process.env, DJ_SCHEMA_FILES: files.join(',') } : process.env,
  });
}

const arg = process.argv[2];
if (arg === '--initial') {
  const tags = existingTags();
  const files: string[] = [];
  for (const d of DOMAINS) {
    files.push(d.file);
    if (tags.some((t) => t.endsWith(`_${d.name}`))) {
      console.log(`skip ${d.name} (already generated)`);
      continue;
    }
    run(d.name, [...files]);
  }
} else if (arg && /^[a-z0-9_]+$/.test(arg)) {
  run(arg);
} else {
  console.error('Usage: npm run db:generate -- <snake_case_name> | --initial');
  process.exit(1);
}
