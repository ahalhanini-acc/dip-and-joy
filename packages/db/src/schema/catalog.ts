/**
 * DOMAIN C — Products, units, recipes & packages (versioned), order lines, pricing and quotations (Phase 3).
 */
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, deletedAt, factor, money, percent, pk, quantity, tstz, unitCost, updatedAt } from './_columns';
import { cartTypes, orderCarts, orders } from './booking';
import { users } from './core';

export const unitDimension = pgEnum('unit_dimension', ['mass', 'volume', 'count', 'length', 'time']);
export const versionStatus = pgEnum('version_status', ['draft', 'active', 'retired']);
export const pricingMethod = pgEnum('pricing_method', [
  'manual_fixed',
  'per_guest',
  'package',
  'cost_plus_markup',
  'target_margin',
  'combined',
]);
export const quantityBasis = pgEnum('quantity_basis', ['per_guest', 'fixed', 'per_hour']);
export const quotationStatus = pgEnum('quotation_status', [
  'draft',
  'sent',
  'accepted',
  'rejected',
  'expired',
  'superseded',
  'cancelled',
]);
export const quotationLineType = pgEnum('quotation_line_type', [
  'cart',
  'package',
  'product',
  'service',
  'transportation',
  'staff',
  'extra_hours',
  'other',
]);

export const units = pgTable(
  'units',
  {
    id: pk(),
    code: text('code').notNull(),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en').notNull(),
    dimension: unitDimension('dimension').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('units_code_uq').on(t.code)],
);

