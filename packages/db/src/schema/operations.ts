/**
 * DOMAIN F — HR & payroll, transportation, fixed assets & maintenance, tasks (Phase 7).
 * Accounting postings link to these records through journal_entries.source_type/source_id (domain G).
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
  smallint,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, deletedAt, money, pk, tstz, updatedAt } from './_columns';
import { cartUnits, orders, resourceReservations } from './booking';
import { attachments, roles, users } from './core';

export const employmentStatus = pgEnum('employment_status', ['active', 'on_leave', 'suspended', 'terminated']);
export const compensationType = pgEnum('compensation_type', ['monthly_salary', 'hourly_wage', 'per_event']);
export const compensationItemKind = pgEnum('compensation_item_kind', ['allowance', 'deduction']);
export const leaveType = pgEnum('leave_type', ['annual', 'sick', 'unpaid', 'other']);
export const requestStatus = pgEnum('request_status', ['pending', 'approved', 'rejected', 'cancelled']);
export const payrollStatus = pgEnum('payroll_status', ['draft', 'calculated', 'approved', 'posted', 'cancelled']);
export const advanceStatus = pgEnum('advance_status', ['open', 'repaid', 'written_off']);
export const vehicleOwnership = pgEnum('vehicle_ownership', ['company', 'outsourced']);
export const vehicleStatus = pgEnum('vehicle_status', ['available', 'in_use', 'under_maintenance', 'retired']);
export const depreciationMethod = pgEnum('depreciation_method', ['straight_line']);
export const assetStatus = pgEnum('asset_status', ['active', 'under_maintenance', 'disposed']);
export const maintenanceKind = pgEnum('maintenance_kind', ['preventive', 'corrective', 'damage_repair']);
export const taskStatus = pgEnum('task_status', ['todo', 'in_progress', 'waiting', 'completed', 'cancelled']);
export const taskPriority = pgEnum('task_priority', ['low', 'normal', 'high', 'urgent']);
export const taskKind = pgEnum('task_kind', ['general', 'event', 'employee', 'maintenance', 'customer_follow_up', 'collection']);

export const employees = pgTable(
  'employees',
  {
    id: pk(),
    code: text('code').notNull(),
    userId: uuid('user_id').references(() => users.id),
    fullName: text('full_name').notNull(),
    phone: text('phone'),
    email: text('email'),
    position: text('position'),
    employmentStatus: employmentStatus('employment_status').notNull().default('active'),
    employmentDate: date('employment_date'),
    terminationDate: date('termination_date'),
    compensationType: compensationType('compensation_type').notNull(),
    /** CONFIDENTIAL — gated by employees.view_compensation. */
    baseSalary: money('base_salary'),
    hourlyRate: money('hourly_rate'),
    perEventRate: money('per_event_rate'),
    emergencyContactName: text('emergency_contact_name'),
    emergencyContactPhone: text('emergency_contact_phone'),
    notes: text('notes'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [
    uniqueIndex('employees_code_uq').on(t.code),
    uniqueIndex('employees_user_uq').on(t.userId).where(sql`${t.userId} IS NOT NULL`),
    check('employees_rates_nonneg', sql`coalesce(${t.baseSalary}, 0) >= 0 AND coalesce(${t.hourlyRate}, 0) >= 0 AND coalesce(${t.perEventRate}, 0) >= 0`),
  ],
);

