import { z } from 'zod';
import { INQUIRY_STATUSES, OPERATIONAL_STATUSES } from '../orders/state-machine';

const text = (max: number) => z.string().trim().max(max);
const optText = (max: number) => text(max).optional().or(z.literal('').transform(() => undefined));
const phone = z.string().trim().min(6).max(32);
const optPhone = phone.optional().or(z.literal('').transform(() => undefined));

export const CONTACT_SOURCES = ['instagram', 'whatsapp', 'phone_call', 'website', 'referral', 'other'] as const;
export const CUSTOMER_TYPES = ['individual', 'company'] as const;

export const customerInputSchema = z.object({
  customerType: z.enum(CUSTOMER_TYPES).default('individual'),
  fullName: text(160).min(2),
  companyName: optText(160),
  phonePrimary: phone,
  phoneSecondary: optPhone,
  whatsapp: optPhone,
  whatsappConsent: z.boolean().default(false),
  email: z.union([z.literal(''), z.email()]).optional().transform((v) => v || undefined),
  city: optText(80),
  area: optText(80),
  address: optText(500),
  contactSource: z.enum(CONTACT_SOURCES).default('other'),
  assignedUserId: z.uuid().optional().nullable(),
  notes: optText(4000),
});
export const createCustomerSchema = customerInputSchema.extend({ allowDuplicate: z.boolean().default(false) });
export const updateCustomerSchema = customerInputSchema.partial();

export const contactInputSchema = z.object({
  name: text(160).min(2),
  position: optText(120),
  phone: optPhone,
  email: z.union([z.literal(''), z.email()]).optional().transform((v) => v || undefined),
  isPrimary: z.boolean().default(false),
});

export const inquiryInputSchema = z.object({
  customerId: z.uuid().optional().nullable(),
  kind: z.enum(['inquiry', 'booking_request']).default('inquiry'),
  source: z.enum(CONTACT_SOURCES).default('other'),
  contactName: optText(160),
  contactPhone: optPhone,
  eventTypeId: z.uuid().optional().nullable(),
  eventDate: z.iso.date().optional().nullable(),
  preferredTime: optText(60),
  guestCount: z.number().int().positive().max(100000).optional().nullable(),
  city: optText(80),
  address: optText(500),
  details: optText(4000),
  assignedUserId: z.uuid().optional().nullable(),
  nextFollowUpAt: z.iso.datetime({ offset: true }).optional().nullable(),
});
export const updateInquirySchema = inquiryInputSchema.partial();
export const inquiryStatusSchema = z.object({ to: z.enum(INQUIRY_STATUSES), reason: optText(500) });
export const assignSchema = z.object({ userId: z.uuid().nullable() });

export const communicationInputSchema = z.object({
  customerId: z.uuid().optional().nullable(),
  inquiryId: z.uuid().optional().nullable(),
  orderId: z.uuid().optional().nullable(),
  channel: z.enum(['phone', 'whatsapp', 'instagram', 'email', 'in_person', 'website', 'other']),
  direction: z.enum(['inbound', 'outbound', 'internal_note']),
  summary: text(4000).min(2),
  occurredAt: z.iso.datetime({ offset: true }).optional(),
});

export const lookupInputSchema = z.object({
  code: z.string().trim().min(2).max(40).regex(/^[a-z0-9_-]+$/),
  nameAr: text(120).min(1),
  nameEn: text(120).min(1),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(10000).default(100),
});
export const zoneInputSchema = lookupInputSchema.omit({ sortOrder: true }).extend({
  fee: z.string().regex(/^\d{1,10}(\.\d{1,3})?$/).default('0'),
  estimatedTravelMinutes: z.number().int().min(0).max(600).default(0),
});

