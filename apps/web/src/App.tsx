import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, Outlet, createBrowserRouter, useLocation } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { Toaster } from 'sonner';
import { AppShell } from '@/components/layout/AppShell';
import { Spinner } from '@/components/ui/spinner';
import { setLocale, storedLocale } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { AccountPage } from '@/pages/account/AccountPage';
import { AuditLogPage } from '@/pages/audit/AuditLogPage';
import { LoginHistoryPage } from '@/pages/audit/LoginHistoryPage';
import { ChangePasswordPage } from '@/pages/ChangePasswordPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { LoginPage } from '@/pages/LoginPage';
import { RoleDetailPage } from '@/pages/roles/RoleDetailPage';
import { RolesListPage } from '@/pages/roles/RolesListPage';
import { SettingsPage } from '@/pages/settings/SettingsPage';
import { ForbiddenPage, NotFoundPage } from '@/pages/StatusPages';
import { UserDetailPage } from '@/pages/users/UserDetailPage';
import { UsersListPage } from '@/pages/users/UsersListPage';
import { CalendarPage } from '@/pages/calendar/CalendarPage';
import { CartsPage } from '@/pages/carts/CartsPage';
import { CustomerDetailPage } from '@/pages/customers/CustomerDetailPage';
import { CustomersListPage } from '@/pages/customers/CustomersListPage';
import { InquiriesListPage } from '@/pages/inquiries/InquiriesListPage';
import { InquiryDetailPage } from '@/pages/inquiries/InquiryDetailPage';
import { OrderCreatePage } from '@/pages/orders/OrderCreatePage';
import { OrderDetailPage } from '@/pages/orders/OrderDetailPage';
import { OrdersListPage } from '@/pages/orders/OrdersListPage';
import { LookupsPage } from '@/pages/settings/LookupsPage';
import { ApprovalsPage } from '@/pages/approvals/ApprovalsPage';
import { InventoryPage } from '@/pages/inventory/InventoryPage';
import { AccountingPage } from '@/pages/finance/AccountingPage';
import { FeedbackAdminPage, MessagingPage, WebsiteAdminPage } from '@/pages/engagement/EngagementPages';
import { FeedbackPage } from '@/pages/site/FeedbackPage';
import { PublicLayout, SiteCarts, SiteFaq, SiteHome, SitePackages, SitePage, SiteRequest } from '@/pages/site/PublicSite';
import { AttendancePage } from '@/pages/hr/AttendancePage';
import { EmployeeDetailPage, EmployeesPage } from '@/pages/hr/EmployeesPage';
import { PayrollPage } from '@/pages/hr/PayrollPage';
import { AssetsPage, MyWorkPage, TransportPage } from '@/pages/ops/OpsPages';
import { TasksPage } from '@/pages/ops/TasksPage';
import { FinancialReportsPage } from '@/pages/finance/FinancialReportsPage';
import { InvoiceDetailPage, InvoicesPage } from '@/pages/finance/InvoicesPage';
import { PaymentsPage } from '@/pages/finance/PaymentsPage';
import { ReceivablesPage } from '@/pages/finance/ReceivablesPage';
import { ChecklistTemplatesPage } from '@/pages/events/ChecklistTemplatesPage';
import { EventDetailPage, EventsPage } from '@/pages/events/EventsPage';
import { PurchasingPage } from '@/pages/purchasing/PurchasingPage';
import { SuppliersPage } from '@/pages/purchasing/SuppliersPage';
import { ProductsPage } from '@/pages/catalog/ProductsPage';
import { PackagesPage, RecipesPage } from '@/pages/catalog/VersionedCatalog';
import { PublicQuotationPage } from '@/pages/quotes/PublicQuotationPage';
import { QuotationPrintPage } from '@/pages/quotes/QuotationPrintPage';

function FullScreenLoader() {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-dvh items-center justify-center">
      <Spinner label={t('common.loading')} className="size-6 text-berry" />
    </div>
  );
}

