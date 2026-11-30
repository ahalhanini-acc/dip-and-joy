/**
 * CENTRAL PERMISSION CATALOG (Section 0.2 — "كل اشي بصلاحيات")
 *
 * - This is the single source of truth for every permission key in DIP & JOY.
 * - Every feature / action / screen / report must add its own key here and enforce it on the backend.
 * - Keys are NEVER removed. To retire a key, set `deprecated: true` (it stays in the DB, unassignable).
 *   `scripts/check-catalog.ts` + `catalog.lock.json` fail CI if the key count shrinks or a key disappears.
 * - `phase` = the implementation phase that introduces the guarded feature. Keys of future phases are
 *   catalogued now so role templates can be reviewed, but they guard nothing until that phase ships.
 * - Bump PERMISSION_CATALOG_VERSION whenever keys are added or changed.
 */

export const PERMISSION_CATALOG_VERSION = 11;

/** The phase currently implemented. Keys with phase <= this are "active". */
export const CURRENT_PHASE = 10;

export const PERMISSION_MODULES = {
  dashboard: { ar: 'لوحة التحكم', en: 'Dashboard' },
  users: { ar: 'المستخدمون', en: 'Users' },
  roles: { ar: 'الأدوار والصلاحيات', en: 'Roles & permissions' },
  sessions: { ar: 'الجلسات', en: 'Sessions' },
  audit: { ar: 'سجل التدقيق والدخول', en: 'Audit & login history' },
  settings: { ar: 'الإعدادات', en: 'Settings' },
  customers: { ar: 'العملاء', en: 'Customers' },
  inquiries: { ar: 'الاستفسارات', en: 'Inquiries' },
  communications: { ar: 'سجل التواصل', en: 'Communications' },
  carts: { ar: 'العربات', en: 'Carts' },
  calendar: { ar: 'التقويم والحجوزات', en: 'Calendar & reservations' },
  orders: { ar: 'الطلبات والمناسبات', en: 'Orders & events' },
  products: { ar: 'المنتجات', en: 'Products' },
  packages: { ar: 'الباقات', en: 'Packages' },
  recipes: { ar: 'الوصفات', en: 'Recipes' },
  pricing: { ar: 'التسعير', en: 'Pricing' },
  quotations: { ar: 'عروض الأسعار', en: 'Quotations' },
  approvals: { ar: 'الموافقات', en: 'Approvals' },
  suppliers: { ar: 'الموردون', en: 'Suppliers' },
  purchasing: { ar: 'المشتريات', en: 'Purchasing' },
  inventory: { ar: 'المستودع والمخزون', en: 'Warehouse & inventory' },
  events: { ar: 'تنفيذ المناسبات', en: 'Event execution' },
  checklists: { ar: 'قوائم التحقق', en: 'Checklists' },
  accounting: { ar: 'المحاسبة', en: 'Accounting' },
  invoices: { ar: 'الفواتير', en: 'Invoices' },
  payments: { ar: 'المدفوعات', en: 'Payments' },
  receivables: { ar: 'ذمم العملاء', en: 'Receivables' },
  payables: { ar: 'ذمم الموردين', en: 'Payables' },
  employees: { ar: 'الموظفون', en: 'Employees' },
  attendance: { ar: 'الحضور والدوام', en: 'Attendance' },
  leave: { ar: 'الإجازات', en: 'Leave' },
  payroll: { ar: 'الرواتب', en: 'Payroll' },
  assignments: { ar: 'تكليفات المناسبات', en: 'Event assignments' },
  transportation: { ar: 'النقل والمركبات', en: 'Transportation' },
  assets: { ar: 'الأصول والصيانة', en: 'Assets & maintenance' },
  tasks: { ar: 'المهام', en: 'Tasks' },
  website: { ar: 'الموقع الإلكتروني', en: 'Website' },
  feedback: { ar: 'التقييمات والشكاوى', en: 'Feedback & complaints' },
  notifications: { ar: 'الإشعارات وواتساب', en: 'Notifications & WhatsApp' },
  reports: { ar: 'التقارير', en: 'Reports' },
} as const;

export type PermissionModule = keyof typeof PERMISSION_MODULES;

