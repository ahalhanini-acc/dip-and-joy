/**
 * FE-18: default dates use the business time zone (Asia/Amman), never the UTC date.
 * FE-23: form drafts (including the public visitor's quote request) expire and are wiped on logout.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { todayInBusinessTz } from '../src/lib/dates';
import { DRAFT_MAX_AGE_MS, VISITOR_DRAFT_MAX_AGE_MS, clearAllDrafts, readDraft } from '../src/lib/drafts';

const SRC = join(import.meta.dirname, '..', 'src');
const files = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : /\.(ts|tsx)$/.test(f) ? [join(d, f)] : []));

afterEach(() => vi.useRealTimers());

describe('FE-18 business-date defaults', () => {
  it('between 00:00 and 03:00 Amman time, "today" is already the Amman date', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-28T22:30:00Z')); // 01:30 on 29 Nov in Amman (UTC+3)
    expect(todayInBusinessTz()).toBe('2026-11-29');
    expect(todayInBusinessTz('UTC')).toBe('2026-11-28');
  });

  it('no screen derives a default date from the UTC date', () => {
    const offenders = files(SRC).filter((f) => /new Date\(\)\.toISOString\(\)\.slice\(0, 10\)/.test(readFileSync(f, 'utf8')));
    expect(offenders.map((f) => f.slice(SRC.length + 1))).toEqual([]);
  });
});

function memoryStorage(seed: Record<string, string> = {}) {
  const m = new Map(Object.entries(seed));
  return {
    get length() {
      return m.size;
    },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    keys: () => [...m.keys()].sort(),
  };
}

describe('FE-23 drafts', () => {
  const now = Date.UTC(2026, 10, 28, 12);
  it('logout wipes every draft, including the visitor quote request, and keeps unrelated preferences', () => {
    const s = memoryStorage({
      'dj.draft.site-quote': JSON.stringify({ name: 'Visitor', phone: '0790000000', savedAt: now }),
      'dj.draft.task-new-general': JSON.stringify({ title: 'x', savedAt: now }),
      'dj.locale': 'ar',
      'dj.sidebar.collapsed': '1',
    });
    clearAllDrafts(s);
    expect(s.keys()).toEqual(['dj.locale', 'dj.sidebar.collapsed']);
  });

  it('drafts expire: staff drafts after 7 days, the visitor quote request after 24 hours', () => {
    expect(DRAFT_MAX_AGE_MS).toBe(7 * 86_400_000);
    expect(VISITOR_DRAFT_MAX_AGE_MS).toBe(86_400_000);
    const s = memoryStorage({
      'dj.draft.task-new-general': JSON.stringify({ title: 'old', savedAt: now - 8 * 86_400_000 }),
      'dj.draft.event-returns-1': JSON.stringify({ q: '1', savedAt: now - 2 * 86_400_000 }),
      'dj.draft.site-quote': JSON.stringify({ name: 'Visitor', savedAt: now - 25 * 3_600_000 }),
      'dj.draft.legacy': JSON.stringify({ title: 'no timestamp' }),
    });
    expect(readDraft(s, 'task-new-general', now)).toBeNull();
    expect(readDraft(s, 'event-returns-1', now)).toEqual({ q: '1' });
    expect(readDraft(s, 'site-quote', now)).toBeNull();
    expect(readDraft(s, 'legacy', now)).toBeNull();
    expect(s.keys()).toEqual(['dj.draft.event-returns-1']); // expired drafts are removed, not just hidden
  });

  it('the logout action calls clearAllDrafts', () => {
    const shell = readFileSync(join(SRC, 'components/layout/AppShell.tsx'), 'utf8');
    const logout = shell.slice(shell.indexOf('const logout = async'), shell.indexOf('return (', shell.indexOf('const logout = async')));
    expect(logout).toContain('clearAllDrafts()');
  });
});
