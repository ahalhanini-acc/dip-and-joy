#!/usr/bin/env node
/**
 * AUDIT addendum C / S — mutation testing of critical business rules.
 * Runs ONLY inside a disposable APFS clone (cp -cR) of the repo with .dev.vars REMOVED (no DB credentials),
 * so the audited working tree is never mutated. For each mutation:
 *   1. apply an exact single-occurrence edit, 2. run the targeted tests (must FAIL), 3. restore the original bytes,
 *   4. verify sha256 restored, 5. re-run the same tests (must PASS), 6. `git diff --quiet` in the clone.
 * Usage: node audit/mutation/run-mutations.mjs <cloneDir> <outJson>
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [clone, out, listFile] = process.argv.slice(2);
if (!clone || !out) throw new Error('usage: run-mutations.mjs <cloneDir> <outJson>');
if (existsSync(join(clone, '.dev.vars'))) throw new Error('refusing: clone still contains .dev.vars');
if (clone.includes('/Desktop/dip-and-joy')) throw new Error('refusing: must not run in the audited working tree');

const W = 'apps/worker/test/';
/** id, rule, edits [{file, find, replace}], tests [files], filter (-t) */
const MUTATIONS = [
  { id: 'M01', rule: 'Manager cannot act on peer Manager/Owner accounts (policy)', edits: [{ file: 'packages/shared/src/permissions/policy.ts', find: "  if (isPrivileged(target.tier) && actor.tier !== 'owner') return deny('PRIVILEGED_ACCOUNT_OWNER_ONLY');", replace: '' }], tests: ['packages/shared/test/policy.test.ts', `${W}hierarchy.test.ts`] },
  { id: 'M02', rule: 'No privilege escalation: non-owners only change keys they hold', edits: [{ file: 'packages/shared/src/permissions/policy.ts', find: "return missing.length ? deny('PERMISSION_ESCALATION_FORBIDDEN', missing.sort()) : ALLOW;", replace: 'return ALLOW;' }], tests: ['packages/shared/test/policy.test.ts', `${W}hierarchy.test.ts`] },
  { id: 'M03', rule: 'Backend permission enforcement (requirePermission)', edits: [{ file: 'apps/worker/src/middleware/auth.ts', find: "    if (!hasPermission(auth.actor, key)) throw forbidden('FORBIDDEN', { permission: key });", replace: '' }], tests: [`${W}rbac.test.ts`] },
  { id: 'M04', rule: 'No double booking of a cart (app check AND DB exclusion constraint removed)', edits: [
    { file: 'apps/worker/src/routes/orders.ts', find: "    if (clash) throw new ApiError(409, 'RESOURCE_CONFLICT', { cartUnitId: cart.cartUnitId, conflictingReservationId: clash.id });", replace: '' },
    { file: 'packages/db/migrations/0008_integrity_guards.sql', find: `  ) WHERE ("status" IN ('hold', 'confirmed'));\n--> statement-breakpoint\n`, replace: `  ) WHERE (false);\n--> statement-breakpoint\n`, first: true },
  ], tests: [`${W}booking.test.ts`, 'packages/db/test/integrity.test.ts'], filter: 'conflict|simultaneous|overlapping' },
  { id: 'M05', rule: 'Duplicate payment/receipt protection (idempotency once())', edits: [{ file: 'apps/worker/src/lib/idempotency.ts', find: '  if (!row) {', replace: '  if (false as boolean) {' }], tests: [`${W}accounting.test.ts`, `${W}inventory.test.ts`, `${W}hr-ops.test.ts`, `${W}scenarios.test.ts`] },
  { id: 'M06', rule: 'Unbalanced journal rejected by the DB trigger', edits: [{ file: 'packages/db/migrations/0008_integrity_guards.sql', find: "RAISE EXCEPTION 'DJ_UNBALANCED_ENTRY", replace: "RAISE NOTICE 'DJ_UNBALANCED_ENTRY" }], tests: ['packages/db/test/integrity.test.ts'], filter: 'unbalanced|balanced' },
  { id: 'M07', rule: 'Unbalanced journal rejected by the posting service (app layer only)', edits: [{ file: 'apps/worker/src/lib/posting.ts', find: '  if (dr !== cr || lines.length < 2) throw', replace: '  if (lines.length < 2) throw' }], tests: [`${W}accounting.test.ts`] },
  { id: 'M08', rule: 'Negative stock: cannot move more than on hand', edits: [{ file: 'apps/worker/src/lib/stock.ts', find: '    if (!bal || compareQty(bal.onHand, qty) < 0) throw', replace: '    if (!bal) throw' }], tests: [`${W}inventory.test.ts`, `${W}events.test.ts`] },
  { id: 'M09', rule: 'Reconciliation invariant issued = usable+consumed+waste+damaged+missing', edits: [{ file: 'apps/worker/src/routes/events.ts', find: "          if (compareQty(accounted, issued) !== 0) throw", replace: '          if (false as boolean) throw' }], tests: [`${W}events.test.ts`, `${W}scenarios.test.ts`] },
  { id: 'M10', rule: 'Inventory cannot be returned twice', edits: [{ file: 'apps/worker/src/routes/events.ts', find: "          if (ml.reconciledAt) throw new ApiError(409, 'ALREADY_RETURNED', { materialLineId: ml.id });", replace: '' }], tests: [`${W}events.test.ts`, `${W}scenarios.test.ts`, `${W}lifecycle.test.ts`] },
  { id: 'M11', rule: 'Four-eyes: closure approver must differ from reconciler', edits: [{ file: 'apps/worker/src/routes/events.ts', find: "  return h && h.changedBy === actorId ? 'APPROVER_MUST_DIFFER' : null;", replace: '  return null;' }], tests: [`${W}events.test.ts`, `${W}lifecycle.test.ts`] },
  { id: 'M12', rule: 'Mandatory departure checklist blocks departure', edits: [{ file: 'apps/worker/src/routes/events.ts', find: '  if (!inst.length) return false; // a departure checklist is mandatory (spec §10 step 9)', replace: '  return true;' }], tests: [`${W}events.test.ts`, `${W}lifecycle.test.ts`] },
  { id: 'M13', rule: 'Deposit is a liability, not revenue', edits: [{ file: 'apps/worker/src/routes/billing.ts', find: "input.kind === 'deposit' ? 'customer_deposits' : 'accounts_receivable'", replace: "input.kind === 'deposit' ? 'event_revenue' : 'accounts_receivable'" }], tests: [`${W}accounting.test.ts`, `${W}lifecycle.test.ts`] },
  { id: 'M14', rule: 'Allocation cannot exceed invoice outstanding', edits: [{ file: 'apps/worker/src/routes/billing.ts', find: "  if (amount > outstanding(inv)) throw new ApiError(409, 'OVER_ALLOCATION', { outstanding: s(outstanding(inv)) });", replace: '' }], tests: [`${W}accounting.test.ts`, `${W}scenarios.test.ts`] },
  { id: 'M15', rule: 'Last active Owner cannot be removed/deactivated', edits: [{ file: 'apps/worker/src/routes/users.ts', find: "  if (n === 0) throw new ApiError(409, 'LAST_OWNER_PROTECTED');", replace: '' }], tests: [`${W}admin.test.ts`, `${W}hierarchy.test.ts`, `${W}auth.test.ts`] },
  { id: 'M16', rule: 'Requester cannot approve own approval request', edits: [{ file: 'apps/worker/src/lib/approvals.ts', find: "  if (a.requestedBy === actor.userId) throw forbidden('SELF_APPROVAL_FORBIDDEN');", replace: '' }], tests: [`${W}quotes.test.ts`, `${W}accounting.test.ts`] },
  { id: 'M17', rule: 'Closed period rejects postings (app layer only; DB trigger remains)', edits: [{ file: 'apps/worker/src/lib/posting.ts', find: "    if (p.status !== 'open') throw new ApiError(409, 'PERIOD_CLOSED', { period: `${p.fiscalYear}-${p.periodNumber}`, status: p.status });", replace: '' }], tests: [`${W}accounting.test.ts`] },
  { id: 'M18', rule: 'Customer payment reduces receivable (credit AR) — swapped to credit revenue', edits: [{ file: 'apps/worker/src/routes/billing.ts', find: "input.kind === 'deposit' ? 'customer_deposits' : 'accounts_receivable'", replace: "input.kind === 'deposit' ? 'customer_deposits' : 'event_revenue'" }], tests: [`${W}accounting.test.ts`, `${W}lifecycle.test.ts`] },
];

