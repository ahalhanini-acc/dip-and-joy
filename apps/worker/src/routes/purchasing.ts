import {
  goodsReceiptLines,
  goodsReceipts,
  inventoryBatches,
  products,
  purchaseOrderLines,
  purchaseOrders,
  purchaseRequestLines,
  purchaseRequests,
  purchaseReturnLines,
  purchaseReturns,
  supplierInvoiceLines,
  supplierInvoices,
  supplierProducts,
  suppliers,
  taxRates,
  units,
  users,
} from '@dj/db';
import {
  addQty,
  compareQty,
  costPerInventoryUnit,
  goodsReceiptSchema,
  normalizePhone,
  parseMoney,
  percentOf,
  purchaseOrderSchema,
  purchaseRequestSchema,
  purchaseReturnSchema,
  reasonSchema,
  stockValue,
  supplierInputSchema,
  supplierInvoiceSchema,
  supplierProductSchema,
  toDecimalString,
} from '@dj/shared';
import { and, asc, desc, eq, ilike, inArray, isNull, or, type SQL } from 'drizzle-orm';
import type { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { audit } from '../lib/audit';
import { convertQuantity } from '../lib/costing';
import { ApiError, forbidden, notFound, parseJson, parseValue, uuidParam } from '../lib/errors';
import { once } from '../lib/idempotency';
import { postSupplierInvoiceJournal } from '../lib/posting';
import { perm, route } from '../lib/registry';
import { nextNumber } from '../lib/sequences';
import { locationByCode, postMovement, type Tx } from '../lib/stock';
import { productById } from '../lib/lookups';

const s = toDecimalString;
const RECEIVABLE_PO = ['approved', 'sent', 'partially_received'];

async function taxRate(tx: Pick<Tx, 'select'>, id?: string | null) {
  if (!id) return '0';
  const [r] = await tx.select().from(taxRates).where(eq(taxRates.id, id));
  if (!r) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'taxRateId', code: 'unknown' }]);
  return r.ratePercent;
}

