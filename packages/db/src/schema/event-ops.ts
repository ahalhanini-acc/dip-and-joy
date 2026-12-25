/**
 * DOMAIN E — Checklists (versioned templates copied into each order) and event material
 * issuance / return / reconciliation (Phase 5).
 */
import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgEnum, pgTable, text, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, deletedAt, pk, quantity, tstz, unitCost, updatedAt } from './_columns';
import { cartTypes, orders } from './booking';
import { products, units } from './catalog';
import { attachments, users } from './core';
import { inventoryBatches, stockMovements } from './inventory';

export const checklistStage = pgEnum('checklist_stage', [
  'preparation',
  'departure',
  'venue_setup',
  'service',
  'return',
  'cleaning',
  'equipment_inspection',
]);
export const checklistItemType = pgEnum('checklist_item_type', ['checkbox', 'quantity', 'text', 'photo', 'signature']);
export const checklistInstanceStatus = pgEnum('checklist_instance_status', ['open', 'completed', 'approved']);
export const foodSafetyStatus = pgEnum('food_safety_status', ['safe_reusable', 'quarantine', 'unsafe_waste']);
export const materialDocKind = pgEnum('material_issue_kind', ['planned', 'additional']);

export const checklistTemplates = pgTable(
  'checklist_templates',
  {
    id: pk(),
    code: text('code').notNull(),
    cartTypeId: uuid('cart_type_id').references(() => cartTypes.id),
    stage: checklistStage('stage').notNull(),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('checklist_templates_code_uq').on(t.code)],
);

export const checklistTemplateVersions = pgTable(
  'checklist_template_versions',
  {
    id: pk(),
    templateId: uuid('template_id')
      .notNull()
      .references(() => checklistTemplates.id),
    version: integer('version').notNull(),
    isActive: boolean('is_active').notNull().default(false),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('checklist_template_versions_uq').on(t.templateId, t.version),
    uniqueIndex('checklist_template_versions_one_active_uq').on(t.templateId).where(sql`${t.isActive}`),
  ],
);

export const checklistTemplateItems = pgTable(
  'checklist_template_items',
  {
    id: pk(),
    templateVersionId: uuid('template_version_id')
      .notNull()
      .references(() => checklistTemplateVersions.id),
    sortOrder: integer('sort_order').notNull().default(0),
    labelAr: text('label_ar').notNull(),
    labelEn: text('label_en').notNull(),
    itemType: checklistItemType('item_type').notNull().default('checkbox'),
    isMandatory: boolean('is_mandatory').notNull().default(true),
    requiresManagerApproval: boolean('requires_manager_approval').notNull().default(false),
  },
  (t) => [index('checklist_template_items_version_idx').on(t.templateVersionId)],
);

