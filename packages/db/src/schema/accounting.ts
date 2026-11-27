/**
 * DOMAIN G — Double-entry accounting, invoices, payments, receivables and payables (Phase 6).
 * Posted journal entries are immutable (trigger) and must balance (deferred constraint trigger).
 * Operational documents link to postings via journal_entries.source_type + source_id + idempotency_key.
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
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, money, pk, quantity, tstz, updatedAt } from './_columns';
import { customers, orders } from './booking';
import { taxRates } from './catalog';
import { approvalRequests, users } from './core';
import { supplierInvoices, suppliers } from './inventory';
import { employees, fixedAssets } from './operations';

export const accountType = pgEnum('account_type', ['asset', 'liability', 'equity', 'revenue', 'expense']);
export const periodStatus = pgEnum('accounting_period_status', ['open', 'closed', 'locked']);
export const journalStatus = pgEnum('journal_entry_status', ['draft', 'posted']);
export const cashBankKind = pgEnum('cash_bank_kind', ['cash', 'bank']);
export const paymentMethodKind = pgEnum('payment_method_kind', ['cash', 'bank_transfer', 'cliq', 'card_manual', 'other']);
export const invoiceKind = pgEnum('invoice_kind', ['invoice', 'credit_note']);
export const invoiceStatus = pgEnum('invoice_status', ['draft', 'issued', 'partially_paid', 'paid', 'written_off', 'cancelled']);
export const paymentKind = pgEnum('payment_kind', ['deposit', 'payment', 'refund']);
export const paymentStatus = pgEnum('payment_status', ['posted', 'reversed']);

export const accounts = pgTable(
  'accounts',
  {
    id: pk(),
    code: text('code').notNull(),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en').notNull(),
    accountType: accountType('account_type').notNull(),
    parentId: uuid('parent_id').references((): AnyPgColumn => accounts.id),
    /** Header accounts group others and cannot receive postings. */
    isPostable: boolean('is_postable').notNull().default(true),
    /** Stable key used by posting rules (e.g. 'accounts_receivable', 'customer_deposits'). */
    systemKey: text('system_key'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('accounts_code_uq').on(t.code),
    uniqueIndex('accounts_system_key_uq').on(t.systemKey).where(sql`${t.systemKey} IS NOT NULL`),
  ],
);

