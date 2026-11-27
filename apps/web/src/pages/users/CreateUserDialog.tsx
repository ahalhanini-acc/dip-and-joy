import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { ErrorAlert } from '@/components/ui/feedback';
import { Field, Input, NativeSelect } from '@/components/ui/input';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useLocalized } from '@/lib/format';
import type { UserRow } from '@/lib/types';
import { TempPasswordNotice } from './TempPasswordNotice';
import { useRoles } from './shared';

export function CreateUserDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useTranslation();
  const { me } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const localized = useLocalized();
  const roles = useRoles();
  const [form, setForm] = useState({ fullName: '', email: '', phone: '', roleId: '', locale: 'ar' as 'ar' | 'en' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [created, setCreated] = useState<{ user: UserRow; temporaryPassword: string } | null>(null);
  const isOwner = me?.user.tier === 'owner';
  // Only show roles the backend would accept from this user (the server enforces it regardless).
  const assignable = (roles.data?.items ?? []).filter((r) => isOwner || r.tier === 'staff');

  const reset = (o: boolean) => {
    if (!o) {
      setForm({ fullName: '', email: '', phone: '', roleId: '', locale: 'ar' });
      setError(null);
      if (created) navigate(`/admin/users/${created.user.id}`);
      setCreated(null);
    }
    onOpenChange(o);
  };

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogContent title={created ? t('users.tempPasswordTitle') : t('users.createTitle')} description={created ? undefined : t('users.createBody')}>
        {created ? (
          <>
            <TempPasswordNotice password={created.temporaryPassword} />
            <DialogFooter>
              <Button onClick={() => reset(false)}>{t('common.close')}</Button>
            </DialogFooter>
          </>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                const res = await api<{ user: UserRow; temporaryPassword: string }>('/api/users', { method: 'POST', body: { ...form, phone: form.phone || undefined } });
                setCreated(res);
                toast.success(t('users.created'));
                await qc.invalidateQueries({ queryKey: ['users'] });
              } catch (err) {
                setError(err);
              } finally {
                setBusy(false);
              }
            }}
          >
            <Field id="cu-name" label={t('users.fullName')}>
              <Input id="cu-name" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} required minLength={2} maxLength={120} autoFocus />
            </Field>
            <Field id="cu-email" label={t('auth.email')}>
              <Input id="cu-email" type="email" dir="ltr" className="ltr-data" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
            </Field>
            <Field id="cu-phone" label={`${t('users.phone')} (${t('common.optional')})`}>
              <Input id="cu-phone" type="tel" dir="ltr" className="ltr-data" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} maxLength={32} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="cu-role" label={t('users.role')} hint={isOwner ? undefined : t('users.privilegedRoleNote')}>
                <NativeSelect id="cu-role" value={form.roleId} onChange={(e) => setForm({ ...form, roleId: e.target.value })} required>
                  <option value="" disabled>
                    —
                  </option>
                  {assignable.map((r) => (
                    <option key={r.id} value={r.id}>
                      {localized(r)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field id="cu-locale" label={t('users.locale')}>
                <NativeSelect id="cu-locale" value={form.locale} onChange={(e) => setForm({ ...form, locale: e.target.value as 'ar' | 'en' })}>
                  <option value="ar">{t('locales.ar')}</option>
                  <option value="en">{t('locales.en')}</option>
                </NativeSelect>
              </Field>
            </div>
            {error !== null && <ErrorAlert error={error} />}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => reset(false)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" loading={busy} disabled={!form.fullName || !form.email || !form.roleId}>
                {t('users.createSubmit')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