/** A copy of a template version attached to an order; items are snapshotted so template edits never change history. */
export const checklistInstances = pgTable(
  'checklist_instances',
  {
    id: pk(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    templateVersionId: uuid('template_version_id')
      .notNull()
      .references(() => checklistTemplateVersions.id),
    stage: checklistStage('stage').notNull(),
    status: checklistInstanceStatus('status').notNull().default('open'),
    completedAt: tstz('completed_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('checklist_instances_uq').on(t.orderId, t.templateVersionId), index('checklist_instances_order_idx').on(t.orderId, t.stage)],
);

export const checklistInstanceItems = pgTable(
  'checklist_instance_items',
  {
    id: pk(),
    instanceId: uuid('instance_id')
      .notNull()
      .references(() => checklistInstances.id),
    templateItemId: uuid('template_item_id'),
    sortOrder: integer('sort_order').notNull().default(0),
    labelAr: text('label_ar').notNull(),
    labelEn: text('label_en').notNull(),
    itemType: checklistItemType('item_type').notNull(),
    isMandatory: boolean('is_mandatory').notNull(),
    requiresManagerApproval: boolean('requires_manager_approval').notNull().default(false),
    value: jsonb('value'),
    attachmentId: uuid('attachment_id').references(() => attachments.id),
    completedBy: uuid('completed_by').references(() => users.id),
    completedAt: tstz('completed_at'),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: tstz('approved_at'),
  },
  (t) => [index('checklist_instance_items_instance_idx').on(t.instanceId)],
);

/**
 * One line per product (and batch) planned/issued for an event. Reconciliation must satisfy:
 * issued + additional_issued = returned_usable + consumed + wasted + damaged + missing  (+ quarantined)
 */
export const eventMaterialLines = pgTable(
  'event_material_lines',
  {
    id: pk(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    batchId: uuid('batch_id').references(() => inventoryBatches.id),
    unitId: uuid('unit_id')
      .notNull()
      .references(() => units.id),
    plannedQuantity: quantity('planned_quantity').notNull().default('0'),
    issuedQuantity: quantity('issued_quantity').notNull().default('0'),
    additionalIssuedQuantity: quantity('additional_issued_quantity').notNull().default('0'),
    returnedUsableQuantity: quantity('returned_usable_quantity').notNull().default('0'),
    quarantinedQuantity: quantity('quarantined_quantity').notNull().default('0'),
    consumedQuantity: quantity('consumed_quantity').notNull().default('0'),
    wastedQuantity: quantity('wasted_quantity').notNull().default('0'),
    damagedQuantity: quantity('damaged_quantity').notNull().default('0'),
    missingQuantity: quantity('missing_quantity').notNull().default('0'),
    unitCost: unitCost('unit_cost'),
    /** Explicit confirmation that nothing remains when returned_usable = 0. */
    nothingRemainingConfirmed: boolean('nothing_remaining_confirmed').notNull().default(false),
    reconciledAt: tstz('reconciled_at'),
    reconciledBy: uuid('reconciled_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('event_material_lines_uq').on(t.orderId, t.productId, t.batchId).nullsNotDistinct(),
    check(
      'event_material_lines_nonneg',
      sql`${t.plannedQuantity} >= 0 AND ${t.issuedQuantity} >= 0 AND ${t.additionalIssuedQuantity} >= 0 AND ${t.returnedUsableQuantity} >= 0 AND ${t.quarantinedQuantity} >= 0 AND ${t.consumedQuantity} >= 0 AND ${t.wastedQuantity} >= 0 AND ${t.damagedQuantity} >= 0 AND ${t.missingQuantity} >= 0`,
    ),
    check(
      'event_material_lines_balanced_when_reconciled',
      sql`${t.reconciledAt} IS NULL OR (${t.issuedQuantity} + ${t.additionalIssuedQuantity} = ${t.returnedUsableQuantity} + ${t.quarantinedQuantity} + ${t.consumedQuantity} + ${t.wastedQuantity} + ${t.damagedQuantity} + ${t.missingQuantity})`,
    ),
    check(
      'event_material_lines_nothing_remaining',
      sql`${t.reconciledAt} IS NULL OR ${t.returnedUsableQuantity} > 0 OR ${t.nothingRemainingConfirmed}`,
    ),
  ],
);

export const eventMaterialIssues = pgTable(
  'event_material_issues',
  {
    id: pk(),
    number: text('number').notNull(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    kind: materialDocKind('kind').notNull().default('planned'),
    responsibleUserId: uuid('responsible_user_id').references(() => users.id),
    idempotencyKey: text('idempotency_key').notNull(),
    postedBy: uuid('posted_by')
      .notNull()
      .references(() => users.id),
    postedAt: tstz('posted_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('event_material_issues_number_uq').on(t.number), uniqueIndex('event_material_issues_idem_uq').on(t.idempotencyKey)],
);

export const eventMaterialIssueLines = pgTable(
  'event_material_issue_lines',
  {
    id: pk(),
    issueId: uuid('issue_id')
      .notNull()
      .references(() => eventMaterialIssues.id),
    materialLineId: uuid('material_line_id')
      .notNull()
      .references(() => eventMaterialLines.id),
    batchId: uuid('batch_id').references(() => inventoryBatches.id),
    quantity: quantity('quantity').notNull(),
    unitCost: unitCost('unit_cost').notNull(),
    stockMovementId: uuid('stock_movement_id').references(() => stockMovements.id),
  },
  (t) => [index('event_material_issue_lines_issue_idx').on(t.issueId), check('event_material_issue_lines_qty_pos', sql`${t.quantity} > 0`)],
);

export const eventMaterialReturns = pgTable(
  'event_material_returns',
  {
    id: pk(),
    number: text('number').notNull(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    idempotencyKey: text('idempotency_key').notNull(),
    foodSafetyCheckedBy: uuid('food_safety_checked_by').references(() => users.id),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: tstz('approved_at'),
    postedBy: uuid('posted_by')
      .notNull()
      .references(() => users.id),
    postedAt: tstz('posted_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('event_material_returns_number_uq').on(t.number),
    uniqueIndex('event_material_returns_idem_uq').on(t.idempotencyKey),
  ],
);

export const eventMaterialReturnLines = pgTable(
  'event_material_return_lines',
  {
    id: pk(),
    returnId: uuid('return_id')
      .notNull()
      .references(() => eventMaterialReturns.id),
    materialLineId: uuid('material_line_id')
      .notNull()
      .references(() => eventMaterialLines.id),
    batchId: uuid('batch_id').references(() => inventoryBatches.id),
    returnedUsableQuantity: quantity('returned_usable_quantity').notNull().default('0'),
    quarantinedQuantity: quantity('quarantined_quantity').notNull().default('0'),
    consumedQuantity: quantity('consumed_quantity').notNull().default('0'),
    wastedQuantity: quantity('wasted_quantity').notNull().default('0'),
    damagedQuantity: quantity('damaged_quantity').notNull().default('0'),
    missingQuantity: quantity('missing_quantity').notNull().default('0'),
    foodSafetyStatus: foodSafetyStatus('food_safety_status'),
    notes: text('notes'),
  },
  (t) => [
    /** One return line per material line: prevents duplicate returns. */
    uniqueIndex('event_material_return_lines_material_uq').on(t.materialLineId),
    check(
      'event_material_return_lines_nonneg',
      sql`${t.returnedUsableQuantity} >= 0 AND ${t.quarantinedQuantity} >= 0 AND ${t.consumedQuantity} >= 0 AND ${t.wastedQuantity} >= 0 AND ${t.damagedQuantity} >= 0 AND ${t.missingQuantity} >= 0`,
    ),
    check(
      'event_material_return_lines_safe_return',
      sql`${t.returnedUsableQuantity} = 0 OR ${t.foodSafetyStatus} = 'safe_reusable'`,
    ),
  ],
);

/**
 * Supplies calculation rules (daily operations): "<quantity> <unit> of <item> for every <per_guests> guests, plus
 * <extra_percent>% margin, at least <min_quantity>". cart_type_id NULL = applies to every event. Soft-deleted only.
 * The per-event list is computed from the order's guest count (packages/shared computeSupplies) and can be copied
 * into the event's preparation checklist.
 */
export const supplyRules = pgTable(
  'supply_rules',
  {
    id: pk(),
    cartTypeId: uuid('cart_type_id').references(() => cartTypes.id),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en').notNull(),
    unitAr: text('unit_ar').notNull(),
    unitEn: text('unit_en').notNull(),
    quantity: quantity('quantity').notNull(),
    perGuests: integer('per_guests').notNull().default(1),
    extraPercent: integer('extra_percent').notNull().default(0),
    minQuantity: quantity('min_quantity').notNull().default('0'),
    sortOrder: integer('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [
    index('supply_rules_cart_type_idx').on(t.cartTypeId),
    check('supply_rules_quantity_pos', sql`${t.quantity} > 0 AND ${t.minQuantity} >= 0`),
    check('supply_rules_per_guests_pos', sql`${t.perGuests} > 0`),
    check('supply_rules_extra_range', sql`${t.extraPercent} BETWEEN 0 AND 100`),
  ],
);
