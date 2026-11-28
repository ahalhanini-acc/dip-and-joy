import {
  accounts,
  assetCategories,
  cartUnits,
  checklistInstanceItems,
  checklistInstances,
  complaints,
  customers,
  events,
  feedbackRequests,
  feedbackResponses,
  fixedAssets,
  inquiries,
  invoices,
  journalEntries,
  journalEntryLines,
  maintenanceRecords,
  maintenanceSchedules,
  orders,
  productCategories,
  products,
  productValuations,
  quotationVersions,
  quotations,
  resourceReservations,
  stockMovements,
  transportationAssignments,
} from '@dj/db';
import { businessDate, dateRangeQuery, parseMoney, toDecimalString, zonedLocalToIso } from '@dj/shared';
import { and, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, sql } from 'drizzle-orm';
import type { Hono } from 'hono';
import type { AppEnv } from '../env';
import { maybeCsv } from '../lib/csv';
import { parseValue } from '../lib/errors';
import { perm, route } from '../lib/registry';

const s = toDecimalString;
const m = (v: unknown) => parseMoney(String(v ?? '0'));
const num = (v: unknown) => Number(v ?? 0);

/** Range in Amman local days → [fromInstant, toExclusiveInstant). Defaults: start of this year … today. */
function range(q: { from?: string; to?: string }) {
  const today = businessDate(new Date());
  const from = q.from ?? `${today.slice(0, 4)}-01-01`;
  const to = q.to ?? today;
  const next = new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  return { from, to, fromTs: new Date(zonedLocalToIso(`${from}T00:00`)), toTs: new Date(zonedLocalToIso(`${next}T00:00`)) };
}

