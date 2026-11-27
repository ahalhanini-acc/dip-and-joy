import { stockMovements } from '@dj/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, type Harness } from './helpers';

let h: Harness;
let gm: Awaited<ReturnType<Harness['as']>>;
let owner: Awaited<ReturnType<Harness['as']>>;
let wh: Awaited<ReturnType<Harness['as']>>;
let u: Record<string, string>;
let choc: string;
let cups: string;
let supplierId: string;
let n = 0;
const key = () => `test-key-${Date.now()}-${n++}`;

async function stockOf(productId: string) {
  const b = await gm.call('GET', '/api/inventory/balances');
  return b.json.items.find((x: { productId: string }) => x.productId === productId);
}

async function receive(productId: string, qty: string, unitId: string, cost: string, batch: string, expiry: string | null = null, extra: Record<string, unknown> = {}) {
  const r = await wh.call('POST', '/api/goods-receipts', { supplierId, receivedAt: new Date().toISOString(), idempotencyKey: key(), lines: [{ productId, quantity: qty, unitId, unitCost: cost, batchNumber: batch, expiryDate: expiry }], ...extra });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return r.json.receipt;
}

beforeAll(async () => {
  h = await setup();
  gm = await h.as('general_manager');
  owner = await h.as('owner');
  wh = await h.as('warehouse_keeper');
  u = Object.fromEntries((await gm.call('GET', '/api/units')).json.units.map((x: { code: string; id: string }) => [x.code, x.id]));
  const cats = (await gm.call('GET', '/api/product-categories')).json.items;
  const cat = (code: string) => cats.find((c: { code: string }) => c.code === code).id;
  choc = (await gm.call('POST', '/api/products', { sku: 'INV-CHOC', categoryId: cat('chocolate'), nameAr: 'شوكولاتة', nameEn: 'Chocolate', purchaseUnitId: u.kg, inventoryUnitId: u.kg, recipeUnitId: u.g, standardCost: '4', minStock: '20' })).json.item.id;
  cups = (await gm.call('POST', '/api/products', { sku: 'INV-CUP', categoryId: cat('consumables'), nameAr: 'أكواب', nameEn: 'Cups', purchaseUnitId: u.box, inventoryUnitId: u.pc, recipeUnitId: u.pc })).json.item.id;
  await gm.call('POST', '/api/unit-conversions', { productId: cups, fromUnitId: u.box, toUnitId: u.pc, factor: '12' });
  supplierId = (await gm.call('POST', '/api/suppliers', { code: 'SUP-1', name: 'Sweet Supplies', phone: '0791112233', paymentTermsDays: 30 })).json.item.id;
});
afterAll(async () => h.close());

