/**
 * DJ-AUDIT-0009 — every ACTIVE catalog key guards something; keys for features that were never built are deprecated
 * (never removed), and orders.view_financials now hides the order's financial status from roles without it.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PERMISSIONS } from '@dj/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, type Harness } from './helpers';

const SRC = join(import.meta.dirname, '..', 'src');
const files = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : [join(d, f)]));
const worker = files(SRC).map((f) => readFileSync(f, 'utf8')).join('\n');

describe('permission catalog has no dead keys (DJ-AUDIT-0009)', () => {
  it('every active key is enforced somewhere in the Worker', () => {
    const dead = PERMISSIONS.filter((p) => !('deprecated' in p && p.deprecated)).map((p) => p.key).filter((k) => !worker.includes(`'${k}'`));
    expect(dead).toEqual([]);
  });

  it('keys of features that do not exist are deprecated, not removed', () => {
    const dep = Object.fromEntries(PERMISSIONS.filter((p) => ['customers.merge', 'reports.budget.view'].includes(p.key)).map((p) => [p.key, 'deprecated' in p && p.deprecated === true]));
    expect(dep).toEqual({ 'customers.merge': true, 'reports.budget.view': true });
  });
});

describe('orders.view_financials is enforced (DJ-AUDIT-0009)', () => {
  let h: Harness;
  let orderId: string;
  beforeAll(async () => {
    h = await setup();
    const ops = await h.as('operations_manager');
    const sales = await h.as('sales_cs');
    const type = (await ops.call('POST', '/api/cart-types', { code: 'vf-cart', nameAr: 'عربة', nameEn: 'Cart' })).json.item.id;
    const cu = (await sales.call('POST', '/api/customers', { fullName: 'VF Customer', phonePrimary: '0790009999' })).json.customer.id;
    const day = '2027-04-04';
    orderId = (await ops.call('POST', '/api/orders', { customerId: cu, event: { eventDate: day, plannedServiceStartAt: `${day}T16:00:00+03:00`, plannedServiceEndAt: `${day}T18:00:00+03:00` }, carts: [{ cartTypeId: type }] })).json.order.id;
  });
  afterAll(async () => h.close());

  it('a role without the key does not receive the financial status (detail and list)', async () => {
    const wh = await h.as('warehouse_keeper');
    const d = await wh.call('GET', `/api/orders/${orderId}`);
    expect(d.status).toBe(200);
    expect(d.json.order).not.toHaveProperty('financialStatus');
    const l = await wh.call('GET', '/api/orders');
    expect(l.status).toBe(200);
    expect(l.json.items.every((o: Record<string, unknown>) => !('financialStatus' in o))).toBe(true);
  });

  it('the customer page\'s order list hides it too (operations manager: customers.view without orders.view_financials)', async () => {
    const ops = await h.as('operations_manager');
    const order = (await ops.call('GET', `/api/orders/${orderId}`)).json.order;
    const r = await ops.call('GET', `/api/customers/${order.customerId}`);
    expect(r.status).toBe(200);
    expect(r.json.orders.length).toBeGreaterThan(0);
    expect(r.json.orders.every((o: Record<string, unknown>) => !('financialStatus' in o))).toBe(true);
  });

  it('a role with the key still receives it', async () => {
    const acct = await h.as('accountant');
    expect((await acct.call('GET', `/api/orders/${orderId}`)).json.order.financialStatus).toBe('not_invoiced');
    expect((await acct.call('GET', '/api/orders')).json.items.find((o: { id: string }) => o.id === orderId).financialStatus).toBe('not_invoiced');
  });
});

describe('deprecated keys in role editing (DJ-AUDIT-0009)', () => {
  it('a role keeps a deprecated key it already holds when saved, but a deprecated key can never be added', async () => {
    const h = await setup();
    try {
      const owner = await h.as('owner');
      const keys = (await owner.call('GET', `/api/roles/${h.roleIds.accountant}`)).json.permissionKeys as string[];
      expect(keys).toContain('reports.budget.view'); // held from the template before it was deprecated
      expect((await owner.call('PUT', `/api/roles/${h.roleIds.accountant}/permissions`, { permissionKeys: keys, reason: 'save unchanged' })).status).toBe(200);
      const add = await owner.call('PUT', `/api/roles/${h.roleIds.accountant}/permissions`, { permissionKeys: [...keys, 'customers.merge'], reason: 'try deprecated' });
      expect(add.status).toBe(400);
      expect(add.json.error.code).toBe('DEPRECATED_PERMISSION_KEY');
    } finally {
      await h.close();
    }
  });
});
