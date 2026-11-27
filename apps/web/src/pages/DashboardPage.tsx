import { useQuery } from '@tanstack/react-query';
import { Activity, LayoutDashboard, ShieldAlert, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent } from '@/components/ui/card';
import { EmptyState, ErrorAlert, Skeleton } from '@/components/ui/feedback';
import { PageHeader } from '@/components/ui/page-header';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat, useLocalized } from '@/lib/format';

const ICONS = { activeUsers: Users, activeSessions: Activity, failedLogins24h: ShieldAlert } as const;

export function DashboardPage() {
  const { t } = useTranslation();
  const { me } = useAuth();
  const { number, dateTime } = useFormat();
  const localized = useLocalized();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api<{ widgets: Record<string, number>; generatedAt: string }>('/api/dashboard') });
  const widgets = Object.entries(q.data?.widgets ?? {});

  return (
    <div>
      <PageHeader
        title={t('dashboard.welcome', { name: me?.user.fullName ?? '' })}
        subtitle={me ? t('dashboard.yourRole', { role: localized({ nameAr: me.user.roleNameAr, nameEn: me.user.roleNameEn }) }) : undefined}
      />
      {q.isError && <ErrorAlert error={q.error} onRetry={() => q.refetch()} />}
      {q.isPending && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      )}
      {widgets.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="dashboard-widgets">
          {widgets.map(([key, value]) => {
            const Icon = ICONS[key as keyof typeof ICONS] ?? LayoutDashboard;
            return (
              <Card key={key}>
                <CardContent className="flex items-center gap-4 p-5">
                  <div className="rounded-lg bg-rose/60 p-3 text-berry">
                    <Icon className="size-6" aria-hidden />
                  </div>
                  <div>
                    <p className="text-sm text-muted-foreground">{t(`dashboard.widgets.${key}`)}</p>
                    <p className="text-3xl font-semibold tabular-nums text-ink">{number(value)}</p>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
      {q.isSuccess && (
        <Card className="mt-6">
          <EmptyState title={t('dashboard.emptyTitle')} body={t('dashboard.emptyBody')} icon={<LayoutDashboard className="size-6" aria-hidden />} />
        </Card>
      )}
      {q.data && <p className="mt-4 text-xs text-muted-foreground">{t('dashboard.generatedAt', { time: dateTime(q.data.generatedAt) })}</p>}
    </div>
  );
}
