import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ERROR_CODES, SETTING_KEYS } from '@dj/shared';
import { describe, expect, it } from 'vitest';
import ar from '../src/i18n/locales/ar.json';
import en from '../src/i18n/locales/en.json';

type Tree = { [k: string]: string | Tree };
const flatten = (t: Tree, prefix = ''): Record<string, string> =>
  Object.entries(t).reduce<Record<string, string>>((acc, [k, v]) => {
    const key = prefix ? `${prefix}.${k}` : k;
    return typeof v === 'string' ? { ...acc, [key]: v } : { ...acc, ...flatten(v, key) };
  }, {});

const AR = flatten(ar as Tree);
const EN = flatten(en as Tree);

describe('translations', () => {
  it('Arabic and English have exactly the same keys', () => {
    expect(Object.keys(AR).sort()).toEqual(Object.keys(EN).sort());
  });

  it('no empty strings, and interpolation placeholders match between languages', () => {
    for (const k of Object.keys(AR)) {
      expect(AR[k]!.trim(), k).not.toBe('');
      const vars = (s: string) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
      expect(vars(AR[k]!), k).toEqual(vars(EN[k]!));
    }
  });

  it('Arabic strings are actually Arabic (no untranslated English copy)', () => {
    const allowedLatin = new Set(['app.name', 'nav.switchLanguage', 'locales.en']);
    const untranslated = Object.keys(AR).filter((k) => !allowedLatin.has(k) && AR[k] === EN[k] && /[A-Za-z]{4,}/.test(AR[k]!));
    expect(untranslated).toEqual([]);
  });

  it('every API error code has a translation', () => {
    for (const code of ERROR_CODES) {
      expect(AR[`errors.${code}`], code).toBeTruthy();
      expect(EN[`errors.${code}`], code).toBeTruthy();
    }
  });

  it('every setting has a label', () => {
    for (const key of SETTING_KEYS) expect(AR[`settings.keys.${key}`], key).toBeTruthy();
  });

  it('every audit action written by the API has a label', () => {
    const dir = join(import.meta.dirname, '..', '..', 'worker', 'src', 'routes');
    const src = readdirSync(dir).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
    // also actions chosen by a condition (`action: x ? 'a' : 'b'`) and those written by background jobs (lib/)
    const lib = readdirSync(join(dir, '..', 'lib')).map((f) => readFileSync(join(dir, '..', 'lib', f), 'utf8')).join('\n');
    const actions = new Set([...src.matchAll(/action: '([a-z_.]+)'/g), ...src.matchAll(/action: [^,]*? \? '([a-z_]+\.[a-z_.]+)' : '([a-z_]+\.[a-z_.]+)'/g), ...lib.matchAll(/record\(db, '([a-z_.]+)'/g)].flatMap((m) => m.slice(1).filter(Boolean) as string[]));
    actions.add('user.bootstrap_owner');
    for (const a of actions) expect(AR[`audit.actions.${a}`], a).toBeTruthy();
  });

  it('components never hardcode Arabic UI text (it must come from the locale files)', () => {
    const root = join(import.meta.dirname, '..', 'src');
    const offenders: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.tsx?$/.test(e.name)) {
          const text = readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
          if (/[؀-ۿ]/.test(text)) offenders.push(p.slice(root.length));
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
