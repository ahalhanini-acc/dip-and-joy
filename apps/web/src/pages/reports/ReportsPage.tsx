import { parseMoney } from '@dj/shared';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat, useLocalized } from '@/lib/format';
import { todayInBusinessTz } from '@/lib/dates';
import { DownloadLink } from '@/components/ui/download-link';

const TABS = [
  { key: 'sales', perm: 'reports.sales.view' },
  { key: 'operations', perm: 'reports.operations.view' },
  { key: 'inventory', perm: 'reports.inventory.view' },
  { key: 'event-profitability', perm: 'reports.event_profitability.view' },
  { key: 'satisfaction', perm: 'reports.customer_satisfaction.view' },
  { key: 'assets', perm: 'reports.assets.view' },
] as const;
type Range = { from: string; to: string };

export const REPORT_PERMISSIONS = TABS.map((x) => x.perm).join('|');

/** Downloads use the session cookie; the server checks the report key AND reports.export. Errors are shown, never saved as a file. */
export function CsvButton({ path, range }: { path: string; range: Range }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  if (!can('reports.export')) return null;
  return <DownloadLink size="sm" variant="outline" href={`${path}${qs({ ...range, format: 'csv' })}`} filename="report.csv" data-testid="csv-export"><Download /> {t('reports.exportCsv')}</DownloadLink>;
}

export function ReportsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const year = todayInBusinessTz().slice(0, 4);
  const [range, setRange] = useState<Range>({ from: `${year}-01-01`, to: todayInBusinessTz() });
  const visible = TABS.filter((x) => can(x.perm));
  return (
    <div>
      <PageHeader title={t('reports.title')} subtitle={t('reports.subtitle')} />
      <Card>
        <div className="flex flex-wrap gap-3 border-b border-border p-4">
          <Field id="rp-from" label={t('finance.from')}><Input id="rp-from" type="date" dir="ltr" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></Field>
          <Field id="rp-to" label={t('finance.to')}><Input id="rp-to" type="date" dir="ltr" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></Field>
        </div>
        {!visible.length ? <EmptyState title={t('common.none')} /> : (
          <Tabs defaultValue={visible[0]!.key}>
            <TabsList className="px-2">{visible.map((x) => <TabsTrigger key={x.key} value={x.key}>{t(`reports.tabs.${x.key}`)}</TabsTrigger>)}</TabsList>
            {visible.map((x) => <TabsContent key={x.key} value={x.key}><Report kind={x.key} range={range} /></TabsContent>)}
          </Tabs>
        )}
      </Card>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number | null }) {
  return <div className="rounded-md border border-border p-3"><div className="text-xs text-muted-foreground">{label}</div><div className="text-lg font-semibold tabular-nums">{value ?? '—'}</div></div>;
}
const pct = (v: string | null) => (v === null ? null : `${(Number(v) * 100).toFixed(1)}%`);