describe('purchasing workflow', () => {
  it('PR → approval (not by requester) → PO → approval (not by creator) → partial and final receipt with weighted average', async () => {
    const pr = await wh.call('POST', '/api/purchase-requests', { lines: [{ productId: choc, quantity: '10', unitId: u.kg }] });
    expect(pr.status).toBe(201);
    expect((await wh.call('POST', `/api/purchase-requests/${pr.json.item.id}/approve`)).status).toBe(403); // keeper lacks the key
    expect((await gm.call('POST', `/api/purchase-requests/${pr.json.item.id}/approve`)).status).toBe(200);
    const po = await gm.call('POST', '/api/purchase-orders', { supplierId, purchaseRequestId: pr.json.item.id, orderDate: '2026-12-01', lines: [{ productId: choc, quantity: '10', unitId: u.kg, unitPrice: '4.000', taxRateId: null }] });
    expect(po.status).toBe(201);
    expect(po.json.item.total).toBe('40.000');
    expect((await gm.call('POST', `/api/purchase-orders/${po.json.item.id}/approve`)).json.error.code).toBe('SELF_APPROVAL_FORBIDDEN');
    // receiving against a draft PO is refused
    const lines = (await gm.call('GET', `/api/purchase-orders/${po.json.item.id}`)).json.lines;
    const draftReceipt = await wh.call('POST', '/api/goods-receipts', { supplierId, purchaseOrderId: po.json.item.id, receivedAt: new Date().toISOString(), idempotencyKey: key(), lines: [{ purchaseOrderLineId: lines[0].id, productId: choc, quantity: '6', unitId: u.kg, unitCost: '4', batchNumber: 'B1' }] });
    expect(draftReceipt.json.error.code).toBe('DOCUMENT_NOT_APPROVED');
    expect((await owner.call('POST', `/api/purchase-orders/${po.json.item.id}/approve`)).status).toBe(200);

    await receive(choc, '6', u.kg, '4', 'B1', '2027-06-01', { purchaseOrderId: po.json.item.id, lines: [{ purchaseOrderLineId: lines[0].id, productId: choc, quantity: '6', unitId: u.kg, unitCost: '4', batchNumber: 'B1', expiryDate: '2027-06-01' }] });
    expect((await gm.call('GET', `/api/purchase-orders/${po.json.item.id}`)).json.order.status).toBe('partially_received');
    const over = await wh.call('POST', '/api/goods-receipts', { supplierId, purchaseOrderId: po.json.item.id, receivedAt: new Date().toISOString(), idempotencyKey: key(), lines: [{ purchaseOrderLineId: lines[0].id, productId: choc, quantity: '5', unitId: u.kg, unitCost: '5.5', batchNumber: 'B2', expiryDate: '2027-07-01' }] });
    expect(over.json.error.code).toBe('OVER_RECEIPT');
    await receive(choc, '4', u.kg, '5.5', 'B2', '2027-07-01', { purchaseOrderId: po.json.item.id, lines: [{ purchaseOrderLineId: lines[0].id, productId: choc, quantity: '4', unitId: u.kg, unitCost: '5.5', batchNumber: 'B2', expiryDate: '2027-07-01' }] });
    expect((await gm.call('GET', `/api/purchase-orders/${po.json.item.id}`)).json.order.status).toBe('received');
    const st = await stockOf(choc);
    expect(st.warehouse).toBe('10.0000');
    // (6 × 4 + 4 × 5.5) ÷ 10 = 4.6
    expect(st.averageUnitCost).toBe('4.600000');
    expect(st.totalValue).toBe('46.000');
  });

  it('a retried receipt with the same idempotency key is replayed, not posted twice', async () => {
    const before = (await stockOf(choc)).warehouse;
    const body = { supplierId, receivedAt: new Date().toISOString(), idempotencyKey: 'retry-key-123456', lines: [{ productId: choc, quantity: '1', unitId: u.kg, unitCost: '4.6', batchNumber: 'B3' }] };
    const a = await wh.call('POST', '/api/goods-receipts', body);
    const b = await wh.call('POST', '/api/goods-receipts', body);
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.json.replay).toBe(true);
    expect(b.json.receipt.id).toBe(a.json.receipt.id);
    expect((await stockOf(choc)).warehouse).toBe(String((Number(before) + 1).toFixed(4)));
  });

  it('converts purchase units to inventory units and cost per inventory unit (2 boxes × 12 = 24 pcs @ 0.500)', async () => {
    await receive(cups, '2', u.box, '6', 'CUP-1');
    const st = await stockOf(cups);
    expect(st.warehouse).toBe('24.0000');
    expect(st.averageUnitCost).toBe('0.500000');
  });

  it('rejects duplicate supplier invoice numbers', async () => {
    const inv = { supplierId, supplierInvoiceNumber: 'S-100', invoiceDate: '2026-12-02', dueDate: '2027-01-01', lines: [{ description: 'Chocolate', quantity: '10', unitPrice: '4.000' }] };
    const a = await gm.call('POST', '/api/supplier-invoices', inv);
    expect(a.status).toBe(201);
    expect(a.json.item.total).toBe('40.000');
    expect((await gm.call('POST', '/api/supplier-invoices', inv)).json.error.code).toBe('DUPLICATE_SUPPLIER_INVOICE');
    expect((await gm.call('POST', `/api/supplier-invoices/${a.json.item.id}/post`)).status).toBe(200);
  });

  it('purchase returns reduce stock at average cost; cannot return more than on hand', async () => {
    const batches = (await gm.call('GET', `/api/inventory/products/${cups}`)).json.stock;
    const bid = batches[0].batchId;
    expect((await wh.call('POST', '/api/purchase-returns', { supplierId, reason: 'no key', idempotencyKey: key(), lines: [{ productId: cups, batchId: bid, quantity: '1' }] })).status).toBe(403);
    const ok = await gm.call('POST', '/api/purchase-returns', { supplierId, reason: 'damaged in transit', idempotencyKey: key(), lines: [{ productId: cups, batchId: bid, quantity: '4' }] });
    expect(ok.status).toBe(201);
    expect((await stockOf(cups)).warehouse).toBe('20.0000');
    const tooMany = await gm.call('POST', '/api/purchase-returns', { supplierId, reason: 'too many', idempotencyKey: key(), lines: [{ productId: cups, batchId: bid, quantity: '100' }] });
    expect(tooMany.json.error.code).toBe('INSUFFICIENT_STOCK');
  });
});