export interface PermissionDef {
  readonly key: string;
  readonly module: PermissionModule;
  readonly phase: number;
  /** Grants access to financial, salary, margin, or sensitive personal data. Shown with a warning in the admin UI. */
  readonly sensitive?: boolean;
  readonly deprecated?: boolean;
  readonly ar: string;
  readonly en: string;
}

const p = <K extends string>(
  key: K,
  module: PermissionModule,
  phase: number,
  ar: string,
  en: string,
  opts: { sensitive?: boolean; deprecated?: boolean } = {},
) => ({ key, module, phase, ar, en, ...opts }) as const;

export const PERMISSIONS = [
  // ───────────── Phase 1 — system foundation ─────────────
  p('dashboard.view', 'dashboard', 1, 'عرض لوحة التحكم', 'View dashboard'),
  p('users.view', 'users', 1, 'عرض المستخدمين', 'View users'),
  p('users.create', 'users', 1, 'إنشاء مستخدمين', 'Create users'),
  p('users.edit', 'users', 1, 'تعديل بيانات المستخدمين وأدوارهم', 'Edit users and their roles'),
  p('users.deactivate', 'users', 1, 'تعطيل وتفعيل المستخدمين', 'Deactivate / reactivate users'),
  p('users.mfa.reset', 'users', 9, 'إعادة تعيين التحقق بخطوتين لمستخدم', 'Reset a user\'s two-step verification', { sensitive: true }),
  p('users.reset_password', 'users', 1, 'إعادة تعيين كلمات المرور', 'Reset user passwords', { sensitive: true }),
  p('users.permissions.manage', 'users', 1, 'إدارة الصلاحيات الفردية للمستخدمين', 'Manage per-user permission overrides', { sensitive: true }),
  p('roles.view', 'roles', 1, 'عرض الأدوار وكتالوج الصلاحيات', 'View roles and the permission catalog'),
  p('roles.manage', 'roles', 1, 'تعديل صلاحيات الأدوار', 'Edit role permission templates', { sensitive: true }),
  p('sessions.view', 'sessions', 1, 'عرض جلسات المستخدمين', 'View user sessions'),
  p('sessions.revoke', 'sessions', 1, 'إنهاء جلسات المستخدمين', 'Revoke user sessions'),
  p('audit.view', 'audit', 1, 'عرض سجل التدقيق', 'View audit log', { sensitive: true }),
  p('login_history.view', 'audit', 1, 'عرض سجل تسجيل الدخول', 'View login history'),
  p('settings.view', 'settings', 1, 'عرض إعدادات النظام', 'View system settings'),
  p('settings.edit', 'settings', 1, 'تعديل إعدادات النظام', 'Edit system settings', { sensitive: true }),

  // ───────────── Phase 2 — CRM, carts, calendar, booking ─────────────
  p('customers.view', 'customers', 2, 'عرض العملاء', 'View customers'),
  p('customers.view_contact', 'customers', 2, 'عرض بيانات الاتصال الحساسة للعملاء', 'View sensitive customer contact data', { sensitive: true }),
  p('customers.create', 'customers', 2, 'إضافة عملاء', 'Create customers'),
  p('customers.edit', 'customers', 2, 'تعديل العملاء', 'Edit customers'),
  p('customers.archive', 'customers', 2, 'أرشفة العملاء', 'Archive customers'),
  // DJ-AUDIT-0009: the merge feature was never built — deprecated (kept, unassignable) until it exists.
  p('customers.merge', 'customers', 2, 'دمج سجلات العملاء المكررة', 'Merge duplicate customers', { deprecated: true }),
  p('customers.export', 'customers', 2, 'تصدير بيانات العملاء', 'Export customer data', { sensitive: true }),
  p('inquiries.view', 'inquiries', 2, 'عرض الاستفسارات', 'View inquiries'),
  p('inquiries.create', 'inquiries', 2, 'إضافة استفسارات', 'Create inquiries'),
  p('inquiries.edit', 'inquiries', 2, 'تعديل الاستفسارات وحالاتها', 'Edit inquiries and status'),
  p('inquiries.assign', 'inquiries', 2, 'إسناد الاستفسارات للموظفين', 'Assign inquiries'),
  p('inquiries.convert', 'inquiries', 2, 'تحويل الاستفسار إلى طلب', 'Convert inquiry to order'),
  p('communications.view', 'communications', 2, 'عرض سجل التواصل', 'View communication history'),
  p('communications.create', 'communications', 2, 'تسجيل تواصل', 'Log communications'),
  p('carts.types.view', 'carts', 2, 'عرض أنواع العربات', 'View cart types'),
  p('carts.types.manage', 'carts', 2, 'إدارة أنواع العربات', 'Manage cart types'),
  p('carts.units.view', 'carts', 2, 'عرض العربات الفعلية', 'View physical carts'),
  p('carts.units.manage', 'carts', 2, 'إدارة العربات الفعلية', 'Manage physical carts'),
  p('carts.units.change_status', 'carts', 2, 'تغيير حالة العربة', 'Change cart status'),
  p('calendar.view', 'calendar', 2, 'عرض التقويم', 'View calendar'),
  p('reservations.view', 'calendar', 2, 'عرض الحجوزات', 'View reservations'),
  p('reservations.create', 'calendar', 2, 'إنشاء حجوزات وحجوزات مؤقتة', 'Create reservations and holds'),
  p('reservations.release', 'calendar', 2, 'إلغاء وتحرير الحجوزات', 'Release / cancel reservations'),
  p('orders.view', 'orders', 2, 'عرض الطلبات', 'View orders'),
  p('orders.view_financials', 'orders', 2, 'عرض المبالغ المالية للطلبات', 'View order financial amounts', { sensitive: true }),
  p('orders.create', 'orders', 2, 'إنشاء طلبات', 'Create orders'),
  p('orders.edit', 'orders', 2, 'تعديل الطلبات', 'Edit orders'),
  p('orders.transition', 'orders', 2, 'نقل الطلب بين المراحل', 'Move orders through workflow stages'),
  p('orders.reschedule', 'orders', 2, 'إعادة جدولة الطلبات', 'Reschedule orders'),
  p('orders.cancel', 'orders', 2, 'إلغاء الطلبات', 'Cancel orders'),
  p('lookups.manage', 'settings', 2, 'إدارة القوائم المرجعية (أنواع المناسبات ومناطق النقل)', 'Manage reference lists (event types, transport zones)'),

  // ───────────── Phase 3 — products, packages, recipes, pricing, quotations ─────────────
  p('products.view', 'products', 3, 'عرض المنتجات', 'View products'),
  p('products.view_cost', 'products', 3, 'عرض تكلفة المنتجات', 'View product costs', { sensitive: true }),
  p('products.manage', 'products', 3, 'إدارة المنتجات والفئات والوحدات', 'Manage products, categories and units'),
  p('packages.view', 'packages', 3, 'عرض الباقات', 'View packages'),
  p('packages.manage', 'packages', 3, 'إدارة الباقات وإصداراتها', 'Manage packages and versions'),
  p('recipes.view', 'recipes', 3, 'عرض الوصفات', 'View recipes'),
  p('recipes.manage', 'recipes', 3, 'إدارة الوصفات وإصداراتها', 'Manage recipes and versions'),
  p('recipes.adjust_quantities', 'recipes', 3, 'تعديل الكميات المحسوبة يدوياً مع سبب', 'Manually adjust calculated quantities (with reason)'),
  p('pricing.view_costs', 'pricing', 3, 'عرض التكاليف التقديرية', 'View estimated costs', { sensitive: true }),
  p('pricing.view_margins', 'pricing', 3, 'عرض هوامش الربح', 'View profit margins', { sensitive: true }),
  p('pricing.override', 'pricing', 3, 'تعديل سعر البيع يدوياً', 'Override selling price'),
  p('pricing.discount.apply', 'pricing', 3, 'تطبيق خصومات ضمن الحد المسموح', 'Apply discounts within limit'),
  p('pricing.discount.approve', 'pricing', 3, 'الموافقة على خصومات تتجاوز الحد', 'Approve discounts above limit'),
  p('pricing.low_margin.approve', 'pricing', 3, 'الموافقة على هامش ربح منخفض', 'Approve low-margin pricing'),
  p('quotations.view', 'quotations', 3, 'عرض عروض الأسعار', 'View quotations'),
  p('quotations.create', 'quotations', 3, 'إنشاء عروض الأسعار', 'Create quotations'),
  p('quotations.send', 'quotations', 3, 'إرسال عروض الأسعار وروابطها', 'Send quotations and links'),
  p('quotations.revise', 'quotations', 3, 'إنشاء نسخة معدلة من عرض السعر', 'Revise quotations'),
  p('approvals.view', 'approvals', 3, 'عرض طلبات الموافقة', 'View approval requests'),
  p('pricing.taxes.manage', 'pricing', 3, 'إدارة نسب الضريبة', 'Manage tax rates', { sensitive: true }),

  // ───────────── Phase 4 — purchasing & warehouse ─────────────
  p('suppliers.view', 'suppliers', 4, 'عرض الموردين', 'View suppliers'),
  p('suppliers.manage', 'suppliers', 4, 'إدارة الموردين', 'Manage suppliers'),
  p('purchasing.view', 'purchasing', 4, 'عرض مستندات الشراء (أوامر، استلام، فواتير، مرتجعات)', 'View purchasing documents (orders, receipts, invoices, returns)'),
  p('purchasing.requests.view', 'purchasing', 4, 'عرض طلبات الشراء', 'View purchase requests'),
  p('purchasing.requests.create', 'purchasing', 4, 'إنشاء طلبات شراء', 'Create purchase requests'),
  p('purchasing.requests.approve', 'purchasing', 4, 'الموافقة على طلبات الشراء', 'Approve purchase requests'),
  p('purchasing.orders.create', 'purchasing', 4, 'إنشاء أوامر شراء', 'Create purchase orders'),
  p('purchasing.orders.approve', 'purchasing', 4, 'اعتماد أوامر الشراء', 'Approve purchase orders'),
  p('purchasing.receipts.create', 'purchasing', 4, 'تسجيل استلام البضائع', 'Record goods receipts'),
  p('purchasing.invoices.create', 'purchasing', 4, 'تسجيل فواتير الموردين', 'Record supplier invoices'),
  p('purchasing.returns.create', 'purchasing', 4, 'تسجيل مرتجعات الشراء', 'Record purchase returns'),
  p('inventory.view', 'inventory', 4, 'عرض أرصدة المخزون', 'View stock balances'),
  p('inventory.view_valuation', 'inventory', 4, 'عرض قيمة المخزون', 'View inventory valuation', { sensitive: true }),
  p('inventory.adjust', 'inventory', 4, 'طلب تسوية مخزون مع سبب', 'Request stock adjustment (with reason)'),
  p('inventory.adjust.approve', 'inventory', 4, 'اعتماد تسويات المخزون', 'Approve stock adjustments'),
  p('inventory.counts.manage', 'inventory', 4, 'إجراء الجرد الفعلي', 'Perform stock counts'),
  p('inventory.counts.approve', 'inventory', 4, 'اعتماد نتائج الجرد', 'Approve stock count results'),
  p('inventory.reservations.manage', 'inventory', 4, 'إدارة حجوزات المخزون', 'Manage stock reservations'),
  p('inventory.quarantine.manage', 'inventory', 4, 'إدارة المخزون المحجور', 'Manage quarantined stock'),

  // ───────────── Phase 5 — event execution & checklists ─────────────
  p('events.view', 'events', 5, 'عرض تفاصيل تنفيذ المناسبات', 'View event execution'),
  p('events.prepare', 'events', 5, 'إدارة تحضير المناسبات', 'Manage event preparation'),
  p('events.materials.issue', 'events', 5, 'صرف المواد للمناسبة', 'Issue materials to events'),
  p('events.materials.return', 'events', 5, 'تسجيل مرتجعات المواد', 'Record material returns'),
  p('events.execution.record', 'events', 5, 'تسجيل أوقات وأحداث التنفيذ', 'Record event execution'),
  p('events.reconcile', 'events', 5, 'إجراء تسوية المناسبة', 'Perform event reconciliation'),
  p('events.approve', 'events', 5, 'اعتماد المدير للتسوية والإغلاق', 'Manager approval of reconciliation'),
  p('checklists.templates.manage', 'checklists', 5, 'إدارة نماذج قوائم التحقق', 'Manage checklist templates'),
  p('checklists.complete', 'checklists', 5, 'تعبئة قوائم التحقق', 'Complete checklist items'),
  p('checklists.approve', 'checklists', 5, 'اعتماد بنود قوائم التحقق', 'Approve checklist items'),

  // ───────────── Phase 6 — accounting, invoicing, payments, financial reports ─────────────
  p('accounting.accounts.view', 'accounting', 6, 'عرض دليل الحسابات', 'View chart of accounts', { sensitive: true }),
  p('accounting.accounts.manage', 'accounting', 6, 'إدارة دليل الحسابات', 'Manage chart of accounts', { sensitive: true }),
  p('accounting.journal.view', 'accounting', 6, 'عرض القيود اليومية', 'View journal entries', { sensitive: true }),
  p('accounting.journal.create', 'accounting', 6, 'إنشاء قيود يدوية', 'Create manual journal entries', { sensitive: true }),
  p('accounting.journal.post', 'accounting', 6, 'ترحيل القيود', 'Post journal entries', { sensitive: true }),
  p('accounting.journal.reverse', 'accounting', 6, 'عكس القيود المرحلة', 'Reverse posted entries', { sensitive: true }),
  p('accounting.periods.manage', 'accounting', 6, 'إغلاق وقفل الفترات المالية', 'Close and lock fiscal periods', { sensitive: true }),
  p('invoices.view', 'invoices', 6, 'عرض الفواتير', 'View invoices', { sensitive: true }),
  p('invoices.create', 'invoices', 6, 'إنشاء الفواتير', 'Create invoices'),
  p('invoices.issue', 'invoices', 6, 'إصدار الفواتير وترحيلها', 'Issue and post invoices'),
  p('invoices.credit_note', 'invoices', 6, 'إصدار إشعارات دائنة', 'Issue credit notes'),
  p('payments.view', 'payments', 6, 'عرض المدفوعات', 'View payments', { sensitive: true }),
  p('payments.record', 'payments', 6, 'تسجيل دفعات العملاء والعربون', 'Record customer payments and deposits'),
  p('payments.refund', 'payments', 6, 'تسجيل المبالغ المستردة', 'Record refunds'),
  p('receivables.view', 'receivables', 6, 'عرض ذمم العملاء', 'View customer receivables', { sensitive: true }),
  p('receivables.collect', 'receivables', 6, 'متابعة التحصيل', 'Manage collections'),
  p('receivables.write_off.request', 'receivables', 6, 'طلب شطب ذمة', 'Request receivable write-off'),
  p('receivables.write_off.approve', 'receivables', 6, 'اعتماد شطب الذمم', 'Approve receivable write-off', { sensitive: true }),
  p('payables.view', 'payables', 6, 'عرض ذمم الموردين', 'View supplier payables', { sensitive: true }),
  p('payables.pay', 'payables', 6, 'تسجيل دفعات الموردين', 'Record supplier payments'),
  p('reports.financial.pnl', 'reports', 6, 'تقرير الأرباح والخسائر', 'Profit & loss report', { sensitive: true }),
  p('reports.financial.balance_sheet', 'reports', 6, 'الميزانية العمومية', 'Balance sheet', { sensitive: true }),
  p('reports.financial.trial_balance', 'reports', 6, 'ميزان المراجعة', 'Trial balance', { sensitive: true }),
  p('reports.financial.general_ledger', 'reports', 6, 'دفتر الأستاذ العام', 'General ledger', { sensitive: true }),
  p('reports.financial.cash_flow', 'reports', 6, 'قائمة التدفقات النقدية والنقد والبنوك', 'Cash flow and cash/bank reports', { sensitive: true }),
  p('reports.financial.aging', 'reports', 6, 'تقارير أعمار الذمم', 'Receivables / payables aging', { sensitive: true }),
  p('reports.financial.tax', 'reports', 6, 'تقارير الضريبة', 'Tax reports', { sensitive: true }),

  // ───────────── Phase 7 — HR, payroll, transport, assets, tasks ─────────────
  p('employees.view', 'employees', 7, 'عرض الموظفين', 'View employees'),
  p('employees.manage', 'employees', 7, 'إدارة بيانات الموظفين', 'Manage employee records'),
  p('employees.view_compensation', 'employees', 7, 'عرض الرواتب والأجور', 'View salaries and rates', { sensitive: true }),
  p('employees.compensation.manage', 'employees', 7, 'تعديل الرواتب والبدلات والخصومات', 'Change salaries, rates, allowances and deductions', { sensitive: true }),
  p('employees.documents.view', 'employees', 7, 'عرض وثائق الموظفين السرية', 'View confidential employee documents', { sensitive: true }),
  p('employees.documents.manage', 'employees', 7, 'إدارة وثائق الموظفين السرية', 'Manage confidential employee documents', { sensitive: true }),
  p('attendance.record_own', 'attendance', 7, 'تسجيل الحضور الشخصي', 'Record own attendance'),
  p('attendance.view', 'attendance', 7, 'عرض سجلات الحضور', 'View attendance records'),
  p('attendance.manage', 'attendance', 7, 'إدارة الحضور وجداول الدوام', 'Manage attendance, timesheets and shifts'),
  p('leave.request', 'leave', 7, 'تقديم طلب إجازة', 'Request leave'),
  p('leave.approve', 'leave', 7, 'الموافقة على الإجازات', 'Approve leave'),
  p('payroll.view', 'payroll', 7, 'عرض مسيرات الرواتب', 'View payroll', { sensitive: true }),
  p('payroll.run', 'payroll', 7, 'إعداد مسير الرواتب', 'Prepare payroll runs', { sensitive: true }),
  p('payroll.post', 'payroll', 7, 'اعتماد وترحيل الرواتب', 'Approve and post payroll', { sensitive: true }),
  p('payroll.advances.manage', 'payroll', 7, 'إدارة سلف الموظفين', 'Manage employee advances', { sensitive: true }),
  p('assignments.view', 'assignments', 7, 'عرض تكليفات الموظفين', 'View employee assignments'),
  p('assignments.manage', 'assignments', 7, 'إدارة تكليفات الموظفين', 'Manage employee assignments'),
  p('transportation.view', 'transportation', 7, 'عرض النقل والمركبات', 'View transportation'),
  p('transportation.manage', 'transportation', 7, 'إدارة مهام النقل', 'Manage transport assignments'),
  p('transportation.vehicles.manage', 'transportation', 7, 'إدارة المركبات ومزودي النقل', 'Manage vehicles and providers'),
  p('assets.view', 'assets', 7, 'عرض سجل الأصول', 'View fixed assets'),
  p('assets.manage', 'assets', 7, 'إدارة الأصول ونقلها', 'Manage and transfer assets'),
  p('assets.dispose', 'assets', 7, 'استبعاد الأصول', 'Dispose assets', { sensitive: true }),
  p('assets.maintenance.manage', 'assets', 7, 'إدارة الصيانة وتقارير الأضرار', 'Manage maintenance and damage reports'),
  p('assets.depreciation.run', 'assets', 7, 'احتساب وترحيل الاستهلاك', 'Run and post depreciation', { sensitive: true }),
  p('tasks.view_own', 'tasks', 7, 'عرض مهامي', 'View own tasks'),
  p('tasks.view_all', 'tasks', 7, 'عرض جميع المهام', 'View all tasks'),
  p('tasks.create', 'tasks', 7, 'إنشاء مهام', 'Create tasks'),
  p('tasks.manage', 'tasks', 7, 'إدارة وإسناد المهام', 'Manage and assign tasks'),
  p('tasks.templates.manage', 'tasks', 7, 'إدارة نماذج المهام والمهام المتكررة', 'Manage task templates and recurring tasks'),

  // ───────────── Phase 8 — website, feedback, WhatsApp, notifications ─────────────
  p('website.content.manage', 'website', 8, 'إدارة محتوى الموقع', 'Manage website content'),
  p('website.submissions.view', 'website', 8, 'عرض طلبات الموقع', 'View website submissions'),
  p('feedback.view', 'feedback', 8, 'عرض تقييمات العملاء', 'View customer feedback'),
  p('feedback.request', 'feedback', 8, 'إنشاء رابط تقييم للعميل', 'Create a customer feedback link'),
  p('feedback.publish', 'feedback', 8, 'نشر التقييمات (بموافقة العميل)', 'Publish feedback (with consent)'),
  p('complaints.view', 'feedback', 8, 'عرض الشكاوى', 'View complaints'),
  p('complaints.manage', 'feedback', 8, 'إدارة ومعالجة الشكاوى', 'Manage and resolve complaints'),
  p('notifications.whatsapp.configure', 'notifications', 8, 'إعداد تكامل واتساب', 'Configure WhatsApp integration', { sensitive: true }),
  p('notifications.whatsapp.send', 'notifications', 8, 'إرسال رسائل واتساب', 'Send WhatsApp messages'),
  p('system.jobs.run', 'notifications', 8, 'تشغيل المهام المجدولة يدوياً', 'Run scheduled jobs manually', { sensitive: true }),
  p('notifications.delivery_logs.view', 'notifications', 8, 'عرض سجل إرسال الإشعارات', 'View notification delivery logs'),

  // ───────────── Phase 9 — reporting ─────────────
  p('reports.sales.view', 'reports', 9, 'تقارير المبيعات', 'Sales reports', { sensitive: true }),
  p('reports.operations.view', 'reports', 9, 'التقارير التشغيلية', 'Operational reports'),
  p('reports.inventory.view', 'reports', 9, 'تقارير المخزون', 'Inventory reports'),
  p('reports.event_profitability.view', 'reports', 9, 'تقارير ربحية المناسبات', 'Event profitability reports', { sensitive: true }),
  p('reports.assets.view', 'reports', 9, 'تقارير الأصول والاستهلاك', 'Fixed asset & depreciation reports', { sensitive: true }),
  // DJ-AUDIT-0009: there is no budget module yet — deprecated (kept, unassignable) until it exists.
  p('reports.budget.view', 'reports', 9, 'تقرير الموازنة مقابل الفعلي', 'Budget vs actual report', { sensitive: true, deprecated: true }),
  p('reports.customer_satisfaction.view', 'reports', 9, 'تقارير رضا العملاء', 'Customer satisfaction reports'),
  p('reports.export', 'reports', 9, 'تصدير التقارير PDF/Excel', 'Export reports (PDF / Excel)', { sensitive: true }),

  // ───────────── Audit repairs (DJ-AUDIT-0017 / 0018) ─────────────
  // Dashboard figures: each figure ALSO needs the key of its own data (e.g. inventory.view, reports.financial.pnl).
  p('dashboard.kpis.operations.view', 'dashboard', 10, 'مؤشرات التشغيل في لوحة التحكم', 'Dashboard operations figures'),
  p('dashboard.kpis.financial.view', 'dashboard', 10, 'المؤشرات المالية في لوحة التحكم', 'Dashboard financial figures', { sensitive: true }),
  p('receivables.statements.view', 'receivables', 10, 'كشوف حساب العملاء', 'Customer statements', { sensitive: true }),
  p('payables.statements.view', 'payables', 10, 'كشوف حساب الموردين', 'Supplier statements', { sensitive: true }),
  p('payments.receipts.view', 'payments', 10, 'سندات قبض الدفعات', 'Payment receipts', { sensitive: true }),
  p('invoices.print', 'invoices', 10, 'طباعة الفواتير والإشعارات الدائنة', 'Print invoices and credit notes', { sensitive: true }),

  // ───────────── Daily operations (catalog v11) ─────────────
  p('calendar.availability.view', 'calendar', 10, 'عرض توفر العربات في التقويم', 'View cart availability in the calendar'),
  p('events.supplies.view', 'events', 10, 'عرض قائمة مستلزمات المناسبة', 'View an event supplies list'),
  p('events.supplies.generate', 'events', 10, 'إضافة المستلزمات إلى قائمة تحقق المناسبة', 'Add supplies to the event checklist'),
  p('events.supplies.rules.manage', 'events', 10, 'إدارة قواعد حساب المستلزمات', 'Manage supplies calculation rules'),
  p('notifications.whatsapp.resend', 'notifications', 10, 'إعادة إرسال رسائل واتساب المتعثرة', 'Send failed WhatsApp messages again'),
  p('notifications.auto_messages.configure', 'notifications', 10, 'إعداد الرسائل التلقائية للعملاء', 'Configure automatic customer messages', { sensitive: true }),
] as const satisfies readonly PermissionDef[];

export type PermissionKey = (typeof PERMISSIONS)[number]['key'];

export const PERMISSION_KEYS: readonly PermissionKey[] = PERMISSIONS.map((d) => d.key);

const KEY_SET: ReadonlySet<string> = new Set(PERMISSION_KEYS);

export function isPermissionKey(value: string): value is PermissionKey {
  return KEY_SET.has(value);
}

export function getPermissionDef(key: string): PermissionDef | undefined {
  return PERMISSIONS.find((d) => d.key === key);
}

export function isActivePermission(def: PermissionDef): boolean {
  return def.phase <= CURRENT_PHASE && !def.deprecated;
}