export const cartTypeInputSchema = z.object({
  code: z.string().trim().min(2).max(40).regex(/^[a-z0-9_-]+$/),
  nameAr: text(120).min(1),
  nameEn: text(120).min(1),
  descriptionAr: optText(2000),
  descriptionEn: optText(2000),
  defaultStaffCount: z.number().int().min(0).max(50).default(1),
  defaultServiceMinutes: z.number().int().min(15).max(24 * 60).default(120),
  setupMinutes: z.number().int().min(0).max(600).default(60),
  cleanupMinutes: z.number().int().min(0).max(600).default(60),
  setupRequirementsAr: optText(2000),
  setupRequirementsEn: optText(2000),
  isActive: z.boolean().default(true),
});
export const cartUnitInputSchema = z.object({
  assetCode: z.string().trim().min(2).max(40),
  cartTypeId: z.uuid(),
  serialNumber: optText(80),
  purchaseDate: z.iso.date().optional().nullable(),
  purchaseCost: z.string().regex(/^\d{1,11}(\.\d{1,3})?$/).optional().nullable(),
  condition: optText(200),
  currentLocation: optText(200),
  notes: optText(2000),
});
export const CART_UNIT_STATUSES = ['available', 'reserved', 'preparing', 'deployed', 'cleaning', 'under_maintenance', 'out_of_service', 'retired'] as const;
export const cartUnitStatusSchema = z.object({ to: z.enum(CART_UNIT_STATUSES), reason: text(500).min(3) });

const eventTimesSchema = z
  .object({
    eventDate: z.iso.date(),
    plannedServiceStartAt: z.iso.datetime({ offset: true }),
    plannedServiceEndAt: z.iso.datetime({ offset: true }),
    plannedSetupStartAt: z.iso.datetime({ offset: true }).optional().nullable(),
    plannedDepartureAt: z.iso.datetime({ offset: true }).optional().nullable(),
    plannedReturnAt: z.iso.datetime({ offset: true }).optional().nullable(),
  })
  .refine((e) => new Date(e.plannedServiceEndAt) > new Date(e.plannedServiceStartAt), { path: ['plannedServiceEndAt'], message: 'END_BEFORE_START' });

export const orderCartInputSchema = z.object({
  cartTypeId: z.uuid(),
  cartUnitId: z.uuid().optional().nullable(),
  serviceMinutes: z.number().int().min(15).max(24 * 60).optional(),
  extraHours: z.string().regex(/^\d{1,2}(\.\d{1,2})?$/).default('0'),
  staffCount: z.number().int().min(0).max(50).optional(),
  equipmentNotes: optText(2000),
  transportationNotes: optText(2000),
  notes: optText(2000),
});

export const orderDetailsSchema = z.object({
  eventTypeId: z.uuid().optional().nullable(),
  guestCount: z.number().int().positive().max(100000).optional().nullable(),
  adultsCount: z.number().int().min(0).max(100000).optional().nullable(),
  childrenCount: z.number().int().min(0).max(100000).optional().nullable(),
  city: optText(80),
  area: optText(80),
  address: optText(500),
  venueName: optText(160),
  venueContactName: optText(160),
  venueContactPhone: optPhone,
  specialInstructions: optText(4000),
  allergyNotes: optText(2000),
  transportationZoneId: z.uuid().optional().nullable(),
  supervisorUserId: z.uuid().optional().nullable(),
});

export const createOrderSchema = orderDetailsSchema.extend({
  customerId: z.uuid(),
  inquiryId: z.uuid().optional().nullable(),
  event: eventTimesSchema,
  carts: z.array(orderCartInputSchema).max(20).default([]),
});
export const updateOrderSchema = orderDetailsSchema.partial().extend({ rowVersion: z.number().int().positive() });
export const setOrderCartsSchema = z.object({ rowVersion: z.number().int().positive(), carts: z.array(orderCartInputSchema).max(20) });
export const rescheduleOrderSchema = z.object({ rowVersion: z.number().int().positive(), event: eventTimesSchema, reason: text(500).min(3) });
export const transitionOrderSchema = z.object({ to: z.enum(OPERATIONAL_STATUSES), reason: optText(500), notes: optText(2000) });
export const convertInquirySchema = orderDetailsSchema.extend({ event: eventTimesSchema, carts: z.array(orderCartInputSchema).max(20).default([]) });

export const manualReservationSchema = z
  .object({
    resourceType: z.enum(['cart_unit', 'vehicle', 'employee', 'equipment']),
    resourceId: z.uuid(),
    purpose: z.enum(['maintenance', 'cleaning', 'other']),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    notes: optText(1000),
  })
  .refine((r) => new Date(r.endsAt) > new Date(r.startsAt), { path: ['endsAt'], message: 'END_BEFORE_START' });

export const dateRangeSchema = z
  .object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) })
  .refine((r) => new Date(r.to) > new Date(r.from) && new Date(r.to).getTime() - new Date(r.from).getTime() <= 62 * 86_400_000, { message: 'RANGE_INVALID' });
