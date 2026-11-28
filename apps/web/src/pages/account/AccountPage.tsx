import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, Input, NativeSelect } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { setLocale } from '@/i18n';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { describeDevice, useFormat } from '@/lib/format';
import type { LoginEventRow, SessionRow } from '@/lib/types';
import { ChangePasswordForm } from '../ChangePasswordForm';
import { LoginTable } from '../users/UserDetailPage';
import { AsyncButton } from '@/components/ui/async-button';

export function AccountPage() {
  const { t } = useTranslation();
  const { me, refresh } = useAuth();
  const { dateTime } = useFormat();
  const qc = useQueryClient();
  const [fullName, setFullName] = useState(me?.user.fullName ?? '');
  const [locale, setLoc] = useState<'ar' | 'en'>(me?.user.locale ?? 'ar');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const sessions = useQuery({ queryKey: ['my-sessions'], queryFn: () => api<{ items: SessionRow[] }>('/api/auth/sessions') });
  const logins = useQuery({ queryKey: ['my-logins'], queryFn: () => api<{ items: LoginEventRow[] }>('/api/auth/login-history') });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('account.title')} subtitle={me?.user.email} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t('account.profile')}</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              className="flex flex-col gap-4"
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError(null);
                try {
                  await api('/api/auth/me', { method: 'PATCH', body: { fullName, locale } });
                  await setLocale(locale);
                  await refresh();
                  toast.success(t('account.saved'));
                } catch (err) {
                  setError(err);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Field id="acc-name" label={t('users.fullName')}>
                <Input id="acc-name" value={fullName} onChange={(e) => setFullName(e.target.value)} required minLength={2} maxLength={120} />
              </Field>
              <Field id="acc-locale" label={t('users.locale')}>
                <NativeSelect id="acc-locale" value={locale} onChange={(e) => setLoc(e.target.value as 'ar' | 'en')}>
                  <option value="ar">{t('locales.ar')}</option>
                  <option value="en">{t('locales.en')}</option>
                </NativeSelect>
              </Field>
              {error !== null && <ErrorAlert error={error} />}
              <Button type="submit" loading={busy} className="self-start">
                {t('common.saveChanges')}
              </Button>
            </form>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t('account.security')}</CardTitle>
          </CardHeader>
          <CardContent>
            <ChangePasswordForm onDone={() => qc.invalidateQueries({ queryKey: ['my-sessions'] })} />
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{t('account.mySessions')}</CardTitle>
        </CardHeader>
        {sessions.isPending ? (
          <TableSkeleton rows={2} />
        ) : sessions.isError ? (
          <div className="p-4">
            <ErrorAlert error={sessions.error} onRetry={() => sessions.refetch()} />
          </div>
        ) : (
          <ul className="flex flex-col divide-y divide-border border-t border-border">
            {sessions.data.items.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    {describeDevice(s.userAgent)} {s.current && <Badge tone="accent">{t('account.current')}</Badge>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t('account.lastSeen', { time: dateTime(s.lastSeenAt) })} · <span className="ltr-data">{s.ip ?? '—'}</span>
                  </p>
                </div>
                {!s.current && (
                  <AsyncButton
                    size="sm"
                    variant="outline"
                    action={async () => {
                      await api(`/api/auth/sessions/${s.id}/revoke`, { method: 'POST' });
                      await qc.invalidateQueries({ queryKey: ['my-sessions'] });
                    }}
                  >
                    {t('users.revoke')}
                  </AsyncButton>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t('account.recentLogins')}</CardTitle>
        </CardHeader>
        {logins.isPending ? <TableSkeleton rows={3} /> : logins.isError ? <div className="p-4"><ErrorAlert error={logins.error} /></div> : <LoginTable items={logins.data.items} />}
      </Card>
    </div>
  );
}
