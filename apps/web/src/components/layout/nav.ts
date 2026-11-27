import { History, LayoutDashboard, ScrollText, Settings, ShieldCheck, Users, type LucideIcon } from 'lucide-react';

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
    label: 'nav.administration',
    items: [
      { to: '/admin/users', label: 'nav.users', icon: Users, permission: 'users.view' },
      { to: '/admin/roles', label: 'nav.roles', icon: ShieldCheck, permission: 'roles.view' },
      { to: '/admin/audit', label: 'nav.auditLog', icon: ScrollText, permission: 'audit.view' },
      { to: '/admin/login-history', label: 'nav.loginHistory', icon: History, permission: 'login_history.view' },
      { to: '/admin/settings', label: 'nav.settings', icon: Settings, permission: 'settings.view' },
    ],
  },
];
