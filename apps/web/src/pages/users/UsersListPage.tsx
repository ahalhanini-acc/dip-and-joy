import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Plus, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Input, NativeSelect } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat, useLocalized } from '@/lib/format';
import type { Paged, UserRow } from '@/lib/types';
import { CreateUserDialog } from './CreateUserDialog';
import { UserStatusBadge, useRoles } from './shared';

export function UsersListPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { dateTime } = useFormat();
  const localized = useLocalized();
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [status, setStatus] = useState<'all' | 'active' | 'inactive'>('all');
  const [roleId, setRoleId] = useState('');
  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(false);
  const roles = useRoles();

  useEffect(() => {
    const id = setTimeout(() => {
      setDebounced(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(id);
  }, [search]);

  const q = useQuery({
    queryKey: ['users', { debounced, status, roleId, page }],
    queryFn: () => api<Paged<UserRow>>(`/api/users${qs({ search: debounced, status, roleId, page, pageSize: 20 })}`),
    placeholderData: keepPreviousData,
  });

  return (
    <div>
      <PageHeader
        title={t('users.title')}
        subtitle={t('users.subtitle')}
        actions={
          can('users.create') && (
            <Button onClick={() => setCreateOpen(true)} data-testid="new-user">
              <Plus /> {t('users.new')}
            </Button>
          )
        }
      />
      <Card>
        <div className="flex flex-wrap gap-3 border-b border-border p-4">
          <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('common.searchPlaceholder')} aria-label={t('common.search')} className="max-w-xs" />
          <NativeSelect
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as typeof status);
              setPage(1);
            }}
            aria-label={t('users.statusFilter')}
            className="w-auto"
          >
            <option value="all">{t('common.all')}</option>
            <option value="active">{t('users.status.active')}</option>
            <option value="inactive">{t('users.status.inactive')}</option>
          </NativeSelect>
          {roles.data && (
            <NativeSelect
              value={roleId}
              onChange={(e) => {
                setRoleId(e.target.value);
                setPage(1);
              }}
              aria-label={t('users.roleFilter')}
              className="w-auto"
            >
              <option value="">{t('users.roleFilter')}: {t('common.all')}</option>
              {roles.data.items.map((r) => (
                <option key={r.id} value={r.id}>
                  {localized(r)}
                </option>
              ))}
            </NativeSelect>
          )}
        </div>
        {q.isError && (
          <div className="p-4">
            <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
          </div>
        )}
        {q.isPending ? (
          <TableSkeleton />
        ) : q.data && q.data.items.length === 0 ? (
          <EmptyState icon={<Users className="size-6" aria-hidden />} title={debounced || status !== 'all' || roleId ? t('common.noResults') : t('users.emptyTitle')} body={debounced ? undefined : t('users.emptyBody')} />
        ) : (
          q.data && (
            <>
              <Table data-testid="users-table">
                <THead>
                  <TR>
                    <TH>{t('users.columns.name')}</TH>
                    <TH>{t('users.columns.email')}</TH>
                    <TH>{t('users.columns.role')}</TH>
                    <TH>{t('users.columns.status')}</TH>
                    <TH>{t('users.columns.lastLogin')}</TH>
                  </TR>
                </THead>
                <TBody>
                  {q.data.items.map((u) => (
                    <TR key={u.id}>
                      <TD className="font-medium">
                        <Link to={`/admin/users/${u.id}`} className="text-berry hover:underline">
                          {u.fullName}
                        </Link>
                      </TD>
                      <TD className="ltr-data text-muted-foreground">{u.email}</TD>
                      <TD>{localized(u.role)}</TD>
                      <TD>
                        <UserStatusBadge user={u} />
                      </TD>
                      <TD className="whitespace-nowrap text-muted-foreground">{u.lastLoginAt ? dateTime(u.lastLoginAt) : t('users.never')}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
            </>
          )
        )}
      </Card>
      {can('users.create') && <CreateUserDialog open={createOpen} onOpenChange={setCreateOpen} />}
    </div>
  );
}
