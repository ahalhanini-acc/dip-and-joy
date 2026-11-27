/**
 * Permission catalog guard (Section 0.2): the key count must never silently shrink.
 *   npm run check:catalog            → fail if any locked key disappeared, or keys changed without a version bump
 *   npm run check:catalog -- --update → after adding keys AND bumping PERMISSION_CATALOG_VERSION, rewrite the lock
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { PERMISSION_CATALOG_VERSION, PERMISSION_KEYS } from '../packages/shared/src/index';

const LOCK = join(import.meta.dirname, '..', 'packages', 'shared', 'catalog.lock.json');
type Lock = { version: number; count: number; keys: string[] };

const current = [...PERMISSION_KEYS].sort();
const dupes = current.filter((k, i) => current.indexOf(k) !== i);
if (dupes.length) {
  console.error(`✗ Duplicate permission keys: ${dupes.join(', ')}`);
  process.exit(1);
}

const update = process.argv.includes('--update');
if (!existsSync(LOCK)) {
  if (!update) {
    console.error('✗ catalog.lock.json missing. Run with --update to create it.');
    process.exit(1);
  }
} else {
  const lock = JSON.parse(readFileSync(LOCK, 'utf8')) as Lock;
  const removed = lock.keys.filter((k) => !current.includes(k));
  if (removed.length) {
    console.error(`✗ Permission keys were REMOVED (never allowed — deprecate instead): ${removed.join(', ')}`);
    process.exit(1);
  }
  const added = current.filter((k) => !lock.keys.includes(k));
  if (added.length && lock.version === PERMISSION_CATALOG_VERSION) {
    console.error(`✗ ${added.length} new key(s) but PERMISSION_CATALOG_VERSION is still ${lock.version}. Bump it, then run --update.`);
    process.exit(1);
  }
  if (!update) {
    if (added.length || lock.version !== PERMISSION_CATALOG_VERSION) {
      console.error('✗ catalog.lock.json is out of date. Run `npm run check:catalog -- --update`.');
      process.exit(1);
    }
    console.log(`✓ Permission catalog v${PERMISSION_CATALOG_VERSION}: ${current.length} keys (lock: ${lock.count}). No keys removed.`);
    process.exit(0);
  }
}
writeFileSync(LOCK, JSON.stringify({ version: PERMISSION_CATALOG_VERSION, count: current.length, keys: current }, null, 2) + '\n');
console.log(`✓ Wrote catalog.lock.json: v${PERMISSION_CATALOG_VERSION}, ${current.length} keys.`);
