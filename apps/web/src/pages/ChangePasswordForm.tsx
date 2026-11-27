import { passwordSchema } from '@dj/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ErrorAlert } from '@/components/ui/feedback';
import { Field } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { api } from '@/lib/api';

export function ChangePasswordForm({ onDone }: { onDone?: () => void | Promise<void> }) {
  const { t } = useTranslation();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const strongEnough = passwordSchema.safeParse(next).success;
  const mismatch = confirm.length > 0 && confirm !== next;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!strongEnough || mismatch) return;
        setBusy(true);
        setError(null);
        try {
          await api('/api/auth/change-password', { method: 'POST', body: { currentPassword: current, newPassword: next } });
          toast.success(t('auth.changeSuccess'));
          setCurrent('');
          setNext('');
          setConfirm('');
          await onDone?.();
        } catch (err) {
          setError(err);
        } finally {
          setBusy(false);
        }
      }}
    >
      <Field id="current-password" label={t('auth.currentPassword')}>
        <PasswordInput id="current-password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
      </Field>
      <Field id="new-password" label={t('auth.newPassword')} hint={t('auth.passwordRules')}>
        <PasswordInput id="new-password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required aria-describedby="new-password-hint" />
      </Field>
      <Field id="confirm-password" label={t('auth.confirmPassword')} error={mismatch ? t('auth.mismatch') : null}>
        <PasswordInput id="confirm-password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required aria-invalid={mismatch || undefined} />
      </Field>
      {error !== null && <ErrorAlert error={error} />}
      <Button type="submit" loading={busy} disabled={!current || !strongEnough || mismatch || confirm !== next}>
        {t('auth.changeSubmit')}
      </Button>
    </form>
  );
}
