/**
 * DOMAIN D — Suppliers, purchasing documents, warehouse & inventory ledger (Phase 4).
 * stock_movements is the immutable ledger; balances/valuations are projections updated in the same transaction.
 */
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, deletedAt, money, pk, quantity, tstz, unitCost, updatedAt } from './_columns';
import { orders } from './booking';
import { products, taxRates, units } from './catalog';
import { users } from './core';

export const locationType = pgEnum('inventory_location_type', ['warehouse', 'event_custody', 'quarantine']);
export const batchStatus = pgEnum('inventory_batch_status', ['available', 'quarantined', 'expired', 'depleted']);
export const purchaseRequestStatus = pgEnum('purchase_request_status', ['draft', 'submitted', 'approved', 'rejected', 'converted', 'cancelled']);
export const purchaseOrderStatus = pgEnum('purchase_order_status', [
  'draft',
  'approved',
  'sent',
  'partially_received',
  'received',
  'closed',
  'cancelled',
]);
export const postingStatus = pgEnum('document_posting_status', ['draft', 'posted', 'cancelled']);
export const supplierInvoiceStatus = pgEnum('supplier_invoice_status', ['draft', 'posted', 'partially_paid', 'paid', 'cancelled']);
export const stockMovementType = pgEnum('stock_movement_type', [
  'purchase_receipt',
  'opening_balance',
  'event_issuance',
  'event_return',
  'consumption',
  'waste',
  'damage',
  'supplier_return',
  'stock_adjustment',
  'stock_count_correction',
  'quarantine_transfer',
]);
export const stockReservationStatus = pgEnum('stock_reservation_status', ['active', 'fulfilled', 'released', 'expired']);
export const stockCountStatus = pgEnum('stock_count_status', ['draft', 'counting', 'submitted', 'approved', 'posted', 'cancelled']);

export const suppliers = pgTable(
  'suppliers',
  {
    id: pk(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    contactPerson: text('contact_person'),
    phone: text('phone'),
    phoneNormalized: text('phone_normalized'),
    email: text('email'),
    address: text('address'),
    taxNumber: text('tax_number'),
    paymentTermsDays: integer('payment_terms_days').notNull().default(0),
    notes: text('notes'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [uniqueIndex('suppliers_code_uq').on(t.code), index('suppliers_phone_idx').on(t.phoneNormalized)],
);

export const supplierProducts = pgTable(
  'supplier_products',
  {
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    supplierSku: text('supplier_sku'),
    lastPrice: money('last_price'),
    isPreferred: boolean('is_preferred').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.supplierId, t.productId] })],
);

export const inventoryLocations = pgTable(
  'inventory_locations',
  {
    id: pk(),
    code: text('code').notNull(),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en').notNull(),
    locationType: locationType('location_type').notNull(),
    /** Set for virtual event-custody locations. */
    orderId: uuid('order_id').references(() => orders.id),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('inventory_locations_code_uq').on(t.code),
    uniqueIndex('inventory_locations_order_uq').on(t.orderId).where(sql`${t.orderId} IS NOT NULL`),
    check('inventory_locations_custody_order', sql`(${t.locationType} = 'event_custody') = (${t.orderId} IS NOT NULL)`),
  ],
);