export function registerPurchasingRoutes(app: Hono<AppEnv>) {
  // ───────────── Suppliers ─────────────
  route(app, 'GET', '/api/suppliers', perm('suppliers.view'), async (c) => {
    const q = parseValue(z.object({ search: z.string().trim().max(100).optional() }), c.req.query());
    const conds: SQL[] = [isNull(suppliers.deletedAt)];
    if (q.search) {
      const t = `%${q.search.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
      conds.push(or(ilike(suppliers.name, t), ilike(suppliers.code, t))!);
    }
    return c.json({ items: await c.get('db').select().from(suppliers).where(and(...conds)).orderBy(asc(suppliers.name)).limit(500) });
  });
  route(app, 'GET', '/api/suppliers/:id', perm('suppliers.view'), async (c) => {
    const db = c.get('db');
    const id = uuidParam(c, 'id');
    const [sup] = await db.select().from(suppliers).where(eq(suppliers.id, id));
    if (!sup) throw notFound();
    const prods = await db.select({ sp: supplierProducts, sku: products.sku, nameAr: products.nameAr, nameEn: products.nameEn }).from(supplierProducts).innerJoin(products, eq(products.id, supplierProducts.productId)).where(eq(supplierProducts.supplierId, id));
    const pos = await db.select().from(purchaseOrders).where(eq(purchaseOrders.supplierId, id)).orderBy(desc(purchaseOrders.createdAt)).limit(50);
    return c.json({ supplier: sup, products: prods.map((p) => ({ ...p.sp, sku: p.sku, nameAr: p.nameAr, nameEn: p.nameEn })), purchaseOrders: pos });
  });
  route(app, 'POST', '/api/suppliers', perm('suppliers.manage'), async (c) => {
    const input = await parseJson(c, supplierInputSchema);
    const row = await c.get('db').transaction(async (tx) => {
      const [r] = await tx.insert(suppliers).values({ ...input, phoneNormalized: normalizePhone(input.phone) }).returning();
      await audit(c, { action: 'supplier.created', entityType: 'supplier', entityId: r!.id, after: { code: input.code, name: input.name } }, tx);
      return r!;
    });
    return c.json({ item: row }, 201);
  });
  route(app, 'PATCH', '/api/suppliers/:id', perm('suppliers.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, supplierInputSchema.partial());
    const row = await c.get('db').transaction(async (tx) => {
      const [r] = await tx.update(suppliers).set({ ...input, ...(input.phone !== undefined ? { phoneNormalized: normalizePhone(input.phone) } : {}) }).where(and(eq(suppliers.id, id), isNull(suppliers.deletedAt))).returning();
      if (!r) throw notFound();
      await audit(c, { action: 'supplier.updated', entityType: 'supplier', entityId: id, metadata: { changed: Object.keys(input) } }, tx);
      return r;
    });
    return c.json({ item: row });
  });
  route(app, 'POST', '/api/suppliers/:id/products', perm('suppliers.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, supplierProductSchema);
    await c.get('db').insert(supplierProducts).values({ supplierId: id, productId: input.productId, supplierSku: input.supplierSku ?? null, lastPrice: input.lastPrice ?? null, isPreferred: input.isPreferred }).onConflictDoUpdate({ target: [supplierProducts.supplierId, supplierProducts.productId], set: { supplierSku: input.supplierSku ?? null, lastPrice: input.lastPrice ?? null, isPreferred: input.isPreferred } });
    return c.json({ ok: true });
  });

  // ───────────── Purchase requests ─────────────
  route(app, 'GET', '/api/purchase-requests', perm('purchasing.requests.view'), async (c) => {
    const rows = await c.get('db').select({ pr: purchaseRequests, requester: users.fullName }).from(purchaseRequests).innerJoin(users, eq(users.id, purchaseRequests.requestedBy)).orderBy(desc(purchaseRequests.createdAt)).limit(200);
    return c.json({ items: rows.map((r) => ({ ...r.pr, requesterName: r.requester })) });
  });
  route(app, 'GET', '/api/purchase-requests/:id', perm('purchasing.requests.view'), async (c) => {
    const db = c.get('db');
    const id = uuidParam(c, 'id');
    const [pr] = await db.select().from(purchaseRequests).where(eq(purchaseRequests.id, id));
    if (!pr) throw notFound();
    const lines = await db.select({ l: purchaseRequestLines, sku: products.sku, nameAr: products.nameAr, nameEn: products.nameEn, unitCode: units.code }).from(purchaseRequestLines).innerJoin(products, eq(products.id, purchaseRequestLines.productId)).innerJoin(units, eq(units.id, purchaseRequestLines.unitId)).where(eq(purchaseRequestLines.purchaseRequestId, id));
    return c.json({ request: pr, lines: lines.map((l) => ({ ...l.l, sku: l.sku, nameAr: l.nameAr, nameEn: l.nameEn, unitCode: l.unitCode })) });
  });
  route(app, 'POST', '/api/purchase-requests', perm('purchasing.requests.create'), async (c) => {
    const input = await parseJson(c, purchaseRequestSchema);
    const row = await c.get('db').transaction(async (tx) => {
      const number = await nextNumber(tx, { key: 'purchase_request', prefix: 'PR', yearly: true });
      const [pr] = await tx.insert(purchaseRequests).values({ number, status: 'submitted', requestedBy: c.get('auth').user.id, neededBy: input.neededBy ?? null, notes: input.notes ?? null }).returning();
      await tx.insert(purchaseRequestLines).values(input.lines.map((l) => ({ purchaseRequestId: pr!.id, productId: l.productId, quantity: l.quantity, unitId: l.unitId, notes: l.notes ?? null })));
      await audit(c, { action: 'purchase_request.created', entityType: 'purchase_request', entityId: pr!.id, metadata: { number, lines: input.lines.length } }, tx);
      return pr!;
    });
    return c.json({ item: row }, 201);
  });
  for (const decision of ['approve', 'reject'] as const) {
    route(app, 'POST', `/api/purchase-requests/:id/${decision}`, perm('purchasing.requests.approve'), async (c) => {
      const id = uuidParam(c, 'id');
      const body = decision === 'reject' ? await parseJson(c, reasonSchema) : null;
      await c.get('db').transaction(async (tx) => {
        const [pr] = await tx.select().from(purchaseRequests).where(eq(purchaseRequests.id, id)).for('update');
        if (!pr) throw notFound();
        if (pr.requestedBy === c.get('auth').user.id) throw forbidden('SELF_APPROVAL_FORBIDDEN');
        if (pr.status !== 'submitted') throw new ApiError(409, 'DOCUMENT_NOT_EDITABLE', { status: pr.status });
        await tx.update(purchaseRequests).set({ status: decision === 'approve' ? 'approved' : 'rejected', approvedBy: c.get('auth').user.id, approvedAt: new Date() }).where(eq(purchaseRequests.id, id));
        await audit(c, { action: `purchase_request.${decision === 'approve' ? 'approved' : 'rejected'}`, entityType: 'purchase_request', entityId: id, summary: body?.reason }, tx);
      });
      return c.json({ ok: true });
    });
  }

  // ───────────── Purchase orders ─────────────
  route(app, 'GET', '/api/purchase-orders', perm('purchasing.view'), async (c) => {
    const status = c.req.query('status');
    const rows = await c.get('db').select({ po: purchaseOrders, supplierName: suppliers.name }).from(purchaseOrders).innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId)).where(status ? eq(purchaseOrders.status, status as never) : undefined).orderBy(desc(purchaseOrders.createdAt)).limit(200);
    return c.json({ items: rows.map((r) => ({ ...r.po, supplierName: r.supplierName })) });
  });
  route(app, 'GET', '/api/purchase-orders/:id', perm('purchasing.view'), async (c) => {
    const db = c.get('db');
    const id = uuidParam(c, 'id');
    const [row] = await db.select({ po: purchaseOrders, supplierName: suppliers.name }).from(purchaseOrders).innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId)).where(eq(purchaseOrders.id, id));
    if (!row) throw notFound();
    const lines = await db.select({ l: purchaseOrderLines, sku: products.sku, nameAr: products.nameAr, nameEn: products.nameEn, unitCode: units.code }).from(purchaseOrderLines).innerJoin(products, eq(products.id, purchaseOrderLines.productId)).innerJoin(units, eq(units.id, purchaseOrderLines.unitId)).where(eq(purchaseOrderLines.purchaseOrderId, id));
    const receipts = await db.select().from(goodsReceipts).where(eq(goodsReceipts.purchaseOrderId, id)).orderBy(desc(goodsReceipts.receivedAt));
    return c.json({ order: { ...row.po, supplierName: row.supplierName }, lines: lines.map((l) => ({ ...l.l, sku: l.sku, nameAr: l.nameAr, nameEn: l.nameEn, unitCode: l.unitCode })), receipts });
  });
  route(app, 'POST', '/api/purchase-orders', perm('purchasing.orders.create'), async (c) => {
    const input = await parseJson(c, purchaseOrderSchema);
    const row = await c.get('db').transaction(async (tx) => {
      const [sup] = await tx.select().from(suppliers).where(and(eq(suppliers.id, input.supplierId), isNull(suppliers.deletedAt)));
      if (!sup || !sup.isActive) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'supplierId', code: 'inactive_or_unknown' }]);
      if (input.purchaseRequestId) {
        const [pr] = await tx.select().from(purchaseRequests).where(eq(purchaseRequests.id, input.purchaseRequestId)).for('update');
        if (!pr || pr.status !== 'approved') throw new ApiError(409, 'DOCUMENT_NOT_APPROVED', { purchaseRequest: pr?.status });
        await tx.update(purchaseRequests).set({ status: 'converted' }).where(eq(purchaseRequests.id, pr.id));
      }
      let subtotal = 0n;
      let discount = 0n;
      let tax = 0n;
      const lineValues = [];
      for (const l of input.lines) {
        const gross = stockValue(l.quantity, l.unitPrice);
        const disc = parseMoney(l.discountAmount);
        if (disc > gross) throw new ApiError(400, 'DISCOUNT_EXCEEDS_SUBTOTAL');
        const lineTax = percentOf(gross - disc, await taxRate(tx, l.taxRateId));
        subtotal += gross;
        discount += disc;
        tax += lineTax;
        lineValues.push({ productId: l.productId, quantity: l.quantity, unitId: l.unitId, unitPrice: l.unitPrice, discountAmount: s(disc), taxRateId: l.taxRateId ?? null, lineTotal: s(gross - disc + lineTax) });
      }
      const number = await nextNumber(tx, { key: 'purchase_order', prefix: 'PO', yearly: true });
      const [po] = await tx.insert(purchaseOrders).values({ number, supplierId: input.supplierId, purchaseRequestId: input.purchaseRequestId ?? null, status: 'draft', orderDate: input.orderDate, expectedDate: input.expectedDate ?? null, subtotal: s(subtotal), discountAmount: s(discount), taxAmount: s(tax), total: s(subtotal - discount + tax), notes: input.notes ?? null, createdBy: c.get('auth').user.id }).returning();
      await tx.insert(purchaseOrderLines).values(lineValues.map((v) => ({ ...v, purchaseOrderId: po!.id })));
      await audit(c, { action: 'purchase_order.created', entityType: 'purchase_order', entityId: po!.id, metadata: { number, total: s(subtotal - discount + tax) } }, tx);
      return po!;
    });
    return c.json({ item: row }, 201);
  });
  route(app, 'POST', '/api/purchase-orders/:id/approve', perm('purchasing.orders.approve'), async (c) => {
    const id = uuidParam(c, 'id');
    await c.get('db').transaction(async (tx) => {
      const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)).for('update');
      if (!po) throw notFound();
      if (po.createdBy === c.get('auth').user.id) throw forbidden('SELF_APPROVAL_FORBIDDEN');
      if (po.status !== 'draft') throw new ApiError(409, 'DOCUMENT_NOT_EDITABLE', { status: po.status });
      await tx.update(purchaseOrders).set({ status: 'approved', approvedBy: c.get('auth').user.id, approvedAt: new Date() }).where(eq(purchaseOrders.id, id));
      await audit(c, { action: 'purchase_order.approved', entityType: 'purchase_order', entityId: id, metadata: { number: po.number } }, tx);
    });
    return c.json({ ok: true });
  });
  route(app, 'POST', '/api/purchase-orders/:id/cancel', perm('purchasing.orders.create'), async (c) => {
    const id = uuidParam(c, 'id');
    const { reason } = await parseJson(c, reasonSchema);
    await c.get('db').transaction(async (tx) => {
      const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)).for('update');
      if (!po) throw notFound();
      if (!['draft', 'approved', 'sent'].includes(po.status)) throw new ApiError(409, 'DOCUMENT_NOT_EDITABLE', { status: po.status });
      await tx.update(purchaseOrders).set({ status: 'cancelled', notes: `${po.notes ?? ''}\n[cancelled] ${reason}`.trim() }).where(eq(purchaseOrders.id, id));
      await audit(c, { action: 'purchase_order.cancelled', entityType: 'purchase_order', entityId: id, summary: reason }, tx);
    });
    return c.json({ ok: true });
  });

  // ───────────── Goods receipts (stock in) ─────────────
  route(app, 'GET', '/api/goods-receipts', perm('purchasing.view'), async (c) => {
    const rows = await c.get('db').select({ gr: goodsReceipts, supplierName: suppliers.name }).from(goodsReceipts).innerJoin(suppliers, eq(suppliers.id, goodsReceipts.supplierId)).orderBy(desc(goodsReceipts.receivedAt)).limit(200);
    return c.json({ items: rows.map((r) => ({ ...r.gr, supplierName: r.supplierName })) });
  });
  route(app, 'GET', '/api/goods-receipts/:id', perm('purchasing.view'), async (c) => {
    const db = c.get('db');
    const id = uuidParam(c, 'id');
    const [gr] = await db.select().from(goodsReceipts).where(eq(goodsReceipts.id, id));
    if (!gr) throw notFound();
    const lines = await db.select({ l: goodsReceiptLines, sku: products.sku, nameAr: products.nameAr, nameEn: products.nameEn, unitCode: units.code }).from(goodsReceiptLines).innerJoin(products, eq(products.id, goodsReceiptLines.productId)).innerJoin(units, eq(units.id, goodsReceiptLines.unitId)).where(eq(goodsReceiptLines.goodsReceiptId, id));
    return c.json({ receipt: gr, lines: lines.map((l) => ({ ...l.l, sku: l.sku, nameAr: l.nameAr, nameEn: l.nameEn, unitCode: l.unitCode })) });
  });
  route(app, 'POST', '/api/goods-receipts', perm('purchasing.receipts.create'), async (c) => {
    const input = await parseJson(c, goodsReceiptSchema);
    const actorId = c.get('auth').user.id;
    const out = await c.get('db').transaction((tx) =>
      once(tx, 'grn', input.idempotencyKey, actorId, { path: c.req.path, body: input }, async () => {
        const main = await locationByCode(tx, 'MAIN');
        let po: typeof purchaseOrders.$inferSelect | undefined;
        if (input.purchaseOrderId) {
          [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, input.purchaseOrderId)).for('update');
          if (!po || po.supplierId !== input.supplierId) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'purchaseOrderId', code: 'mismatch' }]);
          if (!RECEIVABLE_PO.includes(po.status)) throw new ApiError(409, 'DOCUMENT_NOT_APPROVED', { status: po.status });
        }
        const number = await nextNumber(tx, { key: 'goods_receipt', prefix: 'GRN', yearly: true });
        const [gr] = await tx.insert(goodsReceipts).values({ number, purchaseOrderId: po?.id ?? null, supplierId: input.supplierId, locationId: main.id, status: 'posted', receivedAt: new Date(input.receivedAt), receivedBy: actorId, notes: input.notes ?? null, postedAt: new Date(), postedBy: actorId }).returning();
        for (const [i, l] of input.lines.entries()) {
          const product = await productById(tx, l.productId);
          if (!product) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: `lines.${i}.productId`, code: 'unknown' }]);
          if (l.purchaseOrderLineId) {
            const [pol] = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.id, l.purchaseOrderLineId)).for('update');
            if (!pol || pol.purchaseOrderId !== po?.id || pol.productId !== l.productId || pol.unitId !== l.unitId) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: `lines.${i}.purchaseOrderLineId`, code: 'mismatch' }]);
            const newReceived = addQty(pol.receivedQuantity, l.quantity);
            if (compareQty(newReceived, pol.quantity) > 0) throw new ApiError(409, 'OVER_RECEIPT', { line: i, ordered: pol.quantity, alreadyReceived: pol.receivedQuantity });
            await tx.update(purchaseOrderLines).set({ receivedQuantity: newReceived }).where(eq(purchaseOrderLines.id, pol.id));
          }
          const invQty = await convertQuantity(tx, product.id, l.quantity, l.unitId, product.inventoryUnitId);
          if (invQty === null) throw new ApiError(400, 'UNIT_CONVERSION_MISSING', { line: i });
          const invCost = costPerInventoryUnit(l.unitCost, l.quantity, invQty);
          let [batch] = await tx.select().from(inventoryBatches).where(and(eq(inventoryBatches.productId, product.id), eq(inventoryBatches.batchNumber, l.batchNumber)));
          if (batch && (batch.expiryDate ?? null) !== (l.expiryDate ?? null)) throw new ApiError(409, 'BATCH_EXISTS', { batchNumber: l.batchNumber });
          if (!batch) [batch] = await tx.insert(inventoryBatches).values({ productId: product.id, batchNumber: l.batchNumber, lotNumber: l.lotNumber ?? null, expiryDate: l.expiryDate ?? null, receivedAt: new Date(input.receivedAt), unitCost: invCost, supplierId: input.supplierId }).returning();
          const [line] = await tx.insert(goodsReceiptLines).values({ goodsReceiptId: gr!.id, purchaseOrderLineId: l.purchaseOrderLineId ?? null, productId: product.id, quantity: l.quantity, unitId: l.unitId, inventoryQuantity: invQty, unitCost: invCost, batchNumber: l.batchNumber, expiryDate: l.expiryDate ?? null, batchId: batch!.id }).returning();
          await postMovement(tx, { type: 'purchase_receipt', productId: product.id, batchId: batch!.id, fromLocationId: null, toLocationId: main.id, quantity: invQty, unitCost: invCost, sourceType: 'goods_receipt', sourceId: gr!.id, sourceLineId: line!.id, idempotencyKey: `grn:${gr!.id}:${i}`, postedBy: actorId });
          await tx.insert(supplierProducts).values({ supplierId: input.supplierId, productId: product.id, lastPrice: toDecimalString(stockValue('1', l.unitCost)) }).onConflictDoUpdate({ target: [supplierProducts.supplierId, supplierProducts.productId], set: { lastPrice: toDecimalString(stockValue('1', l.unitCost)) } });
        }
        if (po) {
          const pls = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.purchaseOrderId, po.id));
          const complete = pls.every((p) => compareQty(p.receivedQuantity, p.quantity) >= 0);
          await tx.update(purchaseOrders).set({ status: complete ? 'received' : 'partially_received' }).where(eq(purchaseOrders.id, po.id));
        }
        await audit(c, { action: 'goods_receipt.posted', entityType: 'goods_receipt', entityId: gr!.id, metadata: { number, lines: input.lines.length, purchaseOrderId: po?.id ?? null } }, tx);
        return { id: gr!.id, number };
      }),
    );
    return c.json({ receipt: out.result, replay: out.replay }, out.replay ? 200 : 201);
  });

  // ───────────── Supplier invoices ─────────────
  route(app, 'GET', '/api/supplier-invoices', perm('purchasing.view'), async (c) => {
    const rows = await c.get('db').select({ si: supplierInvoices, supplierName: suppliers.name }).from(supplierInvoices).innerJoin(suppliers, eq(suppliers.id, supplierInvoices.supplierId)).orderBy(desc(supplierInvoices.invoiceDate)).limit(200);
    return c.json({ items: rows.map((r) => ({ ...r.si, supplierName: r.supplierName })) });
  });
  route(app, 'POST', '/api/supplier-invoices', perm('purchasing.invoices.create'), async (c) => {
    const input = await parseJson(c, supplierInvoiceSchema);
    const row = await c.get('db').transaction(async (tx) => {
      const [dup] = await tx.select({ id: supplierInvoices.id }).from(supplierInvoices).where(and(eq(supplierInvoices.supplierId, input.supplierId), eq(supplierInvoices.supplierInvoiceNumber, input.supplierInvoiceNumber)));
      if (dup) throw new ApiError(409, 'DUPLICATE_SUPPLIER_INVOICE');
      if (input.dueDate < input.invoiceDate) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'dueDate', code: 'before_invoice_date' }]);
      let subtotal = 0n;
      let tax = 0n;
      const lineValues = [];
      for (const l of input.lines) {
        const net = stockValue(l.quantity, `${l.unitPrice}`);
        const lineTax = percentOf(net, await taxRate(tx, l.taxRateId));
        subtotal += net;
        tax += lineTax;
        lineValues.push({ goodsReceiptLineId: l.goodsReceiptLineId ?? null, productId: l.productId ?? null, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, taxRateId: l.taxRateId ?? null, lineTotal: s(net + lineTax) });
      }
      const landed = parseMoney(input.landedCosts);
      const number = await nextNumber(tx, { key: 'supplier_invoice', prefix: 'SINV', yearly: true });
      const [si] = await tx.insert(supplierInvoices).values({ number, supplierInvoiceNumber: input.supplierInvoiceNumber, supplierId: input.supplierId, purchaseOrderId: input.purchaseOrderId ?? null, status: 'draft', invoiceDate: input.invoiceDate, dueDate: input.dueDate, subtotal: s(subtotal), taxAmount: s(tax), landedCosts: s(landed), total: s(subtotal + tax + landed), createdBy: c.get('auth').user.id }).returning();
      await tx.insert(supplierInvoiceLines).values(lineValues.map((v) => ({ ...v, supplierInvoiceId: si!.id })));
      await audit(c, { action: 'supplier_invoice.created', entityType: 'supplier_invoice', entityId: si!.id, metadata: { number, total: s(subtotal + tax + landed) } }, tx);
      return si!;
    });
    return c.json({ item: row }, 201);
  });
  route(app, 'POST', '/api/supplier-invoices/:id/post', perm('purchasing.invoices.create'), async (c) => {
    const id = uuidParam(c, 'id');
    await c.get('db').transaction(async (tx) => {
      const [si] = await tx.select().from(supplierInvoices).where(eq(supplierInvoices.id, id)).for('update');
      if (!si) throw notFound();
      if (si.status !== 'draft') throw new ApiError(409, 'DOCUMENT_NOT_EDITABLE', { status: si.status });
      await tx.update(supplierInvoices).set({ status: 'posted', postedAt: new Date(), postedBy: c.get('auth').user.id }).where(eq(supplierInvoices.id, id));
      await postSupplierInvoiceJournal(tx, id, c.get('auth').user.id);
      await audit(c, { action: 'supplier_invoice.posted', entityType: 'supplier_invoice', entityId: id, metadata: { number: si.number, total: si.total } }, tx);
    });
    return c.json({ ok: true });
  });

  // ───────────── Purchase returns (stock out to supplier) ─────────────
  route(app, 'POST', '/api/purchase-returns', perm('purchasing.returns.create'), async (c) => {
    const input = await parseJson(c, purchaseReturnSchema);
    const actorId = c.get('auth').user.id;
    const out = await c.get('db').transaction((tx) =>
      once(tx, 'purchase_return', input.idempotencyKey, actorId, { path: c.req.path, body: input }, async () => {
        const main = await locationByCode(tx, 'MAIN');
        const number = await nextNumber(tx, { key: 'purchase_return', prefix: 'PRT', yearly: true });
        const [pr] = await tx.insert(purchaseReturns).values({ number, supplierId: input.supplierId, goodsReceiptId: input.goodsReceiptId ?? null, status: 'posted', reason: input.reason, postedAt: new Date(), postedBy: actorId }).returning();
        const batchIds = input.lines.map((l) => l.batchId);
        const batches = await tx.select().from(inventoryBatches).where(inArray(inventoryBatches.id, batchIds));
        for (const [i, l] of input.lines.entries()) {
          const b = batches.find((x) => x.id === l.batchId);
          if (!b || b.productId !== l.productId) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: `lines.${i}.batchId`, code: 'mismatch' }]);
          const mv = await postMovement(tx, { type: 'supplier_return', productId: l.productId, batchId: l.batchId, fromLocationId: main.id, toLocationId: null, quantity: l.quantity, sourceType: 'purchase_return', sourceId: pr!.id, idempotencyKey: `prt:${pr!.id}:${i}`, reason: input.reason, postedBy: actorId });
          await tx.insert(purchaseReturnLines).values({ purchaseReturnId: pr!.id, productId: l.productId, batchId: l.batchId, quantity: l.quantity, unitCost: mv.unitCost });
        }
        await audit(c, { action: 'purchase_return.posted', entityType: 'purchase_return', entityId: pr!.id, summary: input.reason, metadata: { number } }, tx);
        return { id: pr!.id, number };
      }),
    );
    return c.json({ purchaseReturn: out.result, replay: out.replay }, out.replay ? 200 : 201);
  });
}
