import type { Database } from '@dj/db';
import { communicationLogs, customerContacts, customers, eventTypes, inquiries, orders, transportationZones, users } from '@dj/db';
import {
  INQUIRY_TRANSITIONS,
  type Actor,
  assignSchema,
  communicationInputSchema,
  contactInputSchema,
  convertInquirySchema,
  createCustomerSchema,
  hasPermission,
  inquiryInputSchema,
  inquiryStatusSchema,
  lookupInputSchema,
  maskPhone,
  normalizePhone,
  paginationSchema,
  reasonSchema,
  updateCustomerSchema,
  updateInquirySchema,
  zoneInputSchema,
} from '@dj/shared';
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, isNull, lte, ne, or, type SQL } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { audit } from '../lib/audit';
import { ApiError, notFound, parseJson, parseValue, uuidParam } from '../lib/errors';
import { AUTHENTICATED, perm, route } from '../lib/registry';
import { nextNumber } from '../lib/sequences';
import { createOrderInTx, orderDto } from './orders';

type Customer = typeof customers.$inferSelect;
type Executor = Pick<Database, 'select'>;

const like = (s: string) => `%${s.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;

/** Contact data is masked unless the caller holds customers.view_contact (spec §7: sensitive customer data). */
export function customerDto(cu: Customer, actor: Actor) {
  const full = hasPermission(actor, 'customers.view_contact');
  return {
    id: cu.id,
    code: cu.code,
    customerType: cu.customerType,
    fullName: cu.fullName,
    companyName: cu.companyName,
    phonePrimary: full ? cu.phonePrimary : maskPhone(cu.phonePrimary),
    phoneSecondary: full ? cu.phoneSecondary : maskPhone(cu.phoneSecondary),
    whatsapp: full ? cu.whatsapp : maskPhone(cu.whatsapp),
    whatsappConsent: cu.whatsappConsent,
    email: full ? cu.email : cu.email ? '•••' : null,
    city: cu.city,
    area: cu.area,
    address: full ? cu.address : cu.address ? '•••' : null,
    contactSource: cu.contactSource,
    assignedUserId: cu.assignedUserId,
    notes: cu.notes,
    createdAt: cu.createdAt,
    archived: !!cu.deletedAt,
    contactMasked: !full,
  };
}

function phonesOf(input: { phonePrimary?: string | null; phoneSecondary?: string | null; whatsapp?: string | null }) {
  const norm = (v: string | null | undefined, field: string) => {
    if (!v) return null;
    const n = normalizePhone(v);
    if (!n) throw new ApiError(400, 'INVALID_PHONE', { field });
    return n;
  };
  return { primary: norm(input.phonePrimary, 'phonePrimary'), secondary: norm(input.phoneSecondary, 'phoneSecondary'), whatsapp: norm(input.whatsapp, 'whatsapp') };
}

/** Existing (non-archived) customers sharing any normalized phone — used for duplicate warnings. */
export async function findDuplicates(db: Executor, phones: (string | null)[], excludeId?: string) {
  const list = [...new Set(phones.filter((p): p is string => !!p))];
  if (!list.length) return [];
  const conds: SQL[] = [isNull(customers.deletedAt), or(inArray(customers.phonePrimaryNormalized, list), inArray(customers.phoneSecondaryNormalized, list), inArray(customers.whatsappNormalized, list))!];
  if (excludeId) conds.push(ne(customers.id, excludeId));
  const direct = await db.select({ id: customers.id, code: customers.code, fullName: customers.fullName }).from(customers).where(and(...conds));
  const viaContacts = await db
    .select({ id: customers.id, code: customers.code, fullName: customers.fullName })
    .from(customerContacts)
    .innerJoin(customers, eq(customers.id, customerContacts.customerId))
    .where(and(inArray(customerContacts.phoneNormalized, list), isNull(customerContacts.deletedAt), isNull(customers.deletedAt), excludeId ? ne(customers.id, excludeId) : undefined));
  const seen = new Map<string, { id: string; code: string; fullName: string }>();
  for (const r of [...direct, ...viaContacts]) seen.set(r.id, r);
  return [...seen.values()];
}

async function loadCustomer(db: Executor, id: string, includeArchived = true) {
  const [cu] = await db.select().from(customers).where(and(eq(customers.id, id), includeArchived ? undefined : isNull(customers.deletedAt)));
  if (!cu) throw notFound();
  return cu;
}

const inquiryCols = { inquiry: inquiries, customerName: customers.fullName, customerCode: customers.code, assignedName: users.fullName, eventTypeAr: eventTypes.nameAr, eventTypeEn: eventTypes.nameEn };

function inquiryDto(r: { inquiry: typeof inquiries.$inferSelect; customerName: string | null; customerCode: string | null; assignedName: string | null; eventTypeAr: string | null; eventTypeEn: string | null }, actor: Actor) {
  const full = hasPermission(actor, 'customers.view_contact');
  const i = r.inquiry;
  return {
    ...i,
    contactPhone: full ? i.contactPhone : maskPhone(i.contactPhone),
    contactPhoneNormalized: undefined,
    customer: i.customerId ? { id: i.customerId, fullName: r.customerName, code: r.customerCode } : null,
    assignedName: r.assignedName,
    eventType: i.eventTypeId ? { nameAr: r.eventTypeAr, nameEn: r.eventTypeEn } : null,
    allowedStatuses: INQUIRY_TRANSITIONS[i.status],
  };
}

async function loadInquiry(db: Executor, id: string) {
  const [r] = await db
    .select(inquiryCols)
    .from(inquiries)
    .leftJoin(customers, eq(customers.id, inquiries.customerId))
    .leftJoin(users, eq(users.id, inquiries.assignedUserId))
    .leftJoin(eventTypes, eq(eventTypes.id, inquiries.eventTypeId))
    .where(and(eq(inquiries.id, id), isNull(inquiries.deletedAt)));
  if (!r) throw notFound();
  return r;
}

async function logInternal(c: Context<AppEnv>, tx: Pick<Database, 'insert'>, v: { customerId?: string | null; inquiryId?: string | null; orderId?: string | null; summary: string }) {
  await tx.insert(communicationLogs).values({ customerId: v.customerId ?? null, inquiryId: v.inquiryId ?? null, orderId: v.orderId ?? null, channel: 'other', direction: 'internal_note', summary: v.summary, userId: c.get('auth').user.id });
}

const customerListQuery = paginationSchema.extend({ search: z.string().trim().max(100).optional(), archived: z.enum(['true', 'false']).optional() });
const inquiryListQuery = paginationSchema.extend({
  search: z.string().trim().max(100).optional(),
  status: z.enum(['new', 'contacted', 'follow_up_required', 'interested', 'converted', 'lost', 'cancelled', 'open']).optional(),
  kind: z.enum(['inquiry', 'booking_request']).optional(),
  assignedUserId: z.uuid().optional(),
  followUpDue: z.enum(['true']).optional(),
  customerId: z.uuid().optional(),
});

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  // Neutralise spreadsheet formula injection, then quote.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function registerCrmRoutes(app: Hono<AppEnv>) {
  // ───────────── Customers ─────────────
  route(app, 'GET', '/api/customers', perm('customers.view'), async (c) => {
    const db = c.get('db');
    const q = parseValue(customerListQuery, c.req.query());
    const conds: SQL[] = [q.archived === 'true' ? isNotNull(customers.deletedAt) : isNull(customers.deletedAt)];
    if (q.search) {
      const phone = normalizePhone(q.search);
      const t = like(q.search);
      conds.push(or(ilike(customers.fullName, t), ilike(customers.companyName, t), ilike(customers.code, t), ...(phone ? [eq(customers.phonePrimaryNormalized, phone), eq(customers.phoneSecondaryNormalized, phone), eq(customers.whatsappNormalized, phone)] : []))!);
    }
    const where = and(...conds);
    const [{ total }] = (await db.select({ total: count() }).from(customers).where(where)) as [{ total: number }];
    const rows = await db.select().from(customers).where(where).orderBy(desc(customers.createdAt)).limit(q.pageSize).offset((q.page - 1) * q.pageSize);
    const actor = c.get('auth').actor;
    return c.json({ items: rows.map((r) => customerDto(r, actor)), page: q.page, pageSize: q.pageSize, total });
  });

  route(app, 'GET', '/api/customers/duplicates', perm('customers.view'), async (c) => {
    const phones = ['phone', 'phone2', 'whatsapp'].map((k) => normalizePhone(c.req.query(k) ?? null));
    const items = await findDuplicates(c.get('db'), phones, c.req.query('excludeId') || undefined);
    return c.json({ items });
  });

  route(app, 'GET', '/api/customers/export.csv', perm('customers.export'), async (c) => {
    const rows = await c.get('db').select().from(customers).where(isNull(customers.deletedAt)).orderBy(asc(customers.code));
    const header = ['code', 'type', 'full_name', 'company', 'phone', 'phone_2', 'whatsapp', 'email', 'city', 'area', 'source', 'created_at'];
    const lines = rows.map((r) => [r.code, r.customerType, r.fullName, r.companyName, r.phonePrimary, r.phoneSecondary, r.whatsapp, r.email, r.city, r.area, r.contactSource, r.createdAt.toISOString()].map(csvCell).join(','));
    await audit(c, { action: 'customers.exported', entityType: 'customer', metadata: { count: rows.length } });
    return c.body(`\uFEFF${[header.join(','), ...lines].join('\r\n')}`, 200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="customers.csv"' });
  });

  route(app, 'GET', '/api/customers/:id', perm('customers.view'), async (c) => {
    const db = c.get('db');
    const actor = c.get('auth').actor;
    const cu = await loadCustomer(db, uuidParam(c, 'id'));
    const full = hasPermission(actor, 'customers.view_contact');
    const contacts = await db.select().from(customerContacts).where(and(eq(customerContacts.customerId, cu.id), isNull(customerContacts.deletedAt))).orderBy(desc(customerContacts.isPrimary));
    const inqs = await db.select({ id: inquiries.id, reference: inquiries.reference, status: inquiries.status, kind: inquiries.kind, createdAt: inquiries.createdAt, eventDate: inquiries.eventDate }).from(inquiries).where(and(eq(inquiries.customerId, cu.id), isNull(inquiries.deletedAt))).orderBy(desc(inquiries.createdAt));
    const ords = await db.select({ id: orders.id, reference: orders.reference, operationalStatus: orders.operationalStatus, financialStatus: orders.financialStatus, createdAt: orders.createdAt }).from(orders).where(eq(orders.customerId, cu.id)).orderBy(desc(orders.createdAt));
    return c.json({
      customer: customerDto(cu, actor),
      contacts: contacts.map((k) => ({ ...k, phone: full ? k.phone : maskPhone(k.phone), email: full ? k.email : k.email ? '•••' : null, phoneNormalized: undefined })),
      inquiries: inqs,
      orders: hasPermission(actor, 'orders.view_financials') ? ords : ords.map(({ financialStatus: _hidden, ...o }) => o), // DJ-AUDIT-0009
    });
  });

  route(app, 'POST', '/api/customers', perm('customers.create'), async (c) => {
    const db = c.get('db');
    const input = await parseJson(c, createCustomerSchema);
    const p = phonesOf(input);
    const dupes = await findDuplicates(db, [p.primary, p.secondary, p.whatsapp]);
    if (dupes.length && !input.allowDuplicate) throw new ApiError(409, 'DUPLICATE_CUSTOMER', { matches: dupes });
    const created = await db.transaction(async (tx) => {
      const code = await nextNumber(tx, { key: 'customer', prefix: 'CUS', yearly: false });
      const [cu] = await tx
        .insert(customers)
        .values({
          code,
          customerType: input.customerType,
          fullName: input.fullName,
          companyName: input.companyName ?? null,
          phonePrimary: input.phonePrimary,
          phonePrimaryNormalized: p.primary!,
          phoneSecondary: input.phoneSecondary ?? null,
          phoneSecondaryNormalized: p.secondary,
          whatsapp: input.whatsapp ?? null,
          whatsappNormalized: p.whatsapp,
          whatsappConsent: input.whatsappConsent,
          whatsappConsentAt: input.whatsappConsent ? new Date() : null,
          email: input.email ?? null,
          city: input.city ?? null,
          area: input.area ?? null,
          address: input.address ?? null,
          contactSource: input.contactSource,
          assignedUserId: input.assignedUserId ?? null,
          notes: input.notes ?? null,
          createdBy: c.get('auth').user.id,
        })
        .returning();
      await audit(c, { action: 'customer.created', entityType: 'customer', entityId: cu!.id, after: { code, fullName: cu!.fullName }, metadata: dupes.length ? { duplicateOverride: dupes.map((d) => d.code) } : undefined }, tx);
      // DJ-AUDIT-0016: who recorded the customer's WhatsApp consent, and when.
      if (cu!.whatsappConsent) await audit(c, { action: 'customer.whatsapp_consent_granted', entityType: 'customer', entityId: cu!.id, metadata: { at: cu!.whatsappConsentAt } }, tx);
      return cu!;
    });
    return c.json({ customer: customerDto(created, c.get('auth').actor), duplicates: dupes }, 201);
  });

  route(app, 'PATCH', '/api/customers/:id', perm('customers.edit'), async (c) => {
    const db = c.get('db');
    const cu = await loadCustomer(db, uuidParam(c, 'id'));
    if (cu.deletedAt) throw new ApiError(409, 'CUSTOMER_ARCHIVED');
    const input = await parseJson(c, updateCustomerSchema);
    const p = phonesOf({ phonePrimary: input.phonePrimary ?? cu.phonePrimary, phoneSecondary: input.phoneSecondary === undefined ? cu.phoneSecondary : input.phoneSecondary, whatsapp: input.whatsapp === undefined ? cu.whatsapp : input.whatsapp });
    const patch: Partial<typeof customers.$inferInsert> = {};
    for (const k of Object.keys(input) as (keyof typeof input)[]) (patch as Record<string, unknown>)[k] = input[k] ?? null;
    if (input.phonePrimary !== undefined) patch.phonePrimaryNormalized = p.primary!;
    if (input.phoneSecondary !== undefined) patch.phoneSecondaryNormalized = p.secondary;
    if (input.whatsapp !== undefined) patch.whatsappNormalized = p.whatsapp;
    if (input.whatsappConsent !== undefined && input.whatsappConsent !== cu.whatsappConsent) patch.whatsappConsentAt = input.whatsappConsent ? new Date() : null;
    if (input.phonePrimary === undefined) delete patch.phonePrimary;
    const updated = await db.transaction(async (tx) => {
      const [u] = await tx.update(customers).set(patch).where(eq(customers.id, cu.id)).returning();
      const changed = Object.keys(input).filter((k) => JSON.stringify((cu as Record<string, unknown>)[k] ?? null) !== JSON.stringify((u as Record<string, unknown>)[k] ?? null));
      await audit(c, { action: 'customer.updated', entityType: 'customer', entityId: cu.id, metadata: { changed } }, tx);
      if (u!.whatsappConsent !== cu.whatsappConsent) await audit(c, { action: u!.whatsappConsent ? 'customer.whatsapp_consent_granted' : 'customer.whatsapp_consent_withdrawn', entityType: 'customer', entityId: cu.id, metadata: { at: u!.whatsappConsentAt ?? new Date() } }, tx);
      return u!;
    });
    return c.json({ customer: customerDto(updated, c.get('auth').actor) });
  });

  route(app, 'POST', '/api/customers/:id/archive', perm('customers.archive'), async (c) => {
    const db = c.get('db');
    const cu = await loadCustomer(db, uuidParam(c, 'id'));
    const { reason } = await parseJson(c, reasonSchema);
    if (cu.deletedAt) return c.json({ ok: true });
    await db.transaction(async (tx) => {
      await tx.update(customers).set({ deletedAt: new Date() }).where(eq(customers.id, cu.id));
      await audit(c, { action: 'customer.archived', entityType: 'customer', entityId: cu.id, summary: reason }, tx);
    });
    return c.json({ ok: true });
  });

  route(app, 'POST', '/api/customers/:id/restore', perm('customers.archive'), async (c) => {
    const db = c.get('db');
    const cu = await loadCustomer(db, uuidParam(c, 'id'));
    const { reason } = await parseJson(c, reasonSchema);
    if (!cu.deletedAt) return c.json({ ok: true });
    await db.transaction(async (tx) => {
      await tx.update(customers).set({ deletedAt: null }).where(eq(customers.id, cu.id));
      await audit(c, { action: 'customer.restored', entityType: 'customer', entityId: cu.id, summary: reason }, tx);
    });
    return c.json({ ok: true });
  });

  route(app, 'POST', '/api/customers/:id/contacts', perm('customers.edit'), async (c) => {
    const db = c.get('db');
    const cu = await loadCustomer(db, uuidParam(c, 'id'), false);
    const input = await parseJson(c, contactInputSchema);
    const normalized = input.phone ? normalizePhone(input.phone) : null;
    if (input.phone && !normalized) throw new ApiError(400, 'INVALID_PHONE', { field: 'phone' });
    const [k] = await db.transaction(async (tx) => {
      const row = await tx.insert(customerContacts).values({ customerId: cu.id, name: input.name, position: input.position ?? null, phone: input.phone ?? null, phoneNormalized: normalized, email: input.email ?? null, isPrimary: input.isPrimary }).returning();
      await audit(c, { action: 'customer.contact_added', entityType: 'customer', entityId: cu.id, after: { name: input.name } }, tx);
      return row;
    });
    return c.json({ contact: k }, 201);
  });

  route(app, 'DELETE', '/api/customer-contacts/:id', perm('customers.edit'), async (c) => {
    const db = c.get('db');
    const id = uuidParam(c, 'id');
    const [k] = await db.select().from(customerContacts).where(and(eq(customerContacts.id, id), isNull(customerContacts.deletedAt)));
    if (!k) throw notFound();
    await db.transaction(async (tx) => {
      await tx.update(customerContacts).set({ deletedAt: new Date() }).where(eq(customerContacts.id, id));
      await audit(c, { action: 'customer.contact_removed', entityType: 'customer', entityId: k.customerId, before: { name: k.name } }, tx);
    });
    return c.json({ ok: true });
  });

  // ───────────── Communications ─────────────
  route(app, 'GET', '/api/communications', perm('communications.view'), async (c) => {
    const q = c.req.query();
    const conds: SQL[] = [];
    for (const [k, col] of [['customerId', communicationLogs.customerId], ['inquiryId', communicationLogs.inquiryId], ['orderId', communicationLogs.orderId]] as const) {
      if (q[k]) conds.push(eq(col, parseValue(z.uuid(), q[k])));
    }
    if (!conds.length) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'customerId|inquiryId|orderId', code: 'required' }]);
    const rows = await c
      .get('db')
      .select({ log: communicationLogs, userName: users.fullName })
      .from(communicationLogs)
      .leftJoin(users, eq(users.id, communicationLogs.userId))
      .where(or(...conds))
      .orderBy(desc(communicationLogs.occurredAt))
      .limit(200);
    return c.json({ items: rows.map((r) => ({ ...r.log, userName: r.userName })) });
  });

  route(app, 'POST', '/api/communications', perm('communications.create'), async (c) => {
    const input = await parseJson(c, communicationInputSchema);
    if (!input.customerId && !input.inquiryId && !input.orderId) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'customerId', code: 'required' }]);
    const [row] = await c
      .get('db')
      .insert(communicationLogs)
      .values({ customerId: input.customerId ?? null, inquiryId: input.inquiryId ?? null, orderId: input.orderId ?? null, channel: input.channel, direction: input.direction, summary: input.summary, occurredAt: input.occurredAt ? new Date(input.occurredAt) : new Date(), userId: c.get('auth').user.id })
      .returning();
    return c.json({ communication: row }, 201);
  });

  // ───────────── Inquiries ─────────────
  route(app, 'GET', '/api/inquiries', perm('inquiries.view'), async (c) => {
    const db = c.get('db');
    const q = parseValue(inquiryListQuery, c.req.query());
    const conds: SQL[] = [isNull(inquiries.deletedAt)];
    if (q.status === 'open') conds.push(inArray(inquiries.status, ['new', 'contacted', 'follow_up_required', 'interested']));
    else if (q.status) conds.push(eq(inquiries.status, q.status));
    if (q.kind) conds.push(eq(inquiries.kind, q.kind));
    if (q.assignedUserId) conds.push(eq(inquiries.assignedUserId, q.assignedUserId));
    if (q.customerId) conds.push(eq(inquiries.customerId, q.customerId));
    if (q.followUpDue) conds.push(lte(inquiries.nextFollowUpAt, new Date()));
    if (q.search) {
      const t = like(q.search);
      conds.push(or(ilike(inquiries.reference, t), ilike(inquiries.contactName, t), ilike(customers.fullName, t))!);
    }
    const where = and(...conds);
    const base = db.select({ total: count() }).from(inquiries).leftJoin(customers, eq(customers.id, inquiries.customerId));
    const [{ total }] = (await base.where(where)) as [{ total: number }];
    const rows = await db
      .select(inquiryCols)
      .from(inquiries)
      .leftJoin(customers, eq(customers.id, inquiries.customerId))
      .leftJoin(users, eq(users.id, inquiries.assignedUserId))
      .leftJoin(eventTypes, eq(eventTypes.id, inquiries.eventTypeId))
      .where(where)
      .orderBy(desc(inquiries.createdAt))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize);
    const actor = c.get('auth').actor;
    return c.json({ items: rows.map((r) => inquiryDto(r, actor)), page: q.page, pageSize: q.pageSize, total });
  });

  route(app, 'GET', '/api/inquiries/:id', perm('inquiries.view'), async (c) => {
    const db = c.get('db');
    const r = await loadInquiry(db, uuidParam(c, 'id'));
    const [order] = await db.select({ id: orders.id, reference: orders.reference }).from(orders).where(eq(orders.inquiryId, r.inquiry.id));
    return c.json({ inquiry: inquiryDto(r, c.get('auth').actor), order: order ?? null });
  });

  route(app, 'POST', '/api/inquiries', perm('inquiries.create'), async (c) => {
    const db = c.get('db');
    const input = await parseJson(c, inquiryInputSchema);
    const normalized = input.contactPhone ? normalizePhone(input.contactPhone) : null;
    if (input.contactPhone && !normalized) throw new ApiError(400, 'INVALID_PHONE', { field: 'contactPhone' });
    if (!input.customerId && !(input.contactName && input.contactPhone)) throw new ApiError(400, 'CUSTOMER_REQUIRED');
    let customerId = input.customerId ?? null;
    if (customerId) await loadCustomer(db, customerId, false);
    else if (normalized) {
      // Match an existing customer by phone (spec §38.3: "created or matched"); ambiguous matches stay unlinked.
      const matches = await findDuplicates(db, [normalized]);
      if (matches.length === 1) customerId = matches[0]!.id;
    }
    const created = await db.transaction(async (tx) => {
      const reference = await nextNumber(tx, { key: 'inquiry', prefix: 'INQ', yearly: true });
      const [row] = await tx
        .insert(inquiries)
        .values({
          reference,
          customerId,
          kind: input.kind,
          source: input.source,
          contactName: input.contactName ?? null,
          contactPhone: input.contactPhone ?? null,
          contactPhoneNormalized: normalized,
          eventTypeId: input.eventTypeId ?? null,
          eventDate: input.eventDate ?? null,
          preferredTime: input.preferredTime ?? null,
          guestCount: input.guestCount ?? null,
          city: input.city ?? null,
          address: input.address ?? null,
          details: input.details ?? null,
          assignedUserId: input.assignedUserId ?? null,
          nextFollowUpAt: input.nextFollowUpAt ? new Date(input.nextFollowUpAt) : null,
          createdBy: c.get('auth').user.id,
        })
        .returning();
      await audit(c, { action: 'inquiry.created', entityType: 'inquiry', entityId: row!.id, after: { reference, kind: input.kind, customerId } }, tx);
      return row!;
    });
    return c.json({ inquiry: inquiryDto(await loadInquiry(db, created.id), c.get('auth').actor), matchedCustomer: !input.customerId && !!customerId }, 201);
  });

  route(app, 'PATCH', '/api/inquiries/:id', perm('inquiries.edit'), async (c) => {
    const db = c.get('db');
    const r = await loadInquiry(db, uuidParam(c, 'id'));
    const input = await parseJson(c, updateInquirySchema);
    if (r.inquiry.status === 'converted') throw new ApiError(409, 'INVALID_TRANSITION', { status: 'converted' });
    if (input.customerId) await loadCustomer(db, input.customerId, false);
    const normalized = input.contactPhone ? normalizePhone(input.contactPhone) : undefined;
    if (input.contactPhone && !normalized) throw new ApiError(400, 'INVALID_PHONE', { field: 'contactPhone' });
    const patch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input)) patch[k] = k === 'nextFollowUpAt' ? (v ? new Date(v as string) : null) : (v ?? null);
    if (normalized !== undefined) patch.contactPhoneNormalized = normalized;
    await db.transaction(async (tx) => {
      await tx.update(inquiries).set(patch).where(eq(inquiries.id, r.inquiry.id));
      await audit(c, { action: 'inquiry.updated', entityType: 'inquiry', entityId: r.inquiry.id, metadata: { changed: Object.keys(input) } }, tx);
    });
    return c.json({ inquiry: inquiryDto(await loadInquiry(db, r.inquiry.id), c.get('auth').actor) });
  });

  route(app, 'POST', '/api/inquiries/:id/status', perm('inquiries.edit'), async (c) => {
    const db = c.get('db');
    const input = await parseJson(c, inquiryStatusSchema);
    const r = await loadInquiry(db, uuidParam(c, 'id'));
    const from = r.inquiry.status;
    if (!INQUIRY_TRANSITIONS[from].includes(input.to)) throw new ApiError(409, 'INVALID_TRANSITION', { from, to: input.to });
    if ((input.to === 'lost' || input.to === 'cancelled' || from === 'lost' || from === 'cancelled') && !(input.reason && input.reason.length >= 3)) throw new ApiError(400, 'REASON_REQUIRED');
    await db.transaction(async (tx) => {
      await tx.update(inquiries).set({ status: input.to, lostReason: input.to === 'lost' ? (input.reason ?? null) : r.inquiry.lostReason }).where(eq(inquiries.id, r.inquiry.id));
      await logInternal(c, tx, { inquiryId: r.inquiry.id, customerId: r.inquiry.customerId, summary: `status: ${from} → ${input.to}${input.reason ? ` — ${input.reason}` : ''}` });
      await audit(c, { action: 'inquiry.status_changed', entityType: 'inquiry', entityId: r.inquiry.id, summary: input.reason, before: { status: from }, after: { status: input.to } }, tx);
    });
    return c.json({ inquiry: inquiryDto(await loadInquiry(db, r.inquiry.id), c.get('auth').actor) });
  });

  route(app, 'POST', '/api/inquiries/:id/assign', perm('inquiries.assign'), async (c) => {
    const db = c.get('db');
    const input = await parseJson(c, assignSchema);
    const r = await loadInquiry(db, uuidParam(c, 'id'));
    if (input.userId) {
      const [u] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, input.userId), eq(users.isActive, true), isNull(users.deletedAt)));
      if (!u) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'userId', code: 'inactive_or_unknown' }]);
    }
    await db.transaction(async (tx) => {
      await tx.update(inquiries).set({ assignedUserId: input.userId }).where(eq(inquiries.id, r.inquiry.id));
      await audit(c, { action: 'inquiry.assigned', entityType: 'inquiry', entityId: r.inquiry.id, before: { userId: r.inquiry.assignedUserId }, after: { userId: input.userId } }, tx);
    });
    return c.json({ ok: true });
  });

  /** Convert into an order. The inquiry, its communication history and the customer stay linked (spec §9). */
  route(app, 'POST', '/api/inquiries/:id/convert', perm('inquiries.convert'), async (c) => {
    const db = c.get('db');
    const input = await parseJson(c, convertInquirySchema);
    const r = await loadInquiry(db, uuidParam(c, 'id'));
    const i = r.inquiry;
    if (!i.customerId) throw new ApiError(409, 'CUSTOMER_REQUIRED');
    if (['converted', 'lost', 'cancelled'].includes(i.status)) throw new ApiError(409, 'INVALID_TRANSITION', { from: i.status, to: 'converted' });
    const order = await db.transaction(async (tx) => {
      const [locked] = await tx.select({ status: inquiries.status }).from(inquiries).where(eq(inquiries.id, i.id)).for('update');
      if (locked!.status === 'converted') throw new ApiError(409, 'INVALID_TRANSITION', { from: 'converted', to: 'converted' });
      const o = await createOrderInTx(c, tx, {
        ...input,
        customerId: i.customerId!,
        inquiryId: i.id,
        eventTypeId: input.eventTypeId ?? i.eventTypeId,
        guestCount: input.guestCount ?? i.guestCount,
        city: input.city ?? i.city ?? undefined,
        address: input.address ?? i.address ?? undefined,
      });
      await tx.update(inquiries).set({ status: 'converted' }).where(eq(inquiries.id, i.id));
      await logInternal(c, tx, { inquiryId: i.id, customerId: i.customerId, orderId: o.id, summary: `converted to order ${o.reference}` });
      await audit(c, { action: 'inquiry.converted', entityType: 'inquiry', entityId: i.id, after: { orderId: o.id, reference: o.reference } }, tx);
      return o;
    });
    return c.json({ order: await orderDto(db, order.id, c.get('auth').actor) }, 201);
  });

  // ───────────── Lookups ─────────────
  route(app, 'GET', '/api/lookups', AUTHENTICATED, async (c) => {
    const db = c.get('db');
    const types = await db.select().from(eventTypes).where(isNull(eventTypes.deletedAt)).orderBy(asc(eventTypes.sortOrder), asc(eventTypes.nameEn));
    const zones = await db.select().from(transportationZones).where(isNull(transportationZones.deletedAt)).orderBy(asc(transportationZones.nameEn));
    const staff = await db.select({ id: users.id, fullName: users.fullName }).from(users).where(and(eq(users.isActive, true), isNull(users.deletedAt))).orderBy(asc(users.fullName));
    return c.json({ eventTypes: types, transportationZones: zones, staff });
  });

  for (const [path, table, schema, entity] of [
    ['/api/event-types', eventTypes, lookupInputSchema, 'event_type'],
    ['/api/transportation-zones', transportationZones, zoneInputSchema, 'transportation_zone'],
  ] as const) {
    route(app, 'POST', path, perm('lookups.manage'), async (c) => {
      const input = await parseJson(c, schema);
      const [row] = await c.get('db').transaction(async (tx) => {
        const r = await tx.insert(table).values(input as never).returning();
        await audit(c, { action: `${entity}.created`, entityType: entity, entityId: (r[0] as { id: string }).id, after: input }, tx);
        return r;
      });
      return c.json({ item: row }, 201);
    });
    route(app, 'PATCH', `${path}/:id`, perm('lookups.manage'), async (c) => {
      const id = uuidParam(c, 'id');
      const input = await parseJson(c, (schema as typeof lookupInputSchema).partial());
      const rows = await c.get('db').transaction(async (tx) => {
        const r = await tx.update(table).set(input as never).where(eq(table.id, id)).returning();
        if (r.length) await audit(c, { action: `${entity}.updated`, entityType: entity, entityId: id, after: input }, tx);
        return r;
      });
      if (!rows.length) throw notFound();
      return c.json({ item: rows[0] });
    });
  }
}