const sha = (b) => createHash('sha256').update(b).digest('hex');
function vitest(files, filter) {
  const args = ['vitest', 'run', ...files, '--reporter=default'];
  if (filter) args.push('-t', filter);
  const t0 = Date.now();
  const r = spawnSync('npx', args, { cwd: clone, encoding: 'utf8', timeout: 900_000, maxBuffer: 64 * 1024 * 1024 });
  const text = `${r.stdout}\n${r.stderr}`;
  const failed = [...new Set([...text.matchAll(/FAIL\s+(\S+\.test\.ts) > (.+)/g)].map((m) => `${m[1]} > ${m[2].trim()}`))].slice(0, 12);
  const summary = (text.match(/Tests\s+.+/) ?? [''])[0].trim();
  const compileError = /SyntaxError|TransformError|Failed to load|error TS/.test(text) && !summary;
  return { exit: r.status, ms: Date.now() - t0, summary, failed, compileError, timedOut: r.error?.code === 'ETIMEDOUT' };
}

const LIST = listFile ? JSON.parse(readFileSync(listFile, 'utf8')) : MUTATIONS;
const results = [];
for (const mu of LIST) {
  const originals = mu.edits.map((e) => ({ e, path: join(clone, e.file), bytes: readFileSync(join(clone, e.file)) }));
  const rec = { id: mu.id, rule: mu.rule, files: mu.edits.map((e) => e.file), tests: mu.tests, filter: mu.filter ?? null };
  try {
    for (const o of originals) {
      const src = o.bytes.toString('utf8');
      const count = src.split(o.e.find).length - 1;
      if (count !== 1 && !(o.e.first && count >= 1)) throw new Error(`find string occurs ${count}× in ${o.e.file}`);
      writeFileSync(o.path, src.replace(o.e.find, o.e.replace));
    }
    rec.mutated = vitest(mu.tests, mu.filter);
  } catch (err) {
    rec.applyError = String(err.message ?? err);
  } finally {
    for (const o of originals) writeFileSync(o.path, o.bytes);
  }
  rec.restoredHashOk = originals.every((o) => sha(readFileSync(o.path)) === sha(o.bytes));
  rec.gitCleanAfterRestore = spawnSync('git', ['diff', '--quiet', '--', ...rec.files], { cwd: clone }).status === 0;
  if (!rec.applyError) rec.restored = vitest(mu.tests, mu.filter);
  rec.verdict = rec.applyError ? 'INVALID (could not apply)' : rec.mutated.compileError ? 'INVALID (compile error)' : rec.mutated.exit !== 0 && rec.mutated.failed.length ? (rec.restored.exit === 0 ? 'KILLED' : 'KILLED (but restored run also failed — see restored)') : rec.restored.exit === 0 ? 'SURVIVED' : 'INCONCLUSIVE';
  results.push(rec);
  writeFileSync(out, JSON.stringify(results, null, 1));
  console.log(`${mu.id} ${rec.verdict} | mutated: ${rec.mutated?.summary} | restored: ${rec.restored?.summary}`);
}
const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: clone, encoding: 'utf8' });
console.log('CLONE_GIT_STATUS_AFTER_ALL:', dirty.trim() === '' ? 'clean' : dirty);
