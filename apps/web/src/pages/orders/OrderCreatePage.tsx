import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { CustomerPicker, type PickedCustomer } from '@/components/data/CustomerPicker';
import { DateTimeInput, useZoned } from '@/components/data/DateTimeInput';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorAlert } from '@/components/ui/feedback';
import { Field, Input, NativeSelect, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useLocalized } from '@/lib/format';
import { useLookups } from '@/lib/lookups';
import { cn } from '@/lib/utils';
import { CreateCustomerDialog } from '../customers/CreateCustomerDialog';
import { AsyncButton } from '@/components/ui/async-button';

export interface CartType { id: string; code: string; nameAr: string; nameEn: string; isActive: boolean; defaultServiceMinutes: number }
export interface CartDraft { id?: string; cartTypeId: string; cartUnitId: string; extraHours: string; staffCount: string }

export function useCartTypes() {
  return useQuery({ queryKey: ['cart-types'], queryFn: () => api<{ items: CartType[] }>('/api/cart-types') });
}

/** Cart selection with live per-unit availability for the chosen service window (spec §12). */
export function CartsEditor({ carts, onChange, start, end, excludeOrderId }: { carts: CartDraft[]; onChange: (c: CartDraft[]) => void; start: string | null; end: string | null; excludeOrderId?: string }) {
  const { t } = useTranslation();
  const localized = useLocalized();
  const types = useCartTypes();
  return (
    <div className="flex flex-col gap-3">
      {carts.map((cart, idx) => (
        <CartRow key={idx} cart={cart} types={types.data?.items ?? []} start={start} end={end} excludeOrderId={excludeOrderId} localized={localized} onChange={(c) => onChange(carts.map((x, i) => (i === idx ? c : x)))} onRemove={() => onChange(carts.filter((_, i) => i !== idx))} />
      ))}
      <Button type="button" variant="secondary" className="self-start" onClick={() => onChange([...carts, { cartTypeId: types.data?.items.find((x) => x.isActive)?.id ?? '', cartUnitId: '', extraHours: '0', staffCount: '' }])}>
        <Plus /> {t('orders.addCart')}
      </Button>
    </div>
  );
}

