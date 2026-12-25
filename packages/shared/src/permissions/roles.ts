import { PERMISSION_KEYS, type PermissionKey } from './catalog';

/**
 * Role tiers drive the privileged-account rules of Section 0.3:
 *  - owner:   sole wildcard tier. Only owners may create/modify/disable owner- or manager-tier accounts.
 *  - manager: may manage staff-tier accounts only (when holding the relevant keys). Never peers or owners.
 *  - staff:   regular employees.
 * The tier is stored per role in the database (roles.tier) and is editable only by an Owner.
 */
export const ROLE_TIERS = ['owner', 'manager', 'staff'] as const;
export type RoleTier = (typeof ROLE_TIERS)[number];

export const TIER_RANK: Record<RoleTier, number> = { owner: 3, manager: 2, staff: 1 };

export interface RoleTemplate {
  readonly key: string;
  readonly tier: RoleTier;
  readonly wildcard: boolean;
  readonly sortOrder: number;
  readonly ar: string;
  readonly en: string;
  readonly descriptionAr: string;
  readonly descriptionEn: string;
  /** Patterns: exact key, `module.*` prefix, or `*` (all). */
  readonly include: readonly string[];
  readonly exclude?: readonly string[];
}

// The operations-figures key only unlocks figures whose own data key the role also holds (no data is widened).
const SELF_SERVICE = ['dashboard.view', 'dashboard.kpis.operations.view', 'tasks.view_own', 'attendance.record_own', 'leave.request'];

/**
 * DEFAULT role templates. These seed the database the FIRST time a role is created.
 * After that, role permissions are owned by the database and edited through the admin UI.
 * Newly added catalog keys are granted to the roles whose template includes them (see db sync).
 */
