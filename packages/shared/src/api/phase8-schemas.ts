import { z } from 'zod';

const text = (max: number) => z.string().trim().max(max);
const rating = z.number().int().min(1).max(5);

/** Public quotation request. `website` is a honeypot (must stay empty); `startedAt` = when the form was opened (ms). */
export const publicQuoteRequestSchema = z.object({
  name: text(120).min(2),
  phone: text(32).min(7),
  eventDate: z.iso.date().optional(),
  preferredTime: text(40).optional(),
  guestCount: z.number().int().min(1).max(5000).optional(),
  city: text(80).optional(),
  eventType: text(80).optional(),
  details: text(2000).optional(),
  locale: z.enum(['ar', 'en']).default('ar'),
  website: z.string().max(200).optional(),
  /** Required (DJ-AUDIT-0030): the website form always sends it; omitting it no longer bypasses the fill-time check. */
  startedAt: z.number().int().positive(),
});
export const feedbackSubmitSchema = z.object({
  productQuality: rating,
  cartPresentation: rating,
  staffProfessionalism: rating,
  punctuality: rating,
  overallExperience: rating,
  comments: text(2000).optional(),
  suggestions: text(2000).optional(),
  publishConsent: z.boolean().default(false),
});
export const COMPLAINT_STATUSES = ['open', 'in_progress', 'resolved', 'closed'] as const;
export const complaintSchema = z.object({ customerId: z.uuid(), orderId: z.uuid().nullable().optional(), category: text(60).min(2), description: text(4000).min(3), responsibleUserId: z.uuid().nullable().optional() });
export const complaintUpdateSchema = z.object({ status: z.enum(COMPLAINT_STATUSES).optional(), responsibleUserId: z.uuid().nullable().optional(), resolutionNotes: text(4000).optional() });

export const websitePageSchema = z.object({
  slug: z.string().trim().regex(/^[a-z0-9-]{2,60}$/),
  titleAr: text(200).min(1),
  titleEn: text(200).min(1),
  bodyAr: text(20000).optional(),
  bodyEn: text(20000).optional(),
  seoTitleAr: text(70).optional(),
  seoTitleEn: text(70).optional(),
  seoDescriptionAr: text(170).optional(),
  seoDescriptionEn: text(170).optional(),
  isPublished: z.boolean().default(false),
});
export const websiteFaqSchema = z.object({ questionAr: text(300).min(2), questionEn: text(300).min(2), answerAr: text(4000).min(2), answerEn: text(4000).min(2), sortOrder: z.number().int().min(0).max(10000).default(100), isPublished: z.boolean().default(false) });

export const whatsappTemplateSchema = z.object({ name: z.string().trim().regex(/^[a-z0-9_]{2,60}$/), language: z.enum(['ar', 'en']), category: z.enum(['utility', 'marketing', 'authentication']), body: text(1024).min(2), variables: z.array(z.string().regex(/^[a-z_]{1,30}$/)).max(10).default([]), isActive: z.boolean().default(true) });
export const whatsappSendSchema = z.object({ idempotencyKey: z.string().trim().min(8).max(100), customerId: z.uuid(), templateId: z.uuid().optional(), variables: z.record(z.string(), text(300)).default({}), text: text(1024).optional() });

export const RECURRENCES = ['daily', 'weekly', 'monthly'] as const;
export const recurringTaskSchema = z.object({
  title: text(300).min(2),
  description: text(2000).optional(),
  /** Simple, readable recurrence: FREQ=DAILY | FREQ=WEEKLY;BYDAY=MO,TH | FREQ=MONTHLY;BYMONTHDAY=1 (evaluated in Asia/Amman). */
  rrule: z.string().trim().regex(/^FREQ=(DAILY|WEEKLY|MONTHLY)(;BYDAY=(MO|TU|WE|TH|FR|SA|SU)(,(MO|TU|WE|TH|FR|SA|SU))*)?(;BYMONTHDAY=([1-9]|[12][0-9]|3[01]))?$/),
  assignedUserId: z.uuid().nullable().optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
  isActive: z.boolean().default(true),
});
