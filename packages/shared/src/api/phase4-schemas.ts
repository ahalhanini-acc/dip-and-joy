import { z } from 'zod';
import { costString, moneyString, qtyString } from './phase3-schemas';

const code = z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9_.-]+$/);
const optText = (max: number) => z.string().trim().max(max).optional().or(z.literal('').transform(() => undefined));
const positiveQty = qtyString.refine((v) => Number(v) > 0, { message: 'MUST_BE_POSITIVE' });

export const supplierInputSchema = z.object({
  code,
  name: z.string().trim().min(2).max(160),
  contactPerson: optText(160),
  phone: optText(32),
  email: z.union([z.literal(''), z.email()]).optional().transform((v) => v || undefined),
  address: optText(500),
  taxNumber: optText(60),
  paymentTermsDays: z.number().int().min(0).max(365).default(0),
  notes: optText(2000),
  isActive: z.boolean().default(true),
});
export const supplierProductSchema = z.object({ productId: z.uuid(), supplierSku: optText(60), lastPrice: moneyString.optional().nullable(), isPreferred: z.boolean().default(false) });

const docLine = z.object({ productId: z.uuid(), quantity: positiveQty, unitId: z.uuid(), notes: optText(500) });
export const purchaseRequestSchema = z.object({ neededBy: z.iso.date().optional().nullable(), notes: optText(2000), lines: z.array(docLine).min(1).max(100) });

export const purchaseOrderSchema = z.object({
  supplierId: z.uuid(),
  purchaseRequestId: z.uuid().optional().nullable(),
  orderDate: z.iso.date(),
  expectedDate: z.iso.date().optional().nullable(),
  notes: optText(2000),
  lines: z.array(docLine.extend({ unitPrice: costString, discountAmount: moneyString.default('0'), taxRateId: z.uuid().optional().nullable() })).min(1).max(100),
});

export const goodsReceiptSchema = z.object({
  purchaseOrderId: z.uuid().optional().nullable(),
  supplierId: z.uuid(),
  receivedAt: z.iso.datetime({ offset: true }),
  notes: optText(2000),
  idempotencyKey: z.string().trim().min(8).max(100),
  lines: z
    .array(
      z.object({
        purchaseOrderLineId: z.uuid().optional().nullable(),
        productId: z.uuid(),
        quantity: positiveQty,
        unitId: z.uuid(),
        unitCost: costString,
        batchNumber: z.string().trim().min(1).max(60),
        lotNumber: optText(60),
        expiryDate: z.iso.date().optional().nullable(),
      }),
    )
    .min(1)
    .max(100),
});

export const supplierInvoiceSchema = z.object({
  supplierId: z.uuid(),
  supplierInvoiceNumber: z.string().trim().min(1).max(60),
  purchaseOrderId: z.uuid().optional().nullable(),
  invoiceDate: z.iso.date(),
  dueDate: z.iso.date(),
  landedCosts: moneyString.default('0'),
  lines: z.array(z.object({ goodsReceiptLineId: z.uuid().optional().nullable(), productId: z.uuid().optional().nullable(), description: z.string().trim().min(1).max(300), quantity: positiveQty, unitPrice: moneyString, taxRateId: z.uuid().optional().nullable() })).min(1).max(100),
});

export const purchaseReturnSchema = z.object({
  supplierId: z.uuid(),
  goodsReceiptId: z.uuid().optional().nullable(),
  reason: z.string().trim().min(3).max(500),
  idempotencyKey: z.string().trim().min(8).max(100),
  lines: z.array(z.object({ productId: z.uuid(), batchId: z.uuid(), quantity: positiveQty })).min(1).max(100),
});

export const adjustmentRequestSchema = z.object({
  productId: z.uuid(),
  batchId: z.uuid().optional().nullable(),
  direction: z.enum(['increase', 'decrease']),
  quantity: positiveQty,
  unitCost: costString.optional().nullable(),
  reason: z.string().trim().min(3).max(500),
});

export const openingBalanceSchema = z.object({
  productId: z.uuid(),
  batchNumber: z.string().trim().min(1).max(60),
  expiryDate: z.iso.date().optional().nullable(),
  quantity: positiveQty,
  unitCost: costString,
  idempotencyKey: z.string().trim().min(8).max(100),
});

export const quarantineSchema = z.object({
  productId: z.uuid(),
  batchId: z.uuid(),
  quantity: positiveQty,
  action: z.enum(['quarantine', 'release', 'dispose']),
  reason: z.string().trim().min(3).max(500),
});

export const stockCountLinesSchema = z.object({ lines: z.array(z.object({ id: z.uuid(), countedQuantity: qtyString, reason: optText(500) })).max(1000) });
