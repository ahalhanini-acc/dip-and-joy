import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CURRENT_PHASE,
  PERMISSION_CATALOG_VERSION,
  PERMISSION_KEYS,
  PERMISSION_MODULES,
  PERMISSIONS,
  ROLE_TEMPLATES,
  expandTemplate,
  unmatchedTemplatePatterns,
} from '../src';

const lock = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'catalog.lock.json'), 'utf8')) as { version: number; count: number; keys: string[] };

describe('permission catalog', () => {
  it('has unique, well-formed keys with valid modules and bilingual names', () => {
    expect(new Set(PERMISSION_KEYS).size).toBe(PERMISSION_KEYS.length);
    for (const p of PERMISSIONS) {
      expect(p.key).toMatch(/^[a-z_]+(\.[a-z_]+)+$/);
      expect(Object.keys(PERMISSION_MODULES)).toContain(p.module);
      expect(p.ar.length).toBeGreaterThan(2);
      expect(p.en.length).toBeGreaterThan(2);
      expect(p.phase).toBeGreaterThanOrEqual(1);
      expect(p.phase).toBeLessThanOrEqual(10);
    }
  });

  it('never shrinks: every locked key still exists, and count is at least the locked count', () => {
    const missing = lock.keys.filter((k) => !PERMISSION_KEYS.includes(k as never));
    expect(missing).toEqual([]);
    expect(PERMISSION_KEYS.length).toBeGreaterThanOrEqual(lock.count);
    expect(PERMISSION_CATALOG_VERSION).toBeGreaterThanOrEqual(lock.version);
  });

  it('Phase 1 has its active system keys', () => {
    const phase1 = PERMISSIONS.filter((p) => p.phase <= CURRENT_PHASE).map((p) => p.key);
    expect(phase1).toEqual(
      expect.arrayContaining([
        'dashboard.view',
        'users.view',
        'users.create',
        'users.edit',
        'users.deactivate',
        'users.reset_password',
        'users.permissions.manage',
        'roles.view',
        'roles.manage',
        'sessions.view',
        'sessions.revoke',
        'audit.view',
        'login_history.view',
        'settings.view',
        'settings.edit',
      ]),
    );
  });
});

describe('role templates', () => {
  it('defines exactly the 10 required roles', () => {
    expect(ROLE_TEMPLATES.map((r) => r.key)).toEqual([
      'owner',
      'general_manager',
      'sales_cs',
      'operations_manager',
      'warehouse_keeper',
      'accountant',
      'hr_officer',
      'event_supervisor',
      'event_employee',
      'driver',
    ]);
  });

  it('Owner is the SOLE wildcard role and the only owner-tier role', () => {
    expect(ROLE_TEMPLATES.filter((r) => r.wildcard).map((r) => r.key)).toEqual(['owner']);
    expect(ROLE_TEMPLATES.filter((r) => r.tier === 'owner').map((r) => r.key)).toEqual(['owner']);
  });

  it('every template pattern matches at least one catalog key (no typos)', () => {
    expect(unmatchedTemplatePatterns()).toEqual([]);
  });

  it('every non-wildcard role at least sees the dashboard', () => {
    for (const t of ROLE_TEMPLATES.filter((r) => !r.wildcard)) expect(expandTemplate(t)).toContain('dashboard.view');
  });

  it('sensitive financial keys are not granted to field roles', () => {
    const field = ROLE_TEMPLATES.filter((r) => ['event_employee', 'driver', 'event_supervisor', 'warehouse_keeper'].includes(r.key));
    const sensitive = new Set(PERMISSIONS.filter((p) => 'sensitive' in p && p.sensitive).map((p) => p.key));
    for (const t of field) {
      expect(expandTemplate(t).filter((k) => sensitive.has(k)), t.key).toEqual([]);
    }
  });

  it('only owner and general manager hold user-administration keys by default', () => {
    for (const t of ROLE_TEMPLATES.filter((r) => !r.wildcard)) {
      const keys = expandTemplate(t);
      const admin = keys.filter((k) => ['users.create', 'users.edit', 'users.deactivate', 'users.reset_password', 'users.permissions.manage', 'roles.manage'].includes(k));
      if (t.key === 'general_manager') expect(admin.length).toBe(6);
      else expect(admin, t.key).toEqual([]);
    }
  });
});
