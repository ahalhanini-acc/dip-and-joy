import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Columns3, List, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { StatusBadge } from '@/components/data/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Input, NativeSelect } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat } from '@/lib/format';
import type { Paged } from '@/lib/types';
import { OPERATIONAL_STATUSES } from '@dj/shared';

interface Row { id: string; reference: string; operationalStatus: string; financialStatus?: string; guestCount: number | null; venueName: string | null; city: string | null; customerName: string; eventDate: string; plannedServiceStartAt: string; plannedServiceEndAt: string }

const VIEW_KEY = 'dj.orders.view';
const BOARD_COLUMNS = ['new_request', 'draft', 'quotation_prepared', 'awaiting_customer_approval', 'confirmed', 'scheduled', 'preparing', 'ready_for_departure', 'departed', 'in_service', 'returned', 'under_reconciliation', 'awaiting_manager_approval'];

export function OrdersListPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const showFin = can('orders.view_financials'); // DJ-AUDIT-0009: the server sends the status only with this key
  const { date, dateTime } = useFormat();
  const [view, setView] = useState<'table' | 'board'>(() => { try { return localStorage.getItem(VIEW_KEY) === 'board' ? 'board' : 'table'; } catch { return 'table'; } });
  const [status, setStatus] = useState('active');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => {
    const h = setTimeout(() => { setDebounced(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(h);
  }, [search]);
  const pageSize = view === 'board' ? 100 : 20;
  const q = useQuery({ queryKey: ['orders', { status, from, to, debounced, page, pageSize }], queryFn: () => api<Paged<Row>>(`/api/orders${qs({ status, from, to, search: debounced, page: view === 'board' ? 1 : page, pageSize })}`), placeholderData: keepPreviousData });
  const switchView = (v: 'table' | 'board') => { setView(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* ignore */ } };

  return (
    <div>
      <PageHeader
        title={t('orders.title')}
        subtitle={t('orders.subtitle')}
        actions={
          <>
            <div className="inline-flex rounded-md border border-input p-0.5" role="group">
              <Button size="sm" variant={view === 'table' ? 'secondary' : 'ghost'} onClick={() => switchView('table')} aria-pressed={view === 'table'}><List /> {t('orders.table')}</Button>
              <Button size="sm" variant={view === 'board' ? 'secondary' : 'ghost'} onClick={() => switchView('board')} aria-pressed={view === 'board'}><Columns3 /> {t('orders.board')}</Button>
            </div>
            {can('orders.create') && <Button asChild><Link to="/orders/new"><Plus /> {t('orders.new')}</Link></Button>}
          </>
        }
      />
      <Card className="mb-4">
        <div className="flex flex-wrap items-center gap-3 p-4">
          <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('common.search')} aria-label={t('common.search')} className="max-w-xs" />
          <NativeSelect value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label={t('orders.status')} className="w-auto">
            <option value="active">{t('orders.activeOnly')}</option>
            <option value="">{t('common.all')}</option>
            {OPERATIONAL_STATUSES.map((s) => <option key={s} value={s}>{t(`status.order.${s}`)}</option>)}
          </NativeSelect>
          <Input type="date" dir="ltr" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} aria-label="from" className="w-auto" />
          <Input type="date" dir="ltr" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} aria-label="to" className="w-auto" />
        </div>
      </Card>
      {q.isError && <ErrorAlert error={q.error} onRetry={() => q.refetch()} />}
      {q.isPending ? <TableSkeleton /> : q.data && q.data.items.length === 0 ? <Card><EmptyState title={t('orders.empty')} /></Card> : q.data && (view === 'table' ? (
        <Card>
          <Table data-testid="orders-table">
            <THead><TR><TH>{t('orders.reference')}</TH><TH>{t('orders.customer')}</TH><TH>{t('orders.eventDate')}</TH><TH>{t('orders.venue')}</TH><TH>{t('orders.status')}</TH>{showFin && <TH>{t('orders.financialStatus')}</TH>}</TR></THead>
            <TBody>
              {q.data.items.map((o) => (
                <TR key={o.id}>
                  <TD><Link to={`/orders/${o.id}`} className="ltr-data font-medium text-berry hover:underline">{o.reference}</Link></TD>
                  <TD>{o.customerName}</TD>
                  <TD className="whitespace-nowrap">{dateTime(o.plannedServiceStartAt)}</TD>
                  <TD className="text-muted-foreground">{[o.venueName, o.city].filter(Boolean).join(' · ') || '—'}</TD>
                  <TD><StatusBadge kind="order" status={o.operationalStatus} /></TD>
                  {showFin && <TD>{o.financialStatus && <StatusBadge kind="financial" status={o.financialStatus} />}</TD>}
                </TR>
              ))}
            </TBody>
          </Table>
          <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
        </Card>
      ) : (
        <div className="flex gap-3 overflow-x-auto pb-4" data-testid="orders-board">
          {BOARD_COLUMNS.map((col) => {
            const items = q.data.items.filter((o) => o.operationalStatus === col);
            return (
              <section key={col} className="flex w-64 shrink-0 flex-col gap-2 rounded-lg bg-muted/60 p-2" aria-label={t(`status.order.${col}`)}>
                <h2 className="flex items-center justify-between px-1 text-sm">{t(`status.order.${col}`)} <span className="text-xs text-muted-foreground">{items.length}</span></h2>
                {items.map((o) => (
                  <Link key={o.id} to={`/orders/${o.id}`} className="rounded-md border border-border bg-surface p-3 text-sm shadow-xs hover:border-berry/40">
                    <p className="ltr-data text-xs text-muted-foreground">{o.reference}</p>
                    <p className="font-medium">{o.customerName}</p>
                    <p className="text-xs text-muted-foreground">{date(o.eventDate)}</p>
                  </Link>
                ))}
              </section>
            );
          })}
        </div>
      ))}
    </div>
  );
}