export function registerReportRoutes(app: Hono<AppEnv>) {
  // ───────────── Sales & CRM ─────────────
  route(app, 'GET', '/api/reports/sales', perm('reports.sales.view'), async (c) => {
    const r = range(parseValue(dateRangeQuery, c.req.query()));
    const db = c.get('db');
    const inq = await db.select({ source: inquiries.source, status: inquiries.status, n: sql<number>`count(*)::int` }).from(inquiries).where(and(isNull(inquiries.deletedAt), gte(inquiries.createdAt, r.fromTs), lt(inquiries.createdAt, r.toTs))).groupBy(inquiries.source, inquiries.status);
    const ord = await db.select({ status: orders.operationalStatus, n: sql<number>`count(*)::int` }).from(orders).where(and(gte(orders.createdAt, r.fromTs), lt(orders.createdAt, r.toTs))).groupBy(orders.operationalStatus);
    const qv = await db.select({ status: quotationVersions.status, n: sql<number>`count(*)::int` }).from(quotationVersions).innerJoin(quotations, eq(quotations.id, quotationVersions.quotationId)).where(and(isNotNull(quotationVersions.sentAt), gte(quotationVersions.sentAt, r.fromTs), lt(quotationVersions.sentAt, r.toTs))).groupBy(quotationVersions.status);
    const revenue = await db.select({ month: sql<string>`to_char(${invoices.issueDate}, 'YYYY-MM')`, net: sql<string>`coalesce(sum(case when ${invoices.kind} = 'invoice' then ${invoices.total} - ${invoices.taxAmount} else -(${invoices.total} - ${invoices.taxAmount}) end), 0)` }).from(invoices).where(and(inArray(invoices.status, ['issued', 'partially_paid', 'paid', 'written_off']), gte(invoices.issueDate, r.from), lte(invoices.issueDate, r.to))).groupBy(sql`1`).orderBy(sql`1`);
    const totalInq = inq.reduce((a, x) => a + num(x.n), 0);
    const converted = inq.filter((x) => x.status === 'converted').reduce((a, x) => a + num(x.n), 0);
    const sent = qv.reduce((a, x) => a + num(x.n), 0);
    const accepted = qv.filter((x) => x.status === 'accepted').reduce((a, x) => a + num(x.n), 0);
    const bySource = Object.entries(inq.reduce<Record<string, number>>((acc, x) => ({ ...acc, [x.source]: (acc[x.source] ?? 0) + num(x.n) }), {})).map(([source, count]) => ({ source, count }));
    const months = revenue.map((x) => ({ month: x.month, netRevenue: s(m(x.net)) }));
    const csv = await maybeCsv(c, 'sales', ['month', 'net_revenue'], () => months.map((x) => [x.month, x.netRevenue]));
    if (csv) return csv;
    return c.json({ from: r.from, to: r.to, inquiries: { total: totalInq, converted, conversionRate: totalInq ? (converted / totalInq).toFixed(3) : null, bySource }, orders: ord.map((x) => ({ status: x.status, count: num(x.n) })), quotations: { sent, accepted, acceptanceRate: sent ? (accepted / sent).toFixed(3) : null }, revenueByMonth: months, totalNetRevenue: s(months.reduce((a, x) => a + m(x.netRevenue), 0n)) });
  });

  // ───────────── Operations ─────────────
  route(app, 'GET', '/api/reports/operations', perm('reports.operations.view'), async (c) => {
    const r = range(parseValue(dateRangeQuery, c.req.query()));
    const db = c.get('db');
    const evs = await db.select({ o: orders, ev: events }).from(orders).innerJoin(events, eq(events.orderId, orders.id)).where(and(gte(events.eventDate, r.from), lte(events.eventDate, r.to), ne(orders.operationalStatus, 'cancelled')));
    const started = evs.filter((x) => x.ev.actualServiceStartAt);
    const delays = started.map((x) => (x.ev.actualServiceStartAt!.getTime() - x.ev.plannedServiceStartAt.getTime()) / 60_000);
    const onTime = delays.filter((d) => d <= 15).length;
    const cancelled = await db.select({ n: sql<number>`count(*)::int` }).from(orders).innerJoin(events, eq(events.orderId, orders.id)).where(and(gte(events.eventDate, r.from), lte(events.eventDate, r.to), eq(orders.operationalStatus, 'cancelled')));
    const hours = (r.toTs.getTime() - r.fromTs.getTime()) / 3_600_000;
    const util = await db.select({ unit: cartUnits.assetCode, booked: sql<string>`coalesce(sum(extract(epoch from (least(${resourceReservations.endsAt}, ${r.toTs.toISOString()}::timestamptz) - greatest(${resourceReservations.startsAt}, ${r.fromTs.toISOString()}::timestamptz))) / 3600), 0)` }).from(cartUnits).leftJoin(resourceReservations, and(eq(resourceReservations.resourceType, 'cart_unit'), eq(resourceReservations.resourceId, cartUnits.id), inArray(resourceReservations.status, ['hold', 'confirmed']), lt(resourceReservations.startsAt, r.toTs), sql`${resourceReservations.endsAt} > ${r.fromTs.toISOString()}::timestamptz`)).where(ne(cartUnits.status, 'retired')).groupBy(cartUnits.assetCode).orderBy(cartUnits.assetCode);
    const orderIds = evs.map((x) => x.o.id);
    const checklist = orderIds.length ? await db.select({ total: sql<number>`count(*)::int`, done: sql<number>`count(${checklistInstanceItems.completedAt})::int` }).from(checklistInstanceItems).innerJoin(checklistInstances, eq(checklistInstances.id, checklistInstanceItems.instanceId)).where(inArray(checklistInstances.orderId, orderIds)) : [{ total: 0, done: 0 }];
    const cartRows = util.map((u) => ({ unit: u.unit, bookedHours: num(u.booked).toFixed(1), utilization: hours ? (num(u.booked) / hours).toFixed(3) : '0' }));
    const csv = await maybeCsv(c, 'operations-cart-utilization', ['cart_unit', 'booked_hours', 'utilization'], () => cartRows.map((x) => [x.unit, x.bookedHours, x.utilization]));
    if (csv) return csv;
    const byStatus = Object.entries(evs.reduce<Record<string, number>>((acc, x) => ({ ...acc, [x.o.operationalStatus]: (acc[x.o.operationalStatus] ?? 0) + 1 }), {})).map(([status, count]) => ({ status, count }));
    return c.json({ from: r.from, to: r.to, events: evs.length, cancelled: num(cancelled[0]?.n), byStatus, punctuality: { measured: started.length, onTime, onTimeRate: started.length ? (onTime / started.length).toFixed(3) : null, averageDelayMinutes: started.length ? (delays.reduce((a, b) => a + b, 0) / started.length).toFixed(1) : null }, checklists: { items: num(checklist[0]?.total), completed: num(checklist[0]?.done) }, cartUtilization: cartRows });
  });

  // ───────────── Inventory ─────────────
  route(app, 'GET', '/api/reports/inventory', perm('reports.inventory.view'), async (c) => {
    const r = range(parseValue(dateRangeQuery, c.req.query()));
    const db = c.get('db');
    const value = await db.select({ code: productCategories.code, nameAr: productCategories.nameAr, nameEn: productCategories.nameEn, value: sql<string>`coalesce(sum(${productValuations.totalValue}), 0)`, items: sql<number>`count(${products.id})::int` }).from(products).innerJoin(productCategories, eq(productCategories.id, products.categoryId)).leftJoin(productValuations, eq(productValuations.productId, products.id)).where(eq(products.isStockTracked, true)).groupBy(productCategories.code, productCategories.nameAr, productCategories.nameEn).orderBy(productCategories.code);
    const moves = await db.select({ type: stockMovements.movementType, n: sql<number>`count(*)::int`, cost: sql<string>`coalesce(sum(${stockMovements.totalCost}), 0)` }).from(stockMovements).where(and(gte(stockMovements.postedAt, r.fromTs), lt(stockMovements.postedAt, r.toTs))).groupBy(stockMovements.movementType);
    const waste = moves.filter((x) => ['waste', 'damage'].includes(x.type)).reduce((a, x) => a + m(x.cost), 0n);
    const consumption = moves.filter((x) => x.type === 'consumption').reduce((a, x) => a + m(x.cost), 0n);
    const low = await db.select({ n: sql<number>`count(*)::int` }).from(products).leftJoin(productValuations, eq(productValuations.productId, products.id)).where(and(eq(products.isStockTracked, true), eq(products.isActive, true), sql`${products.minStock} > 0`, sql`coalesce(${productValuations.quantityOnHand}, 0) < ${products.minStock}`));
    const rows = value.map((v) => ({ category: v.code, nameAr: v.nameAr, nameEn: v.nameEn, products: num(v.items), stockValue: s(m(v.value)) }));
    const csv = await maybeCsv(c, 'inventory-value', ['category', 'name_ar', 'name_en', 'products', 'stock_value'], () => rows.map((x) => [x.category, x.nameAr, x.nameEn, x.products, x.stockValue]));
    if (csv) return csv;
    return c.json({ from: r.from, to: r.to, valueByCategory: rows, totalValue: s(rows.reduce((a, x) => a + m(x.stockValue), 0n)), movements: moves.map((x) => ({ type: x.type, count: num(x.n), cost: s(m(x.cost)) })), consumptionCost: s(consumption), wasteCost: s(waste), wasteRate: consumption + waste > 0n ? (Number(waste) / Number(consumption + waste)).toFixed(3) : null, lowStockProducts: num(low[0]?.n) });
  });

  // ───────────── Event profitability (from the general ledger + transport costs) ─────────────
  route(app, 'GET', '/api/reports/event-profitability', perm('reports.event_profitability.view'), async (c) => {
    const r = range(parseValue(dateRangeQuery, c.req.query()));
    const db = c.get('db');
    const evs = await db.select({ id: orders.id, ref: orders.reference, status: orders.operationalStatus, date: events.eventDate, guests: orders.guestCount, customer: customers.fullName }).from(orders).innerJoin(events, eq(events.orderId, orders.id)).innerJoin(customers, eq(customers.id, orders.customerId)).where(and(gte(events.eventDate, r.from), lte(events.eventDate, r.to), ne(orders.operationalStatus, 'cancelled')));
    const ids = evs.map((e) => e.id);
    const gl = ids.length ? await db.select({ orderId: journalEntryLines.orderId, key: accounts.systemKey, type: accounts.accountType, dr: sql<string>`coalesce(sum(${journalEntryLines.debit}), 0)`, cr: sql<string>`coalesce(sum(${journalEntryLines.credit}), 0)` }).from(journalEntryLines).innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.journalEntryId)).innerJoin(accounts, eq(accounts.id, journalEntryLines.accountId)).where(and(eq(journalEntries.status, 'posted'), inArray(journalEntryLines.orderId, ids), inArray(accounts.accountType, ['revenue', 'expense']))).groupBy(journalEntryLines.orderId, accounts.systemKey, accounts.accountType) : [];
    const tr = ids.length ? await db.select({ orderId: transportationAssignments.orderId, cost: sql<string>`coalesce(sum(${transportationAssignments.fuelCost} + ${transportationAssignments.deliveryCost} + ${transportationAssignments.otherCost}), 0)` }).from(transportationAssignments).where(inArray(transportationAssignments.orderId, ids)).groupBy(transportationAssignments.orderId) : [];
    const rows = evs.map((e) => {
      const mine = gl.filter((g) => g.orderId === e.id);
      const revenue = mine.filter((g) => g.type === 'revenue').reduce((a, g) => a + m(g.cr) - m(g.dr), 0n);
      const exp = (keys: string[]) => mine.filter((g) => g.type === 'expense' && keys.includes(g.key ?? '')).reduce((a, g) => a + m(g.dr) - m(g.cr), 0n);
      const materials = exp(['cogs']);
      const waste = exp(['waste_expense']);
      const labour = exp(['salaries_expense']);
      const other = mine.filter((g) => g.type === 'expense' && !['cogs', 'waste_expense', 'salaries_expense'].includes(g.key ?? '')).reduce((a, g) => a + m(g.dr) - m(g.cr), 0n);
      const transport = m(tr.find((t) => t.orderId === e.id)?.cost);
      const cost = materials + waste + labour + other + transport;
      const profit = revenue - cost;
      return { orderId: e.id, reference: e.ref, date: e.date, customer: e.customer, guests: e.guests, status: e.status, revenue: s(revenue), materials: s(materials), waste: s(waste), labour: s(labour), transport: s(transport), other: s(other), profit: s(profit), margin: revenue > 0n ? (Number(profit) / Number(revenue)).toFixed(3) : null };
    }).sort((a, b) => (a.date < b.date ? -1 : 1));
    const csv = await maybeCsv(c, 'event-profitability', ['reference', 'date', 'customer', 'guests', 'revenue', 'materials', 'waste', 'labour', 'transport', 'other', 'profit', 'margin'], () => rows.map((x) => [x.reference, x.date, x.customer, x.guests, x.revenue, x.materials, x.waste, x.labour, x.transport, x.other, x.profit, x.margin]));
    if (csv) return csv;
    const sum = (k: 'revenue' | 'profit') => s(rows.reduce((a, x) => a + m(x[k]), 0n));
    return c.json({ from: r.from, to: r.to, events: rows, totals: { revenue: sum('revenue'), profit: sum('profit') } });
  });

  // ───────────── Customer satisfaction ─────────────
  route(app, 'GET', '/api/reports/satisfaction', perm('reports.customer_satisfaction.view'), async (c) => {
    const r = range(parseValue(dateRangeQuery, c.req.query()));
    const db = c.get('db');
    const fb = await db.select({ month: sql<string>`to_char(${feedbackResponses.createdAt} at time zone 'Asia/Amman', 'YYYY-MM')`, n: sql<number>`count(*)::int`, overall: sql<string>`avg(${feedbackResponses.overallExperience})`, product: sql<string>`avg(${feedbackResponses.productQuality})`, staff: sql<string>`avg(${feedbackResponses.staffProfessionalism})`, punctuality: sql<string>`avg(${feedbackResponses.punctuality})`, promoters: sql<number>`count(*) filter (where ${feedbackResponses.overallExperience} >= 4)::int` }).from(feedbackResponses).innerJoin(feedbackRequests, eq(feedbackRequests.id, feedbackResponses.feedbackRequestId)).where(and(gte(feedbackResponses.createdAt, r.fromTs), lt(feedbackResponses.createdAt, r.toTs))).groupBy(sql`1`).orderBy(sql`1`);
    const cmp = await db.select({ category: complaints.category, status: complaints.status, n: sql<number>`count(*)::int` }).from(complaints).where(and(gte(complaints.createdAt, r.fromTs), lt(complaints.createdAt, r.toTs))).groupBy(complaints.category, complaints.status);
    const months = fb.map((x) => ({ month: x.month, responses: num(x.n), overall: num(x.overall).toFixed(2), productQuality: num(x.product).toFixed(2), staff: num(x.staff).toFixed(2), punctuality: num(x.punctuality).toFixed(2), satisfiedRate: num(x.n) ? (num(x.promoters) / num(x.n)).toFixed(3) : null }));
    const csv = await maybeCsv(c, 'satisfaction', ['month', 'responses', 'overall', 'product_quality', 'staff', 'punctuality', 'satisfied_rate'], () => months.map((x) => [x.month, x.responses, x.overall, x.productQuality, x.staff, x.punctuality, x.satisfiedRate]));
    if (csv) return csv;
    return c.json({ from: r.from, to: r.to, months, complaints: cmp.map((x) => ({ category: x.category, status: x.status, count: num(x.n) })) });
  });

  // ───────────── Assets ─────────────
  route(app, 'GET', '/api/reports/assets', perm('reports.assets.view'), async (c) => {
    const r = range(parseValue(dateRangeQuery, c.req.query()));
    const db = c.get('db');
    const byCat = await db.select({ code: assetCategories.code, nameAr: assetCategories.nameAr, nameEn: assetCategories.nameEn, n: sql<number>`count(*)::int`, cost: sql<string>`coalesce(sum(${fixedAssets.acquisitionCost}), 0)`, accum: sql<string>`coalesce(sum(${fixedAssets.accumulatedDepreciation}), 0)` }).from(fixedAssets).innerJoin(assetCategories, eq(assetCategories.id, fixedAssets.categoryId)).where(and(isNull(fixedAssets.deletedAt), ne(fixedAssets.status, 'disposed'))).groupBy(assetCategories.code, assetCategories.nameAr, assetCategories.nameEn).orderBy(assetCategories.code);
    const maint = await db.select({ n: sql<number>`count(*)::int`, cost: sql<string>`coalesce(sum(${maintenanceRecords.cost}), 0)` }).from(maintenanceRecords).where(and(gte(maintenanceRecords.reportedAt, r.fromTs), lt(maintenanceRecords.reportedAt, r.toTs)));
    const due = await db.select({ n: sql<number>`count(*)::int` }).from(maintenanceSchedules).where(and(eq(maintenanceSchedules.isActive, true), lte(maintenanceSchedules.nextDueOn, businessDate(new Date(Date.now() + 30 * 86_400_000)))));
    const rows = byCat.map((x) => ({ category: x.code, nameAr: x.nameAr, nameEn: x.nameEn, assets: num(x.n), cost: s(m(x.cost)), accumulated: s(m(x.accum)), bookValue: s(m(x.cost) - m(x.accum)) }));
    const csv = await maybeCsv(c, 'assets', ['category', 'name_ar', 'name_en', 'assets', 'cost', 'accumulated_depreciation', 'book_value'], () => rows.map((x) => [x.category, x.nameAr, x.nameEn, x.assets, x.cost, x.accumulated, x.bookValue]));
    if (csv) return csv;
    return c.json({ from: r.from, to: r.to, byCategory: rows, maintenance: { records: num(maint[0]?.n), cost: s(m(maint[0]?.cost)) }, maintenanceDueIn30Days: num(due[0]?.n) });
  });
}
