import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Lock, Pencil, XCircle } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { CommunicationsPanel } from '@/components/data/CommunicationsPanel';
import { DateTimeInput, useZoned } from '@/components/data/DateTimeInput';
import { StatusBadge } from '@/components/data/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Alert, EmptyState, ErrorAlert, Skeleton } from '@/components/ui/feedback';
import { Field, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat, useLocalized } from '@/lib/format';
import { NotFoundPage } from '../StatusPages';
import { CartsEditor, cartsPayload, type CartDraft } from './OrderCreatePage';
import { OrderPricing } from './OrderPricing';
import { OrderStock } from '../inventory/InventoryPage';
import { OrderFinance } from '../finance/InvoicesPage';
import { OrderCrew } from '../ops/OpsPages';
import { FeedbackLinkButton } from '../engagement/EngagementPages';
import { AsyncButton } from '@/components/ui/async-button';

export interface OrderDetail {
  id: string; reference: string; operationalStatus: string; financialStatus?: string; rowVersion: number; inquiryId: string | null; customerId: string;
  guestCount: number | null; adultsCount: number | null; childrenCount: number | null; city: string | null; area: string | null; address: string | null;
  venueName: string | null; venueContactName: string | null; venueContactPhone: string | null; specialInstructions: string | null; allergyNotes: string | null;
  cancelReason: string | null; editable: boolean;
  customer: { id: string; fullName: string; code: string; phonePrimary: string | null };
  eventType: { nameAr: string; nameEn: string } | null;
  event: { eventDate: string; plannedServiceStartAt: string; plannedServiceEndAt: string; plannedSetupStartAt: string | null; plannedReturnAt: string | null };
  carts: { id: string; cartTypeId: string; cartUnitId: string | null; extraHours: string; staffCount: number; serviceMinutes: number; cartType: { nameAr: string; nameEn: string }; unitCode: string | null }[];
  reservations: { id: string; status: string; startsAt: string; endsAt: string; holdExpiresAt: string | null; resourceId: string; orderCartId: string | null }[];
  history: { id: string; fromStatus: string | null; toStatus: string; changedAt: string; userName: string | null; reason: string | null; notes: string | null }[];
  nextTransitions: { to: string; permission: string; requires: string[]; reasonRequired: boolean; allowed: boolean }[];
}

