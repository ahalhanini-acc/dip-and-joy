import { cartTypes, customers, events, eventTypes, feedbackRequests, feedbackResponses, inquiries, orders, packageVersions, packages, websiteFaqs, websitePages } from '@dj/db';
import { feedbackSubmitSchema, normalizePhone, publicQuoteRequestSchema, randomToken, sha256Hex } from '@dj/shared';
import { and, asc, desc, eq, isNotNull, isNull } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import type { AppEnv } from '../env';
import { audit } from '../lib/audit';
import { ApiError, notFound, parseJson, uuidParam } from '../lib/errors';
import { notifyPermission } from '../lib/notify';
import { lookupPublicToken, rateLimit } from '../lib/rate-limit';
import { PUBLIC, perm, route } from '../lib/registry';
import { nextNumber } from '../lib/sequences';
import { getSettings } from '../lib/settings';

/** Statuses after which the customer can rate the event. */
const RATEABLE = ['service_completed', 'returning', 'returned', 'under_reconciliation', 'awaiting_manager_approval', 'operationally_closed'];
const firstName = (full: string) => full.trim().split(/\s+/)[0] ?? '';

export function registerPublicRoutes(app: Hono<AppEnv>) {
  // ───────────── Public website content (published only; never prices, costs or internal data) ─────────────
  route(app, 'GET', '/api/public/site', PUBLIC, async (c) => {
    await rateLimit(c, 'public-site', 120, 60);
    const db = c.get('db');
    const settings = await getSettings(db);
    const pages = await db.select({ slug: websitePages.slug, titleAr: websitePages.titleAr, titleEn: websitePages.titleEn, seoDescriptionAr: websitePages.seoDescriptionAr, seoDescriptionEn: websitePages.seoDescriptionEn }).from(websitePages).where(and(eq(websitePages.isPublished, true), isNull(websitePages.deletedAt))).orderBy(asc(websitePages.slug));
    const faqs = await db.select({ id: websiteFaqs.id, questionAr: websiteFaqs.questionAr, questionEn: websiteFaqs.questionEn, answerAr: websiteFaqs.answerAr, answerEn: websiteFaqs.answerEn }).from(websiteFaqs).where(and(eq(websiteFaqs.isPublished, true), isNull(websiteFaqs.deletedAt))).orderBy(asc(websiteFaqs.sortOrder));
    const carts = await db.select({ id: cartTypes.id, nameAr: cartTypes.nameAr, nameEn: cartTypes.nameEn, descriptionAr: cartTypes.descriptionAr, descriptionEn: cartTypes.descriptionEn }).from(cartTypes).where(eq(cartTypes.isActive, true)).orderBy(asc(cartTypes.sortOrder));
    const pkgs = await db
      .select({ id: packages.id, cartTypeId: packages.cartTypeId, nameAr: packages.nameAr, nameEn: packages.nameEn, descriptionAr: packages.descriptionAr, descriptionEn: packages.descriptionEn, minGuests: packageVersions.minGuests, maxGuests: packageVersions.maxGuests, durationMinutes: packageVersions.durationMinutes, staffCount: packageVersions.staffCount })
      .from(packages)
      .innerJoin(packageVersions, and(eq(packageVersions.packageId, packages.id), eq(packageVersions.status, 'active')))
      .where(and(eq(packages.isActive, true), eq(packages.isPublic, true), isNull(packages.deletedAt)))
      .orderBy(asc(packages.sortOrder));
    const types = await db.select({ id: eventTypes.id, nameAr: eventTypes.nameAr, nameEn: eventTypes.nameEn }).from(eventTypes).where(eq(eventTypes.isActive, true)).orderBy(asc(eventTypes.sortOrder));
    const testimonials = await db
      .select({ id: feedbackResponses.id, overall: feedbackResponses.overallExperience, comments: feedbackResponses.comments, name: customers.fullName })
      .from(feedbackResponses)
      .innerJoin(feedbackRequests, eq(feedbackRequests.id, feedbackResponses.feedbackRequestId))
      .innerJoin(orders, eq(orders.id, feedbackRequests.orderId))
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .where(and(eq(feedbackResponses.publishConsent, true), isNotNull(feedbackResponses.publishedAt)))
      .orderBy(desc(feedbackResponses.publishedAt))
      .limit(12);
    c.header('Cache-Control', 'public, max-age=60');
    return c.json({
      company: { nameAr: settings['company.name_ar'], nameEn: settings['company.name_en'], phone: settings['company.phone'], email: settings['company.email'], addressAr: settings['company.address_ar'], addressEn: settings['company.address_en'] },
      pages,
      faqs,
      carts,
      packages: pkgs,
      eventTypes: types,
      // Only the first name of customers who explicitly consented.
      testimonials: testimonials.map((t) => ({ id: t.id, overall: t.overall, comments: t.comments, name: firstName(t.name) })),
    });
  });
  route(app, 'GET', '/api/public/pages/:slug', PUBLIC, async (c) => {
    await rateLimit(c, 'public-site', 120, 60);
    const slug = c.req.param('slug') ?? '';
    if (!/^[a-z0-9-]{2,60}$/.test(slug)) throw notFound();
    const [p] = await c.get('db').select().from(websitePages).where(and(eq(websitePages.slug, slug), eq(websitePages.isPublished, true), isNull(websitePages.deletedAt)));
    if (!p) throw notFound();
    return c.json({ page: { slug: p.slug, titleAr: p.titleAr, titleEn: p.titleEn, bodyAr: p.bodyAr, bodyEn: p.bodyEn, seoTitleAr: p.seoTitleAr, seoTitleEn: p.seoTitleEn, seoDescriptionAr: p.seoDescriptionAr, seoDescriptionEn: p.seoDescriptionEn } });
  });

  /** Quotation request → CRM booking request. Never confirms anything; staff follow up. */
  route(app, 'POST', '/api/public/quote-requests', PUBLIC, async (c) => {
    const settings = await getSettings(c.get('db'));
    await rateLimit(c, 'public-quote-request', settings['engagement.public_quote_requests_per_hour'], 3600);
    const input = await parseJson(c, publicQuoteRequestSchema);
    // Spam protection: hidden honeypot field + a minimum fill time.
    if ((input.website && input.website.length > 0) || Date.now() - input.startedAt < 3000) throw new ApiError(400, 'SPAM_REJECTED');
    const phone = normalizePhone(input.phone);
    if (!phone) throw new ApiError(400, 'INVALID_PHONE');
    const out = await c.get('db').transaction(async (tx) => {
      const reference = await nextNumber(tx, { key: 'inquiry', prefix: 'INQ', yearly: true });
      const details = [input.eventType ? `Event type: ${input.eventType}` : null, input.details ?? null, `Language: ${input.locale}`].filter(Boolean).join('\n');
      const [row] = await tx.insert(inquiries).values({ reference, kind: 'booking_request', status: 'new', source: 'website', contactName: input.name, contactPhone: input.phone, contactPhoneNormalized: phone, eventDate: input.eventDate ?? null, preferredTime: input.preferredTime ?? null, guestCount: input.guestCount ?? null, city: input.city ?? null, details }).returning();
      await notifyPermission(tx, 'website.submissions.view', { type: 'website.quote_request', titleAr: `طلب عرض سعر من الموقع: ${input.name}`, titleEn: `Website quote request: ${input.name}`, entityType: 'inquiry', entityId: row!.id, dedupeKey: `quote-request:${row!.id}` });
      await audit(c, { action: 'website.quote_request', entityType: 'inquiry', entityId: row!.id, metadata: { reference } }, tx);
      return { reference };
    });
    return c.json(out, 201);
  });

  // ───────────── Customer feedback (expiring token link, one submission) ─────────────
  route(app, 'POST', '/api/orders/:id/feedback-link', perm('feedback.request'), async (c) => {
    const orderId = uuidParam(c, 'id');
    const settings = await getSettings(c.get('db'));
    const token = randomToken(32);
    const expiresAt = new Date(Date.now() + settings['engagement.feedback_link_days'] * 86_400_000);
    await c.get('db').transaction(async (tx) => {
      const [o] = await tx.select().from(orders).where(eq(orders.id, orderId));
      if (!o) throw notFound();
      if (!RATEABLE.includes(o.operationalStatus)) throw new ApiError(409, 'SERVICE_NOT_COMPLETED', { status: o.operationalStatus });
      const [existing] = await tx.select().from(feedbackRequests).where(eq(feedbackRequests.orderId, orderId)).for('update');
      if (existing?.submittedAt) throw new ApiError(409, 'FEEDBACK_ALREADY_SUBMITTED');
      // A new link replaces the previous one (only the hash is stored).
      if (existing) await tx.update(feedbackRequests).set({ tokenHash: await sha256Hex(token), expiresAt, sentAt: new Date() }).where(eq(feedbackRequests.id, existing.id));
      else await tx.insert(feedbackRequests).values({ orderId, tokenHash: await sha256Hex(token), expiresAt, sentAt: new Date() });
      await audit(c, { action: 'feedback.link_created', entityType: 'order', entityId: orderId }, tx);
    });
    return c.json({ url: `${new URL(c.req.url).origin}/f/${token}`, expiresAt: expiresAt.toISOString() });
  });
  async function findRequest(c: Context<AppEnv>) {
    const token = c.req.param('token') ?? '';
    return lookupPublicToken(c, async () => {
      if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
      const [r] = await c.get('db').select({ r: feedbackRequests, ref: orders.reference, name: customers.fullName, date: events.eventDate }).from(feedbackRequests).innerJoin(orders, eq(orders.id, feedbackRequests.orderId)).innerJoin(customers, eq(customers.id, orders.customerId)).innerJoin(events, eq(events.orderId, orders.id)).where(eq(feedbackRequests.tokenHash, await sha256Hex(token)));
      return r ?? null;
    });
  }
  route(app, 'GET', '/api/public/feedback/:token', PUBLIC, async (c) => {
    await rateLimit(c, 'public-feedback', 30, 600);
    const r = await findRequest(c);
    const status = r.r.submittedAt ? 'submitted' : r.r.expiresAt < new Date() ? 'expired' : 'open';
    return c.json({ status, reference: r.ref, firstName: firstName(r.name), eventDate: r.date });
  });
  route(app, 'POST', '/api/public/feedback/:token', PUBLIC, async (c) => {
    await rateLimit(c, 'public-feedback-submit', 10, 600);
    const r = await findRequest(c);
    const input = await parseJson(c, feedbackSubmitSchema);
    if (r.r.submittedAt) throw new ApiError(409, 'FEEDBACK_ALREADY_SUBMITTED');
    if (r.r.expiresAt < new Date()) throw new ApiError(410, 'LINK_EXPIRED');
    await c.get('db').transaction(async (tx) => {
      const [locked] = await tx.select().from(feedbackRequests).where(and(eq(feedbackRequests.id, r.r.id), isNull(feedbackRequests.submittedAt))).for('update');
      if (!locked) throw new ApiError(409, 'FEEDBACK_ALREADY_SUBMITTED');
      const [resp] = await tx.insert(feedbackResponses).values({ feedbackRequestId: r.r.id, ...input, comments: input.comments ?? null, suggestions: input.suggestions ?? null }).returning();
      await tx.update(feedbackRequests).set({ submittedAt: new Date() }).where(eq(feedbackRequests.id, r.r.id));
      const low = input.overallExperience <= 2;
      await notifyPermission(tx, low ? 'complaints.manage' : 'feedback.view', { type: low ? 'feedback.low_rating' : 'feedback.received', titleAr: `${low ? 'تقييم منخفض' : 'تقييم جديد'}: ${r.ref} (${input.overallExperience}/5)`, titleEn: `${low ? 'Low rating' : 'New feedback'}: ${r.ref} (${input.overallExperience}/5)`, entityType: 'feedback', entityId: resp!.id, dedupeKey: `feedback:${resp!.id}` });
    });
    return c.json({ ok: true }, 201);
  });
}
