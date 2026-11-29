import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, ShieldAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Alert, ErrorAlert, Skeleton } from '@/components/ui/feedback';
import { PageHeader } from '@/components/ui/page-header';
import { Switch } from '@/components/ui/switch';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat, useLocalized } from '@/lib/format';
import type { Catalog, PermissionItem, RoleTier } from '@/lib/types';
import { NotFoundPage } from '../StatusPages';
import { TierBadge } from '../users/shared';

interface RoleDetail {
  role: { id: string; key: string; nameAr: string; nameEn: string; descriptionAr: string | null; descriptionEn: string | null; tier: RoleTier; isWildcard: boolean };
  permissionKeys: string[];
  canEdit: boolean;
  editBlockedReason: string | null;
}

export function RoleDetailPage() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation();
  const { can, me } = useAuth();
  const { number } = useFormat();
  const localized = useLocalized();
  const qc = useQueryClient();
  const role = useQuery({ queryKey: ['role', id], queryFn: () => api<RoleDetail>(`/api/roles/${id}`) });
  const catalog = useQuery({ queryKey: ['catalog'], queryFn: () => api<Catalog>('/api/permissions') });
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);

  const grouped = useMemo(() => {
    const m = new Map<string, PermissionItem[]>();
    for (const p of catalog.data?.items ?? []) {
      if (!m.has(p.module)) m.set(p.module, []);
      m.get(p.module)!.push(p);
    }
    return [...m.entries()];
  }, [catalog.data]);

  if (role.isPending || catalog.isPending) return <Skeleton className="h-96" />;
  if (role.isError) return (role.error as { status?: number }).status === 404 ? <NotFoundPage /> : <ErrorAlert error={role.error} onRetry={() => role.refetch()} />;
  if (catalog.isError) return <ErrorAlert error={catalog.error} onRetry={() => catalog.refetch()} />;

  const r = role.data.role;
  const original = new Set(role.data.permissionKeys);
  const current = selected ?? original;
  const editable = role.data.canEdit && can('roles.manage');
  const actorHolds = (k: string) => !!me && (me.user.wildcard || me.permissions.includes(k));
  const added = [...current].filter((k) => !original.has(k));
  const removed = [...original].filter((k) => !current.has(k));
  const dirty = added.length + removed.length > 0;
  const name = (p: PermissionItem) => (i18n.language === 'en' ? p.nameEn : p.nameAr);

  const toggle = (key: string, on: boolean) => {
    const next = new Set(current);
    if (on) next.add(key);
    else next.delete(key);
    setSelected(next);
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={localized(r)}
        subtitle={(i18n.language === 'en' ? r.descriptionEn : r.descriptionAr) ?? undefined}
        actions={
          <>
            <TierBadge tier={r.tier} />
            <Badge tone="outline">{t('roles.catalogVersion', { version: catalog.data.catalogVersion, n: number(catalog.data.items.length) })}</Badge>
          </>
        }
      />
      {r.isWildcard && <Alert tone="info">{t('users.wildcardNote')}</Alert>}
      {!r.isWildcard && !editable && role.data.editBlockedReason && <Alert tone="info">{t('roles.editBlocked', { reason: t(`errors.${role.data.editBlockedReason}`) })}</Alert>}

      {editable && (
        <div className="sticky top-16 z-20 -mx-1 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface/95 p-3 shadow-card backdrop-blur">
          <span className="text-sm text-muted-foreground">{dirty ? t('roles.changesSummary', { added: number(added.length), removed: number(removed.length) }) : t('roles.noChanges')}</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={!dirty} onClick={() => setSelected(null)}>
              {t('common.cancel')}
            </Button>
            <Button size="sm" disabled={!dirty} onClick={() => setSaveOpen(true)} data-testid="save-role">
              {t('common.saveChanges')}
            </Button>
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {grouped.map(([module, items]) => {
          const label = catalog.data.modules[module];
          return (
            <Card key={module}>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">{label ? (i18n.language === 'en' ? label.en : label.ar) : module}</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="flex flex-col divide-y divide-border">
                  {items.map((p) => {
                    const checked = r.isWildcard || current.has(p.key);
                    const lockedForActor = !actorHolds(p.key);
                    return (
                      <li key={p.key} className="flex items-center gap-3 py-2.5">
                        <div className="min-w-0 flex-1">
                          <label htmlFor={`perm-${p.key}`} className="text-sm font-medium">
                            {name(p)}
                          </label>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                            <code className="ltr-data text-[11px] text-muted-foreground">{p.key}</code>
                            {p.deprecated ? (
                              <Badge tone="outline" title={t('roles.deprecatedHint')}>{t('roles.deprecated')}</Badge>
                            ) : !p.active && (
                              <Badge tone="outline" title={t('roles.plannedHint', { phase: p.phase })}>
                                {t('roles.planned', { phase: p.phase })}
                              </Badge>
                            )}
                            {p.sensitive && (
                              <Badge tone="warning" title={t('roles.sensitiveHint')}>
                                <ShieldAlert className="size-3" aria-hidden />
                                {t('roles.sensitive')}
                              </Badge>
                            )}
                            {editable && lockedForActor && (
                              <span title={t('roles.notHeld')} className="text-muted-foreground">
                                <Lock className="size-3" aria-label={t('roles.notHeld')} />
                              </span>
                            )}
                          </div>
                        </div>
                        <Switch id={`perm-${p.key}`} checked={checked} disabled={!editable || r.isWildcard || lockedForActor || (p.deprecated && !checked)} onCheckedChange={(on) => toggle(p.key, on)} data-key={p.key} />
                      </li>
                    );
                  })}
                </ul>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <ConfirmDialog
        open={saveOpen}
        onOpenChange={setSaveOpen}
        title={t('roles.saveTitle')}
        body={t('roles.changesSummary', { added: number(added.length), removed: number(removed.length) })}
        requireReason
        confirmLabel={t('common.saveChanges')}
        onConfirm={async (reason) => {
          await api(`/api/roles/${r.id}/permissions`, { method: 'PUT', body: { permissionKeys: [...current].sort(), reason } });
          toast.success(t('roles.saved'));
          setSelected(null);
          await Promise.all([qc.invalidateQueries({ queryKey: ['role', id] }), qc.invalidateQueries({ queryKey: ['roles'] }), qc.invalidateQueries({ queryKey: ['me'] })]);
        }}
      />
    </div>
  );
}
