import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ListChecks, Printer } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState, ErrorAlert, Skeleton } from '@/components/ui/feedback';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useLocalized } from '@/lib/format';

interface SupplyLine { ruleId: string; nameAr: string; nameEn: string; unitAr: string; unitEn: string; quantity: string }
const GENERATABLE = ['confirmed', 'scheduled', 'preparing', 'ready_for_departure'];

/** Supplies computed from the guest count (rules on the Supplies rules page); can be copied into the preparation checklist. */
export function SuppliesCard({ orderId, status }: { orderId: string; status: string }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const localized = useLocalized();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['event-supplies', orderId], queryFn: () => api<{ guestCount: number | null; items: SupplyLine[]; checklistId: string | null }>(`/api/events/${orderId}/supplies`) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/events/${orderId}/supplies/checklist`, { method: 'POST' });
      await Promise.all([qc.invalidateQueries({ queryKey: ['event', orderId] }), qc.invalidateQueries({ queryKey: ['event-supplies', orderId] })]);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card data-testid="supplies-card" className="print:break-inside-avoid">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{t('supplies.title')}{q.data?.guestCount ? ` · ${t('supplies.forGuests', { n: q.data.guestCount })}` : ''}</CardTitle>
        <div className="flex gap-2 print:hidden">
          {!!q.data?.items.length && <Button size="sm" variant="outline" onClick={() => window.print()}><Printer /> {t('supplies.print')}</Button>}
          {!!q.data?.items.length && can('events.supplies.generate') && GENERATABLE.includes(status) && (
            <Button size="sm" variant="secondary" loading={busy} onClick={generate}><ListChecks /> {q.data.checklistId ? t('supplies.refreshChecklist') : t('supplies.addToChecklist')}</Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {error !== null && <ErrorAlert error={error} />}
        {q.isPending ? <Skeleton className="h-24" /> : q.isError ? <ErrorAlert error={q.error} onRetry={() => q.refetch()} /> : !q.data.guestCount ? (
          <EmptyState title={t('supplies.noGuestCount')} />
        ) : !q.data.items.length ? (
          <EmptyState title={t('supplies.noRulesYet')} action={can('events.supplies.rules.manage') ? <Link to="/supply-rules" className="text-sm text-berry underline">{t('nav.supplyRules')}</Link> : undefined} />
        ) : (
          <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            {q.data.items.map((i) => (
              <li key={i.ruleId} className="flex items-center justify-between gap-3 border-b border-border py-1.5">
                <span className="flex items-center gap-2"><span aria-hidden className="inline-block size-4 rounded border border-border" />{localized(i)}</span>
                <span className="font-semibold tabular-nums">{i.quantity} {localized({ nameAr: i.unitAr, nameEn: i.unitEn })}</span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
