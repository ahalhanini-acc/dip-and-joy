/**
 * DOMAIN B — CRM, cart management, orders/events and resource reservations (Phase 2 modules).
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, deletedAt, money, pk, tstz, updatedAt } from './_columns';
import { users } from './core';

export const customerType = pgEnum('customer_type', ['individual', 'company']);
export const contactSource = pgEnum('contact_source', ['instagram', 'whatsapp', 'phone_call', 'website', 'referral', 'other']);
export const inquiryKind = pgEnum('inquiry_kind', ['inquiry', 'booking_request']);
export const inquiryStatus = pgEnum('inquiry_status', [
  'new',
  'contacted',
  'follow_up_required',
  'interested',
  'converted',
  'lost',
  'cancelled',
]);
export const communicationChannel = pgEnum('communication_channel', [
  'phone',
  'whatsapp',
  'instagram',
  'email',
  'in_person',
  'website',
  'other',
]);
export const communicationDirection = pgEnum('communication_direction', ['inbound', 'outbound', 'internal_note']);
export const cartUnitStatus = pgEnum('cart_unit_status', [
  'available',
  'reserved',
  'preparing',
  'deployed',
  'cleaning',
  'under_maintenance',
  'out_of_service',
  'retired',
]);
export const orderOperationalStatus = pgEnum('order_operational_status', [
  'new_request',
  'draft',
  'quotation_prepared',
  'awaiting_customer_approval',
  'confirmed',
  'scheduled',
  'preparing',
  'ready_for_departure',
  'departed',
  'at_venue',
  'in_service',
  'service_completed',
  'returning',
  'returned',
  'under_reconciliation',
  'awaiting_manager_approval',
  'operationally_closed',
  'cancelled',
]);
export const orderFinancialStatus = pgEnum('order_financial_status', [
  'not_invoiced',
  'deposit_received',
  'unpaid',
  'partially_paid',
  'fully_paid',
  'overdue',
  'refunded',
  'written_off',
]);
export const statusKind = pgEnum('order_status_kind', ['operational', 'financial']);
export const resourceType = pgEnum('resource_type', ['cart_unit', 'vehicle', 'employee', 'equipment']);
export const reservationStatus = pgEnum('reservation_status', ['hold', 'confirmed', 'released', 'expired', 'cancelled']);
export const reservationPurpose = pgEnum('reservation_purpose', ['event', 'maintenance', 'cleaning', 'other']);

export const eventTypes = pgTable(
  'event_types',
  {
    id: pk(),
    code: text('code').notNull(),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(100),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [uniqueIndex('event_types_code_uq').on(t.code)],
);

export const transportationZones = pgTable(
  'transportation_zones',
  {
    id: pk(),
    code: text('code').notNull(),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en').notNull(),
    fee: money('fee').notNull().default('0'),
    estimatedTravelMinutes: integer('estimated_travel_minutes').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [uniqueIndex('transportation_zones_code_uq').on(t.code), check('transportation_zones_fee_nonneg', sql`${t.fee} >= 0`)],
);

export const customers = pgTable(
  'customers',
  {
    id: pk(),
    code: text('code').notNull(),
    customerType: customerType('customer_type').notNull().default('individual'),
    fullName: text('full_name').notNull(),
    companyName: text('company_name'),
    phonePrimary: text('phone_primary').notNull(),
    /** E.164 normalized (e.g. +9627XXXXXXXX), used for duplicate detection. */
    phonePrimaryNormalized: text('phone_primary_normalized').notNull(),
    phoneSecondary: text('phone_secondary'),
    phoneSecondaryNormalized: text('phone_secondary_normalized'),
    whatsapp: text('whatsapp'),
    whatsappNormalized: text('whatsapp_normalized'),
    whatsappConsent: boolean('whatsapp_consent').notNull().default(false),
    whatsappConsentAt: tstz('whatsapp_consent_at'),
    email: text('email'),
    city: text('city'),
    area: text('area'),
    address: text('address'),
    contactSource: contactSource('contact_source').notNull().default('other'),
    assignedUserId: uuid('assigned_user_id').references(() => users.id),
    notes: text('notes'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [
    uniqueIndex('customers_code_uq').on(t.code),
    index('customers_phone_primary_norm_idx').on(t.phonePrimaryNormalized),
    index('customers_phone_secondary_norm_idx').on(t.phoneSecondaryNormalized),
    index('customers_whatsapp_norm_idx').on(t.whatsappNormalized),
    index('customers_assigned_idx').on(t.assignedUserId),
  ],
);

