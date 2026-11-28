import { z } from 'zod';
import { moneyString } from './phase3-schemas';

const text = (max: number) => z.string().trim().max(max);
const day = z.iso.date();
const dt = z.iso.datetime({ offset: true });

export const COMPENSATION_TYPES = ['monthly_salary', 'hourly_wage', 'per_event'] as const;
export const EMPLOYMENT_STATUSES = ['active', 'on_leave', 'suspended', 'terminated'] as const;
export const employeeInputSchema = z.object({
  code: z.string().trim().regex(/^[A-Za-z0-9_-]{2,30}$/),
  fullName: text(200).min(2),
  userId: z.uuid().nullable().optional(),
  phone: text(32).optional(),
  email: z.union([z.literal(''), z.email()]).optional(),
  position: text(120).optional(),
  employmentDate: day.nullable().optional(),
  compensationType: z.enum(COMPENSATION_TYPES),
  /** Confidential — only accepted from holders of employees.view_compensation. */
  baseSalary: moneyString.nullable().optional(),
  hourlyRate: moneyString.nullable().optional(),
  perEventRate: moneyString.nullable().optional(),
  emergencyContactName: text(200).optional(),
  emergencyContactPhone: text(32).optional(),
  notes: text(2000).optional(),
});
export const employeeUpdateSchema = employeeInputSchema.partial().extend({
  employmentStatus: z.enum(EMPLOYMENT_STATUSES).optional(),
  terminationDate: day.nullable().optional(),
  reason: text(500).optional(),
});
export const compensationItemSchema = z.object({ kind: z.enum(['allowance', 'deduction']), name: text(120).min(2), amount: moneyString, isRecurring: z.boolean().default(true) });

export const DOCUMENT_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;
export const documentUploadSchema = z.object({
  documentType: text(60).min(2),
  filename: text(200).min(1),
  mimeType: z.enum(DOCUMENT_MIME_TYPES),
  /** Base64 file content (JSON-only bodies keep the CSRF rules simple). */
  contentBase64: z.string().max(Math.ceil((MAX_DOCUMENT_BYTES * 4) / 3) + 8),
  expiresOn: day.nullable().optional(),
});

export const attendanceSchema = z.object({ employeeId: z.uuid(), workDate: day, checkInAt: dt.nullable().optional(), checkOutAt: dt.nullable().optional(), notes: text(500).optional() });
export const leaveRequestSchema = z.object({ employeeId: z.uuid().optional(), leaveType: z.enum(['annual', 'sick', 'unpaid', 'other']), startDate: day, endDate: day, reason: text(500).optional() });
export const assignmentSchema = z.object({ employeeId: z.uuid(), assignmentRole: text(60).min(2), laborCost: moneyString.nullable().optional() });
export const advanceSchema = z.object({ idempotencyKey: z.string().trim().min(8).max(100), employeeId: z.uuid(), amount: moneyString, issuedOn: day.optional(), paymentMethodId: z.uuid(), notes: text(500).optional() });
export const payrollRunSchema = z.object({ periodStart: day, periodEnd: day });
export const payrollPaySchema = z.object({ idempotencyKey: z.string().trim().min(8).max(100), paymentMethodId: z.uuid(), paidOn: day.optional() });

export const providerSchema = z.object({ name: text(200).min(2), phone: text(32).optional(), notes: text(1000).optional(), isActive: z.boolean().default(true) });
export const vehicleSchema = z.object({ code: z.string().trim().regex(/^[A-Za-z0-9_-]{2,30}$/), plateNumber: text(30).optional(), makeModel: text(120).optional(), ownership: z.enum(['company', 'outsourced']).default('company'), providerId: z.uuid().nullable().optional(), capacityNotes: text(500).optional() });
export const vehicleStatusSchema = z.object({ status: z.enum(['available', 'in_use', 'under_maintenance', 'retired']), reason: text(500).min(3) });
export const transportAssignmentSchema = z.object({
  vehicleId: z.uuid().nullable().optional(),
  providerId: z.uuid().nullable().optional(),
  driverEmployeeId: z.uuid().nullable().optional(),
  plannedDepartureAt: dt.nullable().optional(),
  plannedReturnAt: dt.nullable().optional(),
  notes: text(1000).optional(),
});
export const transportUpdateSchema = z.object({ actualDepartureAt: dt.nullable().optional(), actualReturnAt: dt.nullable().optional(), distanceKm: z.string().regex(/^\d{1,6}(\.\d{1,2})?$/).nullable().optional(), fuelCost: moneyString.optional(), deliveryCost: moneyString.optional(), otherCost: moneyString.optional(), notes: text(1000).optional() });

