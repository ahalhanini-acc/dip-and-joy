import { parseMoney } from '@dj/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, Input, NativeSelect } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat, useLocalized } from '@/lib/format';
import { useAccounts } from './AccountingPage';
import { todayInBusinessTz } from '@/lib/dates';

interface Line { accountId: string; code: string; nameAr: string; nameEn: string; debit: string; credit: string; balance: string; netDebit?: string; netCredit?: string }
const yearStart = () => `${todayInBusinessTz().slice(0, 4)}-01-01`;
const today = () => todayInBusinessTz();

const TABS = [
  { key: 'tb', perm: 'reports.financial.trial_balance', label: 'finance.trialBalance' },
  { key: 'pnl', perm: 'reports.financial.pnl', label: 'finance.pnl' },
  { key: 'bs', perm: 'reports.financial.balance_sheet', label: 'finance.balanceSheet' },
  { key: 'gl', perm: 'reports.financial.general_ledger', label: 'finance.generalLedger' },
  { key: 'tax', perm: 'reports.financial.tax', label: 'finance.taxReport' },
  { key: 'cash', perm: 'reports.financial.cash_flow', label: 'finance.cashFlow' },
] as const;

export function FinancialReportsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const [range, setRange] = useState({ from: yearStart(), to: today() });
  const visible = TABS.filter((x) => can(x.perm));
  return (
    <div>
      <PageHeader title={t('finance.reports')} subtitle={t('finance.reportsSubtitle')} />
      <Card>
        <div className="flex flex-wrap gap-3 border-b border-border p-4">
          <Field id="r-from" label={t('finance.from')}><Input id="r-from" type="date" dir="ltr" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></Field>
          <Field id="r-to" label={t('finance.to')}><Input id="r-to" type="date" dir="ltr" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></Field>
        </div>
        {visible.length === 0 ? <EmptyState title={t('common.none')} /> : (
          <Tabs defaultValue={visible[0]!.key}>
            <TabsList className="px-2">{visible.map((x) => <TabsTrigger key={x.key} value={x.key}>{t(x.label)}</TabsTrigger>)}</TabsList>
            {can('reports.financial.trial_balance') && <TabsContent value="tb"><TrialBalance range={range} /></TabsContent>}
            {can('reports.financial.pnl') && <TabsContent value="pnl"><Pnl range={range} /></TabsContent>}
            {can('reports.financial.balance_sheet') && <TabsContent value="bs"><BalanceSheet to={range.to} /></TabsContent>}
            {can('reports.financial.general_ledger') && <TabsContent value="gl"><Ledger range={range} /></TabsContent>}
            {can('reports.financial.tax') && <TabsContent value="tax"><Tax range={range} /></TabsContent>}
            {can('reports.financial.cash_flow') && <TabsContent value="cash"><CashFlow range={range} /></TabsContent>}
          </Tabs>
        )}
      </Card>
    </div>
  );
}

