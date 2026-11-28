import { z } from 'zod';
import { qtyString } from './phase3-schemas';

const name = z.string().trim().min(1).max(300);
export const CHECKLIST_STAGES = ['preparation', 'departure', 'venue_setup', 'service', 'return', 'cleaning', 'equipment_inspection'] as const;
export const CHECKLIST_ITEM_TYPES = ['checkbox', 'quantity', 'text', 'photo', 'signature'] as const;

const templateItem = z.object({
  labelAr: name,
  labelEn: name,
  itemType: z.enum(CHECKLIST_ITEM_TYPES).default('checkbox'),
  isMandatory: z.boolean().default(true),
  requiresManagerApproval: z.boolean().default(false),
});
export const checklistTemplateSchema = z.object({
  code: z.string().trim().min(2).max(60).regex(/^[a-z0-9_-]+$/),
  cartTypeId: z.uuid().optional().nullable(),
  stage: z.enum(CHECKLIST_STAGES),
  nameAr: name,
  nameEn: name,
  items: z.array(templateItem).min(1).max(100),
});
export const checklistVersionSchema = z.object({ items: z.array(templateItem).min(1).max(100) });

/** Value recorded when completing a checklist item (shape depends on the item type). */
export const completeItemSchema = z.object({
  checked: z.boolean().optional(),
  quantity: qtyString.optional(),
  text: z.string().trim().max(2000).optional(),
  attachmentId: z.uuid().optional().nullable(),
  note: z.string().trim().max(500).optional(),
});

export const issueMaterialsSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(100),
  kind: z.enum(['planned', 'additional']).default('planned'),
  /** Additional issuance: explicit products & quantities (inventory unit). Planned issuance ignores this. */
  lines: z.array(z.object({ productId: z.uuid(), quantity: qtyString })).max(100).default([]),
});

export const returnMaterialsSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(100),
  lines: z
    .array(
      z.object({
        materialLineId: z.uuid(),
        returnedUsable: qtyString.default('0'),
        quarantined: qtyString.default('0'),
        consumed: qtyString.default('0'),
        wasted: qtyString.default('0'),
        damaged: qtyString.default('0'),
        missing: qtyString.default('0'),
        foodSafetyStatus: z.enum(['safe_reusable', 'quarantine', 'unsafe_waste']).optional().nullable(),
        nothingRemainingConfirmed: z.boolean().default(false),
        notes: z.string().trim().max(500).optional(),
      }),
    )
    .min(1)
    .max(200),
});

export const EXECUTION_EVENTS = ['departed', 'arrived', 'setup_completed', 'service_started', 'service_ended', 'returning', 'returned'] as const;
export const executionEventSchema = z.object({ event: z.enum(EXECUTION_EVENTS), at: z.iso.datetime({ offset: true }).optional(), notes: z.string().trim().max(1000).optional() });
export const executionNotesSchema = z.object({ incidentNotes: z.string().trim().max(4000).optional(), additionalHours: z.string().regex(/^\d{1,2}(\.\d{1,2})?$/).optional() });
