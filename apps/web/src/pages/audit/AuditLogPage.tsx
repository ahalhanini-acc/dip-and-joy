import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronDown, ScrollText } from 'lucide-react';
import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { NativeSelect } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { api, qs } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { Paged } from '@/lib/types';

interface AuditRow {
  id: string;
  occurredAt: string;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string | null;
  before: unknown;
  after: unknown;
  metadata: unknown;
  ip: string | null;
  actor: { id: string; fullName: string | null; email: string | null } | null;
}

function Json({ label, value }: { label: string; value: unknown }) {
  if (value === null || value === undefined) return null;
  return (
    <div className="min-w-0 flex-1">
      <p className="mb-1 text-xs font-semibold text-muted-foreground">{label}</p>
      <pre className="ltr-data max-h-60 overflow-auto rounded-md bg-muted p-3 text-xs">{JSON.stringify(value, null, 2)}</pre>
    </div>
  );
}

export function AuditLogPage() {
  const { t } = useTranslation();
  const { dateTime } = useFormat();
  const [page, setPage] = useState(1);
  const [entityType, setEntityType] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['audit', { page, entityType }],
    queryFn: () => api<Paged<AuditRow>>(`/api/audit-logs${qs({ page, pageSize: 25, entityType })}`),
    placeholderData: keepPreviousData,
  });

  return (
    <div>
      <PageHeader title={t('audit.title')} subtitle={t('audit.subtitle')} />
      <Card>
        <div className="flex flex-wrap gap-3 border-b border-border p-4">
          <NativeSelect
            value={entityType}
            onChange={(e) => {
              setEntityType(e.target.value);
              setPage(1);
            }}
            aria-label={t('audit.entityFilter')}
            className="w-auto"
          >
            <option value="">
              {t('audit.entityFilter')}: {t('common.all')}
            </option>
            {['user', 'role', 'session', 'settings'].map((e) => (
              <option key={e} value={e}>
                {t(`audit.entities.${e}`)}
              </option>
            ))}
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
          <EmptyState icon={<ScrollText className="size-6" aria-hidden />} title={t('audit.empty')} />
        ) : (
          q.data && (
            <>
              <Table data-testid="audit-table">
                <THead>
                  <TR>
                    <TH>{t('audit.time')}</TH>
                    <TH>{t('audit.actor')}</TH>
                    <TH>{t('audit.action')}</TH>
                    <TH>{t('audit.entity')}</TH>
                    <TH>{t('audit.summary')}</TH>
                    <TH className="w-12" />
                  </TR>
                </THead>
                <TBody>
                  {q.data.items.map((row) => (
                    <Fragment key={row.id}>
                      <TR>
                        <TD className="whitespace-nowrap text-muted-foreground">{dateTime(row.occurredAt)}</TD>
                        <TD>{row.actor?.fullName ?? <span className="text-muted-foreground">{t('common.system')}</span>}</TD>
                        <TD className="font-medium">{t(`audit.actions.${row.action}`, { defaultValue: row.action })}</TD>
                        <TD>{t(`audit.entities.${row.entityType}`, { defaultValue: row.entityType })}</TD>
                        <TD className="max-w-64 truncate text-muted-foreground">{row.summary ?? '—'}</TD>
                        <TD>
                          <Button size="icon-sm" variant="ghost" aria-expanded={open === row.id} aria-label={t('common.details')} onClick={() => setOpen(open === row.id ? null : row.id)}>
                            <ChevronDown className={cn('transition-transform', open === row.id && 'rotate-180')} />
                          </Button>
                        </TD>
                      </TR>
                      {open === row.id && (
                        <tr className="border-b border-border bg-muted/30">
                          <td colSpan={6} className="p-4">
                            <div className="flex flex-col gap-3 md:flex-row">
                              <Json label={t('audit.before')} value={row.before} />
                              <Json label={t('audit.after')} value={row.after} />
                              <Json label={t('audit.metadata')} value={row.metadata} />
                            </div>
                            <p className="ltr-data mt-2 text-xs text-muted-foreground">
                              {row.entityType}:{row.entityId ?? '—'} · IP {row.ip ?? '—'}
                            </p>
                          </td>
                        </tr>
                      )}
                    </Fragment>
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