export function OrderDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { can } = useAuth();
  const { dateTime, time } = useFormat();
  const localized = useLocalized();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['order', id], queryFn: () => api<{ order: OrderDetail }>(`/api/orders/${id}`) });
  const [dialog, setDialog] = useState<'cancel' | 'reschedule' | 'carts' | null>(null);
  const [transitionTo, setTransitionTo] = useState<{ to: string; reasonRequired: boolean } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['order', id] }), qc.invalidateQueries({ queryKey: ['orders'] }), qc.invalidateQueries({ queryKey: ['availability'] })]);

  if (q.isPending) return <Skeleton className="h-96" />;
  if (q.isError) return (q.error as { status?: number }).status === 404 ? <NotFoundPage /> : <ErrorAlert error={q.error} onRetry={() => q.refetch()} />;
  const o = q.data.order;
  const terminal = o.operationalStatus === 'cancelled' || o.operationalStatus === 'operationally_closed';
  const activeRes = o.reservations.filter((r) => r.status === 'hold' || r.status === 'confirmed');
  const unitsNeedingHold = o.carts.filter((c) => c.cartUnitId && !activeRes.some((r) => r.orderCartId === c.id));
  const manualTransitions = o.nextTransitions.filter((x) => x.to !== 'cancelled');
  const cancel = o.nextTransitions.find((x) => x.to === 'cancelled');

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await refresh();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={o.reference}
        subtitle={o.customer.fullName}
        actions={
          <>
            <StatusBadge kind="order" status={o.operationalStatus} />
            {o.financialStatus && <StatusBadge kind="financial" status={o.financialStatus} />}
            <FeedbackLinkButton orderId={o.id} status={o.operationalStatus} />
            {can('orders.reschedule') && !terminal && <Button variant="outline" onClick={() => setDialog('reschedule')}><CalendarClock /> {t('orders.reschedule')}</Button>}
            {cancel?.allowed && <Button variant="outline" className="text-danger" onClick={() => setDialog('cancel')} data-testid="cancel-order"><XCircle /> {t('orders.cancel')}</Button>}
          </>
        }
      />
      {o.operationalStatus === 'cancelled' && o.cancelReason && <Alert tone="danger">{t('orders.cancel')}: {o.cancelReason}</Alert>}
      {!o.editable && !terminal && <Alert tone="info">{t('orders.notEditable')}</Alert>}
      {error !== null && <ErrorAlert error={error} />}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>{t('orders.eventInfo')}</CardTitle></CardHeader>
          <CardContent>
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              <div><dt className="text-xs text-muted-foreground">{t('orders.customer')}</dt><dd><Link to={`/customers/${o.customer.id}`} className="text-berry underline">{o.customer.fullName}</Link> <span className="ltr-data text-xs text-muted-foreground">{o.customer.phonePrimary}</span></dd></div>
              <div><dt className="text-xs text-muted-foreground">{t('inquiries.eventType')}</dt><dd>{o.eventType ? localized(o.eventType) : '—'}</dd></div>
              <div><dt className="text-xs text-muted-foreground">{t('orders.serviceStart')}</dt><dd>{can('calendar.view') ? <Link to={`/calendar?date=${o.event.eventDate}`} className="hover:underline">{dateTime(o.event.plannedServiceStartAt)}</Link> : dateTime(o.event.plannedServiceStartAt)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">{t('orders.serviceEnd')}</dt><dd>{dateTime(o.event.plannedServiceEndAt)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">{t('inquiries.guests')}</dt><dd>{o.guestCount ?? '—'}{o.adultsCount !== null || o.childrenCount !== null ? ` (${o.adultsCount ?? 0} / ${o.childrenCount ?? 0})` : ''}</dd></div>
              <div><dt className="text-xs text-muted-foreground">{t('orders.venue')}</dt><dd>{[o.venueName, o.area, o.city].filter(Boolean).join(' · ') || '—'}</dd></div>
              {o.address && <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">{t('customers.address')}</dt><dd>{o.address}</dd></div>}
              {o.venueContactName && <div><dt className="text-xs text-muted-foreground">{t('orders.venueContact')}</dt><dd>{o.venueContactName} <span className="ltr-data">{o.venueContactPhone}</span></dd></div>}
              {o.specialInstructions && <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">{t('orders.specialInstructions')}</dt><dd className="whitespace-pre-wrap">{o.specialInstructions}</dd></div>}
              {o.allergyNotes && <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">{t('orders.allergies')}</dt><dd className="whitespace-pre-wrap">{o.allergyNotes}</dd></div>}
              {o.inquiryId && <div><dt className="text-xs text-muted-foreground">{t('orders.fromInquiry')}</dt><dd><Link to={`/inquiries/${o.inquiryId}`} className="text-berry underline">{t('common.open')}</Link></dd></div>}
            </dl>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>{t('orders.nextSteps')}</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-2">
            {manualTransitions.length === 0 && <p className="text-sm text-muted-foreground">{t('common.none')}</p>}
            {manualTransitions.map((x) => (
              <div key={x.to} className="flex flex-col gap-1 rounded-md border border-border p-2">
                <Button size="sm" variant="outline" disabled={!x.allowed || busy} onClick={() => (x.reasonRequired ? setTransitionTo(x) : act(() => api(`/api/orders/${o.id}/transition`, { method: 'POST', body: { to: x.to } })))}>
                  {!x.allowed && <Lock />} {t('orders.moveTo', { status: t(`status.order.${x.to}`) })}
                </Button>
                {x.requires.map((r) => <span key={r} className="text-xs text-muted-foreground">• {t(`requirement.${r}`)}</span>)}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>{t('orders.carts')}</CardTitle>
            {o.editable && can('orders.edit') && <Button size="sm" variant="outline" onClick={() => setDialog('carts')}><Pencil /> {t('common.edit')}</Button>}
          </CardHeader>
          <CardContent>
            {o.carts.length === 0 ? <EmptyState title={t('common.none')} /> : (
              <ul className="flex flex-col divide-y divide-border">
                {o.carts.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span className="font-medium">{localized(c.cartType)}</span>
                    <span className="ltr-data text-muted-foreground">{c.unitCode ?? t('orders.unitLater')}</span>
                    <span className="text-xs text-muted-foreground">{t('orders.staff')}: {c.staffCount} · {t('orders.extraHours')}: {c.extraHours}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>{t('orders.reservations')}</CardTitle>
            {can('reservations.create') && !terminal && unitsNeedingHold.length > 0 && (
              <Button size="sm" loading={busy} onClick={() => act(() => api(`/api/orders/${o.id}/hold`, { method: 'POST' }))} data-testid="hold-carts">{t('orders.hold')}</Button>
            )}
          </CardHeader>
          <CardContent>
            {o.reservations.length === 0 ? <EmptyState title={t('orders.noReservations')} /> : (
              <ul className="flex flex-col divide-y divide-border" data-testid="reservations">
                {o.reservations.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span className="ltr-data">{o.carts.find((c) => c.id === r.orderCartId)?.unitCode ?? '—'}</span>
                    <span className="text-xs text-muted-foreground">{dateTime(r.startsAt)} → {time(r.endsAt)}</span>
                    <StatusBadge kind="reservation" status={r.status} />
                    {r.status === 'hold' && r.holdExpiresAt && <span className="text-xs text-wood-dark">{t('orders.holdExpires', { time: dateTime(r.holdExpiresAt) })}</span>}
                    {can('reservations.release') && (r.status === 'hold' || r.status === 'confirmed') && (
                      <ReleaseButton id={r.id} onDone={refresh} />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <OrderPricing order={o} onChanged={refresh} />
      <OrderStock orderId={o.id} terminal={terminal} />
      <OrderFinance orderId={o.id} customerId={o.customerId} />
      <OrderCrew orderId={o.id} terminal={terminal} />

      <Card>
        <CardHeader><CardTitle>{t('orders.timeline')}</CardTitle></CardHeader>
        <CardContent>
          <ol className="flex flex-col gap-3" data-testid="timeline">
            {o.history.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center gap-2 border-s-2 border-rose ps-3 text-sm">
                {h.fromStatus && <><StatusBadge kind="order" status={h.fromStatus} /><span aria-hidden>→</span></>}
                <StatusBadge kind="order" status={h.toStatus} />
                <span className="text-xs text-muted-foreground">{dateTime(h.changedAt)}{h.userName ? ` · ${h.userName}` : ''}</span>
                {h.reason && <span className="w-full text-xs">{t('common.reason')}: {h.reason}</span>}
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>

      <CommunicationsPanel orderId={o.id} customerId={o.customerId} />

      <ConfirmDialog
        open={dialog === 'cancel'}
        onOpenChange={(v) => !v && setDialog(null)}
        title={t('orders.cancelTitle', { reference: o.reference })}
        body={t('orders.cancelBody')}
        tone="danger"
        requireReason
        confirmLabel={t('orders.cancel')}
        onConfirm={async (reason) => { await api(`/api/orders/${o.id}/cancel`, { method: 'POST', body: { reason } }); toast.success(t('users.updated')); await refresh(); }}
      />
      <ConfirmDialog
        open={transitionTo !== null}
        onOpenChange={(v) => !v && setTransitionTo(null)}
        title={transitionTo ? t('orders.moveTo', { status: t(`status.order.${transitionTo.to}`) }) : ''}
        requireReason
        onConfirm={async (reason) => { await api(`/api/orders/${o.id}/transition`, { method: 'POST', body: { to: transitionTo!.to, reason } }); await refresh(); }}
      />
      {dialog === 'reschedule' && <RescheduleDialog order={o} onClose={() => setDialog(null)} onDone={refresh} />}
      {dialog === 'carts' && <EditCartsDialog order={o} onClose={() => setDialog(null)} onDone={refresh} />}
    </div>
  );
}


function ReleaseButton({ id, onDone }: { id: string; onDone: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>{t('users.revoke')}</Button>
      <ConfirmDialog open={open} onOpenChange={setOpen} title={t('audit.actions.reservation.released')} tone="danger" requireReason onConfirm={async (reason) => { await api(`/api/reservations/${id}/release`, { method: 'POST', body: { reason } }); await onDone(); }} />
    </>
  );
}

function RescheduleDialog({ order, onClose, onDone }: { order: OrderDetail; onClose: () => void; onDone: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const { toLocal } = useZoned();
  const [start, setStart] = useState<string | null>(order.event.plannedServiceStartAt);
  const [end, setEnd] = useState<string | null>(order.event.plannedServiceEndAt);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={t('orders.reschedule')}>
        <form
          className="flex flex-col gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              await api(`/api/orders/${order.id}/reschedule`, { method: 'POST', body: { rowVersion: order.rowVersion, reason, event: { eventDate: toLocal(start!).slice(0, 10), plannedServiceStartAt: start, plannedServiceEndAt: end } } });
              await onDone();
              onClose();
            } catch (err) {
              setError(err);
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field id="rs-start" label={t('orders.serviceStart')}><DateTimeInput id="rs-start" value={start} onChange={setStart} /></Field>
          <Field id="rs-end" label={t('orders.serviceEnd')}><DateTimeInput id="rs-end" value={end} onChange={setEnd} /></Field>
          <Field id="rs-reason" label={t('common.reason')} hint={t('common.reasonHint')}><Textarea id="rs-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" loading={busy} disabled={!start || !end || new Date(end) <= new Date(start) || reason.trim().length < 3}>{t('orders.reschedule')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditCartsDialog({ order, onClose, onDone }: { order: OrderDetail; onClose: () => void; onDone: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const [carts, setCarts] = useState<CartDraft[]>(order.carts.map((c) => ({ id: c.id, cartTypeId: c.cartTypeId, cartUnitId: c.cartUnitId ?? '', extraHours: c.extraHours, staffCount: String(c.staffCount) })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={t('orders.carts')} className="max-w-3xl">
        <CartsEditor carts={carts} onChange={setCarts} start={order.event.plannedServiceStartAt} end={order.event.plannedServiceEndAt} excludeOrderId={order.id} />
        {error !== null && <ErrorAlert error={error} />}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
          <AsyncButton
            loading={busy}
            action={async () => {
              setBusy(true);
              setError(null);
              try {
                await api(`/api/orders/${order.id}/carts`, { method: 'PUT', body: { rowVersion: order.rowVersion, carts: cartsPayload(carts) } });
                await onDone();
                onClose();
              } catch (err) {
                setError(err);
              } finally {
                setBusy(false);
              }
            }}
          >
            {t('common.saveChanges')}
          </AsyncButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

