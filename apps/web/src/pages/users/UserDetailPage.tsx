import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, LogOut, Plus, ShieldOff, ShieldCheck, Trash2 } from 'lucide-react';
import { Tabs } from 'radix-ui';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Alert, EmptyState, ErrorAlert, Skeleton, TableSkeleton } from '@/components/ui/feedback';
import { Field, Input, NativeSelect } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { describeDevice, useFormat, useLocalized } from '@/lib/format';
import type { Catalog, LoginEventRow, SessionRow, UserRow } from '@/lib/types';
import { NotFoundPage } from '../StatusPages';
import { TempPasswordNotice } from './TempPasswordNotice';
import { TierBadge, UserStatusBadge, useRoles } from './shared';
import { AsyncButton } from '@/components/ui/async-button';

interface UserDetail {
  user: UserRow;
  canManage: boolean;
  manageBlockedReason: string | null;
}

const tabTrigger =
  'cursor-pointer border-b-2 border-transparent px-4 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground data-[state=active]:border-primary data-[state=active]:text-primary';

export function UserDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['user', id], queryFn: () => api<UserDetail>(`/api/users/${id}`) });

  if (q.isPending) return <Skeleton className="h-64" />;
  if (q.isError) return (q.error as { status?: number }).status === 404 ? <NotFoundPage /> : <ErrorAlert error={q.error} onRetry={() => q.refetch()} />;
  const { user, canManage, manageBlockedReason } = q.data;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={user.fullName} subtitle={user.email} actions={<UserStatusBadge user={user} />} />
      {!canManage && manageBlockedReason && (
        <Alert tone="info">{t('users.manageBlocked', { reason: t(`errors.${manageBlockedReason}`) })}</Alert>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <ProfileCard user={user} canEdit={canManage && can('users.edit')} />
        <ActionsCard user={user} canManage={canManage} />
      </div>
      <Card>
        <Tabs.Root defaultValue="permissions" dir={document.documentElement.dir as 'rtl' | 'ltr'}>
          <Tabs.List className="flex overflow-x-auto border-b border-border px-2" aria-label={t('common.details')}>
            <Tabs.Trigger value="permissions" className={tabTrigger}>
              {t('users.permissions')}
            </Tabs.Trigger>
            {can('sessions.view') && (
              <Tabs.Trigger value="sessions" className={tabTrigger}>
                {t('users.sessions')}
              </Tabs.Trigger>
            )}
            {can('login_history.view') && (
              <Tabs.Trigger value="logins" className={tabTrigger}>
                {t('users.loginHistory')}
              </Tabs.Trigger>
            )}
          </Tabs.List>
          <Tabs.Content value="permissions" className="p-5">
            <PermissionsPanel user={user} canEdit={canManage && can('users.permissions.manage')} />
          </Tabs.Content>
          {can('sessions.view') && (
            <Tabs.Content value="sessions" className="p-0">
              <SessionsPanel user={user} canRevoke={canManage && can('sessions.revoke')} />
            </Tabs.Content>
          )}
          {can('login_history.view') && (
            <Tabs.Content value="logins" className="p-0">
              <LoginsPanel userId={user.id} />
            </Tabs.Content>
          )}
        </Tabs.Root>
      </Card>
    </div>
  );
}