/** Requires a session. Forces the password change flow when the server says so. */
function RequireAuth({ children, passwordChangeRoute = false }: { children: ReactNode; passwordChangeRoute?: boolean }) {
  const { me, loading } = useAuth();
  const location = useLocation();
  useEffect(() => {
    // First visit on this device: adopt the user's profile language.
    if (me && !storedLocale()) void setLocale(me.user.locale);
  }, [me]);
  if (loading) return <FullScreenLoader />;
  if (!me) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (me.user.mustChangePassword && !passwordChangeRoute) return <Navigate to="/change-password" replace />;
  if (!me.user.mustChangePassword && passwordChangeRoute) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function PublicOnly({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  if (loading) return <FullScreenLoader />;
  if (me) return <Navigate to={me.user.mustChangePassword ? '/change-password' : '/'} replace />;
  return <>{children}</>;
}

/** UI-level gate (the API independently enforces the same key). */
function Guard({ permission, children }: { permission: string; children: ReactNode }) {
  const { can } = useAuth();
  return can(permission) ? <>{children}</> : <ForbiddenPage />;
}

const router = createBrowserRouter([
  // Public, no account: the customer quotation link (token = capability).
  { path: '/q/:token', element: <PublicQuotationPage /> },
  // Public website (no account) and customer feedback link.
  {
    path: '/site',
    element: <PublicLayout />,
    children: [
      { index: true, element: <SiteHome /> },
      { path: 'carts', element: <SiteCarts /> },
      { path: 'packages', element: <SitePackages /> },
      { path: 'faq', element: <SiteFaq /> },
      { path: 'request', element: <SiteRequest /> },
      { path: 'p/:slug', element: <SitePage /> },
    ],
  },
  { path: '/f/:token', element: <FeedbackPage /> },
  { path: '/quotations/:id/print', element: <RequireAuth><Guard permission="quotations.view"><QuotationPrintPage /></Guard></RequireAuth> },
  {
    path: '/login',
    element: (
      <PublicOnly>
        <LoginPage />
      </PublicOnly>
    ),
  },
  {
    path: '/change-password',
    element: (
      <RequireAuth passwordChangeRoute>
        <ChangePasswordPage />
      </RequireAuth>
    ),
  },
  {
    path: '/',
    element: (
      <RequireAuth>
        <AppShell />
      </RequireAuth>
    ),
    handle: { crumb: 'nav.dashboard' },
    children: [
      { index: true, element: <Guard permission="dashboard.view"><DashboardPage /></Guard> },
      {
        path: 'customers',
        handle: { crumb: 'nav.customers' },
        element: <Outlet />,
        children: [
          { index: true, element: <Guard permission="customers.view"><CustomersListPage /></Guard> },
          { path: ':id', handle: { crumb: 'common.details' }, element: <Guard permission="customers.view"><CustomerDetailPage /></Guard> },
        ],
      },
      {
        path: 'inquiries',
        handle: { crumb: 'nav.inquiries' },
        element: <Outlet />,
        children: [
          { index: true, element: <Guard permission="inquiries.view"><InquiriesListPage /></Guard> },
          { path: ':id', handle: { crumb: 'common.details' }, element: <Guard permission="inquiries.view"><InquiryDetailPage /></Guard> },
        ],
      },
      {
        path: 'orders',
        handle: { crumb: 'nav.orders' },
        element: <Outlet />,
        children: [
          { index: true, element: <Guard permission="orders.view"><OrdersListPage /></Guard> },
          { path: 'new', handle: { crumb: 'nav.newOrder' }, element: <Guard permission="orders.create"><OrderCreatePage /></Guard> },
          { path: ':id', handle: { crumb: 'common.details' }, element: <Guard permission="orders.view"><OrderDetailPage /></Guard> },
        ],
      },
      { path: 'calendar', handle: { crumb: 'nav.calendar' }, element: <Guard permission="calendar.view"><CalendarPage /></Guard> },
      { path: 'carts', handle: { crumb: 'nav.carts' }, element: <Guard permission="carts.units.view"><CartsPage /></Guard> },
      { path: 'catalog/products', handle: { crumb: 'nav.products' }, element: <Guard permission="products.view"><ProductsPage /></Guard> },
      { path: 'catalog/recipes', handle: { crumb: 'nav.recipes' }, element: <Guard permission="recipes.view"><RecipesPage /></Guard> },
      { path: 'catalog/packages', handle: { crumb: 'nav.packages' }, element: <Guard permission="packages.view"><PackagesPage /></Guard> },
      { path: 'events', handle: { crumb: 'nav.events' }, element: <Guard permission="events.view"><EventsPage /></Guard> },
      { path: 'events/:id', handle: { crumb: 'nav.events' }, element: <Guard permission="events.view"><EventDetailPage /></Guard> },
      { path: 'checklist-templates', handle: { crumb: 'nav.checklists' }, element: <Guard permission="checklists.templates.manage"><ChecklistTemplatesPage /></Guard> },
      { path: 'website', handle: { crumb: 'nav.website' }, element: <Guard permission="website.content.manage|website.submissions.view"><WebsiteAdminPage /></Guard> },
      { path: 'feedback', handle: { crumb: 'nav.feedback' }, element: <Guard permission="feedback.view|complaints.view"><FeedbackAdminPage /></Guard> },
      { path: 'messaging', handle: { crumb: 'nav.messaging' }, element: <Guard permission="notifications.whatsapp.send|notifications.delivery_logs.view|system.jobs.run"><MessagingPage /></Guard> },
      { path: 'my-work', handle: { crumb: 'nav.myWork' }, element: <Guard permission="tasks.view_own|attendance.record_own|leave.request"><MyWorkPage /></Guard> },
      { path: 'tasks', handle: { crumb: 'nav.tasks' }, element: <Guard permission="tasks.view_own"><TasksPage /></Guard> },
      { path: 'employees', handle: { crumb: 'nav.employees' }, element: <Guard permission="employees.view"><EmployeesPage /></Guard> },
      { path: 'employees/:id', handle: { crumb: 'nav.employees' }, element: <Guard permission="employees.view"><EmployeeDetailPage /></Guard> },
      { path: 'attendance', handle: { crumb: 'nav.attendance' }, element: <Guard permission="attendance.view|leave.approve|leave.request"><AttendancePage /></Guard> },
      { path: 'payroll', handle: { crumb: 'nav.payroll' }, element: <Guard permission="payroll.view"><PayrollPage /></Guard> },
      { path: 'transport', handle: { crumb: 'nav.transport' }, element: <Guard permission="transportation.view"><TransportPage /></Guard> },
      { path: 'assets', handle: { crumb: 'nav.assets' }, element: <Guard permission="assets.view"><AssetsPage /></Guard> },
      { path: 'invoices', handle: { crumb: 'nav.invoices' }, element: <Guard permission="invoices.view"><InvoicesPage /></Guard> },
      { path: 'invoices/:id', handle: { crumb: 'nav.invoices' }, element: <Guard permission="invoices.view"><InvoiceDetailPage /></Guard> },
      { path: 'payments', handle: { crumb: 'nav.payments' }, element: <Guard permission="payments.view"><PaymentsPage /></Guard> },
      { path: 'receivables', handle: { crumb: 'nav.receivables' }, element: <Guard permission="receivables.view|payables.view"><ReceivablesPage /></Guard> },
      { path: 'accounting', handle: { crumb: 'nav.accounting' }, element: <Guard permission="accounting.accounts.view|accounting.journal.view"><AccountingPage /></Guard> },
      { path: 'financial-reports', handle: { crumb: 'nav.financialReports' }, element: <Guard permission="reports.financial.trial_balance|reports.financial.pnl|reports.financial.balance_sheet|reports.financial.general_ledger|reports.financial.tax|reports.financial.cash_flow"><FinancialReportsPage /></Guard> },
      { path: 'inventory', handle: { crumb: 'nav.inventory' }, element: <Guard permission="inventory.view"><InventoryPage /></Guard> },
      { path: 'purchasing', handle: { crumb: 'nav.purchasing' }, element: <Guard permission="purchasing.view"><PurchasingPage /></Guard> },
      { path: 'suppliers', handle: { crumb: 'nav.suppliers' }, element: <Guard permission="suppliers.view"><SuppliersPage /></Guard> },
      { path: 'approvals', handle: { crumb: 'nav.approvals' }, element: <Guard permission="approvals.view"><ApprovalsPage /></Guard> },
      { path: 'admin/lookups', handle: { crumb: 'nav.lookups' }, element: <Guard permission="lookups.manage"><LookupsPage /></Guard> },
      {
        path: 'admin/users',
        handle: { crumb: 'nav.users' },
        element: <Outlet />,
        children: [
          { index: true, element: <Guard permission="users.view"><UsersListPage /></Guard> },
          { path: ':id', handle: { crumb: 'common.details' }, element: <Guard permission="users.view"><UserDetailPage /></Guard> },
        ],
      },
      {
        path: 'admin/roles',
        handle: { crumb: 'nav.roles' },
        element: <Outlet />,
        children: [
          { index: true, element: <Guard permission="roles.view"><RolesListPage /></Guard> },
          { path: ':id', handle: { crumb: 'common.details' }, element: <Guard permission="roles.view"><RoleDetailPage /></Guard> },
        ],
      },
      { path: 'admin/audit', handle: { crumb: 'nav.auditLog' }, element: <Guard permission="audit.view"><AuditLogPage /></Guard> },
      { path: 'admin/login-history', handle: { crumb: 'nav.loginHistory' }, element: <Guard permission="login_history.view"><LoginHistoryPage /></Guard> },
      { path: 'admin/settings', handle: { crumb: 'nav.settings' }, element: <Guard permission="settings.view"><SettingsPage /></Guard> },
      { path: 'account', handle: { crumb: 'nav.account' }, element: <AccountPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

export function App() {
  const { i18n } = useTranslation();
  return (
    <>
      <RouterProvider router={router} />
      <Toaster position={i18n.dir() === 'rtl' ? 'top-left' : 'top-right'} dir={i18n.dir()} richColors closeButton />
    </>
  );
}