export const productCategories = pgTable(
  'product_categories',
  {
    id: pk(),
    parentId: uuid('parent_id').references((): AnyPgColumn => productCategories.id),
    code: text('code').notNull(),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en').notNull(),
    sortOrder: integer('sort_order').notNull().default(100),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [uniqueIndex('product_categories_code_uq').on(t.code)],
);

export const taxRates = pgTable(
  'tax_rates',
  {
    id: pk(),
    code: text('code').notNull(),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en').notNull(),
    ratePercent: percent('rate_percent').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    effectiveFrom: date('effective_from').notNull(),
    effectiveTo: date('effective_to'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('tax_rates_code_uq').on(t.code),
    check('tax_rates_range', sql`${t.ratePercent} >= 0 AND ${t.ratePercent} < 100`),
  ],
);

export const products = pgTable(
  'products',
  {
    id: pk(),
    sku: text('sku').notNull(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => productCategories.id),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en').notNull(),
    descriptionAr: text('description_ar'),
    descriptionEn: text('description_en'),
    purchaseUnitId: uuid('purchase_unit_id')
      .notNull()
      .references(() => units.id),
    inventoryUnitId: uuid('inventory_unit_id')
      .notNull()
      .references(() => units.id),
    recipeUnitId: uuid('recipe_unit_id')
      .notNull()
      .references(() => units.id),
    /** Standard / last cost per inventory unit (reference only; valuation uses weighted average). */
    standardCost: unitCost('standard_cost'),
    sellingPrice: money('selling_price'),
    minStock: quantity('min_stock').notNull().default('0'),
    shelfLifeDays: integer('shelf_life_days'),
    allergens: jsonb('allergens').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    isStockTracked: boolean('is_stock_tracked').notNull().default(true),
    isService: boolean('is_service').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [uniqueIndex('products_sku_uq').on(t.sku), index('products_category_idx').on(t.categoryId)],
);

/** Conversions: 1 from_unit = factor × to_unit. product_id NULL = global conversion (e.g. kg → g). */
export const unitConversions = pgTable(
  'unit_conversions',
  {
    id: pk(),
    productId: uuid('product_id').references(() => products.id),
    fromUnitId: uuid('from_unit_id')
      .notNull()
      .references(() => units.id),
    toUnitId: uuid('to_unit_id')
      .notNull()
      .references(() => units.id),
    factor: factor('factor').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('unit_conversions_uq').on(t.productId, t.fromUnitId, t.toUnitId).nullsNotDistinct(),
    check('unit_conversions_factor_pos', sql`${t.factor} > 0`),
    check('unit_conversions_distinct', sql`${t.fromUnitId} <> ${t.toUnitId}`),
  ],
);

export const cartTypeProducts = pgTable(
  'cart_type_products',
  {
    cartTypeId: uuid('cart_type_id')
      .notNull()
      .references(() => cartTypes.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.cartTypeId, t.productId] })],
);

export const recipes = pgTable(
  'recipes',
  {
    id: pk(),
    code: text('code').notNull(),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en').notNull(),
    cartTypeId: uuid('cart_type_id').references(() => cartTypes.id),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [uniqueIndex('recipes_code_uq').on(t.code)],
);

/** Recipe versions are immutable once active; confirmed orders reference the version they used. */
export const recipeVersions = pgTable(
  'recipe_versions',
  {
    id: pk(),
    recipeId: uuid('recipe_id')
      .notNull()
      .references(() => recipes.id),
    version: integer('version').notNull(),
    status: versionStatus('status').notNull().default('draft'),
    yieldBasis: quantityBasis('yield_basis').notNull().default('per_guest'),
    /** Guests (or batches) the item quantities below serve. */
    yieldQuantity: quantity('yield_quantity').notNull().default('1'),
    prepAllowancePercent: percent('prep_allowance_percent').notNull().default('0'),
    notes: text('notes'),
    effectiveFrom: tstz('effective_from'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('recipe_versions_uq').on(t.recipeId, t.version),
    uniqueIndex('recipe_versions_one_active_uq').on(t.recipeId).where(sql`${t.status} = 'active'`),
    check('recipe_versions_yield_pos', sql`${t.yieldQuantity} > 0`),
  ],
);

export const recipeVersionItems = pgTable(
  'recipe_version_items',
  {
    id: pk(),
    recipeVersionId: uuid('recipe_version_id')
      .notNull()
      .references(() => recipeVersions.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    quantity: quantity('quantity').notNull(),
    unitId: uuid('unit_id')
      .notNull()
      .references(() => units.id),
    notes: text('notes'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [index('recipe_version_items_version_idx').on(t.recipeVersionId), check('recipe_version_items_qty_pos', sql`${t.quantity} > 0`)],
);

export const packages = pgTable(
  'packages',
  {
    id: pk(),
    code: text('code').notNull(),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en').notNull(),
    descriptionAr: text('description_ar'),
    descriptionEn: text('description_en'),
    cartTypeId: uuid('cart_type_id').references(() => cartTypes.id),
    isActive: boolean('is_active').notNull().default(true),
    isPublic: boolean('is_public').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(100),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [uniqueIndex('packages_code_uq').on(t.code)],
);

export const packageVersions = pgTable(
  'package_versions',
  {
    id: pk(),
    packageId: uuid('package_id')
      .notNull()
      .references(() => packages.id),
    version: integer('version').notNull(),
    status: versionStatus('status').notNull().default('draft'),
    pricingMethod: pricingMethod('pricing_method').notNull().default('package'),
    minGuests: integer('min_guests'),
    maxGuests: integer('max_guests'),
    durationMinutes: integer('duration_minutes').notNull(),
    staffCount: integer('staff_count').notNull().default(1),
    price: money('price'),
    pricePerGuest: money('price_per_guest'),
    pricesIncludeTax: boolean('prices_include_tax').notNull().default(false),
    effectiveFrom: tstz('effective_from'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('package_versions_uq').on(t.packageId, t.version),
    uniqueIndex('package_versions_one_active_uq').on(t.packageId).where(sql`${t.status} = 'active'`),
    check('package_versions_guest_range', sql`${t.minGuests} IS NULL OR ${t.maxGuests} IS NULL OR ${t.maxGuests} >= ${t.minGuests}`),
  ],
);

export const packageVersionItems = pgTable(
  'package_version_items',
  {
    id: pk(),
    packageVersionId: uuid('package_version_id')
      .notNull()
      .references(() => packageVersions.id),
    productId: uuid('product_id').references(() => products.id),
    recipeVersionId: uuid('recipe_version_id').references(() => recipeVersions.id),
    quantity: quantity('quantity').notNull(),
    unitId: uuid('unit_id').references(() => units.id),
    quantityBasis: quantityBasis('quantity_basis').notNull().default('fixed'),
    isOptional: boolean('is_optional').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [
    index('package_version_items_version_idx').on(t.packageVersionId),
    check('package_version_items_target', sql`num_nonnulls(${t.productId}, ${t.recipeVersionId}) = 1`),
    check('package_version_items_qty_pos', sql`${t.quantity} > 0`),
  ],
);

export const orderCartPackages = pgTable(
  'order_cart_packages',
  {
    id: pk(),
    orderCartId: uuid('order_cart_id')
      .notNull()
      .references(() => orderCarts.id),
    packageVersionId: uuid('package_version_id')
      .notNull()
      .references(() => packageVersions.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('order_cart_packages_uq').on(t.orderCartId, t.packageVersionId)],
);

/** Products / services on an order with a manual-adjustment audit field. */
export const orderItems = pgTable(
  'order_items',
  {
    id: pk(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    orderCartId: uuid('order_cart_id').references(() => orderCarts.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    recipeVersionId: uuid('recipe_version_id').references(() => recipeVersions.id),
    calculatedQuantity: quantity('calculated_quantity'),
    quantity: quantity('quantity').notNull(),
    unitId: uuid('unit_id')
      .notNull()
      .references(() => units.id),
    adjustmentReason: text('adjustment_reason'),
    unitPrice: money('unit_price'),
    isAdditional: boolean('is_additional').notNull().default(false),
    notes: text('notes'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('order_items_order_idx').on(t.orderId),
    check('order_items_qty_nonneg', sql`${t.quantity} >= 0`),
    check(
      'order_items_adjustment_reason',
      sql`${t.calculatedQuantity} IS NULL OR ${t.quantity} = ${t.calculatedQuantity} OR ${t.adjustmentReason} IS NOT NULL`,
    ),
  ],
);

export const quotations = pgTable(
  'quotations',
  {
    id: pk(),
    number: text('number').notNull(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('quotations_number_uq').on(t.number), index('quotations_order_idx').on(t.orderId)],
);

/**
 * Each version is a frozen snapshot of cost & price. A material change after acceptance creates a NEW version.
 * cost_snapshot is INTERNAL ONLY and must never be exposed via the public quotation link.
 */
export const quotationVersions = pgTable(
  'quotation_versions',
  {
    id: pk(),
    quotationId: uuid('quotation_id')
      .notNull()
      .references(() => quotations.id),
    version: integer('version').notNull(),
    status: quotationStatus('status').notNull().default('draft'),
    pricingMethod: pricingMethod('pricing_method').notNull(),
    costSnapshot: jsonb('cost_snapshot').notNull(),
    pricingSnapshot: jsonb('pricing_snapshot').notNull(),
    contentSnapshot: jsonb('content_snapshot').notNull(),
    estimatedCost: money('estimated_cost').notNull(),
    subtotal: money('subtotal').notNull(),
    discountAmount: money('discount_amount').notNull().default('0'),
    taxAmount: money('tax_amount').notNull().default('0'),
    total: money('total').notNull(),
    pricesIncludeTax: boolean('prices_include_tax').notNull().default(false),
    depositRequired: money('deposit_required').notNull().default('0'),
    termsAr: text('terms_ar'),
    termsEn: text('terms_en'),
    validUntil: tstz('valid_until').notNull(),
    /** SHA-256 of the public link token (the raw token is only in the link). */
    publicTokenHash: text('public_token_hash'),
    sentAt: tstz('sent_at'),
    firstViewedAt: tstz('first_viewed_at'),
    acceptedAt: tstz('accepted_at'),
    rejectedAt: tstz('rejected_at'),
    rejectionReason: text('rejection_reason'),
    decisionName: text('decision_name'),
    decisionIp: text('decision_ip'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('quotation_versions_uq').on(t.quotationId, t.version),
    uniqueIndex('quotation_versions_token_uq').on(t.publicTokenHash),
    uniqueIndex('quotation_versions_one_accepted_uq').on(t.quotationId).where(sql`${t.status} = 'accepted'`),
    check('quotation_versions_amounts_nonneg', sql`${t.subtotal} >= 0 AND ${t.discountAmount} >= 0 AND ${t.taxAmount} >= 0 AND ${t.total} >= 0 AND ${t.depositRequired} >= 0`),
  ],
);

export const quotationLines = pgTable(
  'quotation_lines',
  {
    id: pk(),
    quotationVersionId: uuid('quotation_version_id')
      .notNull()
      .references(() => quotationVersions.id),
    lineType: quotationLineType('line_type').notNull(),
    descriptionAr: text('description_ar').notNull(),
    descriptionEn: text('description_en').notNull(),
    quantity: quantity('quantity').notNull(),
    unitPrice: money('unit_price').notNull(),
    lineTotal: money('line_total').notNull(),
    taxRateId: uuid('tax_rate_id').references(() => taxRates.id),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [index('quotation_lines_version_idx').on(t.quotationVersionId)],
);