export const assetCategorySchema = z.object({ code: z.string().trim().regex(/^[a-z0-9_-]{2,40}$/), nameAr: text(120).min(1), nameEn: text(120).min(1), defaultUsefulLifeMonths: z.number().int().min(1).max(600) });
export const ASSET_FUNDING = ['opening_balance_equity', 'accounts_payable', 'cash', 'bank'] as const;
export const assetSchema = z.object({
  assetCode: z.string().trim().regex(/^[A-Za-z0-9_-]{2,40}$/),
  categoryId: z.uuid(),
  name: text(200).min(2),
  cartUnitId: z.uuid().nullable().optional(),
  vehicleId: z.uuid().nullable().optional(),
  purchaseDate: day,
  acquisitionCost: moneyString,
  usefulLifeMonths: z.number().int().min(1).max(600).optional(),
  residualValue: moneyString.default('0'),
  condition: text(200).optional(),
  custodianEmployeeId: z.uuid().nullable().optional(),
  location: text(200).optional(),
  /** Credit side of the acquisition entry (Dr fixed assets). */
  funding: z.enum(ASSET_FUNDING).default('opening_balance_equity'),
});
export const assetTransferSchema = z.object({ toLocation: text(200).optional(), toCustodianId: z.uuid().nullable().optional(), notes: text(500).optional() });
export const assetDisposalSchema = z.object({ disposedOn: day, proceeds: moneyString.default('0'), reason: text(500).min(3) });
export const maintenanceRecordSchema = z.object({ kind: z.enum(['preventive', 'corrective', 'damage_repair']), description: text(1000).min(3), relatedOrderId: z.uuid().nullable().optional(), vendor: text(200).optional(), cost: moneyString.default('0'), completed: z.boolean().default(false) });
export const maintenanceScheduleSchema = z.object({ title: text(200).min(2), intervalDays: z.number().int().min(1).max(3650), nextDueOn: day });
export const depreciationRunSchema = z.object({ periodMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });

export const TASK_STATUSES = ['todo', 'in_progress', 'waiting', 'completed', 'cancelled'] as const;
export const TASK_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export const TASK_KINDS = ['general', 'event', 'employee', 'maintenance', 'customer_follow_up', 'collection'] as const;
export const taskSchema = z.object({
  title: text(300).min(2),
  description: text(4000).optional(),
  kind: z.enum(TASK_KINDS).default('general'),
  priority: z.enum(TASK_PRIORITIES).default('normal'),
  assignedUserId: z.uuid().nullable().optional(),
  orderId: z.uuid().nullable().optional(),
  isMandatory: z.boolean().default(false),
  dueAt: dt.nullable().optional(),
  checklist: z.array(text(300).min(1)).max(50).default([]),
});
export const taskUpdateSchema = z.object({ status: z.enum(TASK_STATUSES).optional(), priority: z.enum(TASK_PRIORITIES).optional(), assignedUserId: z.uuid().nullable().optional(), dueAt: dt.nullable().optional(), title: text(300).min(2).optional(), description: text(4000).optional() });
export const taskCommentSchema = z.object({ body: text(4000).min(1) });
export const workflowTemplateSchema = z.object({ triggerStatus: z.string().trim().min(3).max(40), titleAr: text(300).min(2), titleEn: text(300).min(2), assigneeRoleId: z.uuid().nullable().optional(), dueOffsetMinutes: z.number().int().min(-60 * 24 * 60).max(60 * 24 * 60).default(0), isMandatory: z.boolean().default(false), isActive: z.boolean().default(true) });
