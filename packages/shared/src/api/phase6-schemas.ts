import { z } from 'zod';
import { moneyString, qtyString } from './phase3-schemas';

const text = (max: number) => z.string().trim().max(max);
const day = z.iso.date();
const idem = z.string().trim().min(8).max(100);

export const ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'revenue', 'expense'] as const;
export const accountInputSchema = z.object({
  code: z.string().trim().regex(/^[0-9]{3,8}$/),
  nameAr: text(200).min(1),
  nameEn: text(200).min(1),
  accountType: z.enum(ACCOUNT_TYPES),
  parentId: z.uuid().nullable().optional(),
  isPostable: z.boolean().default(true),
});
export const accountUpdateSchema = z.object({ nameAr: text(200).min(1).optional(), nameEn: text(200).min(1).optional(), isActive: z.boolean().optional(), parentId: z.uuid().nullable().optional() });

export const fiscalYearSchema = z.object({ fiscalYear: z.number().int().min(2020).max(2100) });

const journalLine = z.object({
  accountId: z.uuid(),
  debit: moneyString.default('0'),
  credit: moneyString.default('0'),
  description: text(300).optional(),
  customerId: z.uuid().optional().nullable(),
  supplierId: z.uuid().optional().nullable(),
  orderId: z.uuid().optional().nullable(),
});
export const manualJournalSchema = z.object({ entryDate: day, description: text(500).min(3), lines: z.array(journalLine).min(2).max(100) });

const invoiceLine = z.object({ descriptionAr: text(300).min(1), descriptionEn: text(300).min(1), quantity: qtyString, unitPrice: moneyString, taxRateId: z.uuid().nullable().optional() });
export const manualInvoiceSchema = z.object({ customerId: z.uuid(), orderId: z.uuid().nullable().optional(), notes: text(2000).optional(), lines: z.array(invoiceLine).min(1).max(100) });
export const issueInvoiceSchema = z.object({ issueDate: day.optional(), dueDate: day.optional() });
export const creditNoteSchema = z.object({ amount: moneyString, reason: text(500).min(3), issueDate: day.optional() });

export const paymentSchema = z.object({
  idempotencyKey: idem,
  kind: z.enum(['deposit', 'payment']),
  customerId: z.uuid(),
  orderId: z.uuid().nullable().optional(),
  paymentMethodId: z.uuid(),
  cashBankAccountId: z.uuid().optional(),
  amount: moneyString,
  receivedAt: z.iso.datetime({ offset: true }).optional(),
  reference: text(100).optional(),
  notes: text(1000).optional(),
  /** kind=payment: how the amount is applied to invoices (must add up to the amount). */
  allocations: z.array(z.object({ invoiceId: z.uuid(), amount: moneyString })).max(50).default([]),
});
export const allocateSchema = z.object({ invoiceId: z.uuid(), amount: moneyString });
export const refundSchema = z.object({ idempotencyKey: idem, customerId: z.uuid(), orderId: z.uuid().nullable().optional(), paymentMethodId: z.uuid(), cashBankAccountId: z.uuid().optional(), amount: moneyString, reason: text(500).min(3), reference: text(100).optional() });

export const followUpSchema = z.object({ customerId: z.uuid(), invoiceId: z.uuid().nullable().optional(), note: text(2000).min(2), promisedAmount: moneyString.optional(), nextFollowUpAt: z.iso.datetime({ offset: true }).optional() });
export const writeOffRequestSchema = z.object({ invoiceId: z.uuid(), amount: moneyString, reason: text(500).min(3) });

export const supplierPaymentSchema = z.object({
  idempotencyKey: idem,
  supplierId: z.uuid(),
  paymentMethodId: z.uuid(),
  cashBankAccountId: z.uuid().optional(),
  amount: moneyString,
  paidOn: day.optional(),
  reference: text(100).optional(),
  allocations: z.array(z.object({ supplierInvoiceId: z.uuid(), amount: moneyString })).min(1).max(50),
});

export const dateRangeQuery = z.object({ from: day.optional(), to: day.optional() });