function ProfileCard({ user, canEdit }: { user: UserRow; canEdit: boolean }) {
  const { t } = useTranslation();
  const { me } = useAuth();
  const { dateTime } = useFormat();
  const localized = useLocalized();
  const qc = useQueryClient();
  const roles = useRoles();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ fullName: user.fullName, phone: user.phone ?? '', locale: user.locale, roleId: user.role.id });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const isOwner = me?.user.tier === 'owner';
  const assignable = (roles.data?.items ?? []).filter((r) => isOwner || r.tier === 'staff' || r.id === user.role.id);

  const rows: [string, React.ReactNode][] = [
    [t('auth.email'), <span className="ltr-data">{user.email}</span>],
    [t('users.phone'), user.phone ? <span className="ltr-data">{user.phone}</span> : '—'],
    [
      t('users.role'),
      <span className="inline-flex items-center gap-2">
        {localized(user.role)} <TierBadge tier={user.role.tier} />
      </span>,
    ],
    [t('users.locale'), t(`locales.${user.locale}`)],
    [t('users.columns.lastLogin'), user.lastLoginAt ? dateTime(user.lastLoginAt) : t('users.never')],
  ];

  return (
    <Card className="lg:col-span-2">
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>{t('users.profile')}</CardTitle>
        {canEdit && !editing && (
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
            {t('common.edit')}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {editing ? (
          <form
            className="flex flex-col gap-4"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                await api(`/api/users/${user.id}`, { method: 'PATCH', body: form });
                toast.success(t('users.updated'));
                await qc.invalidateQueries({ queryKey: ['user', user.id] });
                await qc.invalidateQueries({ queryKey: ['users'] });
                setEditing(false);
              } catch (err) {
                setError(err);
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="ep-name" label={t('users.fullName')}>
                <Input id="ep-name" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} required minLength={2} />
              </Field>
              <Field id="ep-phone" label={t('users.phone')}>
                <Input id="ep-phone" dir="ltr" className="ltr-data" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </Field>
              <Field id="ep-role" label={t('users.role')} hint={isOwner ? undefined : t('users.privilegedRoleNote')}>
                <NativeSelect id="ep-role" value={form.roleId} onChange={(e) => setForm({ ...form, roleId: e.target.value })}>
                  {assignable.map((r) => (
                    <option key={r.id} value={r.id}>
                      {localized(r)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field id="ep-locale" label={t('users.locale')}>
                <NativeSelect id="ep-locale" value={form.locale} onChange={(e) => setForm({ ...form, locale: e.target.value as 'ar' | 'en' })}>
                  <option value="ar">{t('locales.ar')}</option>
                  <option value="en">{t('locales.en')}</option>
                </NativeSelect>
              </Field>
            </div>
            {error !== null && <ErrorAlert error={error} />}
            <div className="flex gap-2">
              <Button type="submit" loading={busy}>
                {t('common.saveChanges')}
              </Button>
              <Button type="button" variant="outline" onClick={() => setEditing(false)}>
                {t('common.cancel')}
              </Button>
            </div>
          </form>
        ) : (
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            {rows.map(([k, v]) => (
              <div key={k} className="flex flex-col">
                <dt className="text-xs text-muted-foreground">{k}</dt>
                <dd className="text-sm">{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </CardContent>
    </Card>
  );
}

function ActionsCard({ user, canManage }: { user: UserRow; canManage: boolean }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<'deactivate' | 'reactivate' | 'reset' | 'revokeAll' | 'mfa' | null>(null);
  const [tempPassword, setTempPassword] = useState<string | null>(null);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['user', user.id] }), qc.invalidateQueries({ queryKey: ['users'] }), qc.invalidateQueries({ queryKey: ['user-sessions', user.id] })]);

  const actions = [
    can('users.deactivate') && user.isActive && { key: 'deactivate' as const, label: t('users.deactivate'), icon: ShieldOff, variant: 'outline' as const },
    can('users.deactivate') && !user.isActive && { key: 'reactivate' as const, label: t('users.reactivate'), icon: ShieldCheck, variant: 'outline' as const },
    can('users.reset_password') && { key: 'reset' as const, label: t('users.resetPassword'), icon: KeyRound, variant: 'outline' as const },
    can('users.mfa.reset') && { key: 'mfa' as const, label: t('mfa.reset'), icon: KeyRound, variant: 'outline' as const },
    can('sessions.revoke') && { key: 'revokeAll' as const, label: t('users.revokeAll'), icon: LogOut, variant: 'outline' as const },
  ].filter(Boolean) as { key: 'deactivate' | 'reactivate' | 'reset' | 'revokeAll' | 'mfa'; label: string; icon: typeof KeyRound; variant: 'outline' }[];

  if (!canManage || !actions.length) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('users.accountActions')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {actions.map((a) => (
          <Button key={a.key} variant={a.variant} className={a.key === 'deactivate' ? 'justify-start text-danger' : 'justify-start'} onClick={() => setDialog(a.key)} data-testid={`action-${a.key}`}>
            <a.icon /> {a.label}
          </Button>
        ))}
      </CardContent>
      <ConfirmDialog
        open={dialog === 'deactivate'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={t('users.deactivateTitle', { name: user.fullName })}
        body={t('users.deactivateBody')}
        confirmLabel={t('users.deactivate')}
        tone="danger"
        requireReason
        onConfirm={async (reason) => {
          await api(`/api/users/${user.id}/deactivate`, { method: 'POST', body: { reason } });
          toast.success(t('users.updated'));
          await refresh();
        }}
      />
      <ConfirmDialog
        open={dialog === 'reactivate'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={t('users.reactivateTitle', { name: user.fullName })}
        confirmLabel={t('users.reactivate')}
        requireReason
        onConfirm={async (reason) => {
          await api(`/api/users/${user.id}/reactivate`, { method: 'POST', body: { reason } });
          toast.success(t('users.updated'));
          await refresh();
        }}
      />
      <ConfirmDialog
        open={dialog === 'reset'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={t('users.resetTitle', { name: user.fullName })}
        body={t('users.resetBody')}
        confirmLabel={t('users.resetPassword')}
        tone="danger"
        requireReason
        onConfirm={async (reason) => {
          const res = await api<{ temporaryPassword: string }>(`/api/users/${user.id}/reset-password`, { method: 'POST', body: { reason } });
          setTempPassword(res.temporaryPassword);
          await refresh();
        }}
      />
      <ConfirmDialog
        open={dialog === 'mfa'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={t('mfa.reset')}
        body={t('mfa.resetBody')}
        confirmLabel={t('mfa.reset')}
        tone="danger"
        requireReason
        onConfirm={async (reason) => {
          await api(`/api/users/${user.id}/mfa/reset`, { method: 'POST', body: { reason } });
          toast.success(t('users.updated'));
          await refresh();
        }}
      />
      <ConfirmDialog
        open={dialog === 'revokeAll'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={t('users.revokeAllTitle', { name: user.fullName })}
        confirmLabel={t('users.revokeAll')}
        tone="danger"
        requireReason
        onConfirm={async (reason) => {
          await api(`/api/users/${user.id}/sessions/revoke-all`, { method: 'POST', body: { reason } });
          toast.success(t('users.updated'));
          await refresh();
        }}
      />
      <Dialog open={tempPassword !== null} onOpenChange={(o) => !o && setTempPassword(null)}>
        <DialogContent title={t('users.tempPasswordTitle')}>
          {tempPassword && <TempPasswordNotice password={tempPassword} />}
          <DialogFooter>
            <Button onClick={() => setTempPassword(null)}>{t('common.close')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

interface OverrideDraft {
  permissionKey: string;
  effect: 'grant' | 'deny';
  reason: string;
}

function PermissionsPanel({ user, canEdit }: { user: UserRow; canEdit: boolean }) {
  const { t, i18n } = useTranslation();
  const { can, me } = useAuth();
  const { number } = useFormat();
  const qc = useQueryClient();
  const perms = useQuery({
    queryKey: ['user-permissions', user.id],
    queryFn: () => api<{ wildcard: boolean; roleKeys: string[]; effective: string[]; overrides: OverrideDraft[] }>(`/api/users/${user.id}/permissions`),
  });
  const catalog = useQuery({ queryKey: ['catalog'], queryFn: () => api<Catalog>('/api/permissions'), enabled: can('roles.view') });
  const [draft, setDraft] = useState<OverrideDraft[] | null>(null);
  const [adding, setAdding] = useState<OverrideDraft>({ permissionKey: '', effect: 'grant', reason: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const labelOf = useMemo(() => {
    const map = new Map((catalog.data?.items ?? []).map((p) => [p.key, i18n.language === 'en' ? p.nameEn : p.nameAr]));
    return (k: string) => map.get(k) ?? k;
  }, [catalog.data, i18n.language]);

  if (perms.isPending) return <TableSkeleton rows={3} />;
  if (perms.isError) return <ErrorAlert error={perms.error} onRetry={() => perms.refetch()} />;
  if (perms.data.wildcard) return <Alert tone="info">{t('users.wildcardNote')}</Alert>;

  const current = draft ?? perms.data.overrides.map((o) => ({ permissionKey: o.permissionKey, effect: o.effect, reason: o.reason }));
  const dirty = draft !== null;
  const actorHolds = (k: string) => me?.user.wildcard || me?.permissions.includes(k);
  const options = (catalog.data?.items ?? []).filter((p) => !p.deprecated && !current.some((o) => o.permissionKey === p.key) && actorHolds(p.key));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap gap-2 text-sm">
        <Badge tone="berry">{t('users.effectiveCount', { n: number(perms.data.effective.length) })}</Badge>
        <Badge tone="outline">
          {t('users.roleKeys')}: {number(perms.data.roleKeys.length)}
        </Badge>
      </div>
      <div className="flex flex-col gap-3">
        <div>
          <h3 className="text-base">{t('users.overrides')}</h3>
          <p className="text-sm text-muted-foreground">{t('users.overridesHint')}</p>
        </div>
        {current.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('users.noOverrides')}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {current.map((o) => (
              <li key={o.permissionKey} className="flex flex-wrap items-center gap-3 p-3">
                <Badge tone={o.effect === 'grant' ? 'success' : 'danger'}>{t(`users.${o.effect}`)}</Badge>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{labelOf(o.permissionKey)}</p>
                  <p className="ltr-data text-xs text-muted-foreground">{o.permissionKey}</p>
                  <p className="text-xs text-muted-foreground">
                    {t('common.reason')}: {o.reason}
                  </p>
                </div>
                {canEdit && actorHolds(o.permissionKey) && (
                  <Button size="icon-sm" variant="ghost" aria-label={t('users.remove')} onClick={() => setDraft(current.filter((x) => x.permissionKey !== o.permissionKey))}>
                    <Trash2 />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {canEdit && catalog.data && (
          <div className="grid gap-3 rounded-md border border-dashed border-input p-3 md:grid-cols-[1fr_auto_1fr_auto] md:items-end">
            <Field id="ov-key" label={t('users.permission')}>
              <NativeSelect id="ov-key" value={adding.permissionKey} onChange={(e) => setAdding({ ...adding, permissionKey: e.target.value })}>
                <option value="">{t('users.selectPermission')}</option>
                {options.map((p) => (
                  <option key={p.key} value={p.key}>
                    {(i18n.language === 'en' ? p.nameEn : p.nameAr) + (p.active ? '' : ` · ${t('roles.planned', { phase: p.phase })}`)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field id="ov-effect" label={t('users.effect')}>
              <NativeSelect id="ov-effect" value={adding.effect} onChange={(e) => setAdding({ ...adding, effect: e.target.value as 'grant' | 'deny' })}>
                <option value="grant">{t('users.grant')}</option>
                <option value="deny">{t('users.deny')}</option>
              </NativeSelect>
            </Field>
            <Field id="ov-reason" label={t('common.reason')}>
              <Input id="ov-reason" value={adding.reason} onChange={(e) => setAdding({ ...adding, reason: e.target.value })} maxLength={500} />
            </Field>
            <Button
              type="button"
              variant="secondary"
              disabled={!adding.permissionKey || adding.reason.trim().length < 3}
              onClick={() => {
                setDraft([...current, { ...adding, reason: adding.reason.trim() }]);
                setAdding({ permissionKey: '', effect: 'grant', reason: '' });
              }}
            >
              <Plus /> {t('users.addOverride')}
            </Button>
          </div>
        )}
        {error !== null && <ErrorAlert error={error} />}
        {dirty && (
          <div className="flex gap-2">
            <AsyncButton
              loading={busy}
              action={async () => {
                setBusy(true);
                setError(null);
                try {
                  await api(`/api/users/${user.id}/permissions`, { method: 'PUT', body: { overrides: current } });
                  toast.success(t('users.updated'));
                  setDraft(null);
                  await qc.invalidateQueries({ queryKey: ['user-permissions', user.id] });
                } catch (err) {
                  setError(err);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {t('common.saveChanges')}
            </AsyncButton>
            <Button variant="outline" onClick={() => setDraft(null)}>
              {t('common.cancel')}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function SessionsPanel({ user, canRevoke }: { user: UserRow; canRevoke: boolean }) {
  const { t } = useTranslation();
  const { dateTime } = useFormat();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['user-sessions', user.id], queryFn: () => api<{ items: SessionRow[] }>(`/api/users/${user.id}/sessions`) });
  const [revoking, setRevoking] = useState<string | null>(null);
  if (q.isPending) return <TableSkeleton rows={2} />;
  if (q.isError) return <div className="p-4"><ErrorAlert error={q.error} onRetry={() => q.refetch()} /></div>;
  if (!q.data.items.length) return <EmptyState title={t('users.noSessions')} />;
  return (
    <>
      <Table>
        <THead>
          <TR>
            <TH>{t('loginHistory.device')}</TH>
            <TH>{t('loginHistory.ip')}</TH>
            <TH>{t('users.columns.lastLogin')}</TH>
            {canRevoke && <TH className="w-24" />}
          </TR>
        </THead>
        <TBody>
          {q.data.items.map((s) => (
            <TR key={s.id}>
              <TD>{describeDevice(s.userAgent)}</TD>
              <TD className="ltr-data text-muted-foreground">{s.ip ?? '—'}</TD>
              <TD className="text-muted-foreground">{dateTime(s.lastSeenAt)}</TD>
              {canRevoke && (
                <TD>
                  <Button size="sm" variant="outline" onClick={() => setRevoking(s.id)}>
                    {t('users.revoke')}
                  </Button>
                </TD>
              )}
            </TR>
          ))}
        </TBody>
      </Table>
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(o) => !o && setRevoking(null)}
        title={t('users.revokeTitle')}
        tone="danger"
        requireReason
        confirmLabel={t('users.revoke')}
        onConfirm={async (reason) => {
          await api(`/api/sessions/${revoking}/revoke`, { method: 'POST', body: { reason } });
          await qc.invalidateQueries({ queryKey: ['user-sessions', user.id] });
        }}
      />
    </>
  );
}

export function LoginTable({ items }: { items: LoginEventRow[] }) {
  const { t } = useTranslation();
  const { dateTime } = useFormat();
  if (!items.length) return <EmptyState title={t('users.noLogins')} />;
  return (
    <Table>
      <THead>
        <TR>
          <TH>{t('loginHistory.time')}</TH>
          <TH>{t('loginHistory.result')}</TH>
          <TH>{t('loginHistory.device')}</TH>
          <TH>{t('loginHistory.ip')}</TH>
        </TR>
      </THead>
      <TBody>
        {items.map((e) => (
          <TR key={e.id}>
            <TD className="whitespace-nowrap text-muted-foreground">{dateTime(e.createdAt)}</TD>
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
  );
}

function LoginsPanel({ userId }: { userId: string }) {
  const q = useQuery({ queryKey: ['user-logins', userId], queryFn: () => api<{ items: LoginEventRow[] }>(`/api/users/${userId}/login-history`) });
  if (q.isPending) return <TableSkeleton rows={3} />;
  if (q.isError) return <div className="p-4"><ErrorAlert error={q.error} onRetry={() => q.refetch()} /></div>;
  return <LoginTable items={q.data.items} />;
}
