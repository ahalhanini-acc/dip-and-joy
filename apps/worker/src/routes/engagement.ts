import {
  complaints,
  customers,
  feedbackRequests,
  feedbackResponses,
  inquiries,
  notificationDeliveries,
  notifications,
  orders,
  recurringTaskDefinitions,
  users,
  websiteFaqs,
  websitePages,
  whatsappTemplates,
} from '@dj/db';
import {
  complaintSchema,
  complaintUpdateSchema,
  hasPermission,
  maskPhone,
  nextOccurrence,
  reasonSchema,
  recurringTaskSchema,
  websiteFaqSchema,
  websitePageSchema,
  whatsappSendSchema,
  whatsappTemplateSchema,
} from '@dj/shared';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Hono } from 'hono';
import type { AppEnv } from '../env';
import { audit } from '../lib/audit';
import { ApiError, notFound, parseJson, uuidParam } from '../lib/errors';
import { runScheduledJobs } from '../lib/jobs';
import { notifyUsers } from '../lib/notify';
import { AUTHENTICATED, perm, route } from '../lib/registry';
import { nextNumber } from '../lib/sequences';
import { manualShareLink, renderTemplate, toWhatsAppNumber } from '../lib/whatsapp';
import { attemptDelivery, scheduleRetry } from '../lib/whatsapp-delivery';

