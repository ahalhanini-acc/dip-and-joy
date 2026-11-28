import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Download, Plus, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { Switch } from '@/components/ui/switch';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat } from '@/lib/format';
import type { Paged } from '@/lib/types';
import { CreateCustomerDialog } from './CreateCustomerDialog';
import { DownloadLink } from '@/components/ui/download-link';

export interface CustomerRow {
  id: string; code: string; customerType: string; fullName: string; companyName: string | null; phonePrimary: string | null; phoneSecondary: string | null;
  whatsapp: string | null; whatsappConsent: boolean; email: string | null; city: string | null; area: string | null; address: string | null; contactSource: string;
  notes: string | null; createdAt: string; archived: boolean; contactMasked: boolean;
}

export function CustomersListPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { date } = useFormat();
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [archived, setArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => { setDebounced(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(id);
  }, [search]);
  const q = useQuery({ queryKey: ['customers', { debounced, archived, page }], queryFn: () => api<Paged<CustomerRow>>(`/api/customers${qs({ search: debounced, archived: archived ? 'true' : undefined, page, pageSize: 20 })}`), placeholderData: keepPreviousData });

  return (
    <div>
      <PageHeader
        title={t('customers.title')}
        subtitle={t('customers.subtitle')}
        actions={
          <>
            {can('customers.export') && (
              <DownloadLink variant="outline" href="/api/customers/export.csv" filename="customers.csv">
                <Download /> {t('customers.export')}
              </DownloadLink>
            )}
            {can('customers.create') && (
              <Button onClick={() => setOpen(true)} data-testid="new-customer">
                <Plus /> {t('customers.new')}
              </Button>
            )}
          </>
        }
      />
      <Card>
        <div className="flex flex-wrap items-center gap-4 border-b border-border p-4">
          <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`${t('common.search')}: ${t('customers.name')} / ${t('customers.phone')}`} aria-label={t('common.search')} className="max-w-sm" />
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={archived} onCheckedChange={(v) => { setArchived(v); setPage(1); }} aria-label={t('customers.showArchived')} />
            {t('customers.showArchived')}
          </label>
        </div>
        {q.isError && <div className="p-4"><ErrorAlert error={q.error} onRetry={() => q.refetch()} /></div>}
        {q.isPending ? (
          <TableSkeleton />
        ) : q.data && q.data.items.length === 0 ? (
          <EmptyState icon={<Users className="size-6" aria-hidden />} title={debounced ? t('common.noResults') : t('customers.empty')} />
        ) : (
          q.data && (
            <>
              <Table data-testid="customers-table">
                <THead>
                  <TR>
                    <TH>{t('customers.code')}</TH>
                    <TH>{t('customers.name')}</TH>
                    <TH>{t('customers.phone')}</TH>
                    <TH>{t('customers.city')}</TH>
                    <TH>{t('customers.source')}</TH>
                    <TH>{t('customers.added')}</TH>
                  </TR>
                </THead>
                <TBody>
                  {q.data.items.map((c) => (
                    <TR key={c.id}>
                      <TD className="ltr-data text-muted-foreground">{c.code}</TD>
                      <TD className="font-medium">
                        <Link to={`/customers/${c.id}`} className="text-berry hover:underline">{c.fullName}</Link>
                        {c.companyName && <span className="ms-2 text-xs text-muted-foreground">{c.companyName}</span>}
                      </TD>
                      <TD className="ltr-data">{c.phonePrimary}</TD>
                      <TD>{c.city ?? '—'}</TD>
                      <TD><Badge tone="outline">{t(`source.${c.contactSource}`)}</Badge></TD>
                      <TD className="text-muted-foreground">{date(c.createdAt)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
            </>
          )
        )}
      </Card>
      {can('customers.create') && <CreateCustomerDialog open={open} onOpenChange={setOpen} />}
    </div>
  );
}
