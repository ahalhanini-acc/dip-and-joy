/**
 * DOMAIN H — Customer feedback & complaints, notifications & WhatsApp delivery, website content (Phase 8).
 */
import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgEnum, pgTable, smallint, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, deletedAt, pk, tstz, updatedAt } from './_columns';
import { customers, orders } from './booking';
import { attachments, users } from './core';

export const complaintStatus = pgEnum('complaint_status', ['open', 'in_progress', 'resolved', 'closed']);
export const deliveryChannel = pgEnum('notification_channel', ['whatsapp', 'email']);
export const deliveryStatus = pgEnum('notification_delivery_status', ['queued', 'submitted', 'delivered', 'read', 'failed', 'cancelled']);

/** Secure, expiring feedback link (token hash only). */
export const feedbackRequests = pgTable(
  'feedback_requests',
  {
    id: pk(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    tokenHash: text('token_hash').notNull(),
    expiresAt: tstz('expires_at').notNull(),
    sentAt: tstz('sent_at'),
    submittedAt: tstz('submitted_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('feedback_requests_token_uq').on(t.tokenHash), uniqueIndex('feedback_requests_order_uq').on(t.orderId)],
);

export const feedbackResponses = pgTable(
  'feedback_responses',
  {
    id: pk(),
    feedbackRequestId: uuid('feedback_request_id')
      .notNull()
      .references(() => feedbackRequests.id),
    productQuality: smallint('product_quality').notNull(),
    cartPresentation: smallint('cart_presentation').notNull(),
    staffProfessionalism: smallint('staff_professionalism').notNull(),
    punctuality: smallint('punctuality').notNull(),
    overallExperience: smallint('overall_experience').notNull(),
    comments: text('comments'),
    suggestions: text('suggestions'),
    /** Feedback is never published without explicit consent. */
    publishConsent: boolean('publish_consent').notNull().default(false),
    publishedAt: tstz('published_at'),
    publishedBy: uuid('published_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('feedback_responses_request_uq').on(t.feedbackRequestId),
    check(
      'feedback_responses_ratings',
      sql`${t.productQuality} BETWEEN 1 AND 5 AND ${t.cartPresentation} BETWEEN 1 AND 5 AND ${t.staffProfessionalism} BETWEEN 1 AND 5 AND ${t.punctuality} BETWEEN 1 AND 5 AND ${t.overallExperience} BETWEEN 1 AND 5`,
    ),
    check('feedback_responses_publish_consent', sql`${t.publishedAt} IS NULL OR ${t.publishConsent}`),
  ],
);

export const complaints = pgTable(
  'complaints',
  {
    id: pk(),
    number: text('number').notNull(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    orderId: uuid('order_id').references(() => orders.id),
    category: text('category').notNull(),
    description: text('description').notNull(),
    responsibleUserId: uuid('responsible_user_id').references(() => users.id),
    status: complaintStatus('status').notNull().default('open'),
    resolutionNotes: text('resolution_notes'),
    resolvedAt: tstz('resolved_at'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('complaints_number_uq').on(t.number), index('complaints_status_idx').on(t.status)],
);

/** In-app notifications. dedupe_key makes background generation idempotent. */
export const notifications = pgTable(
  'notifications',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    type: text('type').notNull(),
    titleAr: text('title_ar').notNull(),
    titleEn: text('title_en').notNull(),
    bodyAr: text('body_ar'),
    bodyEn: text('body_en'),
    entityType: text('entity_type'),
    entityId: uuid('entity_id'),
    dedupeKey: text('dedupe_key').notNull(),
    readAt: tstz('read_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('notifications_dedupe_uq').on(t.dedupeKey), index('notifications_user_unread_idx').on(t.userId, t.readAt)],
);

export const whatsappTemplates = pgTable(
  'whatsapp_templates',
  {
    id: pk(),
    name: text('name').notNull(),
    language: text('language').notNull(),
    category: text('category').notNull(),
    providerStatus: text('provider_status').notNull().default('unsubmitted'),
    body: text('body').notNull(),
    variables: jsonb('variables').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('whatsapp_templates_uq').on(t.name, t.language)],
);

/**
 * Outbound delivery log. A message is only shown as sent when the provider confirms
 * (status submitted/delivered/read with provider_message_id). Retries are idempotent.
 */
export const notificationDeliveries = pgTable(
  'notification_deliveries',
  {
    id: pk(),
    channel: deliveryChannel('channel').notNull(),
    notificationId: uuid('notification_id').references(() => notifications.id),
    customerId: uuid('customer_id').references(() => customers.id),
    recipient: text('recipient').notNull(),
    templateId: uuid('template_id').references(() => whatsappTemplates.id),
    payload: jsonb('payload'),
    status: deliveryStatus('status').notNull().default('queued'),
    providerMessageId: text('provider_message_id'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    nextAttemptAt: tstz('next_attempt_at'),
    idempotencyKey: text('idempotency_key').notNull(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('notification_deliveries_idem_uq').on(t.idempotencyKey),
    index('notification_deliveries_status_idx').on(t.status, t.nextAttemptAt),
    check(
      'notification_deliveries_confirmed',
      sql`${t.status} NOT IN ('submitted', 'delivered', 'read') OR ${t.providerMessageId} IS NOT NULL`,
    ),
  ],
);

export const websitePages = pgTable(
  'website_pages',
  {
    id: pk(),
    slug: text('slug').notNull(),
    titleAr: text('title_ar').notNull(),
    titleEn: text('title_en').notNull(),
    bodyAr: text('body_ar'),
    bodyEn: text('body_en'),
    seoTitleAr: text('seo_title_ar'),
    seoTitleEn: text('seo_title_en'),
    seoDescriptionAr: text('seo_description_ar'),
    seoDescriptionEn: text('seo_description_en'),
    isPublished: boolean('is_published').notNull().default(false),
    updatedBy: uuid('updated_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [uniqueIndex('website_pages_slug_uq').on(t.slug)],
);

export const websiteFaqs = pgTable('website_faqs', {
  id: pk(),
  questionAr: text('question_ar').notNull(),
  questionEn: text('question_en').notNull(),
  answerAr: text('answer_ar').notNull(),
  answerEn: text('answer_en').notNull(),
  sortOrder: integer('sort_order').notNull().default(100),
  isPublished: boolean('is_published').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  deletedAt: deletedAt(),
});

export const websiteGalleryItems = pgTable('website_gallery_items', {
  id: pk(),
  attachmentId: uuid('attachment_id')
    .notNull()
    .references(() => attachments.id),
  captionAr: text('caption_ar'),
  captionEn: text('caption_en'),
  sortOrder: integer('sort_order').notNull().default(100),
  isPublished: boolean('is_published').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  deletedAt: deletedAt(),
});