export function registerEngagementRoutes(app: Hono<AppEnv>) {
  // ───────────── Website content ─────────────
  route(app, 'GET', '/api/website/pages', perm('website.content.manage'), async (c) => c.json({ items: await c.get('db').select().from(websitePages).where(isNull(websitePages.deletedAt)).orderBy(asc(websitePages.slug)) }));
  route(app, 'POST', '/api/website/pages', perm('website.content.manage'), async (c) => {
    const input = await parseJson(c, websitePageSchema);
    const [row] = await c.get('db').insert(websitePages).values({ ...input, updatedBy: c.get('auth').user.id }).returning();
    await audit(c, { action: 'website.page_created', entityType: 'website_page', entityId: row!.id, metadata: { slug: input.slug, published: input.isPublished } });
    return c.json({ item: row }, 201);
  });
  route(app, 'PATCH', '/api/website/pages/:id', perm('website.content.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, websitePageSchema.partial());
    const [row] = await c.get('db').update(websitePages).set({ ...input, updatedBy: c.get('auth').user.id, updatedAt: new Date() }).where(and(eq(websitePages.id, id), isNull(websitePages.deletedAt))).returning();
    if (!row) throw notFound();
    await audit(c, { action: 'website.page_updated', entityType: 'website_page', entityId: id, metadata: { fields: Object.keys(input) } });
    return c.json({ item: row });
  });
  route(app, 'GET', '/api/website/faqs', perm('website.content.manage'), async (c) => c.json({ items: await c.get('db').select().from(websiteFaqs).where(isNull(websiteFaqs.deletedAt)).orderBy(asc(websiteFaqs.sortOrder)) }));
  route(app, 'POST', '/api/website/faqs', perm('website.content.manage'), async (c) => {
    const input = await parseJson(c, websiteFaqSchema);
    const [row] = await c.get('db').insert(websiteFaqs).values(input).returning();
    await audit(c, { action: 'website.faq_created', entityType: 'website_faq', entityId: row!.id });
    return c.json({ item: row }, 201);
  });
  route(app, 'PATCH', '/api/website/faqs/:id', perm('website.content.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, websiteFaqSchema.partial());
    const [row] = await c.get('db').update(websiteFaqs).set({ ...input, updatedAt: new Date() }).where(and(eq(websiteFaqs.id, id), isNull(websiteFaqs.deletedAt))).returning();
    if (!row) throw notFound();
    await audit(c, { action: 'website.faq_updated', entityType: 'website_faq', entityId: id, metadata: { fields: Object.keys(input) } });
    return c.json({ item: row });
  });
  route(app, 'GET', '/api/website/submissions', perm('website.submissions.view'), async (c) => {
    const fullContact = hasPermission(c.get('auth').actor, 'customers.view_contact');
    const rows = await c.get('db').select().from(inquiries).where(and(eq(inquiries.source, 'website'), isNull(inquiries.deletedAt))).orderBy(desc(inquiries.createdAt)).limit(200);
    return c.json({ items: rows.map((r) => ({ id: r.id, reference: r.reference, status: r.status, contactName: r.contactName, contactPhone: fullContact ? r.contactPhone : maskPhone(r.contactPhone), eventDate: r.eventDate, guestCount: r.guestCount, city: r.city, details: r.details, createdAt: r.createdAt })) });
  });

  // ───────────── Feedback & complaints ─────────────
  route(app, 'GET', '/api/feedback', perm('feedback.view'), async (c) => {
    const rows = await c.get('db').select({ f: feedbackResponses, ref: orders.reference, orderId: orders.id, customer: customers.fullName }).from(feedbackResponses).innerJoin(feedbackRequests, eq(feedbackRequests.id, feedbackResponses.feedbackRequestId)).innerJoin(orders, eq(orders.id, feedbackRequests.orderId)).innerJoin(customers, eq(customers.id, orders.customerId)).orderBy(desc(feedbackResponses.createdAt)).limit(300);
    const avg = (k: 'productQuality' | 'cartPresentation' | 'staffProfessionalism' | 'punctuality' | 'overallExperience') => (rows.length ? (rows.reduce((a, r) => a + r.f[k], 0) / rows.length).toFixed(2) : null);
    return c.json({ items: rows.map((r) => ({ ...r.f, orderReference: r.ref, orderId: r.orderId, customerName: r.customer })), averages: { productQuality: avg('productQuality'), cartPresentation: avg('cartPresentation'), staffProfessionalism: avg('staffProfessionalism'), punctuality: avg('punctuality'), overallExperience: avg('overallExperience') }, count: rows.length });
  });
  route(app, 'POST', '/api/feedback/:id/publish', perm('feedback.publish'), async (c) => {
    const id = uuidParam(c, 'id');
    const [f] = await c.get('db').select().from(feedbackResponses).where(eq(feedbackResponses.id, id));
    if (!f) throw notFound();
    if (!f.publishConsent) throw new ApiError(409, 'CONSENT_REQUIRED');
    const publish = !f.publishedAt;
    await c.get('db').update(feedbackResponses).set(publish ? { publishedAt: new Date(), publishedBy: c.get('auth').user.id } : { publishedAt: null, publishedBy: null }).where(eq(feedbackResponses.id, id));
    await audit(c, { action: publish ? 'feedback.published' : 'feedback.unpublished', entityType: 'feedback', entityId: id });
    return c.json({ published: publish });
  });
  route(app, 'GET', '/api/complaints', perm('complaints.view'), async (c) => {
    const rows = await c.get('db').select({ x: complaints, customer: customers.fullName, ref: orders.reference, responsible: users.fullName }).from(complaints).innerJoin(customers, eq(customers.id, complaints.customerId)).leftJoin(orders, eq(orders.id, complaints.orderId)).leftJoin(users, eq(users.id, complaints.responsibleUserId)).orderBy(desc(complaints.createdAt)).limit(300);
    return c.json({ items: rows.map((r) => ({ ...r.x, customerName: r.customer, orderReference: r.ref, responsibleName: r.responsible })) });
  });
  route(app, 'POST', '/api/complaints', perm('complaints.manage'), async (c) => {
    const input = await parseJson(c, complaintSchema);
    const row = await c.get('db').transaction(async (tx) => {
      const number = await nextNumber(tx, { key: 'complaint', prefix: 'CMP', yearly: true });
      const [x] = await tx.insert(complaints).values({ ...input, number, orderId: input.orderId ?? null, responsibleUserId: input.responsibleUserId ?? null, createdBy: c.get('auth').user.id }).returning();
      if (x!.responsibleUserId) await notifyUsers(tx, [x!.responsibleUserId], { type: 'complaint.assigned', titleAr: `شكوى مسندة إليك: ${number}`, titleEn: `Complaint assigned to you: ${number}`, entityType: 'complaint', entityId: x!.id, dedupeKey: `complaint-assigned:${x!.id}:${x!.responsibleUserId}` });
      await audit(c, { action: 'complaint.created', entityType: 'complaint', entityId: x!.id, metadata: { number, category: input.category } }, tx);
      return x!;
    });
    return c.json({ item: row }, 201);
  });
  route(app, 'PATCH', '/api/complaints/:id', perm('complaints.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, complaintUpdateSchema);
    const row = await c.get('db').transaction(async (tx) => {
      const [x] = await tx.select().from(complaints).where(eq(complaints.id, id)).for('update');
      if (!x) throw notFound();
      if ((input.status === 'resolved' || input.status === 'closed') && !(input.resolutionNotes ?? x.resolutionNotes)) throw new ApiError(400, 'REASON_REQUIRED');
      const [u] = await tx.update(complaints).set({ ...input, resolvedAt: input.status === 'resolved' ? new Date() : undefined, updatedAt: new Date() }).where(eq(complaints.id, id)).returning();
      if (input.responsibleUserId && input.responsibleUserId !== x.responsibleUserId) await notifyUsers(tx, [input.responsibleUserId], { type: 'complaint.assigned', titleAr: `شكوى مسندة إليك: ${x.number}`, titleEn: `Complaint assigned to you: ${x.number}`, entityType: 'complaint', entityId: id, dedupeKey: `complaint-assigned:${id}:${input.responsibleUserId}` });
      await audit(c, { action: 'complaint.updated', entityType: 'complaint', entityId: id, metadata: { status: input.status, fields: Object.keys(input) } }, tx);
      return u!;
    });
    return c.json({ item: row });
  });

  // ───────────── In-app notifications (own only) ─────────────
  route(app, 'GET', '/api/notifications', AUTHENTICATED, async (c) => {
    const me = c.get('auth').user.id;
    const db = c.get('db');
    const items = await db.select().from(notifications).where(eq(notifications.userId, me)).orderBy(desc(notifications.createdAt)).limit(50);
    const [{ unread }] = (await db.select({ unread: sql<number>`count(*)::int` }).from(notifications).where(and(eq(notifications.userId, me), isNull(notifications.readAt)))) as [{ unread: number }];
    return c.json({ items, unread });
  });
  route(app, 'POST', '/api/notifications/:id/read', AUTHENTICATED, async (c) => {
    const id = uuidParam(c, 'id');
    const [row] = await c.get('db').update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.id, id), eq(notifications.userId, c.get('auth').user.id), isNull(notifications.readAt))).returning({ id: notifications.id });
    return c.json({ ok: !!row });
  });
  route(app, 'POST', '/api/notifications/read-all', AUTHENTICATED, async (c) => {
    await c.get('db').update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.userId, c.get('auth').user.id), isNull(notifications.readAt)));
    return c.json({ ok: true });
  });

  // ───────────── WhatsApp (provider optional; never claims "sent" without provider confirmation) ─────────────
  route(app, 'GET', '/api/whatsapp/status', perm('notifications.whatsapp.send'), async (c) => {
    const p = c.get('whatsapp');
    return c.json({ configured: !!p, provider: p?.name ?? null });
  });
  route(app, 'GET', '/api/whatsapp/templates', perm('notifications.whatsapp.send'), async (c) => c.json({ items: await c.get('db').select().from(whatsappTemplates).orderBy(asc(whatsappTemplates.name)) }));
  route(app, 'POST', '/api/whatsapp/templates', perm('notifications.whatsapp.configure'), async (c) => {
    const input = await parseJson(c, whatsappTemplateSchema);
    const [row] = await c.get('db').insert(whatsappTemplates).values(input).returning();
    await audit(c, { action: 'whatsapp.template_created', entityType: 'whatsapp_template', entityId: row!.id, metadata: { name: input.name, language: input.language } });
    return c.json({ item: row }, 201);
  });
  route(app, 'POST', '/api/whatsapp/messages', perm('notifications.whatsapp.send'), async (c) => {
    const input = await parseJson(c, whatsappSendSchema);
    const db = c.get('db');
    const [dupe] = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.idempotencyKey, `wa:${input.idempotencyKey}`));
    if (dupe) return c.json({ delivery: dupe, replay: true });
    const [cust] = await db.select().from(customers).where(eq(customers.id, input.customerId));
    if (!cust) throw notFound();
    // DJ-AUDIT-0016: nothing is sent (nor a manual link offered) to a customer without recorded WhatsApp consent.
    if (!cust.whatsappConsent) throw new ApiError(409, 'WHATSAPP_CONSENT_REQUIRED');
    const to = toWhatsAppNumber(cust.phonePrimary ?? '');
    if (!to) throw new ApiError(400, 'NO_PHONE');
    let body = input.text ?? '';
    if (input.templateId) {
      const [tpl] = await db.select().from(whatsappTemplates).where(and(eq(whatsappTemplates.id, input.templateId), eq(whatsappTemplates.isActive, true)));
      if (!tpl) throw notFound();
      body = renderTemplate(tpl.body, { customer_name: cust.fullName.split(' ')[0] ?? '', ...input.variables });
    }
    if (!body) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'text', code: 'required' }]);
    const provider = c.get('whatsapp');
    const actorUserId = c.get('auth').user.id;
    const base = { channel: 'whatsapp' as const, customerId: cust.id, recipient: to, templateId: input.templateId ?? null, payload: { body }, idempotencyKey: `wa:${input.idempotencyKey}`, createdBy: actorUserId };
    if (!provider) {
      // Unconfigured: record honestly as NOT sent; staff can share manually from their own WhatsApp.
      const [d] = await db.insert(notificationDeliveries).values({ ...base, status: 'cancelled', lastError: 'provider_not_configured' }).returning();
      await audit(c, { action: 'whatsapp.manual_link', entityType: 'customer', entityId: cust.id });
      return c.json({ delivery: d, sent: false, configured: false, manualLink: manualShareLink(to, body) });
    }
    // Recorded first (due now), then attempted through the same path the retries use (consent, claim, audit).
    const now = new Date();
    const [d] = await db.insert(notificationDeliveries).values({ ...base, status: 'queued', attempts: 0, nextAttemptAt: now }).returning();
    const r = await attemptDelivery(db, provider, d!.id, now, { actorUserId });
    const [u] = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, d!.id));
    if (r.outcome === 'submitted') return c.json({ delivery: u, sent: true, configured: true });
    if (r.outcome === 'retry') await scheduleRetry(c.get('whatsappQueue'), d!.id, r.delaySeconds);
    // Not sent now: say so (with when it will be retried) and still offer the manual link.
    return c.json({ error: { code: r.outcome === 'retry' ? 'WHATSAPP_RETRY_SCHEDULED' : 'WHATSAPP_SEND_FAILED', details: { nextAttemptAt: u?.nextAttemptAt ?? null, manualLink: manualShareLink(to, body) } }, delivery: u, sent: false, configured: true, manualLink: manualShareLink(to, body) }, 502);
  });
  route(app, 'GET', '/api/notification-deliveries', perm('notifications.delivery_logs.view'), async (c) => {
    const rows = await c.get('db').select({ d: notificationDeliveries, customer: customers.fullName }).from(notificationDeliveries).leftJoin(customers, eq(customers.id, notificationDeliveries.customerId)).orderBy(desc(notificationDeliveries.createdAt)).limit(200);
    return c.json({ items: rows.map((r) => ({ ...r.d, recipient: maskPhone(r.d.recipient), customerName: r.customer, deadLettered: r.d.channel === 'whatsapp' && r.d.status === 'failed' && r.d.nextAttemptAt === null, resendOf: ((r.d.payload as { resendOf?: string } | null)?.resendOf) ?? null })) });
  });

  // ───────────── Recurring tasks & scheduled jobs ─────────────
  route(app, 'GET', '/api/recurring-tasks', perm('tasks.templates.manage'), async (c) => c.json({ items: await c.get('db').select().from(recurringTaskDefinitions).orderBy(asc(recurringTaskDefinitions.title)) }));
  route(app, 'POST', '/api/recurring-tasks', perm('tasks.templates.manage'), async (c) => {
    const input = await parseJson(c, recurringTaskSchema);
    const [row] = await c.get('db').insert(recurringTaskDefinitions).values({ ...input, assignedUserId: input.assignedUserId ?? null, nextRunAt: nextOccurrence(input.rrule, new Date()), createdBy: c.get('auth').user.id }).returning();
    await audit(c, { action: 'task.recurring_created', entityType: 'recurring_task', entityId: row!.id, metadata: { rrule: input.rrule } });
    return c.json({ item: row }, 201);
  });
  route(app, 'POST', '/api/recurring-tasks/:id/deactivate', perm('tasks.templates.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const { reason } = await parseJson(c, reasonSchema);
    const [row] = await c.get('db').update(recurringTaskDefinitions).set({ isActive: false, updatedAt: new Date() }).where(eq(recurringTaskDefinitions.id, id)).returning();
    if (!row) throw notFound();
    await audit(c, { action: 'task.recurring_deactivated', entityType: 'recurring_task', entityId: id, summary: reason });
    return c.json({ item: row });
  });
  route(app, 'POST', '/api/system/jobs/run', perm('system.jobs.run'), async (c) => {
    const out = await runScheduledJobs(c.get('db'), new Date(), { whatsapp: c.get('whatsapp'), queue: c.get('whatsappQueue') });
    await audit(c, { action: 'system.jobs_run', entityType: 'system', metadata: out });
    return c.json(out);
  });
}