export const accountingPeriods = pgTable(
  'accounting_periods',
  {
    id: pk(),
    fiscalYear: integer('fiscal_year').notNull(),
    periodNumber: smallint('period_number').notNull(),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    status: periodStatus('status').notNull().default('open'),
    closedBy: uuid('closed_by').references(() => users.id),
    closedAt: tstz('closed_at'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('accounting_periods_uq').on(t.fiscalYear, t.periodNumber),
    check('accounting_periods_range', sql`${t.endDate} >= ${t.startDate}`),
    check('accounting_periods_number', sql`${t.periodNumber} BETWEEN 1 AND 13`),
  ],
);

export const journalEntries = pgTable(
  'journal_entries',
  {
    id: pk(),
    entryNumber: text('entry_number').notNull(),
    entryDate: date('entry_date').notNull(),
    periodId: uuid('period_id')
      .notNull()
      .references(() => accountingPeriods.id),
    description: text('description').notNull(),
    status: journalStatus('status').notNull().default('draft'),
    sourceType: text('source_type').notNull(),
    sourceId: uuid('source_id'),
    /** Unique per business event — prevents duplicate postings. */
    idempotencyKey: text('idempotency_key').notNull(),
    reversalOfId: uuid('reversal_of_id').references((): AnyPgColumn => journalEntries.id),
    postedAt: tstz('posted_at'),
    postedBy: uuid('posted_by').references(() => users.id),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('journal_entries_number_uq').on(t.entryNumber),
    uniqueIndex('journal_entries_idempotency_uq').on(t.idempotencyKey),
    uniqueIndex('journal_entries_one_reversal_uq').on(t.reversalOfId).where(sql`${t.reversalOfId} IS NOT NULL`),
    index('journal_entries_source_idx').on(t.sourceType, t.sourceId),
    index('journal_entries_date_idx').on(t.entryDate),
    check('journal_entries_posted_fields', sql`${t.status} <> 'posted' OR (${t.postedAt} IS NOT NULL AND ${t.postedBy} IS NOT NULL)`),
  ],
);

export const journalEntryLines = pgTable(
  'journal_entry_lines',
  {
    id: pk(),
    journalEntryId: uuid('journal_entry_id')
      .notNull()
      .references(() => journalEntries.id),
    lineNumber: integer('line_number').notNull(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id),
    debit: money('debit').notNull().default('0'),
    credit: money('credit').notNull().default('0'),
    description: text('description'),
    customerId: uuid('customer_id').references(() => customers.id),
    supplierId: uuid('supplier_id').references(() => suppliers.id),
    orderId: uuid('order_id').references(() => orders.id),
    employeeId: uuid('employee_id').references(() => employees.id),
    fixedAssetId: uuid('fixed_asset_id').references(() => fixedAssets.id),
  },
  (t) => [
    uniqueIndex('journal_entry_lines_uq').on(t.journalEntryId, t.lineNumber),
    index('journal_entry_lines_account_idx').on(t.accountId),
    index('journal_entry_lines_order_idx').on(t.orderId),
    index('journal_entry_lines_customer_idx').on(t.customerId),
    check('journal_entry_lines_one_side', sql`${t.debit} >= 0 AND ${t.credit} >= 0 AND ((${t.debit} > 0) <> (${t.credit} > 0))`),
  ],
);

/** Configurable posting rules: which account to use for a given scope/role (e.g. payment_method X → cash account). */
export const postingAccountMappings = pgTable(
  'posting_account_mappings',
  {
    id: pk(),
    scope: text('scope').notNull(),
    scopeId: uuid('scope_id'),
    role: text('role').notNull(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: updatedAt(),
  },
  (t) => [unique('posting_account_mappings_uq').on(t.scope, t.scopeId, t.role).nullsNotDistinct()],
);

export const cashBankAccounts = pgTable(
  'cash_bank_accounts',
  {
    id: pk(),
    code: text('code').notNull(),
    kind: cashBankKind('kind').notNull(),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en').notNull(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id),
    bankName: text('bank_name'),
    iban: text('iban'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('cash_bank_accounts_code_uq').on(t.code), uniqueIndex('cash_bank_accounts_account_uq').on(t.accountId)],
);

export const paymentMethods = pgTable(
  'payment_methods',
  {
    id: pk(),
    code: text('code').notNull(),
    kind: paymentMethodKind('kind').notNull(),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en').notNull(),
    defaultCashBankAccountId: uuid('default_cash_bank_account_id').references(() => cashBankAccounts.id),
    isActive: boolean('is_active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(100),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('payment_methods_code_uq').on(t.code)],
);

export const invoices = pgTable(
  'invoices',
  {
    id: pk(),
    number: text('number').notNull(),
    kind: invoiceKind('kind').notNull().default('invoice'),
    originalInvoiceId: uuid('original_invoice_id').references((): AnyPgColumn => invoices.id),
    orderId: uuid('order_id').references(() => orders.id),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    status: invoiceStatus('status').notNull().default('draft'),
    issueDate: date('issue_date'),
    dueDate: date('due_date'),
    pricesIncludeTax: boolean('prices_include_tax').notNull().default(false),
    subtotal: money('subtotal').notNull().default('0'),
    discountAmount: money('discount_amount').notNull().default('0'),
    taxAmount: money('tax_amount').notNull().default('0'),
    total: money('total').notNull().default('0'),
    amountPaid: money('amount_paid').notNull().default('0'),
    amountCredited: money('amount_credited').notNull().default('0'),
    amountWrittenOff: money('amount_written_off').notNull().default('0'),
    currency: text('currency').notNull().default('JOD'),
    collectorUserId: uuid('collector_user_id').references(() => users.id),
    notes: text('notes'),
    issuedAt: tstz('issued_at'),
    issuedBy: uuid('issued_by').references(() => users.id),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('invoices_number_uq').on(t.number),
    index('invoices_customer_idx').on(t.customerId, t.status),
    index('invoices_order_idx').on(t.orderId),
    index('invoices_due_idx').on(t.dueDate),
    check('invoices_amounts_nonneg', sql`${t.subtotal} >= 0 AND ${t.discountAmount} >= 0 AND ${t.taxAmount} >= 0 AND ${t.total} >= 0`),
    check(
      'invoices_settled_le_total',
      sql`${t.amountPaid} >= 0 AND ${t.amountCredited} >= 0 AND ${t.amountWrittenOff} >= 0 AND ${t.amountPaid} + ${t.amountCredited} + ${t.amountWrittenOff} <= ${t.total}`,
    ),
    check('invoices_credit_note_link', sql`(${t.kind} = 'credit_note') = (${t.originalInvoiceId} IS NOT NULL)`),
    check('invoices_currency_jod', sql`${t.currency} = 'JOD'`),
  ],
);

export const invoiceLines = pgTable(
  'invoice_lines',
  {
    id: pk(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id),
    sortOrder: integer('sort_order').notNull().default(0),
    descriptionAr: text('description_ar').notNull(),
    descriptionEn: text('description_en').notNull(),
    quantity: quantity('quantity').notNull(),
    unitPrice: money('unit_price').notNull(),
    discountAmount: money('discount_amount').notNull().default('0'),
    taxRateId: uuid('tax_rate_id').references(() => taxRates.id),
    taxAmount: money('tax_amount').notNull().default('0'),
    lineTotal: money('line_total').notNull(),
    revenueAccountId: uuid('revenue_account_id').references(() => accounts.id),
  },
  (t) => [index('invoice_lines_invoice_idx').on(t.invoiceId)],
);

/** Card data is NEVER stored. Card payments are recorded manually by reference only. */
export const payments = pgTable(
  'payments',
  {
    id: pk(),
    number: text('number').notNull(),
    kind: paymentKind('kind').notNull(),
    status: paymentStatus('status').notNull().default('posted'),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    orderId: uuid('order_id').references(() => orders.id),
    paymentMethodId: uuid('payment_method_id')
      .notNull()
      .references(() => paymentMethods.id),
    cashBankAccountId: uuid('cash_bank_account_id')
      .notNull()
      .references(() => cashBankAccounts.id),
    amount: money('amount').notNull(),
    receivedAt: tstz('received_at').notNull(),
    reference: text('reference'),
    notes: text('notes'),
    idempotencyKey: text('idempotency_key').notNull(),
    reversalOfId: uuid('reversal_of_id').references((): AnyPgColumn => payments.id),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('payments_number_uq').on(t.number),
    uniqueIndex('payments_idempotency_uq').on(t.idempotencyKey),
    index('payments_customer_idx').on(t.customerId),
    check('payments_amount_pos', sql`${t.amount} > 0`),
  ],
);

export const paymentAllocations = pgTable(
  'payment_allocations',
  {
    id: pk(),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id),
    amount: money('amount').notNull(),
    allocatedAt: tstz('allocated_at').notNull().defaultNow(),
    createdBy: uuid('created_by').references(() => users.id),
  },
  (t) => [
    index('payment_allocations_payment_idx').on(t.paymentId),
    index('payment_allocations_invoice_idx').on(t.invoiceId),
    check('payment_allocations_amount_pos', sql`${t.amount} > 0`),
  ],
);

export const receivableFollowUps = pgTable(
  'receivable_follow_ups',
  {
    id: pk(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id),
    invoiceId: uuid('invoice_id').references(() => invoices.id),
    note: text('note').notNull(),
    promisedAmount: money('promised_amount'),
    nextFollowUpAt: tstz('next_follow_up_at'),
    userId: uuid('user_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('receivable_follow_ups_customer_idx').on(t.customerId), index('receivable_follow_ups_next_idx').on(t.nextFollowUpAt)],
);

export const receivableWriteOffs = pgTable(
  'receivable_write_offs',
  {
    id: pk(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id),
    amount: money('amount').notNull(),
    reason: text('reason').notNull(),
    approvalRequestId: uuid('approval_request_id')
      .notNull()
      .references(() => approvalRequests.id),
    postedAt: tstz('posted_at'),
    postedBy: uuid('posted_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('receivable_write_offs_approval_uq').on(t.approvalRequestId), check('receivable_write_offs_amount_pos', sql`${t.amount} > 0`)],
);

export const supplierPayments = pgTable(
  'supplier_payments',
  {
    id: pk(),
    number: text('number').notNull(),
    status: paymentStatus('status').notNull().default('posted'),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    paymentMethodId: uuid('payment_method_id')
      .notNull()
      .references(() => paymentMethods.id),
    cashBankAccountId: uuid('cash_bank_account_id')
      .notNull()
      .references(() => cashBankAccounts.id),
    amount: money('amount').notNull(),
    paidOn: date('paid_on').notNull(),
    reference: text('reference'),
    idempotencyKey: text('idempotency_key').notNull(),
    reversalOfId: uuid('reversal_of_id').references((): AnyPgColumn => supplierPayments.id),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('supplier_payments_number_uq').on(t.number),
    uniqueIndex('supplier_payments_idempotency_uq').on(t.idempotencyKey),
    check('supplier_payments_amount_pos', sql`${t.amount} > 0`),
  ],
);

export const supplierPaymentAllocations = pgTable(
  'supplier_payment_allocations',
  {
    id: pk(),
    supplierPaymentId: uuid('supplier_payment_id')
      .notNull()
      .references(() => supplierPayments.id),
    supplierInvoiceId: uuid('supplier_invoice_id')
      .notNull()
      .references(() => supplierInvoices.id),
    amount: money('amount').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('supplier_payment_allocations_payment_idx').on(t.supplierPaymentId), check('supplier_payment_allocations_amount_pos', sql`${t.amount} > 0`)],
);

/** Budget vs actual reporting. */
export const budgetLines = pgTable(
  'budget_lines',
  {
    id: pk(),
    fiscalYear: integer('fiscal_year').notNull(),
    periodNumber: smallint('period_number').notNull(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id),
    amount: money('amount').notNull(),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('budget_lines_uq').on(t.fiscalYear, t.periodNumber, t.accountId)],
);
