import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { CommunicationsPanel } from '@/components/data/CommunicationsPanel';
import { CustomerPicker, type PickedCustomer } from '@/components/data/CustomerPicker';
import { DateTimeInput, useZoned } from '@/components/data/DateTimeInput';
import { StatusBadge } from '@/components/data/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Alert, ErrorAlert, Skeleton } from '@/components/ui/feedback';
import { Field, NativeSelect } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat, useLocalized } from '@/lib/format';
import { useLookups } from '@/lib/lookups';
import { NotFoundPage } from '../StatusPages';
import type { InquiryRow } from './InquiriesListPage';

export function InquiryDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { can } = useAuth();
  const { date, dateTime } = useFormat();
  const localized = useLocalized();
  const lookups = useLookups();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['inquiry', id], queryFn: () => api<{ inquiry: InquiryRow; order: { id: string; reference: string } | null }>(`/api/inquiries/${id}`) });
  const [statusTarget, setStatusTarget] = useState<string | null>(null);
  const [convertOpen, setConvertOpen] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['inquiry', id] }), qc.invalidateQueries({ queryKey: ['inquiries'] })]);
  const patch = async (body: Record<string, unknown>, path = '') => {
    setError(null);
    try {
      await api(`/api/inquiries/${id}${path}`, { method: path ? 'POST' : 'PATCH', body });
      await refresh();
    } catch (err) {
      setError(err);
    }
  };

  if (q.isPending) return <Skeleton className="h-64" />;
  if (q.isError) return (q.error as { status?: number }).status === 404 ? <NotFoundPage /> : <ErrorAlert error={q.error} onRetry={() => q.refetch()} />;
  const { inquiry: i, order } = q.data;
  const open = !['converted', 'lost', 'cancelled'].includes(i.status);
  const needsReason = (to: string) => to === 'lost' || to === 'cancelled' || i.status === 'lost' || i.status === 'cancelled';

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={i.reference}
        subtitle={i.customer?.fullName ?? i.contactName ?? undefined}
        actions={
          <>
            <StatusBadge kind="inquiry" status={i.status} />
            {can('inquiries.convert') && open && (
              <Button onClick={() => setConvertOpen(true)} disabled={!i.customer} data-testid="convert-inquiry"><ArrowRightLeft /> {t('inquiries.convert')}</Button>
            )}
          </>
        }
      />
      {order && <Alert tone="info"><Link to={`/orders/${order.id}`} className="font-medium underline">{t('inquiries.orderLink', { reference: order.reference })}</Link></Alert>}
      {!i.customer && open && <Alert tone="warning">{t('inquiries.convertNeedsCustomer')}</Alert>}
      {error !== null && <ErrorAlert error={error} />}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>{t('common.details')}</CardTitle></CardHeader>
          <CardContent>
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 text-sm">
              <div><dt className="text-xs text-muted-foreground">{t('inquiries.kind')}</dt><dd>{t(i.kind === 'booking_request' ? 'inquiries.kindBooking' : 'inquiries.kindInquiry')}</dd></div>
              <div><dt className="text-xs text-muted-foreground">{t('customers.source')}</dt><dd>{t(`source.${i.source}`)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">{t('inquiries.contactName')}</dt><dd>{i.contactName ?? '—'}</dd></div>
              <div><dt className="text-xs text-muted-foreground">{t('inquiries.contactPhone')}</dt><dd className="ltr-data">{i.contactPhone ?? '—'}</dd></div>
              <div><dt className="text-xs text-muted-foreground">{t('inquiries.eventType')}</dt><dd>{i.eventType ? localized(i.eventType) : '—'}</dd></div>
              <div><dt className="text-xs text-muted-foreground">{t('inquiries.eventDate')}</dt><dd>{i.eventDate ? date(i.eventDate) : '—'}{i.preferredTime ? ` · ${i.preferredTime}` : ''}</dd></div>
              <div><dt className="text-xs text-muted-foreground">{t('inquiries.guests')}</dt><dd>{i.guestCount ?? '—'}</dd></div>
              <div><dt className="text-xs text-muted-foreground">{t('customers.city')}</dt><dd>{i.city ?? '—'}</dd></div>
              {i.lostReason && <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">{t('inquiries.lostReason')}</dt><dd>{i.lostReason}</dd></div>}
              {i.details && <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">{t('inquiries.details')}</dt><dd className="whitespace-pre-wrap">{i.details}</dd></div>}
            </dl>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>{t('common.actions')}</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-4">
            <Field id="iq-customer-link" label={t('inquiries.customer')}>
              {i.customer ? (
                <Link to={`/customers/${i.customer.id}`} className="text-sm text-berry underline">{i.customer.fullName}</Link>
              ) : can('inquiries.edit') && open ? (
                <CustomerPicker id="iq-customer-link" value={null} onChange={(c: PickedCustomer | null) => c && patch({ customerId: c.id })} />
              ) : (
                <span className="text-sm text-muted-foreground">{t('inquiries.noCustomer')}</span>
              )}
            </Field>
            {can('inquiries.edit') && i.allowedStatuses.length > 0 && (
              <Field id="iq-status" label={t('inquiries.changeStatus')}>
                <NativeSelect id="iq-status" value="" onChange={(e) => { const to = e.target.value; if (!to) return; if (needsReason(to)) setStatusTarget(to); else void patch({ to }, '/status'); }}>
                  <option value="">—</option>
                  {i.allowedStatuses.map((s) => <option key={s} value={s}>{t(`status.inquiry.${s}`)}</option>)}
                </NativeSelect>
              </Field>
            )}
            {can('inquiries.assign') && (
              <Field id="iq-assign" label={t('inquiries.assignee')}>
                <NativeSelect id="iq-assign" value={i.assignedUserId ?? ''} onChange={(e) => void patch({ userId: e.target.value || null }, '/assign')}>
                  <option value="">{t('inquiries.unassigned')}</option>
                  {lookups.data?.staff.map((s) => <option key={s.id} value={s.id}>{s.fullName}</option>)}
                </NativeSelect>
              </Field>
            )}
            {can('inquiries.edit') && open && (
              <Field id="iq-followup" label={t('inquiries.followUp')} hint={i.nextFollowUpAt ? dateTime(i.nextFollowUpAt) : undefined}>
                <DateTimeInput id="iq-followup" value={i.nextFollowUpAt} onChange={(v) => void patch({ nextFollowUpAt: v })} />
              </Field>
            )}
          </CardContent>
        </Card>
      </div>
      <CommunicationsPanel inquiryId={i.id} customerId={i.customerId} />
      <ConfirmDialog
        open={statusTarget !== null}
        onOpenChange={(o) => !o && setStatusTarget(null)}
        title={`${t('inquiries.changeStatus')}: ${statusTarget ? t(`status.inquiry.${statusTarget}`) : ''}`}
        requireReason
        onConfirm={async (reason) => { await api(`/api/inquiries/${id}/status`, { method: 'POST', body: { to: statusTarget, reason } }); await refresh(); }}
      />
      {i.customer && <ConvertDialog open={convertOpen} onOpenChange={setConvertOpen} inquiry={i} />}
    </div>
  );
}

function ConvertDialog({ open, onOpenChange, inquiry }: { open: boolean; onOpenChange: (o: boolean) => void; inquiry: InquiryRow }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { toLocal } = useZoned();
  const [start, setStart] = useState<string | null>(null);
  const [end, setEnd] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t('inquiries.convert')} description={t('inquiries.convertBody')}>
        <form
          className="flex flex-col gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!start || !end) return;
            setBusy(true);
            setError(null);
            try {
              const res = await api<{ order: { id: string } }>(`/api/inquiries/${inquiry.id}/convert`, { method: 'POST', body: { event: { eventDate: toLocal(start).slice(0, 10), plannedServiceStartAt: start, plannedServiceEndAt: end } } });
              toast.success(t('users.created'));
              await qc.invalidateQueries({ queryKey: ['inquiries'] });
              navigate(`/orders/${res.order.id}`);
            } catch (err) {
              setError(err);
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field id="cv-start" label={t('orders.serviceStart')}><DateTimeInput id="cv-start" value={start} onChange={setStart} required /></Field>
          <Field id="cv-end" label={t('orders.serviceEnd')}><DateTimeInput id="cv-end" value={end} onChange={setEnd} required /></Field>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
            <Button type="submit" loading={busy} disabled={!start || !end || new Date(end) <= new Date(start)}>{t('inquiries.convert')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