export const inventoryBatches = pgTable(
  'inventory_batches',
  {
    id: pk(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    batchNumber: text('batch_number').notNull(),
    lotNumber: text('lot_number'),
    expiryDate: date('expiry_date'),
    receivedAt: tstz('received_at').notNull(),
    unitCost: unitCost('unit_cost').notNull(),
    supplierId: uuid('supplier_id').references(() => suppliers.id),
    status: batchStatus('status').notNull().default('available'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('inventory_batches_uq').on(t.productId, t.batchNumber),
    index('inventory_batches_expiry_idx').on(t.productId, t.expiryDate),
  ],
);

export const purchaseRequests = pgTable(
  'purchase_requests',
  {
    id: pk(),
    number: text('number').notNull(),
    status: purchaseRequestStatus('status').notNull().default('draft'),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => users.id),
    neededBy: date('needed_by'),
    notes: text('notes'),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: tstz('approved_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('purchase_requests_number_uq').on(t.number)],
);

export const purchaseRequestLines = pgTable(
  'purchase_request_lines',
  {
    id: pk(),
    purchaseRequestId: uuid('purchase_request_id')
      .notNull()
      .references(() => purchaseRequests.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    quantity: quantity('quantity').notNull(),
    unitId: uuid('unit_id')
      .notNull()
      .references(() => units.id),
    notes: text('notes'),
  },
  (t) => [index('purchase_request_lines_pr_idx').on(t.purchaseRequestId), check('purchase_request_lines_qty_pos', sql`${t.quantity} > 0`)],
);

export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: pk(),
    number: text('number').notNull(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    purchaseRequestId: uuid('purchase_request_id').references(() => purchaseRequests.id),
    status: purchaseOrderStatus('status').notNull().default('draft'),
    orderDate: date('order_date').notNull(),
    expectedDate: date('expected_date'),
    subtotal: money('subtotal').notNull().default('0'),
    discountAmount: money('discount_amount').notNull().default('0'),
    taxAmount: money('tax_amount').notNull().default('0'),
    total: money('total').notNull().default('0'),
    notes: text('notes'),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: tstz('approved_at'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('purchase_orders_number_uq').on(t.number), index('purchase_orders_supplier_idx').on(t.supplierId)],
);

export const purchaseOrderLines = pgTable(
  'purchase_order_lines',
  {
    id: pk(),
    purchaseOrderId: uuid('purchase_order_id')
      .notNull()
      .references(() => purchaseOrders.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    quantity: quantity('quantity').notNull(),
    unitId: uuid('unit_id')
      .notNull()
      .references(() => units.id),
    unitPrice: money('unit_price').notNull(),
    discountAmount: money('discount_amount').notNull().default('0'),
    taxRateId: uuid('tax_rate_id').references(() => taxRates.id),
    lineTotal: money('line_total').notNull(),
    receivedQuantity: quantity('received_quantity').notNull().default('0'),
  },
  (t) => [
    index('purchase_order_lines_po_idx').on(t.purchaseOrderId),
    check('purchase_order_lines_qty_pos', sql`${t.quantity} > 0`),
    check('purchase_order_lines_received', sql`${t.receivedQuantity} >= 0`),
  ],
);

export const goodsReceipts = pgTable(
  'goods_receipts',
  {
    id: pk(),
    number: text('number').notNull(),
    purchaseOrderId: uuid('purchase_order_id').references(() => purchaseOrders.id),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    locationId: uuid('location_id')
      .notNull()
      .references(() => inventoryLocations.id),
    status: postingStatus('status').notNull().default('draft'),
    receivedAt: tstz('received_at').notNull(),
    receivedBy: uuid('received_by').references(() => users.id),
    notes: text('notes'),
    postedAt: tstz('posted_at'),
    postedBy: uuid('posted_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('goods_receipts_number_uq').on(t.number)],
);

export const goodsReceiptLines = pgTable(
  'goods_receipt_lines',
  {
    id: pk(),
    goodsReceiptId: uuid('goods_receipt_id')
      .notNull()
      .references(() => goodsReceipts.id),
    purchaseOrderLineId: uuid('purchase_order_line_id').references(() => purchaseOrderLines.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    quantity: quantity('quantity').notNull(),
    unitId: uuid('unit_id')
      .notNull()
      .references(() => units.id),
    /** Converted to the product's inventory unit. */
    inventoryQuantity: quantity('inventory_quantity').notNull(),
    /** Cost per inventory unit including allocated landed cost. */
    unitCost: unitCost('unit_cost').notNull(),
    landedCostAllocated: money('landed_cost_allocated').notNull().default('0'),
    batchNumber: text('batch_number').notNull(),
    expiryDate: date('expiry_date'),
    batchId: uuid('batch_id').references(() => inventoryBatches.id),
  },
  (t) => [index('goods_receipt_lines_gr_idx').on(t.goodsReceiptId), check('goods_receipt_lines_qty_pos', sql`${t.quantity} > 0 AND ${t.inventoryQuantity} > 0`)],
);

export const supplierInvoices = pgTable(
  'supplier_invoices',
  {
    id: pk(),
    number: text('number').notNull(),
    supplierInvoiceNumber: text('supplier_invoice_number').notNull(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    purchaseOrderId: uuid('purchase_order_id').references(() => purchaseOrders.id),
    status: supplierInvoiceStatus('status').notNull().default('draft'),
    invoiceDate: date('invoice_date').notNull(),
    dueDate: date('due_date').notNull(),
    subtotal: money('subtotal').notNull(),
    discountAmount: money('discount_amount').notNull().default('0'),
    taxAmount: money('tax_amount').notNull().default('0'),
    landedCosts: money('landed_costs').notNull().default('0'),
    total: money('total').notNull(),
    amountPaid: money('amount_paid').notNull().default('0'),
    amountCredited: money('amount_credited').notNull().default('0'),
    postedAt: tstz('posted_at'),
    postedBy: uuid('posted_by').references(() => users.id),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('supplier_invoices_number_uq').on(t.number),
    uniqueIndex('supplier_invoices_supplier_ref_uq').on(t.supplierId, t.supplierInvoiceNumber),
    check('supplier_invoices_paid_le_total', sql`${t.amountPaid} + ${t.amountCredited} <= ${t.total} AND ${t.amountPaid} >= 0 AND ${t.amountCredited} >= 0`),
  ],
);

export const supplierInvoiceLines = pgTable(
  'supplier_invoice_lines',
  {
    id: pk(),
    supplierInvoiceId: uuid('supplier_invoice_id')
      .notNull()
      .references(() => supplierInvoices.id),
    goodsReceiptLineId: uuid('goods_receipt_line_id').references(() => goodsReceiptLines.id),
    productId: uuid('product_id').references(() => products.id),
    description: text('description').notNull(),
    quantity: quantity('quantity').notNull(),
    unitPrice: money('unit_price').notNull(),
    taxRateId: uuid('tax_rate_id').references(() => taxRates.id),
    lineTotal: money('line_total').notNull(),
  },
  (t) => [index('supplier_invoice_lines_inv_idx').on(t.supplierInvoiceId)],
);

export const purchaseReturns = pgTable(
  'purchase_returns',
  {
    id: pk(),
    number: text('number').notNull(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    goodsReceiptId: uuid('goods_receipt_id').references(() => goodsReceipts.id),
    status: postingStatus('status').notNull().default('draft'),
    reason: text('reason').notNull(),
    postedAt: tstz('posted_at'),
    postedBy: uuid('posted_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('purchase_returns_number_uq').on(t.number)],
);

export const purchaseReturnLines = pgTable(
  'purchase_return_lines',
  {
    id: pk(),
    purchaseReturnId: uuid('purchase_return_id')
      .notNull()
      .references(() => purchaseReturns.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    batchId: uuid('batch_id').references(() => inventoryBatches.id),
    quantity: quantity('quantity').notNull(),
    unitCost: unitCost('unit_cost').notNull(),
  },
  (t) => [index('purchase_return_lines_pr_idx').on(t.purchaseReturnId), check('purchase_return_lines_qty_pos', sql`${t.quantity} > 0`)],
);

export const supplierCreditNotes = pgTable(
  'supplier_credit_notes',
  {
    id: pk(),
    number: text('number').notNull(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    supplierInvoiceId: uuid('supplier_invoice_id').references(() => supplierInvoices.id),
    purchaseReturnId: uuid('purchase_return_id').references(() => purchaseReturns.id),
    status: postingStatus('status').notNull().default('draft'),
    issuedAt: date('issued_at').notNull(),
    amount: money('amount').notNull(),
    taxAmount: money('tax_amount').notNull().default('0'),
    total: money('total').notNull(),
    reason: text('reason').notNull(),
    postedAt: tstz('posted_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('supplier_credit_notes_number_uq').on(t.number), check('supplier_credit_notes_total_pos', sql`${t.total} > 0`)],
);

/** IMMUTABLE stock ledger. UPDATE/DELETE blocked by trigger; corrections are new reversing movements. */
export const stockMovements = pgTable(
  'stock_movements',
  {
    id: pk(),
    movementNumber: text('movement_number').notNull(),
    movementType: stockMovementType('movement_type').notNull(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    batchId: uuid('batch_id').references(() => inventoryBatches.id),
    fromLocationId: uuid('from_location_id').references(() => inventoryLocations.id),
    toLocationId: uuid('to_location_id').references(() => inventoryLocations.id),
    /** Always positive, in the product's inventory unit; direction is from → to. */
    quantity: quantity('quantity').notNull(),
    unitCost: unitCost('unit_cost').notNull(),
    totalCost: money('total_cost').notNull(),
    sourceType: text('source_type').notNull(),
    sourceId: uuid('source_id'),
    sourceLineId: uuid('source_line_id'),
    /** Prevents duplicate postings (e.g. a retried return). */
    idempotencyKey: text('idempotency_key').notNull(),
    reason: text('reason'),
    reversalOfId: uuid('reversal_of_id').references((): AnyPgColumn => stockMovements.id),
    postedBy: uuid('posted_by')
      .notNull()
      .references(() => users.id),
    postedAt: tstz('posted_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('stock_movements_number_uq').on(t.movementNumber),
    uniqueIndex('stock_movements_idempotency_uq').on(t.idempotencyKey),
    uniqueIndex('stock_movements_one_reversal_uq').on(t.reversalOfId).where(sql`${t.reversalOfId} IS NOT NULL`),
    index('stock_movements_product_idx').on(t.productId, t.postedAt),
    index('stock_movements_source_idx').on(t.sourceType, t.sourceId),
    check('stock_movements_qty_pos', sql`${t.quantity} > 0`),
    check('stock_movements_has_location', sql`num_nonnulls(${t.fromLocationId}, ${t.toLocationId}) >= 1`),
    check('stock_movements_distinct_locations', sql`${t.fromLocationId} IS DISTINCT FROM ${t.toLocationId}`),
    check(
      'stock_movements_reason_required',
      sql`${t.movementType} NOT IN ('stock_adjustment', 'stock_count_correction', 'waste', 'damage') OR ${t.reason} IS NOT NULL`,
    ),
  ],
);

/** Projection of the ledger per product/location/batch. Negative on-hand is impossible by constraint. */
export const stockBalances = pgTable(
  'stock_balances',
  {
    id: pk(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    locationId: uuid('location_id')
      .notNull()
      .references(() => inventoryLocations.id),
    batchId: uuid('batch_id').references(() => inventoryBatches.id),
    onHand: quantity('on_hand').notNull().default('0'),
    reserved: quantity('reserved').notNull().default('0'),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('stock_balances_uq').on(t.productId, t.locationId, t.batchId).nullsNotDistinct(),
    check('stock_balances_nonneg', sql`${t.onHand} >= 0 AND ${t.reserved} >= 0 AND ${t.reserved} <= ${t.onHand}`),
  ],
);

/** Moving weighted-average valuation per product (company-wide). */
export const productValuations = pgTable(
  'product_valuations',
  {
    productId: uuid('product_id')
      .primaryKey()
      .references(() => products.id),
    quantityOnHand: quantity('quantity_on_hand').notNull().default('0'),
    averageUnitCost: unitCost('average_unit_cost').notNull().default('0'),
    totalValue: money('total_value').notNull().default('0'),
    updatedAt: updatedAt(),
  },
  (t) => [check('product_valuations_nonneg', sql`${t.quantityOnHand} >= 0 AND ${t.averageUnitCost} >= 0`)],
);

export const stockReservations = pgTable(
  'stock_reservations',
  {
    id: pk(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    locationId: uuid('location_id')
      .notNull()
      .references(() => inventoryLocations.id),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    quantity: quantity('quantity').notNull(),
    status: stockReservationStatus('status').notNull().default('active'),
    expiresAt: tstz('expires_at'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('stock_reservations_order_idx').on(t.orderId), check('stock_reservations_qty_pos', sql`${t.quantity} > 0`)],
);

export const stockCounts = pgTable(
  'stock_counts',
  {
    id: pk(),
    number: text('number').notNull(),
    locationId: uuid('location_id')
      .notNull()
      .references(() => inventoryLocations.id),
    status: stockCountStatus('status').notNull().default('draft'),
    startedAt: tstz('started_at'),
    submittedBy: uuid('submitted_by').references(() => users.id),
    submittedAt: tstz('submitted_at'),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: tstz('approved_at'),
    notes: text('notes'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('stock_counts_number_uq').on(t.number)],
);

export const stockCountLines = pgTable(
  'stock_count_lines',
  {
    id: pk(),
    stockCountId: uuid('stock_count_id')
      .notNull()
      .references(() => stockCounts.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    batchId: uuid('batch_id').references(() => inventoryBatches.id),
    systemQuantity: quantity('system_quantity').notNull(),
    countedQuantity: quantity('counted_quantity'),
    reason: text('reason'),
    stockMovementId: uuid('stock_movement_id').references(() => stockMovements.id),
  },
  (t) => [
    unique('stock_count_lines_uq').on(t.stockCountId, t.productId, t.batchId).nullsNotDistinct(),
    check('stock_count_lines_counted_nonneg', sql`${t.countedQuantity} IS NULL OR ${t.countedQuantity} >= 0`),
  ],
);