function CartRow({ cart, types, start, end, excludeOrderId, localized, onChange, onRemove }: { cart: CartDraft; types: CartType[]; start: string | null; end: string | null; excludeOrderId?: string; localized: ReturnType<typeof useLocalized>; onChange: (c: CartDraft) => void; onRemove: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const avail = useQuery({
    queryKey: ['availability', cart.cartTypeId, start, end, excludeOrderId],
    queryFn: () => api<{ items: { id: string; assetCode: string; available: boolean }[] }>(`/api/availability${qs({ cartTypeId: cart.cartTypeId, from: start, to: end, excludeOrderId })}`),
    enabled: !!cart.cartTypeId && !!start && !!end && can('reservations.view'),
  });
  return (
    <div className="grid gap-3 rounded-md border border-border p-3 md:grid-cols-[1fr_1fr_8rem_auto] md:items-end">
      <Field id={`ct-${cart.cartTypeId}`} label={t('orders.cartType')}>
        <NativeSelect value={cart.cartTypeId} onChange={(e) => onChange({ ...cart, cartTypeId: e.target.value, cartUnitId: '' })} aria-label={t('orders.cartType')}>
          <option value="" disabled>—</option>
          {types.filter((x) => x.isActive || x.id === cart.cartTypeId).map((x) => <option key={x.id} value={x.id}>{localized(x)}</option>)}
        </NativeSelect>
      </Field>
      <Field id={`cu-${cart.cartTypeId}`} label={t('orders.cartUnit')}>
        <NativeSelect value={cart.cartUnitId} onChange={(e) => onChange({ ...cart, cartUnitId: e.target.value })} aria-label={t('orders.cartUnit')}>
          <option value="">{t('orders.unitLater')}</option>
          {avail.data?.items.map((u) => <option key={u.id} value={u.id} disabled={!u.available && u.id !== cart.cartUnitId}>{u.assetCode} — {u.available ? t('orders.available') : t('orders.busy')}</option>)}
        </NativeSelect>
      </Field>
      <Field id={`eh-${cart.cartTypeId}`} label={t('orders.extraHours')}>
        <Input type="number" min={0} max={24} step={0.5} dir="ltr" value={cart.extraHours} onChange={(e) => onChange({ ...cart, extraHours: e.target.value || '0' })} aria-label={t('orders.extraHours')} />
      </Field>
      <Button type="button" size="icon" variant="ghost" aria-label={t('common.remove')} onClick={onRemove}><Trash2 /></Button>
    </div>
  );
}

export const cartsPayload = (carts: CartDraft[]) => carts.filter((c) => c.cartTypeId).map((c) => ({ id: c.id, cartTypeId: c.cartTypeId, cartUnitId: c.cartUnitId || null, extraHours: c.extraHours || '0', staffCount: c.staffCount ? Number(c.staffCount) : undefined }));

export function OrderCreatePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { can } = useAuth();
  const localized = useLocalized();
  const lookups = useLookups();
  const { toLocal } = useZoned();
  const [step, setStep] = useState(1);
  const [customer, setCustomer] = useState<PickedCustomer | null>(null);
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  const [start, setStart] = useState<string | null>(null);
  const [end, setEnd] = useState<string | null>(null);
  const [details, setDetails] = useState({ eventTypeId: '', guestCount: '', adultsCount: '', childrenCount: '', city: '', area: '', address: '', venueName: '', venueContactName: '', venueContactPhone: '', transportationZoneId: '', specialInstructions: '', allergyNotes: '' });
  const [carts, setCarts] = useState<CartDraft[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = (k: keyof typeof details) => (e: { target: { value: string } }) => setDetails({ ...details, [k]: e.target.value });
  const num = (v: string) => (v ? Number(v) : undefined);
  const stepOk = step === 1 ? !!customer : step === 2 ? !!start && !!end && new Date(end) > new Date(start) : true;
  const steps = [t('orders.step1'), t('orders.step2'), t('orders.step3')];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('orders.new')} subtitle={t('common.stepOf', { step, total: 3 })} />
      <ol className="flex flex-wrap gap-2" aria-label="steps">
        {steps.map((s, i) => (
          <li key={s} className={cn('rounded-full px-3 py-1 text-sm', i + 1 === step ? 'bg-primary text-primary-foreground' : i + 1 < step ? 'bg-success-soft text-success' : 'bg-muted text-muted-foreground')} aria-current={i + 1 === step ? 'step' : undefined}>
            {i + 1}. {s}
          </li>
        ))}
      </ol>
      <Card>
        <CardHeader><CardTitle>{steps[step - 1]}</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-4">
          {step === 1 && (
            <>
              <Field id="oc-customer" label={t('orders.customer')}><CustomerPicker id="oc-customer" value={customer} onChange={setCustomer} /></Field>
              {can('customers.create') && !customer && <Button type="button" variant="link" className="self-start" onClick={() => setNewCustomerOpen(true)}>+ {t('customers.new')}</Button>}
            </>
          )}
          {step === 2 && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="oc-start" label={t('orders.serviceStart')}><DateTimeInput id="oc-start" value={start} onChange={setStart} required /></Field>
              <Field id="oc-end" label={t('orders.serviceEnd')}><DateTimeInput id="oc-end" value={end} onChange={setEnd} required /></Field>
              <Field id="oc-type" label={t('inquiries.eventType')}>
                <NativeSelect id="oc-type" value={details.eventTypeId} onChange={set('eventTypeId')}><option value="">—</option>{lookups.data?.eventTypes.filter((x) => x.isActive).map((x) => <option key={x.id} value={x.id}>{localized(x)}</option>)}</NativeSelect>
              </Field>
              <Field id="oc-zone" label={t('orders.zone')}>
                <NativeSelect id="oc-zone" value={details.transportationZoneId} onChange={set('transportationZoneId')}><option value="">—</option>{lookups.data?.transportationZones.filter((x) => x.isActive).map((x) => <option key={x.id} value={x.id}>{localized(x)}</option>)}</NativeSelect>
              </Field>
              <Field id="oc-guests" label={t('inquiries.guests')}><Input id="oc-guests" type="number" min={1} dir="ltr" value={details.guestCount} onChange={set('guestCount')} /></Field>
              <div className="grid grid-cols-2 gap-2">
                <Field id="oc-adults" label={t('orders.adults')}><Input id="oc-adults" type="number" min={0} dir="ltr" value={details.adultsCount} onChange={set('adultsCount')} /></Field>
                <Field id="oc-children" label={t('orders.children')}><Input id="oc-children" type="number" min={0} dir="ltr" value={details.childrenCount} onChange={set('childrenCount')} /></Field>
              </div>
              <Field id="oc-city" label={t('customers.city')}><Input id="oc-city" value={details.city} onChange={set('city')} /></Field>
              <Field id="oc-area" label={t('customers.area')}><Input id="oc-area" value={details.area} onChange={set('area')} /></Field>
              <Field id="oc-address" label={t('customers.address')} className="sm:col-span-2"><Input id="oc-address" value={details.address} onChange={set('address')} /></Field>
              <Field id="oc-venue" label={t('orders.venueName')}><Input id="oc-venue" value={details.venueName} onChange={set('venueName')} /></Field>
              <Field id="oc-vcontact" label={t('orders.venueContact')}><Input id="oc-vcontact" value={details.venueContactName} onChange={set('venueContactName')} /></Field>
              <Field id="oc-vphone" label={t('orders.venueContactPhone')}><Input id="oc-vphone" type="tel" dir="ltr" value={details.venueContactPhone} onChange={set('venueContactPhone')} /></Field>
              <Field id="oc-instr" label={t('orders.specialInstructions')} className="sm:col-span-2"><Textarea id="oc-instr" value={details.specialInstructions} onChange={set('specialInstructions')} /></Field>
              <Field id="oc-allergy" label={t('orders.allergies')} className="sm:col-span-2"><Textarea id="oc-allergy" value={details.allergyNotes} onChange={set('allergyNotes')} /></Field>
            </div>
          )}
          {step === 3 && <CartsEditor carts={carts} onChange={setCarts} start={start} end={end} />}
          {error !== null && <ErrorAlert error={error} />}
          <div className="flex flex-wrap justify-between gap-2">
            <Button type="button" variant="outline" disabled={step === 1} onClick={() => setStep(step - 1)}>{t('common.back')}</Button>
            {step < 3 ? (
              <Button type="button" disabled={!stepOk} onClick={() => setStep(step + 1)}>{t('common.continue')}</Button>
            ) : (
              <AsyncButton
                type="button"
                loading={busy}
                data-testid="create-order"
                action={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    const res = await api<{ order: { id: string } }>('/api/orders', {
                      method: 'POST',
                      body: {
                        customerId: customer!.id,
                        ...details,
                        eventTypeId: details.eventTypeId || null,
                        transportationZoneId: details.transportationZoneId || null,
                        guestCount: num(details.guestCount),
                        adultsCount: num(details.adultsCount),
                        childrenCount: num(details.childrenCount),
                        event: { eventDate: toLocal(start!).slice(0, 10), plannedServiceStartAt: start, plannedServiceEndAt: end },
                        carts: cartsPayload(carts),
                      },
                    });
                    toast.success(t('users.created'));
                    navigate(`/orders/${res.order.id}`);
                  } catch (err) {
                    setError(err);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {t('orders.create')}
              </AsyncButton>
            )}
          </div>
        </CardContent>
      </Card>
      <CreateCustomerDialog open={newCustomerOpen} onOpenChange={setNewCustomerOpen} onCreated={(c) => setCustomer(c)} />
    </div>
  );
}
