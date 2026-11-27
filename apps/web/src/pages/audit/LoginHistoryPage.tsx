import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Input, NativeSelect } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { api, qs } from '@/lib/api';
import { describeDevice, useFormat } from '@/lib/format';
import type { LoginEventRow, Paged } from '@/lib/types';

export function LoginHistoryPage() {
  const { t } = useTranslation();
  const { dateTime } = useFormat();
  const [page, setPage] = useState(1);
  const [email, setEmail] = useState('');
  const [debounced, setDebounced] = useState('');
  const [success, setSuccess] = useState('');
  useEffect(() => {
    const id = setTimeout(() => {
      setDebounced(email.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(id);
  }, [email]);
  const q = useQuery({
    queryKey: ['login-history', { page, debounced, success }],
    queryFn: () => api<Paged<LoginEventRow>>(`/api/login-history${qs({ page, pageSize: 25, email: debounced, success })}`),
    placeholderData: keepPreviousData,
  });

  return (
    <div>
      <PageHeader title={t('loginHistory.title')} subtitle={t('loginHistory.subtitle')} />
      <Card>
        <div className="flex flex-wrap gap-3 border-b border-border p-4">
          <Input type="search" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t('loginHistory.email')} aria-label={t('loginHistory.email')} className="ltr-data max-w-xs" />
          <NativeSelect
            value={success}
            onChange={(e) => {
              setSuccess(e.target.value);
              setPage(1);
            }}
            aria-label={t('loginHistory.result')}
            className="w-auto"
          >
            <option value="">{t('common.all')}</option>
            <option value="true">{t('loginHistory.success')}</option>
            <option value="false">{t('loginHistory.failure')}</option>
          </NativeSelect>
        </div>
        {q.isError && (
          <div className="p-4">
            <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
          </div>
        )}
        {q.isPending ? (
          <TableSkeleton />
        ) : q.data && q.data.items.length === 0 ? (
          <EmptyState title={t('loginHistory.empty')} />
        ) : (
          q.data && (
            <>
              <Table data-testid="login-history-table">
                <THead>
                  <TR>
                    <TH>{t('loginHistory.time')}</TH>
                    <TH>{t('loginHistory.email')}</TH>
                    <TH>{t('loginHistory.result')}</TH>
                    <TH>{t('loginHistory.device')}</TH>
                    <TH>{t('loginHistory.ip')}</TH>
                  </TR>
                </THead>
                <TBody>
                  {q.data.items.map((e) => (
                    <TR key={e.id}>
                      <TD className="whitespace-nowrap text-muted-foreground">{dateTime(e.createdAt)}</TD>
                      <TD className="ltr-data">{e.emailAttempted}</TD>
                      <TD>
                        {e.success ? (
                          <Badge tone="success">{t('loginHistory.success')}</Badge>
                        ) : (
                          <span className="inline-flex flex-wrap items-center gap-1.5">
                            <Badge tone="danger">{t('loginHistory.failure')}</Badge>
                            {e.failureReason && <span className="text-xs text-muted-foreground">{t(`loginHistory.reasons.${e.failureReason}`, { defaultValue: e.failureReason })}</span>}
                          </span>
                        )}
                      </TD>
                      <TD>{describeDevice(e.userAgent)}</TD>
                      <TD className="ltr-data text-muted-foreground">{e.ip ?? '—'}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
            </>
          )
        )}
      </Card>
    </div>
  );
}
