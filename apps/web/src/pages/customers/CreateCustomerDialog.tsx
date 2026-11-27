import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Alert, ErrorAlert } from '@/components/ui/feedback';
import { ApiClientError, api } from '@/lib/api';
import { CustomerFields, emptyCustomer, useCustomerForm } from './CustomerForm';

interface Match { id: string; code: string; fullName: string }

export function CreateCustomerDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated?: (c: { id: string; fullName: string; code: string }) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [form, setForm] = useCustomerForm();
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const close = (o: boolean) => {
    if (!o) {
      setForm(emptyCustomer);
      setMatches(null);
      setError(null);
    }
    onOpenChange(o);
  };

  const submit = async (allowDuplicate: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ customer: { id: string; fullName: string; code: string } }>('/api/customers', { method: 'POST', body: { ...form, allowDuplicate } });
      toast.success(t('users.created'));
      await qc.invalidateQueries({ queryKey: ['customers'] });
      close(false);
      if (onCreated) onCreated(res.customer);
      else navigate(`/customers/${res.customer.id}`);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'DUPLICATE_CUSTOMER') setMatches((err.details as { matches: Match[] }).matches);
      else setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent title={t('customers.new')} className="max-w-2xl">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(false);
          }}
        >
          <CustomerFields value={form} onChange={(v) => { setForm(v); setMatches(null); }} />
          {matches && (
            <Alert tone="warning" title={t('customers.duplicateTitle')}>
              <p>{t('customers.duplicateBody')}</p>
              <ul className="mt-2 flex flex-col gap-1" data-testid="duplicate-matches">
                {matches.map((m) => (
                  <li key={m.id}>
                    <Link to={`/customers/${m.id}`} className="font-medium underline" onClick={() => close(false)}>
                      <span className="ltr-data">{m.code}</span> · {m.fullName}
                    </Link>
                  </li>
                ))}
              </ul>
            </Alert>
          )}
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>{t('common.cancel')}</Button>
            {matches ? (
              <Button type="button" variant="secondary" loading={busy} onClick={() => void submit(true)} data-testid="create-anyway">
                {t('customers.createAnyway')}
              </Button>
            ) : (
              <Button type="submit" loading={busy} disabled={form.fullName.trim().length < 2 || form.phonePrimary.trim().length < 6}>
                {t('common.create')}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
