import { useEffect, type ReactNode, lazy } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, Outlet, createBrowserRouter, useLocation } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { Toaster } from 'sonner';
import { AppShell } from '@/components/layout/AppShell';
import { Spinner } from '@/components/ui/spinner';
import { setLocale, storedLocale } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { ChangePasswordPage } from '@/pages/ChangePasswordPage';
import { MfaSetupPage } from '@/pages/MfaSetupPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { LoginPage } from '@/pages/LoginPage';
import { ForbiddenPage, NotFoundPage } from '@/pages/StatusPages';
import { ErrorAlert } from '@/components/ui/feedback';

// Route pages are code-split: each screen downloads on first use (initial bundle stays small).
const AccountPage = lazy(() => import('@/pages/account/AccountPage').then((m) => ({ default: m.AccountPage })));
const AuditLogPage = lazy(() => import('@/pages/audit/AuditLogPage').then((m) => ({ default: m.AuditLogPage })));
const LoginHistoryPage = lazy(() => import('@/pages/audit/LoginHistoryPage').then((m) => ({ default: m.LoginHistoryPage })));
const RoleDetailPage = lazy(() => import('@/pages/roles/RoleDetailPage').then((m) => ({ default: m.RoleDetailPage })));
const RolesListPage = lazy(() => import('@/pages/roles/RolesListPage').then((m) => ({ default: m.RolesListPage })));
const SettingsPage = lazy(() => import('@/pages/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const UserDetailPage = lazy(() => import('@/pages/users/UserDetailPage').then((m) => ({ default: m.UserDetailPage })));
const UsersListPage = lazy(() => import('@/pages/users/UsersListPage').then((m) => ({ default: m.UsersListPage })));
const CalendarPage = lazy(() => import('@/pages/calendar/CalendarPage').then((m) => ({ default: m.CalendarPage })));
const CartsPage = lazy(() => import('@/pages/carts/CartsPage').then((m) => ({ default: m.CartsPage })));
const CustomerDetailPage = lazy(() => import('@/pages/customers/CustomerDetailPage').then((m) => ({ default: m.CustomerDetailPage })));
const CustomersListPage = lazy(() => import('@/pages/customers/CustomersListPage').then((m) => ({ default: m.CustomersListPage })));
const InquiriesListPage = lazy(() => import('@/pages/inquiries/InquiriesListPage').then((m) => ({ default: m.InquiriesListPage })));
const InquiryDetailPage = lazy(() => import('@/pages/inquiries/InquiryDetailPage').then((m) => ({ default: m.InquiryDetailPage })));
const OrderCreatePage = lazy(() => import('@/pages/orders/OrderCreatePage').then((m) => ({ default: m.OrderCreatePage })));
const OrderDetailPage = lazy(() => import('@/pages/orders/OrderDetailPage').then((m) => ({ default: m.OrderDetailPage })));
const OrdersListPage = lazy(() => import('@/pages/orders/OrdersListPage').then((m) => ({ default: m.OrdersListPage })));
const LookupsPage = lazy(() => import('@/pages/settings/LookupsPage').then((m) => ({ default: m.LookupsPage })));
const ApprovalsPage = lazy(() => import('@/pages/approvals/ApprovalsPage').then((m) => ({ default: m.ApprovalsPage })));
const InventoryPage = lazy(() => import('@/pages/inventory/InventoryPage').then((m) => ({ default: m.InventoryPage })));
const ReportsPage = lazy(() => import('@/pages/reports/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const AccountingPage = lazy(() => import('@/pages/finance/AccountingPage').then((m) => ({ default: m.AccountingPage })));
const FeedbackAdminPage = lazy(() => import('@/pages/engagement/EngagementPages').then((m) => ({ default: m.FeedbackAdminPage })));
const MessagingPage = lazy(() => import('@/pages/engagement/EngagementPages').then((m) => ({ default: m.MessagingPage })));
const WebsiteAdminPage = lazy(() => import('@/pages/engagement/EngagementPages').then((m) => ({ default: m.WebsiteAdminPage })));
const FeedbackPage = lazy(() => import('@/pages/site/FeedbackPage').then((m) => ({ default: m.FeedbackPage })));
const PublicLayout = lazy(() => import('@/pages/site/PublicSite').then((m) => ({ default: m.PublicLayout })));
const SiteCarts = lazy(() => import('@/pages/site/PublicSite').then((m) => ({ default: m.SiteCarts })));
const SiteFaq = lazy(() => import('@/pages/site/PublicSite').then((m) => ({ default: m.SiteFaq })));
const SiteHome = lazy(() => import('@/pages/site/PublicSite').then((m) => ({ default: m.SiteHome })));
const SitePackages = lazy(() => import('@/pages/site/PublicSite').then((m) => ({ default: m.SitePackages })));
const SitePage = lazy(() => import('@/pages/site/PublicSite').then((m) => ({ default: m.SitePage })));
const SiteRequest = lazy(() => import('@/pages/site/PublicSite').then((m) => ({ default: m.SiteRequest })));
const AttendancePage = lazy(() => import('@/pages/hr/AttendancePage').then((m) => ({ default: m.AttendancePage })));
const EmployeeDetailPage = lazy(() => import('@/pages/hr/EmployeesPage').then((m) => ({ default: m.EmployeeDetailPage })));
const EmployeesPage = lazy(() => import('@/pages/hr/EmployeesPage').then((m) => ({ default: m.EmployeesPage })));
const PayrollPage = lazy(() => import('@/pages/hr/PayrollPage').then((m) => ({ default: m.PayrollPage })));
const AssetsPage = lazy(() => import('@/pages/ops/OpsPages').then((m) => ({ default: m.AssetsPage })));
const MyWorkPage = lazy(() => import('@/pages/ops/OpsPages').then((m) => ({ default: m.MyWorkPage })));
const TransportPage = lazy(() => import('@/pages/ops/OpsPages').then((m) => ({ default: m.TransportPage })));
const TasksPage = lazy(() => import('@/pages/ops/TasksPage').then((m) => ({ default: m.TasksPage })));
const FinancialReportsPage = lazy(() => import('@/pages/finance/FinancialReportsPage').then((m) => ({ default: m.FinancialReportsPage })));
const InvoiceDetailPage = lazy(() => import('@/pages/finance/InvoicesPage').then((m) => ({ default: m.InvoiceDetailPage })));
const InvoicesPage = lazy(() => import('@/pages/finance/InvoicesPage').then((m) => ({ default: m.InvoicesPage })));
const PaymentsPage = lazy(() => import('@/pages/finance/PaymentsPage').then((m) => ({ default: m.PaymentsPage })));
const ReceivablesPage = lazy(() => import('@/pages/finance/ReceivablesPage').then((m) => ({ default: m.ReceivablesPage })));
const SupplyRulesPage = lazy(() => import('@/pages/events/SupplyRulesPage').then((m) => ({ default: m.SupplyRulesPage })));
const ChecklistTemplatesPage = lazy(() => import('@/pages/events/ChecklistTemplatesPage').then((m) => ({ default: m.ChecklistTemplatesPage })));
const EventDetailPage = lazy(() => import('@/pages/events/EventsPage').then((m) => ({ default: m.EventDetailPage })));
const EventsPage = lazy(() => import('@/pages/events/EventsPage').then((m) => ({ default: m.EventsPage })));
const PurchasingPage = lazy(() => import('@/pages/purchasing/PurchasingPage').then((m) => ({ default: m.PurchasingPage })));
const SuppliersPage = lazy(() => import('@/pages/purchasing/SuppliersPage').then((m) => ({ default: m.SuppliersPage })));
const ProductsPage = lazy(() => import('@/pages/catalog/ProductsPage').then((m) => ({ default: m.ProductsPage })));
const PackagesPage = lazy(() => import('@/pages/catalog/VersionedCatalog').then((m) => ({ default: m.PackagesPage })));
const RecipesPage = lazy(() => import('@/pages/catalog/VersionedCatalog').then((m) => ({ default: m.RecipesPage })));
const PublicQuotationPage = lazy(() => import('@/pages/quotes/PublicQuotationPage').then((m) => ({ default: m.PublicQuotationPage })));
const CustomerStatementPage = lazy(() => import('@/pages/finance/StatementPages').then((m) => ({ default: m.CustomerStatementPage })));
const SupplierStatementPage = lazy(() => import('@/pages/finance/StatementPages').then((m) => ({ default: m.SupplierStatementPage })));
const PaymentReceiptPage = lazy(() => import('@/pages/finance/StatementPages').then((m) => ({ default: m.PaymentReceiptPage })));
const InvoicePrintPage = lazy(() => import('@/pages/finance/InvoicePrintPage').then((m) => ({ default: m.InvoicePrintPage })));
const QuotationPrintPage = lazy(() => import('@/pages/quotes/QuotationPrintPage').then((m) => ({ default: m.QuotationPrintPage })));

function FullScreenLoader() {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-dvh items-center justify-center">
      <Spinner label={t('common.loading')} className="size-6 text-berry" />
    </div>
  );
}

function FullScreenError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="flex min-h-dvh items-center justify-center p-4" data-testid="session-check-failed">
      <div className="w-full max-w-md"><ErrorAlert error={error} onRetry={onRetry} /></div>
    </div>
  );
}

/** Requires a session. Forces the password change flow when the server says so. */
function RequireAuth({ children, passwordChangeRoute = false, mfaSetupRoute = false }: { children: ReactNode; passwordChangeRoute?: boolean; mfaSetupRoute?: boolean }) {
  const { me, loading, error, retry } = useAuth();
  const location = useLocation();
  useEffect(() => {
    // First visit on this device: adopt the user's profile language.
    if (me && !storedLocale()) void setLocale(me.user.locale);
  }, [me]);
  if (loading) return <FullScreenLoader />;
  if (!me && error) return <FullScreenError error={error} onRetry={retry} />;
  if (!me) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (me.user.mustChangePassword && !passwordChangeRoute) return <Navigate to="/change-password" replace />;
  if (!me.user.mustChangePassword && passwordChangeRoute) return <Navigate to="/" replace />;
  if (!me.user.mustChangePassword && me.mfa?.enrollmentRequired && !mfaSetupRoute) return <Navigate to="/mfa-setup" replace />;
  return <>{children}</>;
}

function PublicOnly({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  if (loading) return <FullScreenLoader />;
  if (me) return <Navigate to={me.user.mustChangePassword ? '/change-password' : me.mfa?.enrollmentRequired ? '/mfa-setup' : '/'} replace />;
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
  { path: '/customers/:id/statement', element: <RequireAuth><Guard permission="receivables.statements.view"><CustomerStatementPage /></Guard></RequireAuth> },
  { path: '/suppliers/:id/statement', element: <RequireAuth><Guard permission="payables.statements.view"><SupplierStatementPage /></Guard></RequireAuth> },
  { path: '/invoices/:id/print', element: <RequireAuth><Guard permission="invoices.print"><InvoicePrintPage /></Guard></RequireAuth> },
  { path: '/payments/:id/receipt', element: <RequireAuth><Guard permission="payments.receipts.view"><PaymentReceiptPage /></Guard></RequireAuth> },
  {
    path: '/login',
    element: (
      <PublicOnly>
        <LoginPage />
      </PublicOnly>
    ),
  },
  {
    path: '/mfa-setup',
    element: (
      <RequireAuth mfaSetupRoute>
        <MfaSetupPage />
      </RequireAuth>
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
      { path: 'supply-rules', handle: { crumb: 'nav.supplyRules' }, element: <Guard permission="events.supplies.rules.manage"><SupplyRulesPage /></Guard> },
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
      { path: 'reports', handle: { crumb: 'nav.reports' }, element: <Guard permission="reports.sales.view|reports.operations.view|reports.inventory.view|reports.event_profitability.view|reports.customer_satisfaction.view|reports.assets.view"><ReportsPage /></Guard> },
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