function Report({ kind, range }: { kind: (typeof TABS)[number]['key']; range: Range }) {
  const { t } = useTranslation();
  const { money, date } = useFormat();
  const localized = useLocalized();
  const path = `/api/reports/${kind}`;
  // Each report returns its own shape; rendered per kind below.
  const q = useQuery({ queryKey: ['report', kind, range], queryFn: () => api<Record<string, never>>(`${path}${qs(range)}`) });
  if (q.isPending) return <TableSkeleton />;
  if (q.isError) return <div className="p-4"><ErrorAlert error={q.error} /></div>;
  const d = q.data as unknown as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const f = (v: string) => money(parseMoney(v));
  return (
    <div className="flex flex-col gap-4 p-4" data-testid={`report-${kind}`}>
      <div className="flex justify-end"><CsvButton path={path} range={range} /></div>
      {kind === 'sales' && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label={t('reports.inquiries')} value={d.inquiries.total} />
            <Stat label={t('reports.conversion')} value={pct(d.inquiries.conversionRate)} />
            <Stat label={t('reports.acceptance')} value={pct(d.quotations.acceptanceRate)} />
            <Stat label={t('reports.netRevenue')} value={f(d.totalNetRevenue)} />
          </div>
          <Table><THead><TR><TH>{t('ops.month')}</TH><TH>{t('reports.netRevenue')}</TH></TR></THead><TBody>{d.revenueByMonth.map((x: { month: string; netRevenue: string }) => <TR key={x.month}><TD className="ltr-data">{x.month}</TD><TD className="tabular-nums">{f(x.netRevenue)}</TD></TR>)}</TBody></Table>
          <p className="text-sm text-muted-foreground">{d.inquiries.bySource.map((x: { source: string; count: number }) => `${t(`customers.sources.${x.source}`, { defaultValue: x.source })}: ${x.count}`).join(' · ')}</p>
        </>
      )}
      {kind === 'operations' && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label={t('reports.events')} value={d.events} />
            <Stat label={t('reports.onTime')} value={pct(d.punctuality.onTimeRate)} />
            <Stat label={t('reports.avgDelay')} value={d.punctuality.averageDelayMinutes} />
            <Stat label={t('reports.checklists')} value={`${d.checklists.completed}/${d.checklists.items}`} />
          </div>
          <Table><THead><TR><TH>{t('reports.cartUnit')}</TH><TH>{t('reports.bookedHours')}</TH><TH>{t('reports.utilization')}</TH></TR></THead><TBody>{d.cartUtilization.map((x: { unit: string; bookedHours: string; utilization: string }) => <TR key={x.unit}><TD className="ltr-data">{x.unit}</TD><TD className="tabular-nums">{x.bookedHours}</TD><TD>{pct(x.utilization)}</TD></TR>)}</TBody></Table>
        </>
      )}
      {kind === 'inventory' && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label={t('reports.stockValue')} value={f(d.totalValue)} />
            <Stat label={t('reports.consumption')} value={f(d.consumptionCost)} />
            <Stat label={t('reports.waste')} value={f(d.wasteCost)} />
            <Stat label={t('inventory.lowStock')} value={d.lowStockProducts} />
          </div>
          <Table><THead><TR><TH>{t('ops.category')}</TH><TH>{t('catalog.products')}</TH><TH>{t('reports.stockValue')}</TH></TR></THead><TBody>{d.valueByCategory.map((x: { category: string; nameAr: string; nameEn: string; products: number; stockValue: string }) => <TR key={x.category}><TD>{localized(x)}</TD><TD>{x.products}</TD><TD className="tabular-nums">{f(x.stockValue)}</TD></TR>)}</TBody></Table>
        </>
      )}
      {kind === 'event-profitability' && (
        !d.events.length ? <EmptyState title={t('common.none')} /> : (
          <Table data-testid="profitability-table">
            <THead><TR><TH>{t('orders.reference')}</TH><TH>{t('reports.date')}</TH><TH>{t('reports.revenue')}</TH><TH>{t('reports.materials')}</TH><TH>{t('reports.labour')}</TH><TH>{t('reports.transport')}</TH><TH>{t('reports.profit')}</TH><TH>{t('reports.margin')}</TH></TR></THead>
            <TBody>{d.events.map((x: { orderId: string; reference: string; date: string; revenue: string; materials: string; waste: string; labour: string; transport: string; profit: string; margin: string | null }) => <TR key={x.orderId}><TD className="ltr-data">{x.reference}</TD><TD>{date(x.date)}</TD><TD className="tabular-nums">{f(x.revenue)}</TD><TD className="tabular-nums">{money(parseMoney(x.materials) + parseMoney(x.waste))}</TD><TD className="tabular-nums">{f(x.labour)}</TD><TD className="tabular-nums">{f(x.transport)}</TD><TD className="tabular-nums font-semibold">{f(x.profit)}</TD><TD>{pct(x.margin)}</TD></TR>)}</TBody>
          </Table>
        )
      )}
      {kind === 'satisfaction' && (
        <>
          <Table><THead><TR><TH>{t('ops.month')}</TH><TH>{t('reports.responses')}</TH><TH>{t('fb.overallExperience')}</TH><TH>{t('reports.satisfied')}</TH></TR></THead><TBody>{d.months.map((x: { month: string; responses: number; overall: string; satisfiedRate: string | null }) => <TR key={x.month}><TD className="ltr-data">{x.month}</TD><TD>{x.responses}</TD><TD>{x.overall}</TD><TD>{pct(x.satisfiedRate)}</TD></TR>)}</TBody></Table>
          <p className="text-sm text-muted-foreground">{d.complaints.map((x: { category: string; status: string; count: number }) => `${x.category} (${t(`eng.complaintStatus.${x.status}`)}): ${x.count}`).join(' · ') || t('common.none')}</p>
        </>
      )}
      {kind === 'assets' && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3"><Stat label={t('ops.maintenance')} value={f(d.maintenance.cost)} /><Stat label={t('reports.maintenanceRecords')} value={d.maintenance.records} /><Stat label={t('ops.maintenanceDue')} value={d.maintenanceDueIn30Days} /></div>
          <Table><THead><TR><TH>{t('ops.category')}</TH><TH>{t('nav.assets')}</TH><TH>{t('ops.cost')}</TH><TH>{t('ops.accumulated')}</TH><TH>{t('ops.bookValue')}</TH></TR></THead><TBody>{d.byCategory.map((x: { category: string; nameAr: string; nameEn: string; assets: number; cost: string; accumulated: string; bookValue: string }) => <TR key={x.category}><TD>{localized(x)}</TD><TD>{x.assets}</TD><TD className="tabular-nums">{f(x.cost)}</TD><TD className="tabular-nums">{f(x.accumulated)}</TD><TD className="tabular-nums">{f(x.bookValue)}</TD></TR>)}</TBody></Table>
        </>
      )}
    </div>
  );
}