export const employeeCompensationItems = pgTable(
  'employee_compensation_items',
  {
    id: pk(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    kind: compensationItemKind('kind').notNull(),
    name: text('name').notNull(),
    amount: money('amount').notNull(),
    isRecurring: boolean('is_recurring').notNull().default(true),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('employee_comp_items_emp_idx').on(t.employeeId), check('employee_comp_items_amount_pos', sql`${t.amount} > 0`)],
);

/** Documents live in the SENSITIVE bucket (Section 0.10) — see attachments.bucket. */
export const employeeDocuments = pgTable(
  'employee_documents',
  {
    id: pk(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    attachmentId: uuid('attachment_id')
      .notNull()
      .references(() => attachments.id),
    documentType: text('document_type').notNull(),
    expiresOn: date('expires_on'),
    createdAt: createdAt(),
    deletedAt: deletedAt(),
  },
  (t) => [index('employee_documents_emp_idx').on(t.employeeId)],
);

export const employeeRoles = pgTable(
  'employee_roles',
  {
    id: pk(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('employee_roles_uq').on(t.employeeId, t.roleId)],
);

export const attendanceRecords = pgTable(
  'attendance_records',
  {
    id: pk(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    workDate: date('work_date').notNull(),
    checkInAt: tstz('check_in_at'),
    checkOutAt: tstz('check_out_at'),
    source: text('source').notNull().default('manual'),
    notes: text('notes'),
    recordedBy: uuid('recorded_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('attendance_records_emp_date_idx').on(t.employeeId, t.workDate),
    check('attendance_records_window', sql`${t.checkOutAt} IS NULL OR ${t.checkInAt} IS NULL OR ${t.checkOutAt} > ${t.checkInAt}`),
  ],
);

export const shifts = pgTable(
  'shifts',
  {
    id: pk(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    startsAt: tstz('starts_at').notNull(),
    endsAt: tstz('ends_at').notNull(),
    orderId: uuid('order_id').references(() => orders.id),
    notes: text('notes'),
    createdAt: createdAt(),
  },
  (t) => [index('shifts_emp_idx').on(t.employeeId, t.startsAt), check('shifts_window', sql`${t.endsAt} > ${t.startsAt}`)],
);

export const timesheets = pgTable(
  'timesheets',
  {
    id: pk(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    periodStart: date('period_start').notNull(),
    periodEnd: date('period_end').notNull(),
    status: requestStatus('status').notNull().default('pending'),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: tstz('approved_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('timesheets_uq').on(t.employeeId, t.periodStart), check('timesheets_period', sql`${t.periodEnd} >= ${t.periodStart}`)],
);

export const timesheetEntries = pgTable(
  'timesheet_entries',
  {
    id: pk(),
    timesheetId: uuid('timesheet_id')
      .notNull()
      .references(() => timesheets.id),
    workDate: date('work_date').notNull(),
    orderId: uuid('order_id').references(() => orders.id),
    regularHours: numeric('regular_hours', { precision: 6, scale: 2 }).notNull().default('0'),
    overtimeHours: numeric('overtime_hours', { precision: 6, scale: 2 }).notNull().default('0'),
    notes: text('notes'),
  },
  (t) => [index('timesheet_entries_ts_idx').on(t.timesheetId), check('timesheet_entries_hours', sql`${t.regularHours} >= 0 AND ${t.overtimeHours} >= 0`)],
);

/** Staff assigned to an event. Conflicts are blocked via a linked resource_reservations row (resource_type = employee). */
export const eventAssignments = pgTable(
  'event_assignments',
  {
    id: pk(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    assignmentRole: text('assignment_role').notNull(),
    reservationId: uuid('reservation_id').references(() => resourceReservations.id),
    /** Event-specific labor cost (per-event / hourly staff). Monthly-salaried staff use allocation, never double-counted. */
    laborCost: money('labor_cost'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    cancelledAt: tstz('cancelled_at'),
  },
  (t) => [
    uniqueIndex('event_assignments_uq').on(t.orderId, t.employeeId).where(sql`${t.cancelledAt} IS NULL`),
    index('event_assignments_emp_idx').on(t.employeeId),
  ],
);

export const leaveRequests = pgTable(
  'leave_requests',
  {
    id: pk(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    leaveType: leaveType('leave_type').notNull(),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    status: requestStatus('status').notNull().default('pending'),
    reason: text('reason'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: tstz('decided_at'),
    createdAt: createdAt(),
  },
  (t) => [index('leave_requests_emp_idx').on(t.employeeId), check('leave_requests_range', sql`${t.endDate} >= ${t.startDate}`)],
);

export const employeeAdvances = pgTable(
  'employee_advances',
  {
    id: pk(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    amount: money('amount').notNull(),
    repaidAmount: money('repaid_amount').notNull().default('0'),
    issuedOn: date('issued_on').notNull(),
    status: advanceStatus('status').notNull().default('open'),
    notes: text('notes'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('employee_advances_emp_idx').on(t.employeeId),
    check('employee_advances_amounts', sql`${t.amount} > 0 AND ${t.repaidAmount} >= 0 AND ${t.repaidAmount} <= ${t.amount}`),
  ],
);

export const payrollRuns = pgTable(
  'payroll_runs',
  {
    id: pk(),
    number: text('number').notNull(),
    periodStart: date('period_start').notNull(),
    periodEnd: date('period_end').notNull(),
    status: payrollStatus('status').notNull().default('draft'),
    approvedBy: uuid('approved_by').references(() => users.id),
    approvedAt: tstz('approved_at'),
    postedAt: tstz('posted_at'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('payroll_runs_number_uq').on(t.number), uniqueIndex('payroll_runs_period_uq').on(t.periodStart, t.periodEnd).where(sql`${t.status} <> 'cancelled'`)],
);

export const payrollLines = pgTable(
  'payroll_lines',
  {
    id: pk(),
    payrollRunId: uuid('payroll_run_id')
      .notNull()
      .references(() => payrollRuns.id),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    grossPay: money('gross_pay').notNull(),
    allowances: money('allowances').notNull().default('0'),
    overtimePay: money('overtime_pay').notNull().default('0'),
    deductions: money('deductions').notNull().default('0'),
    advancesRecovered: money('advances_recovered').notNull().default('0'),
    netPay: money('net_pay').notNull(),
    /** Portion already charged to events as direct labor — excluded from overhead to avoid double counting. */
    eventLaborAllocated: money('event_labor_allocated').notNull().default('0'),
  },
  (t) => [uniqueIndex('payroll_lines_uq').on(t.payrollRunId, t.employeeId)],
);

export const employeePayments = pgTable(
  'employee_payments',
  {
    id: pk(),
    number: text('number').notNull(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    payrollRunId: uuid('payroll_run_id').references(() => payrollRuns.id),
    amount: money('amount').notNull(),
    paidOn: date('paid_on').notNull(),
    reference: text('reference'),
    idempotencyKey: text('idempotency_key').notNull(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('employee_payments_number_uq').on(t.number),
    uniqueIndex('employee_payments_idem_uq').on(t.idempotencyKey),
    check('employee_payments_amount_pos', sql`${t.amount} > 0`),
  ],
);

export const performanceRecords = pgTable(
  'performance_records',
  {
    id: pk(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id),
    orderId: uuid('order_id').references(() => orders.id),
    rating: smallint('rating'),
    notes: text('notes').notNull(),
    recordedBy: uuid('recorded_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('performance_records_emp_idx').on(t.employeeId), check('performance_records_rating', sql`${t.rating} IS NULL OR ${t.rating} BETWEEN 1 AND 5`)],
);

export const transportProviders = pgTable('transport_providers', {
  id: pk(),
  name: text('name').notNull(),
  phone: text('phone'),
  notes: text('notes'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  deletedAt: deletedAt(),
});

export const vehicles = pgTable(
  'vehicles',
  {
    id: pk(),
    code: text('code').notNull(),
    plateNumber: text('plate_number'),
    makeModel: text('make_model'),
    ownership: vehicleOwnership('ownership').notNull().default('company'),
    providerId: uuid('provider_id').references(() => transportProviders.id),
    capacityNotes: text('capacity_notes'),
    status: vehicleStatus('status').notNull().default('available'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [uniqueIndex('vehicles_code_uq').on(t.code)],
);

export const transportationAssignments = pgTable(
  'transportation_assignments',
  {
    id: pk(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    vehicleId: uuid('vehicle_id').references(() => vehicles.id),
    providerId: uuid('provider_id').references(() => transportProviders.id),
    driverEmployeeId: uuid('driver_employee_id').references(() => employees.id),
    reservationId: uuid('reservation_id').references(() => resourceReservations.id),
    plannedDepartureAt: tstz('planned_departure_at'),
    plannedReturnAt: tstz('planned_return_at'),
    actualDepartureAt: tstz('actual_departure_at'),
    actualReturnAt: tstz('actual_return_at'),
    distanceKm: numeric('distance_km', { precision: 8, scale: 2 }),
    fuelCost: money('fuel_cost').notNull().default('0'),
    deliveryCost: money('delivery_cost').notNull().default('0'),
    otherCost: money('other_cost').notNull().default('0'),
    notes: text('notes'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('transportation_assignments_order_idx').on(t.orderId),
    check('transportation_assignments_costs', sql`${t.fuelCost} >= 0 AND ${t.deliveryCost} >= 0 AND ${t.otherCost} >= 0`),
  ],
);

export const assetCategories = pgTable(
  'asset_categories',
  {
    id: pk(),
    code: text('code').notNull(),
    nameAr: text('name_ar').notNull(),
    nameEn: text('name_en').notNull(),
    defaultUsefulLifeMonths: integer('default_useful_life_months').notNull(),
    depreciationMethod: depreciationMethod('depreciation_method').notNull().default('straight_line'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('asset_categories_code_uq').on(t.code)],
);

export const fixedAssets = pgTable(
  'fixed_assets',
  {
    id: pk(),
    assetCode: text('asset_code').notNull(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => assetCategories.id),
    name: text('name').notNull(),
    cartUnitId: uuid('cart_unit_id').references(() => cartUnits.id),
    vehicleId: uuid('vehicle_id').references(() => vehicles.id),
    purchaseDate: date('purchase_date').notNull(),
    acquisitionCost: money('acquisition_cost').notNull(),
    usefulLifeMonths: integer('useful_life_months').notNull(),
    residualValue: money('residual_value').notNull().default('0'),
    depreciationMethod: depreciationMethod('depreciation_method').notNull().default('straight_line'),
    accumulatedDepreciation: money('accumulated_depreciation').notNull().default('0'),
    condition: text('condition'),
    custodianEmployeeId: uuid('custodian_employee_id').references(() => employees.id),
    location: text('location'),
    status: assetStatus('status').notNull().default('active'),
    disposedOn: date('disposed_on'),
    disposalProceeds: money('disposal_proceeds'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [
    uniqueIndex('fixed_assets_code_uq').on(t.assetCode),
    uniqueIndex('fixed_assets_cart_unit_uq').on(t.cartUnitId).where(sql`${t.cartUnitId} IS NOT NULL`),
    check('fixed_assets_values', sql`${t.acquisitionCost} >= 0 AND ${t.residualValue} >= 0 AND ${t.residualValue} <= ${t.acquisitionCost} AND ${t.usefulLifeMonths} > 0`),
    check('fixed_assets_accum_le_base', sql`${t.accumulatedDepreciation} >= 0 AND ${t.accumulatedDepreciation} <= ${t.acquisitionCost} - ${t.residualValue}`),
  ],
);

export const maintenanceSchedules = pgTable(
  'maintenance_schedules',
  {
    id: pk(),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => fixedAssets.id),
    title: text('title').notNull(),
    intervalDays: integer('interval_days').notNull(),
    nextDueOn: date('next_due_on').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index('maintenance_schedules_due_idx').on(t.nextDueOn), check('maintenance_schedules_interval', sql`${t.intervalDays} > 0`)],
);

export const maintenanceRecords = pgTable(
  'maintenance_records',
  {
    id: pk(),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => fixedAssets.id),
    kind: maintenanceKind('kind').notNull(),
    description: text('description').notNull(),
    reportedAt: tstz('reported_at').notNull().defaultNow(),
    reportedBy: uuid('reported_by').references(() => users.id),
    relatedOrderId: uuid('related_order_id').references(() => orders.id),
    completedAt: tstz('completed_at'),
    vendor: text('vendor'),
    cost: money('cost').notNull().default('0'),
    createdAt: createdAt(),
  },
  (t) => [index('maintenance_records_asset_idx').on(t.assetId), check('maintenance_records_cost', sql`${t.cost} >= 0`)],
);

export const assetTransfers = pgTable(
  'asset_transfers',
  {
    id: pk(),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => fixedAssets.id),
    fromLocation: text('from_location'),
    toLocation: text('to_location'),
    fromCustodianId: uuid('from_custodian_id').references(() => employees.id),
    toCustodianId: uuid('to_custodian_id').references(() => employees.id),
    transferredAt: tstz('transferred_at').notNull().defaultNow(),
    transferredBy: uuid('transferred_by').references(() => users.id),
    notes: text('notes'),
  },
  (t) => [index('asset_transfers_asset_idx').on(t.assetId)],
);

export const depreciationRuns = pgTable(
  'depreciation_runs',
  {
    id: pk(),
    /** Period month, first day (YYYY-MM-01). */
    periodMonth: date('period_month').notNull(),
    status: payrollStatus('status').notNull().default('draft'),
    postedAt: tstz('posted_at'),
    postedBy: uuid('posted_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('depreciation_runs_period_uq').on(t.periodMonth).where(sql`${t.status} <> 'cancelled'`)],
);

export const depreciationEntries = pgTable(
  'depreciation_entries',
  {
    id: pk(),
    runId: uuid('run_id')
      .notNull()
      .references(() => depreciationRuns.id),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => fixedAssets.id),
    amount: money('amount').notNull(),
  },
  (t) => [uniqueIndex('depreciation_entries_uq').on(t.runId, t.assetId), check('depreciation_entries_amount', sql`${t.amount} >= 0`)],
);

export const recurringTaskDefinitions = pgTable('recurring_task_definitions', {
  id: pk(),
  title: text('title').notNull(),
  description: text('description'),
  kind: taskKind('kind').notNull().default('general'),
  /** iCalendar RRULE, evaluated in Asia/Amman by the scheduled worker. */
  rrule: text('rrule').notNull(),
  assignedUserId: uuid('assigned_user_id').references(() => users.id),
  priority: taskPriority('priority').notNull().default('normal'),
  nextRunAt: tstz('next_run_at'),
  isActive: boolean('is_active').notNull().default(true),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Tasks auto-generated when an order enters a workflow stage. */
export const workflowTaskTemplates = pgTable('workflow_task_templates', {
  id: pk(),
  triggerStatus: text('trigger_status').notNull(),
  titleAr: text('title_ar').notNull(),
  titleEn: text('title_en').notNull(),
  descriptionAr: text('description_ar'),
  descriptionEn: text('description_en'),
  assigneeRoleId: uuid('assignee_role_id').references(() => roles.id),
  dueOffsetMinutes: integer('due_offset_minutes').notNull().default(0),
  isMandatory: boolean('is_mandatory').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const tasks = pgTable(
  'tasks',
  {
    id: pk(),
    title: text('title').notNull(),
    description: text('description'),
    kind: taskKind('kind').notNull().default('general'),
    status: taskStatus('status').notNull().default('todo'),
    priority: taskPriority('priority').notNull().default('normal'),
    assignedUserId: uuid('assigned_user_id').references(() => users.id),
    relatedType: text('related_type'),
    relatedId: uuid('related_id'),
    orderId: uuid('order_id').references(() => orders.id),
    /** Mandatory tasks block closing the related event. */
    isMandatory: boolean('is_mandatory').notNull().default(false),
    startAt: tstz('start_at'),
    dueAt: tstz('due_at'),
    completedAt: tstz('completed_at'),
    recurringDefinitionId: uuid('recurring_definition_id').references(() => recurringTaskDefinitions.id),
    workflowTemplateId: uuid('workflow_template_id').references(() => workflowTaskTemplates.id),
    /** Prevents duplicate auto-generated tasks. */
    dedupeKey: text('dedupe_key'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('tasks_assignee_idx').on(t.assignedUserId, t.status),
    index('tasks_order_idx').on(t.orderId),
    index('tasks_due_idx').on(t.dueAt),
    uniqueIndex('tasks_dedupe_uq').on(t.dedupeKey).where(sql`${t.dedupeKey} IS NOT NULL`),
  ],
);

export const taskChecklistItems = pgTable(
  'task_checklist_items',
  {
    id: pk(),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id),
    label: text('label').notNull(),
    isDone: boolean('is_done').notNull().default(false),
    doneBy: uuid('done_by').references(() => users.id),
    doneAt: tstz('done_at'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [index('task_checklist_items_task_idx').on(t.taskId)],
);

export const taskComments = pgTable(
  'task_comments',
  {
    id: pk(),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id),
    userId: uuid('user_id').references(() => users.id),
    body: text('body').notNull(),
    attachmentId: uuid('attachment_id').references(() => attachments.id),
    createdAt: createdAt(),
  },
  (t) => [index('task_comments_task_idx').on(t.taskId)],
);
