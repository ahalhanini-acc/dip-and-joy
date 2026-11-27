/**
 * Reference-data sync (permission catalog, the 10 system roles, default settings).
 * Contains NO fake business data — the same command is safe for staging/production when approved.
 */
import { createNeonDatabase, syncReferenceData } from '../src';
import { requireDevDatabase, runMain } from './env';

void runMain(async () => {
  const { url } = requireDevDatabase();
  const { db, close } = createNeonDatabase(url);
  try {
    const r = await syncReferenceData(db);
    console.log(`✓ Catalog: ${r.total} keys (${r.added.length} newly added).`);
    console.log(`✓ Roles created: ${r.rolesCreated.length ? r.rolesCreated.join(', ') : 'none (already present)'}.`);
    console.log(`✓ Default settings inserted: ${r.settingsInserted}.`);
  } finally {
    await close();
  }
});
