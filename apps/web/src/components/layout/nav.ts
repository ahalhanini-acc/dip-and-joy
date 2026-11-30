import { BadgeCheck, BookOpen, PieChart, Globe, MessageCircle, Star, CalendarClock, HardHat, KanbanSquare, Users2, Wallet, Wrench, Banknote, BarChart3, Landmark, Receipt, Scale, Boxes, CalendarCheck, Factory, Truck, CalendarDays, ClipboardList, Package, History, LayoutDashboard, ListChecks, MessagesSquare, ScrollText, Settings, ShieldCheck, ShoppingCart, UserRound, Users, type LucideIcon } from 'lucide-react';

/** Central navigation config. Each entry is shown only if the user holds its permission key. */
export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  permission: string;
  end?: boolean;
}

export const NAV_SECTIONS: { label: string | null; items: NavItem[] }[] = [
  { label: null, items: [{ to: '/', label: 'nav.dashboard', icon: LayoutDashboard, permission: 'dashboard.view', end: true }] },
  {
    label: 'nav.sales',
    items: [
      { to: '/customers', label: 'nav.customers', icon: UserRound, permission: 'customers.view' },
      { to: '/inquiries', label: 'nav.inquiries', icon: MessagesSquare, permission: 'inquiries.view' },
      { to: '/orders', label: 'nav.orders', icon: ClipboardList, permission: 'orders.view' },
      { to: '/calendar', label: 'nav.calendar', icon: CalendarDays, permission: 'calendar.view' },
    ],
  },
  {
    label: 'nav.operations',
    items: [
      { to: '/events', label: 'nav.events', icon: CalendarCheck, permission: 'events.view' },
      { to: '/carts', label: 'nav.carts', icon: ShoppingCart, permission: 'carts.units.view' },
      { to: '/checklist-templates', label: 'nav.checklists', icon: ClipboardList, permission: 'checklists.templates.manage' },
      { to: '/supply-rules', label: 'nav.supplyRules', icon: ListChecks, permission: 'events.supplies.rules.manage' },
    ],
  },
  {
    label: 'nav.warehouse',
    items: [
      { to: '/inventory', label: 'nav.inventory', icon: Boxes, permission: 'inventory.view' },
      { to: '/purchasing', label: 'nav.purchasing', icon: Truck, permission: 'purchasing.view' },
      { to: '/suppliers', label: 'nav.suppliers', icon: Factory, permission: 'suppliers.view' },
    ],
  },
  {
    label: 'nav.engagement',
    items: [
      { to: '/website', label: 'nav.website', icon: Globe, permission: 'website.content.manage|website.submissions.view' },
      { to: '/feedback', label: 'nav.feedback', icon: Star, permission: 'feedback.view|complaints.view' },
      { to: '/messaging', label: 'nav.messaging', icon: MessageCircle, permission: 'notifications.whatsapp.send|notifications.delivery_logs.view|system.jobs.run' },
    ],
  },
  {
    label: 'nav.people',
    items: [
      { to: '/my-work', label: 'nav.myWork', icon: HardHat, permission: 'tasks.view_own|attendance.record_own|leave.request' },
      { to: '/tasks', label: 'nav.tasks', icon: KanbanSquare, permission: 'tasks.view_all|tasks.manage|tasks.templates.manage' },
      { to: '/employees', label: 'nav.employees', icon: Users2, permission: 'employees.view' },
      { to: '/attendance', label: 'nav.attendance', icon: CalendarClock, permission: 'attendance.view|leave.approve' },
      { to: '/payroll', label: 'nav.payroll', icon: Wallet, permission: 'payroll.view' },
      { to: '/transport', label: 'nav.transport', icon: Truck, permission: 'transportation.view' },
      { to: '/assets', label: 'nav.assets', icon: Wrench, permission: 'assets.view' },
    ],
  },
  {
    label: 'nav.finance',
    items: [
      { to: '/invoices', label: 'nav.invoices', icon: Receipt, permission: 'invoices.view' },
      { to: '/payments', label: 'nav.payments', icon: Banknote, permission: 'payments.view' },
      { to: '/receivables', label: 'nav.receivables', icon: Scale, permission: 'receivables.view|payables.view' },
      { to: '/accounting', label: 'nav.accounting', icon: Landmark, permission: 'accounting.accounts.view|accounting.journal.view' },
      { to: '/reports', label: 'nav.reports', icon: PieChart, permission: 'reports.sales.view|reports.operations.view|reports.inventory.view|reports.event_profitability.view|reports.customer_satisfaction.view|reports.assets.view' },
      { to: '/financial-reports', label: 'nav.financialReports', icon: BarChart3, permission: 'reports.financial.trial_balance|reports.financial.pnl|reports.financial.balance_sheet|reports.financial.general_ledger|reports.financial.tax|reports.financial.cash_flow' },
    ],
  },
  {
    label: 'nav.catalog',
    items: [
      { to: '/catalog/products', label: 'nav.products', icon: Package, permission: 'products.view' },
      { to: '/catalog/recipes', label: 'nav.recipes', icon: BookOpen, permission: 'recipes.view' },
      { to: '/catalog/packages', label: 'nav.packages', icon: Package, permission: 'packages.view' },
      { to: '/approvals', label: 'nav.approvals', icon: BadgeCheck, permission: 'approvals.view' },
    ],
  },
  {
    label: 'nav.administration',
    items: [
      { to: '/admin/users', label: 'nav.users', icon: Users, permission: 'users.view' },
      { to: '/admin/roles', label: 'nav.roles', icon: ShieldCheck, permission: 'roles.view' },
      { to: '/admin/audit', label: 'nav.auditLog', icon: ScrollText, permission: 'audit.view' },
      { to: '/admin/login-history', label: 'nav.loginHistory', icon: History, permission: 'login_history.view' },
      { to: '/admin/lookups', label: 'nav.lookups', icon: ListChecks, permission: 'lookups.manage' },
      { to: '/admin/settings', label: 'nav.settings', icon: Settings, permission: 'settings.view' },
    ],
  },
];