function useReport<T>(path: string, params: Record<string, string>) {
  return useQuery({ queryKey: ['report', path, params], queryFn: () => api<T>(`${path}${qs(params)}`) });
}
function Rows({ rows, value }: { rows: Line[]; value: (l: Line) => string }) {
  const localized = useLocalized();
  const { money } = useFormat();
  return <>{rows.map((r) => <TR key={r.accountId}><TD><span className="ltr-data text-xs text-muted-foreground">{r.code}</span> {localized(r)}</TD><TD className="text-end tabular-nums">{money(parseMoney(value(r)))}</TD></TR>)}</>;
}
function Total({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  const { money } = useFormat();
  return <TR className={strong ? 'font-bold' : 'font-semibold'}><TD>{label}</TD><TD className="text-end tabular-nums">{money(parseMoney(value))}</TD></TR>;
}
function Shell<T>({ q, children }: { q: ReturnType<typeof useReport<T>>; children: (d: T) => React.ReactNode }) {
  if (q.isPending) return <TableSkeleton />;
  if (q.isError) return <div className="p-4"><ErrorAlert error={q.error} /></div>;
  return <div className="p-4">{children(q.data)}</div>;
}

function TrialBalance({ range }: { range: { from: string; to: string } }) {
  const { t } = useTranslation();
  const { money } = useFormat();
  const localized = useLocalized();
  const q = useReport<{ rows: Line[]; totalDebit: string; totalCredit: string; balanced: boolean }>('/api/reports/trial-balance', { to: range.to });
  return <Shell q={q}>{(d) => (
    <>
      <Badge tone={d.balanced ? 'success' : 'danger'} data-testid="tb-status">{d.balanced ? t('finance.balanced') : t('finance.notBalanced')}</Badge>
      <Table data-testid="trial-balance">
        <THead><TR><TH>{t('finance.account')}</TH><TH className="text-end">{t('finance.debit')}</TH><TH className="text-end">{t('finance.credit')}</TH></TR></THead>
        <TBody>
          {d.rows.map((r) => <TR key={r.accountId}><TD><span className="ltr-data text-xs text-muted-foreground">{r.code}</span> {localized(r)}</TD><TD className="text-end tabular-nums">{parseMoney(r.netDebit!) > 0n ? money(parseMoney(r.netDebit!)) : ''}</TD><TD className="text-end tabular-nums">{parseMoney(r.netCredit!) > 0n ? money(parseMoney(r.netCredit!)) : ''}</TD></TR>)}
          <TR className="font-bold"><TD>{t('finance.total')}</TD><TD className="text-end tabular-nums">{money(parseMoney(d.totalDebit))}</TD><TD className="text-end tabular-nums">{money(parseMoney(d.totalCredit))}</TD></TR>
        </TBody>
      </Table>
    </>
  )}</Shell>;
}

function Pnl({ range }: { range: { from: string; to: string } }) {
  const { t } = useTranslation();
  const q = useReport<{ revenue: Line[]; expenses: Line[]; totalRevenue: string; totalExpenses: string; netProfit: string }>('/api/reports/profit-and-loss', range);
  return <Shell q={q}>{(d) => (
    <Table data-testid="pnl">
      <TBody>
        <Rows rows={d.revenue} value={(l) => l.balance} /><Total label={t('finance.totalRevenue')} value={d.totalRevenue} />
        <Rows rows={d.expenses} value={(l) => l.balance} /><Total label={t('finance.totalExpenses')} value={d.totalExpenses} />
        <Total label={t('finance.netProfit')} value={d.netProfit} strong />
      </TBody>
    </Table>
  )}</Shell>;
}

function BalanceSheet({ to }: { to: string }) {
  const { t } = useTranslation();
  const q = useReport<{ assets: Line[]; liabilities: Line[]; equity: Line[]; currentEarnings: string; totalAssets: string; totalLiabilities: string; totalEquity: string; balanced: boolean }>('/api/reports/balance-sheet', { to });
  return <Shell q={q}>{(d) => (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card><CardHeader><CardTitle className="text-base">{t('finance.assets')}</CardTitle></CardHeader><CardContent><Table><TBody><Rows rows={d.assets} value={(l) => l.balance} /><Total label={t('finance.total')} value={d.totalAssets} strong /></TBody></Table></CardContent></Card>
      <Card><CardHeader><CardTitle className="text-base">{t('finance.liabilities')} · {t('finance.equity')} <Badge tone={d.balanced ? 'success' : 'danger'}>{d.balanced ? t('finance.balanced') : t('finance.notBalanced')}</Badge></CardTitle></CardHeader><CardContent><Table><TBody>
        <Rows rows={d.liabilities} value={(l) => l.balance} /><Total label={t('finance.liabilities')} value={d.totalLiabilities} />
        <Rows rows={d.equity} value={(l) => l.balance} /><Total label={t('finance.currentEarnings')} value={d.currentEarnings} /><Total label={t('finance.equity')} value={d.totalEquity} strong />
      </TBody></Table></CardContent></Card>
    </div>
  )}</Shell>;
}

function Ledger({ range }: { range: { from: string; to: string } }) {
  const { t } = useTranslation();
  const { date, money } = useFormat();
  const localized = useLocalized();
  const accounts = useAccounts();
  const [accountId, setAccountId] = useState('');
  const q = useQuery({ queryKey: ['report', 'gl', accountId, range], queryFn: () => api<{ opening: string; closing: string; lines: { entryId: string; entryNumber: string; entryDate: string; description: string; debit: string; credit: string; balance: string }[] }>(`/api/reports/general-ledger${qs({ accountId, ...range })}`), enabled: !!accountId });
  return (
    <div className="flex flex-col gap-3 p-4">
      <NativeSelect className="max-w-md" aria-label={t('finance.account')} value={accountId} onChange={(e) => setAccountId(e.target.value)}><option value="">{t('finance.account')}…</option>{accounts.data?.items.filter((a) => a.isPostable).map((a) => <option key={a.id} value={a.id}>{a.code} · {localized(a)}</option>)}</NativeSelect>
      {q.isError && <ErrorAlert error={q.error} />}
      {q.data && (
        <Table>
          <THead><TR><TH>{t('finance.entryDate')}</TH><TH>{t('finance.number')}</TH><TH>{t('finance.description')}</TH><TH className="text-end">{t('finance.debit')}</TH><TH className="text-end">{t('finance.credit')}</TH><TH className="text-end">{t('finance.balance')}</TH></TR></THead>
          <TBody>
            <TR className="font-semibold"><TD colSpan={5}>{t('finance.opening')}</TD><TD className="text-end tabular-nums">{money(parseMoney(q.data.opening))}</TD></TR>
            {q.data.lines.map((l, i) => <TR key={i}><TD>{date(l.entryDate)}</TD><TD className="ltr-data">{l.entryNumber}</TD><TD>{l.description}</TD><TD className="text-end tabular-nums">{parseMoney(l.debit) > 0n ? money(parseMoney(l.debit)) : ''}</TD><TD className="text-end tabular-nums">{parseMoney(l.credit) > 0n ? money(parseMoney(l.credit)) : ''}</TD><TD className="text-end tabular-nums">{money(parseMoney(l.balance))}</TD></TR>)}
            <TR className="font-bold"><TD colSpan={5}>{t('finance.closing')}</TD><TD className="text-end tabular-nums">{money(parseMoney(q.data.closing))}</TD></TR>
          </TBody>
        </Table>
      )}
    </div>
  );
}

function Tax({ range }: { range: { from: string; to: string } }) {
  const { t } = useTranslation();
  const q = useReport<{ outputTax: string; inputTax: string; netPayable: string }>('/api/reports/tax', range);
  return <Shell q={q}>{(d) => <Table className="max-w-md"><TBody><Total label={t('finance.outputTax')} value={d.outputTax} /><Total label={t('finance.inputTax')} value={d.inputTax} /><Total label={t('finance.netTax')} value={d.netPayable} strong /></TBody></Table>}</Shell>;
}

function CashFlow({ range }: { range: { from: string; to: string } }) {
  const { t } = useTranslation();
  const { money } = useFormat();
  const localized = useLocalized();
  const q = useReport<{ accounts: { cashBankAccountId: string; nameAr: string; nameEn: string; opening: string; inflow: string; outflow: string; closing: string }[] }>('/api/reports/cash-flow', range);
  return <Shell q={q}>{(d) => (
    <Table>
      <THead><TR><TH>{t('finance.account')}</TH><TH className="text-end">{t('finance.opening')}</TH><TH className="text-end">{t('finance.inflow')}</TH><TH className="text-end">{t('finance.outflow')}</TH><TH className="text-end">{t('finance.closing')}</TH></TR></THead>
      <TBody>{d.accounts.map((a) => <TR key={a.cashBankAccountId}><TD>{localized(a)}</TD>{[a.opening, a.inflow, a.outflow, a.closing].map((v, i) => <TD key={i} className="text-end tabular-nums">{money(parseMoney(v))}</TD>)}</TR>)}</TBody>
    </Table>
  )}</Shell>;
}