describe('controls', () => {
  it('adjustments need approval; requester cannot approve; approval posts the movement', async () => {
    const before = (await stockOf(choc)).warehouse;
    const batches = (await gm.call('GET', `/api/inventory/products/${choc}`)).json.stock;
    const req = await wh.call('POST', '/api/inventory/adjustments', { productId: choc, batchId: batches[0].batchId, direction: 'decrease', quantity: '0.5', reason: 'spillage' });
    expect(req.status).toBe(202);
    expect((await stockOf(choc)).warehouse).toBe(before);
    const gmReq = await gm.call('POST', '/api/inventory/adjustments', { productId: choc, batchId: batches[0].batchId, direction: 'decrease', quantity: '0.1', reason: 'test self' });
    expect((await gm.call('POST', `/api/approvals/${gmReq.json.approval.id}/decide`, { decision: 'approve' })).json.error.code).toBe('SELF_APPROVAL_FORBIDDEN');
    expect((await gm.call('POST', `/api/approvals/${req.json.approval.id}/decide`, { decision: 'approve', notes: 'ok' })).status).toBe(200);
    expect((await stockOf(choc)).warehouse).toBe((Number(before) - 0.5).toFixed(4));
    const mv = await h.db.select().from(stockMovements).where(eq(stockMovements.idempotencyKey, `adj:${req.json.approval.id}`));
    expect(mv[0]).toMatchObject({ movementType: 'stock_adjustment', reason: 'spillage' });
  });

  it('quarantine moves stock out of the available warehouse; release returns it; dispose writes it off', async () => {
    const batch = (await gm.call('GET', `/api/inventory/products/${cups}`)).json.stock[0].batchId;
    const before = await stockOf(cups);
    expect((await wh.call('POST', '/api/inventory/quarantine', { productId: cups, batchId: batch, quantity: '5', action: 'quarantine', reason: 'packaging torn' })).status).toBe(201);
    let st = await stockOf(cups);
    expect(st.quarantine).toBe('5.0000');
    expect(st.warehouse).toBe((Number(before.warehouse) - 5).toFixed(4));
    await wh.call('POST', '/api/inventory/quarantine', { productId: cups, batchId: batch, quantity: '2', action: 'release', reason: 'checked ok' });
    await wh.call('POST', '/api/inventory/quarantine', { productId: cups, batchId: batch, quantity: '3', action: 'dispose', reason: 'unsafe' });
    st = await stockOf(cups);
    expect(st.quarantine).toBe('0.0000');
    expect(st.warehouse).toBe((Number(before.warehouse) - 3).toFixed(4));
  });

  it('FEFO picks the earliest expiry first and skips expired batches', async () => {
    const fruit = (await gm.call('POST', '/api/products', { sku: 'INV-FRUIT', categoryId: (await gm.call('GET', '/api/product-categories')).json.items[1].id, nameAr: 'فراولة', nameEn: 'Strawberries', purchaseUnitId: u.kg, inventoryUnitId: u.kg, recipeUnitId: u.g })).json.item.id;
    await receive(fruit, '3', u.kg, '2', 'F-LATE', '2030-12-01');
    await receive(fruit, '3', u.kg, '2', 'F-SOON', '2030-01-01');
    await receive(fruit, '3', u.kg, '2', 'F-EXPIRED', '2020-01-01');
    const plan = await wh.call('GET', `/api/inventory/fefo?productId=${fruit}&quantity=4`);
    expect(plan.json.plan.map((p: { batchNumber: string; quantity: string }) => [p.batchNumber, p.quantity])).toEqual([['F-SOON', '3.0000'], ['F-LATE', '1.0000']]);
    expect((await wh.call('GET', `/api/inventory/fefo?productId=${fruit}&quantity=7`)).json.error.code).toBe('INSUFFICIENT_STOCK');
    const alerts = await wh.call('GET', '/api/inventory/alerts');
    expect(alerts.json.expired.map((e: { batchNumber: string }) => e.batchNumber)).toContain('F-EXPIRED');
  });

  it('stock count: variance needs a reason; approval (by someone else) posts corrections', async () => {
    const sc = await wh.call('POST', '/api/stock-counts');
    expect(sc.status).toBe(201);
    const d = await wh.call('GET', `/api/stock-counts/${sc.json.item.id}`);
    const lines = d.json.lines.map((l: { id: string; systemQuantity: string; sku: string }) => ({ id: l.id, countedQuantity: l.sku === 'INV-CUP' ? (Number(l.systemQuantity) - 1).toFixed(4) : l.systemQuantity }));
    await wh.call('PUT', `/api/stock-counts/${sc.json.item.id}/lines`, { lines });
    expect((await wh.call('POST', `/api/stock-counts/${sc.json.item.id}/submit`)).json.error.code).toBe('REASON_REQUIRED');
    await wh.call('PUT', `/api/stock-counts/${sc.json.item.id}/lines`, { lines: lines.map((l: { id: string; countedQuantity: string }) => ({ ...l, reason: 'counted' })) });
    expect((await wh.call('POST', `/api/stock-counts/${sc.json.item.id}/submit`)).status).toBe(200);
    const before = (await stockOf(cups)).warehouse;
    const ap = await gm.call('POST', `/api/stock-counts/${sc.json.item.id}/approve`);
    expect(ap.json.corrections).toBeGreaterThanOrEqual(1);
    expect((await stockOf(cups)).warehouse).toBe((Number(before) - 1).toFixed(4));
  });

  it('valuation is hidden without inventory.view_valuation; opening balance only once', async () => {
    const st = (await wh.call('GET', '/api/inventory/balances')).json;
    expect(st.valuationVisible).toBe(false);
    expect(st.items[0].averageUnitCost).toBeNull();
    const fresh = (await gm.call('POST', '/api/products', { sku: 'INV-OPEN', categoryId: (await gm.call('GET', '/api/product-categories')).json.items[0].id, nameAr: 'افتتاحي', nameEn: 'Opening', purchaseUnitId: u.kg, inventoryUnitId: u.kg, recipeUnitId: u.g })).json.item.id;
    expect((await gm.call('POST', '/api/inventory/opening-balance', { productId: fresh, batchNumber: 'OB', quantity: '5', unitCost: '3', idempotencyKey: key() })).status).toBe(201);
    expect((await gm.call('POST', '/api/inventory/opening-balance', { productId: fresh, batchNumber: 'OB2', quantity: '5', unitCost: '3', idempotencyKey: key() })).json.error.code).toBe('OPENING_BALANCE_NOT_ALLOWED');
  });
});

