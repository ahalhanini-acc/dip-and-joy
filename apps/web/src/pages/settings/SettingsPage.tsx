import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Alert, ErrorAlert, Skeleton } from '@/components/ui/feedback';
import { Field, Input, NativeSelect, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Switch } from '@/components/ui/switch';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';

interface SettingItem {
  key: string;
  group: 'company' | 'localization' | 'security' | 'booking' | 'pricing' | 'inventory' | 'finance' | 'engagement';
  readOnly: boolean;
  /** Extra permission needed to change this setting (enforced by the server). */
  requires: string | null;
  value: string | number | boolean;
}

const GROUPS = ['company', 'localization', 'booking', 'pricing', 'inventory', 'finance', 'engagement', 'security'] as const;

export function SettingsPage() {
  const { t, i18n } = useTranslation();
  const { can, refresh } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['settings'], queryFn: () => api<{ items: SettingItem[] }>('/api/settings') });
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [saveOpen, setSaveOpen] = useState(false);
  const editable = can('settings.edit');

  if (q.isPending) return <Skeleton className="h-96" />;
  if (q.isError) return <ErrorAlert error={q.error} onRetry={() => q.refetch()} />;

  const value = (s: SettingItem) => (s.key in draft ? draft[s.key] : s.value);
  const changed = Object.keys(draft).filter((k) => {
    const orig = q.data.items.find((s) => s.key === k)?.value;
    return JSON.stringify(orig) !== JSON.stringify(draft[k]);
  });

  const control = (s: SettingItem) => {
    const id = `setting-${s.key}`;
    const lacking = !!s.requires && !can(s.requires);
    const disabled = !editable || s.readOnly || lacking;
    const v = value(s);
    if (typeof s.value === 'boolean') {
      return (
        <div key={s.key} className="flex items-center justify-between gap-4 py-1">
          <label htmlFor={id} className="text-sm font-medium">
            {t(`settings.keys.${s.key}`)}
          </label>
          <Switch id={id} checked={v as boolean} disabled={disabled} title={lacking ? t('settings.needsPermission') : undefined} onCheckedChange={(c) => setDraft({ ...draft, [s.key]: c })} />
        </div>
      );
    }
    if (s.key === 'localization.default_locale') {
      return (
        <Field key={s.key} id={id} label={t(`settings.keys.${s.key}`)}>
          <NativeSelect id={id} value={v as string} disabled={disabled} onChange={(e) => setDraft({ ...draft, [s.key]: e.target.value })}>
            <option value="ar">{t('locales.ar')}</option>
            <option value="en">{t('locales.en')}</option>
          </NativeSelect>
        </Field>
      );
    }
    if (s.key.startsWith('quotation.terms_') || s.key.endsWith('_text')) {
      return (
        <Field key={s.key} id={id} label={t(`settings.keys.${s.key}`)} className="md:col-span-2">
          <Textarea id={id} dir={s.key.endsWith('_en') ? 'ltr' : 'rtl'} title={lacking ? t('settings.needsPermission') : undefined} value={String(v)} disabled={disabled} onChange={(e) => setDraft({ ...draft, [s.key]: e.target.value })} />
        </Field>
      );
    }
    const numeric = typeof s.value === 'number';
    return (
      <Field key={s.key} id={id} label={t(`settings.keys.${s.key}`)} hint={s.readOnly ? t('settings.readOnly') : lacking ? t('settings.needsPermission') : undefined}>
        <Input
          id={id}
          type={numeric ? 'number' : s.key.endsWith('email') ? 'email' : 'text'}
          dir={numeric || s.key.endsWith('phone') || s.key.endsWith('email') || s.key.endsWith('_en') || s.key.endsWith('_url') ? 'ltr' : undefined}
          value={String(v)}
          disabled={disabled}
          onChange={(e) => setDraft({ ...draft, [s.key]: numeric ? Number(e.target.value) : e.target.value })}
        />
      </Field>
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('settings.title')}
        subtitle={t('settings.subtitle')}
        actions={
          editable && (
            <Button disabled={!changed.length} onClick={() => setSaveOpen(true)}>
              {t('common.saveChanges')}
            </Button>
          )
        }
      />
      {!editable && <Alert tone="info">{t('settings.noPermission')}</Alert>}
      {GROUPS.map((g) => (
        <Card key={g}>
          <CardHeader>
            <CardTitle>{t(`settings.groups.${g}`)}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">{q.data.items.filter((s) => s.group === g).map(control)}</CardContent>
        </Card>
      ))}
      <ConfirmDialog
        open={saveOpen}
        onOpenChange={setSaveOpen}
        title={t('settings.saveTitle')}
        body={new Intl.ListFormat(i18n.language).format(changed.map((k) => t(`settings.keys.${k}`)))}
        requireReason
        confirmLabel={t('common.saveChanges')}
        onConfirm={async (reason) => {
          await api('/api/settings', { method: 'PATCH', body: { values: Object.fromEntries(changed.map((k) => [k, draft[k]])), reason } });
          toast.success(t('settings.saved'));
          setDraft({});
          await qc.invalidateQueries({ queryKey: ['settings'] });
          await refresh();
        }}
      />
    </div>
  );
}