export const customerContacts = pgTable(
  'customer_contacts',
  {
    id: pk(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    name: text('name').notNull(),
    position: text('position'),
    phone: text('phone'),
    phoneNormalized: text('phone_normalized'),
    email: text('email'),
    isPrimary: boolean('is_primary').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [index('customer_contacts_customer_idx').on(t.customerId), index('customer_contacts_phone_idx').on(t.phoneNormalized)],
);

export const inquiries = pgTable(
  'inquiries',
  {
    id: pk(),
    reference: text('reference').notNull(),
    customerId: uuid('customer_id').references(() => customers.id),
    kind: inquiryKind('kind').notNull().default('inquiry'),
    status: inquiryStatus('status').notNull().default('new'),
    source: contactSource('source').notNull().default('other'),
    /** Raw contact data as submitted (before matching/creating a customer). */
    contactName: text('contact_name'),
    contactPhone: text('contact_phone'),
    contactPhoneNormalized: text('contact_phone_normalized'),
    eventTypeId: uuid('event_type_id').references(() => eventTypes.id),
    eventDate: date('event_date'),
    preferredTime: text('preferred_time'),
    guestCount: integer('guest_count'),
    city: text('city'),
    address: text('address'),
    details: text('details'),
    assignedUserId: uuid('assigned_user_id').references(() => users.id),
    nextFollowUpAt: tstz('next_follow_up_at'),
    lostReason: text('lost_reason'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [
    uniqueIndex('inquiries_reference_uq').on(t.reference),
    index('inquiries_status_idx').on(t.status),
    index('inquiries_customer_idx').on(t.customerId),
    index('inquiries_follow_up_idx').on(t.nextFollowUpAt),
    check('inquiries_guest_count_pos', sql`${t.guestCount} IS NULL OR ${t.guestCount} > 0`),
  ],
);

export const cartTypes = pgTable(
  'cart_types',
  {
    id: pk(),
    code: text('code').notNull(),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en').notNull(),
    descriptionAr: text('description_ar'),
    descriptionEn: text('description_en'),
    defaultStaffCount: integer('default_staff_count').notNull().default(1),
    defaultServiceMinutes: integer('default_service_minutes').notNull().default(120),
    setupMinutes: integer('setup_minutes').notNull().default(60),
    cleanupMinutes: integer('cleanup_minutes').notNull().default(60),
    setupRequirementsAr: text('setup_requirements_ar'),
    setupRequirementsEn: text('setup_requirements_en'),
    basePrice: money('base_price'),
    extraHourPrice: money('extra_hour_price'),
    isActive: boolean('is_active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(100),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [uniqueIndex('cart_types_code_uq').on(t.code)],
);

export const cartUnits = pgTable(
  'cart_units',
  {
    id: pk(),
    assetCode: text('asset_code').notNull(),
    cartTypeId: uuid('cart_type_id')
      .notNull()
      .references(() => cartTypes.id),
    serialNumber: text('serial_number'),
    purchaseDate: date('purchase_date'),
    purchaseCost: money('purchase_cost'),
    condition: text('condition'),
    currentLocation: text('current_location'),
    status: cartUnitStatus('status').notNull().default('available'),
    notes: text('notes'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [uniqueIndex('cart_units_asset_code_uq').on(t.assetCode), index('cart_units_type_idx').on(t.cartTypeId)],
);

export const cartUnitStatusHistory = pgTable(
  'cart_unit_status_history',
  {
    id: pk(),
    cartUnitId: uuid('cart_unit_id')
      .notNull()
      .references(() => cartUnits.id),
    fromStatus: cartUnitStatus('from_status'),
    toStatus: cartUnitStatus('to_status').notNull(),
    reason: text('reason'),
    changedBy: uuid('changed_by').references(() => users.id),
    changedAt: tstz('changed_at').notNull().defaultNow(),
  },
  (t) => [index('cart_unit_status_history_unit_idx').on(t.cartUnitId, t.changedAt)],
);

export const orders = pgTable(
  'orders',
  {
    id: pk(),
    /** e.g. DJ-2026-000001 */
    reference: text('reference').notNull(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    inquiryId: uuid('inquiry_id').references(() => inquiries.id),
    eventTypeId: uuid('event_type_id').references(() => eventTypes.id),
    operationalStatus: orderOperationalStatus('operational_status').notNull().default('draft'),
    financialStatus: orderFinancialStatus('financial_status').notNull().default('not_invoiced'),
    guestCount: integer('guest_count'),
    adultsCount: integer('adults_count'),
    childrenCount: integer('children_count'),
    city: text('city'),
    area: text('area'),
    address: text('address'),
    venueName: text('venue_name'),
    venueContactName: text('venue_contact_name'),
    venueContactPhone: text('venue_contact_phone'),
    specialInstructions: text('special_instructions'),
    /** Voluntarily provided allergy information. */
    allergyNotes: text('allergy_notes'),
    transportationZoneId: uuid('transportation_zone_id').references(() => transportationZones.id),
    salesOwnerId: uuid('sales_owner_id').references(() => users.id),
    supervisorUserId: uuid('supervisor_user_id').references(() => users.id),
    currency: text('currency').notNull().default('JOD'),
    cancelledAt: tstz('cancelled_at'),
    cancelReason: text('cancel_reason'),
    managerApprovedBy: uuid('manager_approved_by').references(() => users.id),
    managerApprovedAt: tstz('manager_approved_at'),
    operationallyClosedAt: tstz('operationally_closed_at'),
    /** Optimistic concurrency token; incremented on every update. */
    rowVersion: integer('row_version').notNull().default(1),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('orders_reference_uq').on(t.reference),
    index('orders_customer_idx').on(t.customerId),
    index('orders_op_status_idx').on(t.operationalStatus),
    index('orders_fin_status_idx').on(t.financialStatus),
    check('orders_guest_count_pos', sql`${t.guestCount} IS NULL OR ${t.guestCount} > 0`),
    check('orders_currency_jod', sql`${t.currency} = 'JOD'`),
  ],
);

/** Event schedule (planned) and execution (actual) timeline — 1:1 with an order. */
export const events = pgTable(
  'events',
  {
    id: pk(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    eventDate: date('event_date').notNull(),
    plannedSetupStartAt: tstz('planned_setup_start_at'),
    plannedDepartureAt: tstz('planned_departure_at'),
    plannedServiceStartAt: tstz('planned_service_start_at').notNull(),
    plannedServiceEndAt: tstz('planned_service_end_at').notNull(),
    plannedReturnAt: tstz('planned_return_at'),
    actualDepartureAt: tstz('actual_departure_at'),
    actualArrivalAt: tstz('actual_arrival_at'),
    setupCompletedAt: tstz('setup_completed_at'),
    actualServiceStartAt: tstz('actual_service_start_at'),
    actualServiceEndAt: tstz('actual_service_end_at'),
    actualReturnAt: tstz('actual_return_at'),
    additionalHours: numeric('additional_hours', { precision: 6, scale: 2 }).notNull().default('0'),
    incidentNotes: text('incident_notes'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('events_order_uq').on(t.orderId),
    index('events_date_idx').on(t.eventDate),
    check('events_service_window', sql`${t.plannedServiceEndAt} > ${t.plannedServiceStartAt}`),
  ],
);

export const orderCarts = pgTable(
  'order_carts',
  {
    id: pk(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    cartTypeId: uuid('cart_type_id')
      .notNull()
      .references(() => cartTypes.id),
    cartUnitId: uuid('cart_unit_id').references(() => cartUnits.id),
    serviceMinutes: integer('service_minutes').notNull(),
    extraHours: numeric('extra_hours', { precision: 6, scale: 2 }).notNull().default('0'),
    staffCount: integer('staff_count').notNull().default(1),
    equipmentNotes: text('equipment_notes'),
    transportationNotes: text('transportation_notes'),
    notes: text('notes'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('order_carts_order_idx').on(t.orderId), check('order_carts_service_pos', sql`${t.serviceMinutes} > 0`)],
);

/** Immutable record of every status transition (UPDATE/DELETE blocked by trigger). */
export const orderStatusHistory = pgTable(
  'order_status_history',
  {
    id: pk(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    kind: statusKind('kind').notNull(),
    fromStatus: text('from_status'),
    toStatus: text('to_status').notNull(),
    changedBy: uuid('changed_by').references(() => users.id),
    changedAt: tstz('changed_at').notNull().defaultNow(),
    notes: text('notes'),
    reason: text('reason'),
  },
  (t) => [index('order_status_history_order_idx').on(t.orderId, t.changedAt)],
);

/**
 * Time-window reservations of physical resources (carts, vehicles, employees, equipment).
 * Overlap prevention is enforced IN THE DATABASE by an exclusion constraint (see integrity migration):
 * no two active (hold/confirmed) reservations of the same resource may overlap [starts_at, ends_at).
 * starts_at/ends_at include setup, travel, cleaning and return buffers.
 */
export const resourceReservations = pgTable(
  'resource_reservations',
  {
    id: pk(),
    resourceType: resourceType('resource_type').notNull(),
    resourceId: uuid('resource_id').notNull(),
    orderId: uuid('order_id').references(() => orders.id),
    orderCartId: uuid('order_cart_id').references(() => orderCarts.id),
    purpose: reservationPurpose('purpose').notNull().default('event'),
    status: reservationStatus('status').notNull().default('hold'),
    startsAt: tstz('starts_at').notNull(),
    endsAt: tstz('ends_at').notNull(),
    holdExpiresAt: tstz('hold_expires_at'),
    notes: text('notes'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    releasedAt: tstz('released_at'),
    releasedBy: uuid('released_by').references(() => users.id),
    releaseReason: text('release_reason'),
  },
  (t) => [
    index('resource_reservations_resource_idx').on(t.resourceType, t.resourceId, t.startsAt),
    index('resource_reservations_order_idx').on(t.orderId),
    check('resource_reservations_window', sql`${t.endsAt} > ${t.startsAt}`),
    check('resource_reservations_hold_expiry', sql`${t.status} <> 'hold' OR ${t.holdExpiresAt} IS NOT NULL`),
  ],
);

export const communicationLogs = pgTable(
  'communication_logs',
  {
    id: pk(),
    customerId: uuid('customer_id').references(() => customers.id),
    inquiryId: uuid('inquiry_id').references(() => inquiries.id),
    orderId: uuid('order_id').references(() => orders.id),
    channel: communicationChannel('channel').notNull(),
    direction: communicationDirection('direction').notNull(),
    summary: text('summary').notNull(),
    occurredAt: tstz('occurred_at').notNull().defaultNow(),
    userId: uuid('user_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('communication_logs_customer_idx').on(t.customerId, t.occurredAt),
    index('communication_logs_inquiry_idx').on(t.inquiryId),
    index('communication_logs_order_idx').on(t.orderId),
  ],
);
