import { parseMoney } from '@dj/shared';
import { useQuery } from '@tanstack/react-query';
import { Activity, AlertTriangle, Banknote, CalendarCheck, CalendarDays, ClipboardCheck, FileText, Inbox, LayoutDashboard, Package, ShieldAlert, ShoppingCart, TrendingDown, TrendingUp, Truck, Users, Wallet, Wrench } from 'lucide-react';
import { useState, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Card, CardContent } from '@/components/ui/card';
import { EmptyState, ErrorAlert, Skeleton } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { todayInBusinessTz } from '@/lib/dates';
import { useFormat, useLocalized } from '@/lib/format';

type Icon = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
interface Dashboard {
  widgets: Record<string, number>;
  operations?: Record<string, number>;
  finance?: Record<string, string>;
  range: { from: string; to: string };
  generatedAt: string;
}

/** Each figure links to the screen with the records behind it (drill-down, REQ-8-06). */
const SECURITY: Record<string, { icon: Icon; to: string }> = {
  activeUsers: { icon: Users, to: '/admin/users' },
  activeSessions: { icon: Activity, to: '/admin/users' },
  failedLogins24h: { icon: ShieldAlert, to: '/admin/login-history' },
};
const OPERATIONS: Record<string, { icon: Icon; to: string; warn?: boolean }> = {
  newInquiries: { icon: Inbox, to: '/inquiries' },
  pendingQuotations: { icon: FileText, to: '/orders' },
  confirmedBookings: { icon: CalendarCheck, to: '/calendar' },
  eventsToday: { icon: CalendarDays, to: '/events' },
  eventsNext7Days: { icon: CalendarDays, to: '/calendar' },
  overdueTasks: { icon: ClipboardCheck, to: '/tasks', warn: true },
  pendingApprovals: { icon: ClipboardCheck, to: '/approvals', warn: true },
  cartsAvailable: { icon: ShoppingCart, to: '/carts' },
  cartsDeployed: { icon: Truck, to: '/carts' },
  cartsUnderMaintenance: { icon: Wrench, to: '/carts', warn: true },
  lowStock: { icon: Package, to: '/inventory', warn: true },
  expiringSoon: { icon: AlertTriangle, to: '/inventory', warn: true },
  expired: { icon: AlertTriangle, to: '/inventory', warn: true },
};
const FINANCE: Record<string, { icon: Icon; to: string }> = {
  revenue: { icon: TrendingUp, to: '/financial-reports' },
  expenses: { icon: TrendingDown, to: '/financial-reports' },
  netProfit: { icon: Banknote, to: '/financial-reports' },
  receivables: { icon: Wallet, to: '/receivables' },
  payables: { icon: Wallet, to: '/receivables' },
  cashAndBank: { icon: Banknote, to: '/financial-reports' },
};

function Tile({ label, value, icon: Icon, to, warn }: { label: string; value: string; icon: Icon; to: string; warn?: boolean }) {
  return (
    <Link to={to} className="block rounded-xl focus-visible:outline-2 focus-visible:outline-berry">
      <Card className="h-full transition-colors hover:border-berry/40">
        <CardContent className="flex items-center gap-4 p-5">
          <div className={warn ? 'rounded-lg bg-warning-soft p-3 text-wood-dark' : 'rounded-lg bg-rose/60 p-3 text-berry'}>
            <Icon className="size-6" aria-hidden />
          </div>
          <div className="min-w-0">
            <p className="text-sm text-muted-foreground">{label}</p>
            <p className="text-2xl font-semibold tabular-nums text-ink">{value}</p>
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}

export function DashboardPage() {
  const { t } = useTranslation();
  const { me } = useAuth();
  const { number, money, date, dateTime } = useFormat();
  const localized = useLocalized();
  const today = todayInBusinessTz();
  const [range, setRange] = useState({ from: `${today.slice(0, 7)}-01`, to: today });
  const q = useQuery({ queryKey: ['dashboard', range], queryFn: () => api<Dashboard>(`/api/dashboard${qs(range)}`) });
  const d = q.data;
  const security = Object.entries(d?.widgets ?? {});
  const ops = Object.entries(d?.operations ?? {}).filter(([k]) => k in OPERATIONS);
  const fin = Object.entries(d?.finance ?? {}).filter(([k]) => k in FINANCE);
  const nothing = q.isSuccess && !security.length && !ops.length && !fin.length;

  return (
    <div>
      <PageHeader
        title={t('dashboard.welcome', { name: me?.user.fullName ?? '' })}
        subtitle={me ? t('dashboard.yourRole', { role: localized({ nameAr: me.user.roleNameAr, nameEn: me.user.roleNameEn }) }) : undefined}
      />
      {q.isError && <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />}
      {q.isPending && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-28" />)}
        </div>
      )}
      <div className="flex flex-col gap-6">
        {ops.length > 0 && (
          <section aria-labelledby="dash-ops">
            <h2 id="dash-ops" className="mb-3 text-lg">{t('dashboard.operations')}</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" data-testid="dashboard-operations">
              {ops.map(([k, v]) => <Tile key={k} label={t(`dashboard.ops.${k}`)} value={number(v)} {...OPERATIONS[k]!} />)}
            </div>
          </section>
        )}
        {fin.length > 0 && (
          <section aria-labelledby="dash-fin">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
              <h2 id="dash-fin" className="text-lg">{t('dashboard.finance')}</h2>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <label className="flex items-center gap-1">{t('hr.from')} <Input type="date" dir="ltr" className="w-40" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} /></label>
                <label className="flex items-center gap-1">{t('hr.to')} <Input type="date" dir="ltr" className="w-40" value={range.to} min={range.from} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} /></label>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="dashboard-finance">
              {fin.map(([k, v]) => <Tile key={k} label={t(`dashboard.fin.${k}`)} value={money(parseMoney(v))} {...FINANCE[k]!} />)}
            </div>
            {d && <p className="mt-2 text-xs text-muted-foreground">{t('dashboard.financeNote', { from: date(d.range.from), to: date(d.range.to) })}</p>}
          </section>
        )}
        {security.length > 0 && (
          <section aria-labelledby="dash-sec">
            <h2 id="dash-sec" className="mb-3 text-lg">{t('dashboard.security')}</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="dashboard-widgets">
              {security.map(([k, v]) => <Tile key={k} label={t(`dashboard.widgets.${k}`)} value={number(v)} icon={SECURITY[k]?.icon ?? LayoutDashboard} to={SECURITY[k]?.to ?? '/'} />)}
            </div>
          </section>
        )}
      </div>
      {nothing && (
        <Card className="mt-6">
          <EmptyState title={t('dashboard.emptyTitle')} body={t('dashboard.emptyBody')} icon={<LayoutDashboard className="size-6" aria-hidden />} />
        </Card>
      )}
      {d && <p className="mt-4 text-xs text-muted-foreground">{t('dashboard.generatedAt', { time: dateTime(d.generatedAt) })}</p>}
    </div>
  );
}
