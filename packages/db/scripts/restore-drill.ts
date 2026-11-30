/**
 * Backup/restore DRILL (docs/backup-and-recovery.md) — DEV ONLY, read-only on every existing branch.
 *
 *   npm run db:restore-drill -- snapshot
 *       Read-only snapshot (row counts + checksums) of the pinned DEV database → backups/drill/<time>.json.
 *   npm run db:restore-drill -- self-check
 *       Snapshot DEV twice and compare: proves connectivity, the guards, and that the verification is stable.
 *   npm run db:restore-drill -- neon
 *       The full drill. Needs NEON_API_KEY + NEON_PROJECT_ID + DEV_NEON_BRANCH_ID in .dev.vars. Snapshots DEV,
 *       creates a TEMPORARY branch from DEV at that exact moment (point-in-time restore), verifies it matches table
 *       by table, and ALWAYS deletes the temporary branch. Production is never involved: the parent must be the
 *       pinned DEV branch id and every URL passes the production denylist.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createNeonDatabase } from '../src';
import { compareSnapshots, takeSnapshot, validateDrillPlan, type Snapshot } from '../src/restore-check';
import { REPO_ROOT, requireDevDatabase, runMain } from './env';

const NEON_API = 'https://console.neon.tech/api/v2';

async function snapshotOf(url: string): Promise<Snapshot> {
  const { db, close } = createNeonDatabase(url);
  try {
    return await takeSnapshot(db);
  } finally {
    await close();
  }
}

function save(s: Snapshot, label: string) {
  const dir = join(REPO_ROOT, 'backups', 'drill');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${s.takenAt.replace(/[:.]/g, '-')}-${label}.json`);
  writeFileSync(file, JSON.stringify(s, null, 2));
  return file;
}

function report(source: Snapshot, restored: Snapshot) {
  const diffs = compareSnapshots(source, restored);
  const rows = Object.values(source.tables).reduce((n, t) => n + t.rows, 0);
  if (diffs.length) {
    const lines = diffs.map((d) => `  ${d.table}: ${d.problem}${d.expected !== undefined ? ` (expected ${d.expected}, got ${d.actual})` : ''}`);
    throw new Error(`Restore verification FAILED (${diffs.length} tables differ):\n${lines.join('\n')}`);
  }
  console.log(`✓ Restore verified: ${Object.keys(source.tables).length} tables, ${rows} rows — identical counts and checksums.`);
}

async function neon<T>(key: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${NEON_API}${path}`, { ...init, headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', 'Content-Type': 'application/json' } });
  if (!res.ok) throw new Error(`Neon API ${init.method ?? 'GET'} ${path.replace(/\?.*$/, '')} → HTTP ${res.status}`);
  return (await res.json()) as T;
}

void runMain(async () => {
  const mode = process.argv[2] ?? 'self-check';
  const { url, vars } = requireDevDatabase();

  if (mode === 'snapshot') {
    const s = await snapshotOf(url);
    console.log(`✓ Snapshot saved: ${save(s, 'dev')}`);
    return;
  }
  if (mode === 'self-check') {
    const a = await snapshotOf(url);
    const b = await snapshotOf(url);
    report(a, b);
    console.log('  (self-check compares DEV with itself; run "neon" mode for the full point-in-time restore drill)');
    return;
  }
  if (mode !== 'neon') throw new Error('Usage: db:restore-drill -- snapshot | self-check | neon');

  const key = vars.NEON_API_KEY;
  const project = vars.NEON_PROJECT_ID;
  const devBranch = vars.DEV_NEON_BRANCH_ID;
  if (!key || !project) throw new Error('NEON_API_KEY and NEON_PROJECT_ID must be set in .dev.vars for the full drill.');
  validateDrillPlan({ parentBranchId: devBranch ?? '', pinnedDevBranchId: devBranch });

  const source = await snapshotOf(url);
  const at = source.takenAt;
  save(source, 'dev');
  const name = `restore-drill-${at.replace(/[:.]/g, '-')}`;
  console.log(`Creating temporary branch ${name} from DEV at ${at} …`);
  const created = await neon<{ branch: { id: string }; endpoints: { host: string }[] }>(key, `/projects/${encodeURIComponent(project)}/branches`, {
    method: 'POST',
    body: JSON.stringify({ branch: { name, parent_id: devBranch, parent_timestamp: at }, endpoints: [{ type: 'read_only' }] }),
  });
  const branchId = created.branch.id;
  try {
    const u = new URL(url);
    let restoredUrl = '';
    for (let i = 0; i < 30 && !restoredUrl; i++) {
      try {
        const r = await neon<{ uri: string }>(key, `/projects/${encodeURIComponent(project)}/connection_uri?branch_id=${branchId}&database_name=${encodeURIComponent(u.pathname.slice(1))}&role_name=${encodeURIComponent(decodeURIComponent(u.username))}&pooled=true`);
        restoredUrl = r.uri;
      } catch {
        await new Promise((res) => setTimeout(res, 2000));
      }
    }
    if (!restoredUrl) throw new Error('temporary branch did not become ready');
    validateDrillPlan({ parentBranchId: devBranch!, pinnedDevBranchId: devBranch, restoredUrl });
    const restored = await snapshotOf(restoredUrl);
    save(restored, 'restored');
    report(source, restored);
  } finally {
    await neon(key, `/projects/${encodeURIComponent(project)}/branches/${branchId}`, { method: 'DELETE' }).then(
      () => console.log(`✓ Temporary branch ${name} deleted.`),
      (e) => console.error(`! Could not delete temporary branch ${name} (${(e as Error).message}) — delete it in the Neon console.`),
    );
  }
});
