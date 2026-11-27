import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './button';
import { Dialog, DialogContent, DialogFooter } from './dialog';
import { ErrorAlert } from './feedback';
import { Field, Textarea } from './input';

/**
 * Confirmation for sensitive actions (Section 0.4). When `requireReason` is set, the action is blocked
 * until a reason (≥ 3 chars) is entered; the reason is sent to the backend and stored in the audit log.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  body,
  confirmLabel,
  tone = 'primary',
  requireReason = false,
  onConfirm,
  children,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: ReactNode;
  body?: ReactNode;
  confirmLabel?: string;
  tone?: 'primary' | 'danger';
  requireReason?: boolean;
  onConfirm: (reason: string) => Promise<void>;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const valid = !requireReason || reason.trim().length >= 3;

  const close = (o: boolean) => {
    if (!o) {
      setReason('');
      setError(null);
    }
    onOpenChange(o);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent title={title} description={body}>
        <form
          className="flex flex-col gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!valid) return;
            setBusy(true);
            setError(null);
            try {
              await onConfirm(reason.trim());
              close(false);
            } catch (err) {
              setError(err);
            } finally {
              setBusy(false);
            }
          }}
        >
          {children}
          {requireReason && (
            <Field id="confirm-reason" label={t('common.reason')} hint={t('common.reasonHint')}>
              <Textarea id="confirm-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('common.reasonPlaceholder')} required minLength={3} maxLength={500} autoFocus />
            </Field>
          )}
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant={tone === 'danger' ? 'danger' : 'primary'} disabled={!valid} loading={busy}>
              {confirmLabel ?? t('common.confirm')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
