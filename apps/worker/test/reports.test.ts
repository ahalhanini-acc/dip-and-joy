import { orders } from '@dj/db';
import { businessDate } from '@dj/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { csvCell, toCsv } from '../src/lib/csv';
import { setup, type Harness } from './helpers';

type Client = Awaited<ReturnType<Harness['as']>>;
let h: Harness;
let gm: Client;
let owner: Client;
let sales: Client;
let acct: Client;
let ops: Client;
let orderId: string;

beforeAll(async () => {
  h = await setup();
  gm = await h.as('general_manager');
  owner = await h.as('owner');
  sales = await h.as('sales_cs');
  acct = await h.as('accountant');
  ops = await h.as('operations_manager');
  const cartTypeId = (await gm.call('POST', '/api/cart-types', { code: 'rep-cart', nameAr: 'عربة', nameEn: 'Cart' })).json.item.id;
  const customerId = (await sales.call('POST', '/api/customers', { fullName: '=HYPERLINK("x") Customer', phonePrimary: '0790009999' })).json.customer.id;
  const today = businessDate(new Date());
  const o = (await sales.call('POST', '/api/orders', { customerId, guestCount: 50, event: { eventDate: today, plannedServiceStartAt: `${today}T16:00:00+03:00`, plannedServiceEndAt: `${today}T18:00:00+03:00` }, carts: [{ cartTypeId }] })).json.order;
  orderId = o.id;
  await h.db.update(orders).set({ operationalStatus: 'operationally_closed' }).where(eq(orders.id, orderId));
  // Revenue 200.000 on the order
  const inv = await acct.call('POST', '/api/invoices', { customerId, orderId, lines: [{ descriptionAr: 'خدمة', descriptionEn: 'Service', quantity: '1', unitPrice: '200.000' }] });
  expect((await acct.call('POST', `/api/invoices/${inv.json.invoice.id}/issue`, {})).status).toBe(200);
  // 60.000 materials booked against the order (manual entry, posted by a second person)
  const accs = (await acct.call('GET', '/api/accounts')).json.items;
  const id = (k: string) => accs.find((a: { systemKey: string }) => a.systemKey === k).id;
  const je = await acct.call('POST', '/api/journal-entries', { entryDate: today, description: 'Materials for event', lines: [{ accountId: id('cogs'), debit: '60.000', orderId }, { accountId: id('inventory'), credit: '60.000' }] });
  expect((await gm.call('POST', `/api/journal-entries/${je.json.entry.id}/post`)).status).toBe(200);
});
afterAll(async () => h.close());

describe('CSV helpers', () => {
  it('neutralises spreadsheet formulas, quotes separators, and adds a BOM for Arabic in Excel', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('@cmd')).toBe("'@cmd");
    expect(csvCell('-12.500')).toBe('-12.500');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(toCsv(['الاسم'], [['ليلى']]).startsWith('﻿')).toBe(true);
  });
});

describe('management reports', () => {
  it('each report has its own key (operations manager: operations + satisfaction only; sales staff: none)', async () => {
    expect((await ops.call('GET', '/api/reports/operations')).status).toBe(200);
    expect((await ops.call('GET', '/api/reports/satisfaction')).status).toBe(200);
    for (const r of ['sales', 'event-profitability', 'inventory', 'assets', 'trial-balance']) expect((await ops.call('GET', `/api/reports/${r}`)).status, r).toBe(403);
    expect((await sales.call('GET', '/api/reports/sales')).status).toBe(403);
    for (const r of ['sales', 'operations', 'inventory', 'event-profitability', 'satisfaction', 'assets']) expect((await gm.call('GET', `/api/reports/${r}`)).status, r).toBe(200);
  });

  it('event profitability comes from ledger lines tagged with the order', async () => {
    const r = (await gm.call('GET', '/api/reports/event-profitability')).json;
    const row = r.events.find((e: { orderId: string }) => e.orderId === orderId);
    expect(row).toMatchObject({ revenue: '200.000', materials: '60.000', profit: '140.000', margin: '0.700' });
  });

  it('sales report shows net revenue by month', async () => {
    const r = (await gm.call('GET', '/api/reports/sales')).json;
    expect(r.totalNetRevenue).toBe('200.000');
    expect(r.orders.length).toBeGreaterThan(0);
  });

  it('CSV export needs reports.export on top of the report key, and is audited and formula-safe', async () => {
    // operations manager can view the operations report but holds no reports.export
    expect((await ops.call('GET', '/api/reports/operations?format=csv')).json.error.details.permission).toBe('reports.export');
    const csv = await owner.call('GET', '/api/reports/event-profitability?format=csv');
    expect(csv.status).toBe(200);
    expect(csv.headers.get('content-type')).toContain('text/csv');
    expect(String(csv.json)).toContain("'=HYPERLINK");
    expect((await owner.call('GET', '/api/audit-logs?action=report.exported')).json.items.length).toBeGreaterThan(0);
    const tb = await owner.call('GET', '/api/reports/trial-balance?format=csv');
    expect(String(tb.json)).toContain('code,name_ar,name_en,debit,credit');
  });
});
