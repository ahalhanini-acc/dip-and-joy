import { z } from 'zod';
import { PRICING_METHODS } from '../pricing/engine';

const code = z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9_.-]+$/);
const name = z.string().trim().min(1).max(160);
const optText = (max: number) => z.string().trim().max(max).optional().or(z.literal('').transform(() => undefined));
export const moneyString = z.string().trim().regex(/^\d{1,10}(\.\d{1,3})?$/);
export const costString = z.string().trim().regex(/^\d{1,10}(\.\d{1,6})?$/);
export const qtyString = z.string().trim().regex(/^\d{1,10}(\.\d{1,4})?$/);
export const percentString = z.string().trim().regex(/^\d{1,3}(\.\d{1,4})?$/);

export const unitInputSchema = z.object({ code, nameAr: name, nameEn: name, dimension: z.enum(['mass', 'volume', 'count', 'length', 'time']), isActive: z.boolean().default(true) });
export const categoryInputSchema = z.object({ code, nameAr: name, nameEn: name, parentId: z.uuid().optional().nullable(), sortOrder: z.number().int().min(0).max(10000).default(100), isActive: z.boolean().default(true) });
export const conversionInputSchema = z.object({ productId: z.uuid().optional().nullable(), fromUnitId: z.uuid(), toUnitId: z.uuid(), factor: z.string().trim().regex(/^\d{1,10}(\.\d{1,10})?$/) });
export const taxRateInputSchema = z.object({ code, nameAr: name, nameEn: name, ratePercent: percentString, isDefault: z.boolean().default(false), isActive: z.boolean().default(true), effectiveFrom: z.iso.date() });

export const productInputSchema = z.object({
  sku: code,
  categoryId: z.uuid(),
  nameAr: name,
  nameEn: name,
  descriptionAr: optText(2000),
  descriptionEn: optText(2000),
  purchaseUnitId: z.uuid(),
  inventoryUnitId: z.uuid(),
  recipeUnitId: z.uuid(),
  standardCost: costString.optional().nullable(),
  sellingPrice: moneyString.optional().nullable(),
  minStock: qtyString.default('0'),
  shelfLifeDays: z.number().int().min(0).max(3650).optional().nullable(),
  allergens: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  isStockTracked: z.boolean().default(true),
  isService: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

const recipeItem = z.object({ productId: z.uuid(), quantity: qtyString, unitId: z.uuid(), notes: optText(500) });
export const recipeInputSchema = z.object({ code, nameAr: name, nameEn: name, cartTypeId: z.uuid().optional().nullable() });
export const recipeVersionInputSchema = z.object({
  yieldBasis: z.enum(['per_guest', 'fixed', 'per_hour']).default('per_guest'),
  yieldQuantity: qtyString.default('1'),
  prepAllowancePercent: percentString.default('0'),
  notes: optText(2000),
  items: z.array(recipeItem).min(1).max(100),
});

const packageItem = z
  .object({ productId: z.uuid().optional().nullable(), recipeVersionId: z.uuid().optional().nullable(), quantity: qtyString, unitId: z.uuid().optional().nullable(), quantityBasis: z.enum(['per_guest', 'fixed', 'per_hour']).default('fixed'), isOptional: z.boolean().default(false) })
  .refine((i) => !!i.productId !== !!i.recipeVersionId, { message: 'PRODUCT_XOR_RECIPE' });
export const packageInputSchema = z.object({ code, nameAr: name, nameEn: name, descriptionAr: optText(2000), descriptionEn: optText(2000), cartTypeId: z.uuid().optional().nullable(), isPublic: z.boolean().default(false), sortOrder: z.number().int().min(0).max(10000).default(100) });
export const packageVersionInputSchema = z
  .object({
    pricingMethod: z.enum(PRICING_METHODS).default('package'),
    minGuests: z.number().int().min(0).max(100000).optional().nullable(),
    maxGuests: z.number().int().min(0).max(100000).optional().nullable(),
    durationMinutes: z.number().int().min(15).max(24 * 60),
    staffCount: z.number().int().min(0).max(50).default(1),
    price: moneyString.optional().nullable(),
    pricePerGuest: moneyString.optional().nullable(),
    pricesIncludeTax: z.boolean().default(false),
    items: z.array(packageItem).max(100).default([]),
  })
  .refine((v) => v.minGuests == null || v.maxGuests == null || v.maxGuests >= v.minGuests, { path: ['maxGuests'], message: 'RANGE_INVALID' });

export const setCartPackagesSchema = z.object({ packageVersionIds: z.array(z.uuid()).max(10) });
export const adjustItemSchema = z.object({ quantity: qtyString, reason: z.string().trim().min(3).max(500) });
export const additionalItemSchema = z.object({ productId: z.uuid(), quantity: qtyString, unitId: z.uuid(), unitPrice: moneyString.optional().nullable(), notes: optText(500) });

export const pricingExtraSchema = z.object({
  kind: z.enum(['transportation', 'extra_hours', 'staff', 'product', 'service', 'other']),
  labelAr: name,
  labelEn: name,
  quantity: qtyString,
  unitPrice: moneyString,
});
export const quotationBuildSchema = z.object({
  pricingMethod: z.enum(PRICING_METHODS),
  manualPrice: moneyString.optional().nullable(),
  pricePerGuest: moneyString.optional().nullable(),
  packagePrice: moneyString.optional().nullable(),
  markupPercent: z.string().trim().regex(/^\d{1,4}(\.\d{1,4})?$/).optional().nullable(),
  targetMarginPercent: percentString.optional().nullable(),
  minimumGuests: z.number().int().min(0).max(100000).optional().nullable(),
  extras: z.array(pricingExtraSchema).max(30).default([]),
  includeZoneFee: z.boolean().default(true),
  discount: z.object({ type: z.enum(['percent', 'amount']), value: z.string().trim().regex(/^\d{1,10}(\.\d{1,4})?$/) }).optional().nullable(),
  taxRateId: z.uuid().optional().nullable(),
  pricesIncludeTax: z.boolean().default(false),
  depositPercent: percentString.optional().nullable(),
  equipmentCost: moneyString.default('0'),
  cartOperatingCost: moneyString.default('0'),
  otherCost: moneyString.default('0'),
  termsAr: optText(4000),
  termsEn: optText(4000),
  notes: optText(2000),
});
/** A rejection must say why (Section 0.4 audit trail; DJ-AUDIT-0021 FE-20); an approval may add notes. */
export const decisionSchema = z
  .object({ decision: z.enum(['approve', 'reject']), notes: z.string().trim().max(1000).optional() })
  .refine((v) => v.decision !== 'reject' || (v.notes ?? '').length >= 3, { path: ['notes'], message: 'REASON_REQUIRED' });
export const publicDecisionSchema = z.object({ name: z.string().trim().min(2).max(160), reason: z.string().trim().max(1000).optional() });