export const ROLE_TEMPLATES: readonly RoleTemplate[] = [
  {
    key: 'owner',
    tier: 'owner',
    wildcard: true,
    sortOrder: 1,
    ar: 'المالك / المدير الأعلى',
    en: 'Owner / Super Admin',
    descriptionAr: 'صلاحيات كاملة ضمنياً. الوحيد القادر على إدارة حسابات المالك والمدراء.',
    descriptionEn: 'Implicit full access. The only role that can manage Owner and Manager accounts.',
    include: ['*'],
  },
  {
    key: 'general_manager',
    tier: 'manager',
    wildcard: false,
    sortOrder: 2,
    ar: 'المدير العام',
    en: 'General Manager',
    descriptionAr: 'إدارة شاملة للعمليات والمالية والموظفين، دون التحكم بحسابات المدراء الآخرين أو المالك.',
    descriptionEn: 'Full business management, without control over other managers or the owner.',
    include: ['*'],
    // Decision B2 (owner, 2026-11-28): closing fiscal periods and approving write-offs stay with the Owner.
    exclude: ['accounting.periods.manage', 'receivables.write_off.approve'],
  },
  {
    key: 'sales_cs',
    tier: 'staff',
    wildcard: false,
    sortOrder: 3,
    ar: 'المبيعات وخدمة العملاء',
    en: 'Sales & Customer Service',
    descriptionAr: 'العملاء والاستفسارات وعروض الأسعار والحجوزات.',
    descriptionEn: 'Customers, inquiries, quotations and bookings.',
    include: [
      ...SELF_SERVICE,
      'customers.*',
      'inquiries.*',
      'communications.*',
      'carts.types.view',
      'carts.units.view',
      'calendar.view',
      'calendar.availability.view',
      'reservations.view',
      'reservations.create',
      'orders.view',
      'orders.create',
      'orders.edit',
      'orders.reschedule',
      'products.view',
      'packages.view',
      'quotations.*',
      'pricing.discount.apply',
      'feedback.view',
      'feedback.request',
      'complaints.*',
      'website.submissions.view',
      'notifications.whatsapp.send',
      'notifications.whatsapp.resend',
      'tasks.create',
    ],
    exclude: ['customers.archive', 'customers.merge', 'customers.export'],
  },
  {
    key: 'operations_manager',
    tier: 'manager',
    wildcard: false,
    sortOrder: 4,
    ar: 'مدير العمليات',
    en: 'Operations Manager',
    descriptionAr: 'العربات والجدولة والتحضير والتنفيذ والتسوية والنقل والفرق.',
    descriptionEn: 'Carts, scheduling, preparation, execution, reconciliation, transport and crews.',
    include: [
      ...SELF_SERVICE,
      'customers.view',
      'customers.view_contact',
      'inquiries.view',
      'communications.view',
      'carts.*',
      'calendar.view',
      'calendar.availability.view',
      'reservations.*',
      'orders.*',
      'products.view',
      'packages.view',
      'recipes.*',
      'quotations.view',
      'approvals.view',
      'inventory.view',
      'inventory.reservations.manage',
      'purchasing.view',
      'purchasing.requests.view',
      'purchasing.requests.create',
      'events.*',
      'checklists.*',
      'employees.view',
      'attendance.view',
      'attendance.manage',
      'leave.approve',
      'assignments.*',
      'transportation.*',
      'assets.view',
      'assets.maintenance.manage',
      'tasks.*',
      'lookups.manage',
      'feedback.view',
      'complaints.*',
      'reports.operations.view',
      'reports.customer_satisfaction.view',
    ],
    exclude: ['orders.view_financials'],
  },
  {
    key: 'warehouse_keeper',
    tier: 'staff',
    wildcard: false,
    sortOrder: 5,
    ar: 'أمين المستودع',
    en: 'Warehouse Keeper',
    descriptionAr: 'الاستلام والصرف والمرتجعات والجرد والمخزون المحجور.',
    descriptionEn: 'Receiving, issuing, returns, stock counts and quarantine.',
    include: [
      ...SELF_SERVICE,
      'calendar.view',
      'calendar.availability.view',
      'orders.view',
      'products.view',
      'suppliers.view',
      'purchasing.view',
      'purchasing.requests.view',
      'purchasing.requests.create',
      'purchasing.receipts.create',
      'inventory.view',
      'inventory.adjust',
      'inventory.counts.manage',
      'inventory.reservations.manage',
      'inventory.quarantine.manage',
      'events.view',
      'events.materials.issue',
      'events.materials.return',
      'checklists.complete',
      'reports.inventory.view',
    ],
  },
  {
    key: 'accountant',
    tier: 'staff',
    wildcard: false,
    sortOrder: 6,
    ar: 'المحاسب',
    en: 'Accountant',
    descriptionAr: 'الحسابات والفواتير والمدفوعات والذمم والتقارير المالية.',
    descriptionEn: 'Accounting, invoices, payments, receivables, payables and financial reports.',
    include: [
      ...SELF_SERVICE,
      'customers.view',
      'customers.view_contact',
      'orders.view',
      'orders.view_financials',
      'products.view',
      'products.view_cost',
      'pricing.view_costs',
      'pricing.view_margins',
      'suppliers.view',
      'purchasing.view',
      'purchasing.requests.view',
      'purchasing.invoices.create',
      'inventory.view',
      'inventory.view_valuation',
      'accounting.*',
      'invoices.*',
      'payments.*',
      'receivables.*',
      'payables.*',
      'payroll.view',
      'assets.view',
      'assets.depreciation.run',
      'reports.financial.*',
      'dashboard.kpis.financial.view',
      'reports.sales.view',
      'reports.event_profitability.view',
      'reports.assets.view',
      'reports.budget.view',
      'reports.export',
      'approvals.view',
    ],
    exclude: ['accounting.periods.manage', 'receivables.write_off.approve'],
  },
  {
    key: 'hr_officer',
    tier: 'staff',
    wildcard: false,
    sortOrder: 7,
    ar: 'مسؤول الموارد البشرية',
    en: 'HR Officer',
    descriptionAr: 'بيانات الموظفين والحضور والإجازات والرواتب.',
    descriptionEn: 'Employee records, attendance, leave and payroll.',
    include: [
      ...SELF_SERVICE,
      'users.view',
      'employees.*',
      'attendance.*',
      'leave.*',
      'payroll.view',
      'payroll.run',
      'payroll.advances.manage',
      'assignments.view',
      'tasks.create',
    ],
  },
  {
    key: 'event_supervisor',
    tier: 'staff',
    wildcard: false,
    sortOrder: 8,
    ar: 'مشرف المناسبة',
    en: 'Event Supervisor',
    descriptionAr: 'قيادة فريق المناسبة والتنفيذ والمرتجعات.',
    descriptionEn: 'Leads the event crew, execution and returns.',
    include: [
      ...SELF_SERVICE,
      'customers.view',
      'calendar.view',
      'calendar.availability.view',
      'orders.view',
      'events.view',
      'events.prepare',
      'events.supplies.view',
      'events.execution.record',
      'events.materials.return',
      'checklists.complete',
      'assignments.view',
      'transportation.view',
      'complaints.view',
      'tasks.create',
    ],
  },
  {
    key: 'event_employee',
    tier: 'staff',
    wildcard: false,
    sortOrder: 9,
    ar: 'موظف مناسبات',
    en: 'Event Employee',
    descriptionAr: 'تنفيذ المهام وقوائم التحقق المسندة.',
    descriptionEn: 'Completes assigned tasks and checklists.',
    include: [...SELF_SERVICE, 'events.view', 'checklists.complete'],
  },
  {
    key: 'driver',
    tier: 'staff',
    wildcard: false,
    sortOrder: 10,
    ar: 'السائق',
    en: 'Driver',
    descriptionAr: 'مهام النقل وقوائم التحميل.',
    descriptionEn: 'Transport assignments and loading checklists.',
    include: [...SELF_SERVICE, 'events.view', 'transportation.view', 'checklists.complete'],
  },
];

function matches(pattern: string, key: string): boolean {
  if (pattern === '*') return true;
  if (pattern.endsWith('.*')) return key.startsWith(pattern.slice(0, -1));
  return pattern === key;
}

/** Expand a template's include/exclude patterns into the explicit, sorted list of catalog keys. */
export function expandTemplate(template: Pick<RoleTemplate, 'include' | 'exclude'>): PermissionKey[] {
  const out = PERMISSION_KEYS.filter(
    (key) =>
      template.include.some((pat) => matches(pat, key)) &&
      !(template.exclude ?? []).some((pat) => matches(pat, key)),
  );
  return [...out].sort();
}

/** Patterns that match no catalog key are almost always typos — tests assert this list is empty. */
export function unmatchedTemplatePatterns(): { role: string; pattern: string }[] {
  const problems: { role: string; pattern: string }[] = [];
  for (const t of ROLE_TEMPLATES) {
    for (const pat of [...t.include, ...(t.exclude ?? [])]) {
      if (!PERMISSION_KEYS.some((k) => matches(pat, k))) problems.push({ role: t.key, pattern: pat });
    }
  }
  return problems;
}
