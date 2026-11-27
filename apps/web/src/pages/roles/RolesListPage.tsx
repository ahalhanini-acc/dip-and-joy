import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Card } from '@/components/ui/card';
import { ErrorAlert, Skeleton } from '@/components/ui/feedback';
import { PageHeader } from '@/components/ui/page-header';
import { useFormat, useLocalized } from '@/lib/format';
import { TierBadge, useRoles } from '../users/shared';

export function RolesListPage() {
  const { t, i18n } = useTranslation();
  const { number } = useFormat();
  const localized = useLocalized();
  const q = useRoles();
  const Chevron = i18n.dir() === 'rtl' ? ChevronLeft : ChevronRight;

  return (
    <div>
      <PageHeader title={t('roles.title')} subtitle={t('roles.subtitle')} />
      {q.isError && <ErrorAlert error={q.error} onRetry={() => q.refetch()} />}
      {q.isPending ? (
        <div className="grid gap-4 md:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2" data-testid="roles-list">
          {q.data?.items.map((r) => (
            <Link key={r.id} to={`/admin/roles/${r.id}`} className="group">
              <Card className="flex h-full items-start gap-4 p-5 transition-colors group-hover:border-berry/40">
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg">{localized(r)}</h2>
                    <TierBadge tier={r.tier} />
                  </div>
                  <p className="text-sm text-muted-foreground">{i18n.language === 'en' ? r.descriptionEn : r.descriptionAr}</p>
                  <p className="text-xs text-muted-foreground">
                    {r.isWildcard ? t('roles.allPermissions') : t('roles.permissionsCount', { n: number(r.permissionCount) })} · {t('roles.users', { n: number(r.activeUserCount) })}
                  </p>
                </div>
                <Chevron className="mt-1 size-5 text-muted-foreground group-hover:text-berry" aria-hidden />
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
