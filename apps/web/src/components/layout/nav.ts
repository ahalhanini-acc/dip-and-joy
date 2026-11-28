import { BadgeCheck, BookOpen, Boxes, CalendarCheck, Factory, Truck, CalendarDays, ClipboardList, Package, History, LayoutDashboard, ListChecks, MessagesSquare, ScrollText, Settings, ShieldCheck, ShoppingCart, UserRound, Users, type LucideIcon } from 'lucide-react';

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
    items: [{ to: '/carts', label: 'nav.carts', icon: ShoppingCart, permission: 'carts.units.view' }],
  },
  {
    label: 'nav.warehouse',
    items: [
      { to: '/events', label: 'nav.events', icon: CalendarCheck, permission: 'events.view' },
      { to: '/checklist-templates', label: 'nav.checklists', icon: ClipboardList, permission: 'checklists.templates.manage' },
      { to: '/inventory', label: 'nav.inventory', icon: Boxes, permission: 'inventory.view' },
      { to: '/purchasing', label: 'nav.purchasing', icon: Truck, permission: 'purchasing.view' },
      { to: '/suppliers', label: 'nav.suppliers', icon: Factory, permission: 'suppliers.view' },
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