describe('order stock reservations', () => {
  it('reports shortages, reserves when available, reduces availability for others, releases on cancel', async () => {
    const ops = await h.as('operations_manager');
    const cartType = (await gm.call('POST', '/api/cart-types', { code: 'inv-cart', nameAr: 'عربة', nameEn: 'Cart' })).json.item.id;
    const customer = (await gm.call('POST', '/api/customers', { fullName: 'Stock Customer', phonePrimary: '0790003333' })).json.customer.id;
    const order = (await gm.call('POST', '/api/orders', { customerId: customer, guestCount: 10, event: { eventDate: '2027-08-01', plannedServiceStartAt: '2027-08-01T16:00:00+03:00', plannedServiceEndAt: '2027-08-01T18:00:00+03:00' }, carts: [{ cartTypeId: cartType }] })).json.order;
    await gm.call('POST', `/api/orders/${order.id}/items`, { productId: choc, quantity: '500000', unitId: u.g });
    const short = await ops.call('POST', `/api/orders/${order.id}/stock-reservations`);
    expect(short.json.error.code).toBe('INSUFFICIENT_STOCK');
    expect(short.json.error.details.shortages[0]).toMatchObject({ productId: choc, required: '500.0000' });
    const items = (await gm.call('GET', `/api/orders/${order.id}/items`)).json.items;
    await gm.call('DELETE', `/api/order-items/${items[0].id}`);
    await gm.call('POST', `/api/orders/${order.id}/items`, { productId: choc, quantity: '2000', unitId: u.g });
    expect((await ops.call('POST', `/api/orders/${order.id}/stock-reservations`)).json.reserved).toBe(1);
    const st = await stockOf(choc);
    expect(st.reserved).toBe('2.0000');
    expect(st.available).toBe((Number(st.warehouse) - 2).toFixed(4));
    await gm.call('POST', `/api/orders/${order.id}/cancel`, { reason: 'customer cancelled' });
    expect((await stockOf(choc)).reserved).toBe('0.0000');
  });
});
