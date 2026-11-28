/**
 * DJ-AUDIT-0021 / 0022 / 0023 — no save or load may fail silently.
 * Source-level guards for the patterns found by the audit (evidence/frontend-static-findings.md FE-02…FE-24).
 * Behaviour is proven in the browser by e2e/silent-saves.spec.ts (API failures are simulated there).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(import.meta.dirname, '..', 'src');
const files = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : /\.tsx?$/.test(f) ? [join(d, f)] : []));
const ALL = files(SRC).map((f) => ({ file: f.slice(SRC.length + 1), text: readFileSync(f, 'utf8') }));
const lineOf = (text: string, index: number) => text.slice(0, index).split('\n').length;
function offenders(re: RegExp, keep: (m: RegExpExecArray, text: string) => boolean = () => true) {
  const out: string[] = [];
  for (const { file, text } of ALL) {
    const r = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
    let m: RegExpExecArray | null;
    while ((m = r.exec(text))) if (keep(m, text)) out.push(`${file}:${lineOf(text, m.index)}`);
  }
  return out;
}

describe('loads: an error is never shown as "no data" (FE-05, FE-06, FE-16, FE-19)', () => {
  it('every empty state for query data is preceded by an error branch', () => {
    const bad = offenders(/!(\w+)\.data(?:\?\.[\w.]+)?(?:\.length)?\s*\?\s*<EmptyState/, (m, text) => {
      const before = text.slice(Math.max(0, m.index - 400), m.index);
      return !new RegExp(`${m[1]}\\.isError`).test(before);
    });
    expect(bad).toEqual([]);
  });

  it('panels with permission never disappear because their query failed', () => {
    expect(offenders(/\|\|\s*!(\w+)\.data(?:\?\.[\w.]+)?\)\s*return null/)).toEqual([]);
  });

  it('a server outage on /api/auth/me is not treated as "logged out"', () => {
    const auth = ALL.find((f) => f.file === 'lib/auth.tsx')!.text;
    expect(auth).toMatch(/isError/);
  });

  it('the public site distinguishes "not found" from other errors', () => {
    const site = ALL.find((f) => f.file === 'pages/site/PublicSite.tsx')!.text;
    expect(site).not.toMatch(/if \(q\.isError\) return <EmptyState title=\{t\('site\.notFound'\)\}/);
  });
});

describe('saves: failures are shown, input is kept, success only after the server confirms (FE-04, FE-07, FE-08, FE-10, FE-13, FE-14, FE-22)', () => {
  it('no async click handler without error handling (use AsyncButton or a handler that catches)', () => {
    expect(offenders(/onClick=\{async\b/)).toEqual([]);
  });

  it('no swallowed errors', () => {
    expect(offenders(/\.catch\(\(\) => undefined\)/)).toEqual([]);
  });

  it('forms are not reset after a save that may have failed', () => {
    expect(offenders(/void \w+\([^;]*?\)\.then\(\(\) => set/)).toEqual([]);
    expect(offenders(/await (?:act|run|save)\([^;]*\);\s*set\w+\(/)).toEqual([]);
  });

  it('logout does not pretend to succeed when the server call failed', () => {
    const shell = ALL.find((f) => f.file === 'components/layout/AppShell.tsx')!.text;
    const logout = shell.slice(shell.indexOf('const logout = async'), shell.indexOf('return (', shell.indexOf('const logout = async')));
    expect(logout).not.toMatch(/finally/);
  });

  it('confirm dialogs receive an action that rethrows, so the dialog stays open with the error', () => {
    // act() helpers that swallow errors must not be passed to ConfirmDialog.onConfirm
    expect(offenders(/onConfirm=\{async \(reason\) => act\(/)).toEqual([]);
  });
});

describe('double submits and lost responses (FE-02, FE-03, FE-11, FE-24)', () => {
  it('idempotency keys are created per attempt (state), never inline per click', () => {
    expect(offenders(/idempotencyKey: newKey\(\)/)).toEqual([]);
  });
});

describe('data loss and audit trail (FE-09, FE-12, FE-20)', () => {
  it('payroll cancel asks the user for a reason (no hard-coded reason)', () => {
    expect(offenders(/reason: 'recalculate'/)).toEqual([]);
  });

  it('stock count submit saves typed quantities first', () => {
    const inv = ALL.find((f) => f.file === 'pages/inventory/InventoryPage.tsx')!.text;
    // the only call to the submit endpoint is inside saveThenSubmit, which PUTs unsaved edits first
    const calls = [...inv.matchAll(/\/api\/stock-counts\/\$\{id\}\/submit/g)].length;
    expect(calls).toBe(1);
    const fn = inv.slice(inv.indexOf('const saveThenSubmit'), inv.indexOf('/submit`', inv.indexOf('const saveThenSubmit')));
    expect(fn).toMatch(/await saveLines\(\)/); // unsaved edits are saved before the submit call
    expect(inv).toMatch(/const saveLines = \(\) => api\(`\/api\/stock-counts\/\$\{id\}\/lines`, \{ method: 'PUT'/);
    expect(inv).toMatch(/onClick=\{\(\) => act\(saveThenSubmit\)\}/);
  });
});
