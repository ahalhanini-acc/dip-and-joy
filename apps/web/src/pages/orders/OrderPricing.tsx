import { type PricingInput, PricingError, calculatePrice, parseMoney, toDecimalString } from '@dj/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Calculator, Copy, FileText, MessageCircle, Plus, Printer, RefreshCw, Send, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Alert, EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, NativeSelect } from '@/components/ui/input';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useTaxRates } from '@/lib/catalog';
import { useFormat, useLocalized } from '@/lib/format';
import type { OrderDetail } from './OrderDetailPage';
import { AsyncButton } from '@/components/ui/async-button';

interface PackageRow { id: string; code: string; nameAr: string; nameEn: string; cartTypeId: string | null; activeVersion: { id: string; version: number; price: string | null; pricePerGuest: string | null } | null }
interface ItemRow { id: string; orderCartId: string | null; sku: string; nameAr: string; nameEn: string; quantity: string; calculatedQuantity: string | null; unitCode: string; adjustmentReason: string | null; isAdditional: boolean }
interface Costing { costs: Record<string, string>; lines: { itemId: string; cost: string | null; warning: string | null }[]; warnings: string[] }
interface Version { id: string; version: number; status: string; total: string; createdAt: string; validUntil: string; acceptedAt: string | null; rejectedAt: string | null; decisionName: string | null; rejectionReason: string | null; estimatedCost: string | null; marginPercent: string | null; approvals: { id: string; status: string; reason: string }[] }

const QUOTABLE = ['draft', 'quotation_prepared', 'awaiting_customer_approval'];

export function OrderPricing({ order, onChanged }: { order: OrderDetail; onChanged: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { money, dateTime } = useFormat();
  const localized = useLocalized();
  const qc = useQueryClient();
  const items = useQuery({ queryKey: ['order-items', order.id], queryFn: () => api<{ items: ItemRow[]; packages: { orderCartId: string; packageVersionId: string }[] }>(`/api/orders/${order.id}/items`) });
  const pkgs = useQuery({ queryKey: ['packages'], queryFn: () => api<{ items: PackageRow[] }>('/api/packages'), enabled: can('packages.view') });
  const costing = useQuery({ queryKey: ['costing', order.id], queryFn: () => api<Costing>(`/api/orders/${order.id}/costing`), enabled: can('pricing.view_costs') });
  const versions = useQuery({ queryKey: ['quotations', order.id], queryFn: () => api<{ versions: Version[] }>(`/api/orders/${order.id}/quotations`), enabled: can('quotations.view') });
  const [adjusting, setAdjusting] = useState<ItemRow | null>(null);
  const [adjQty, setAdjQty] = useState('');
  const [building, setBuilding] = useState(false);
  const [link, setLink] = useState<{ url: string; validUntil: string } | null>(null);
  const [revising, setRevising] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const editable = order.editable && can('orders.edit');
  const refresh = async () => {
    await Promise.all(['order-items', 'costing', 'quotations'].map((k) => qc.invalidateQueries({ queryKey: [k, order.id] })));
    await onChanged();
  };
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try { await fn(); await refresh(); } catch (err) { setError(err); }
  };
  // Prices configured on the attached active package versions (server uses the same defaults).
  const configured = (() => {
    const ids = items.data?.packages.map((p) => p.packageVersionId) ?? [];
    const vs = (pkgs.data?.items ?? []).map((p) => p.activeVersion).filter((v): v is NonNullable<PackageRow['activeVersion']> => !!v && ids.includes(v.id));
    const sum = (k: 'price' | 'pricePerGuest') => (vs.some((v) => v[k]) ? toDecimalString(vs.reduce((a, v) => a + (v[k] ? parseMoney(v[k]!) : 0n), 0n)) : null);
    return { packagePrice: sum('price'), pricePerGuest: sum('pricePerGuest') };
  })();
  const attached = (cartId: string) => items.data?.packages.filter((p) => p.orderCartId === cartId).map((p) => p.packageVersionId) ?? [];

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{t('quote.section')}</CardTitle>
        <div className="flex flex-wrap gap-2">
          {editable && <AsyncButton size="sm" variant="outline" action={() => run(() => api(`/api/orders/${order.id}/items/recalculate`, { method: 'POST' }))}><RefreshCw /> {t('quote.recalculate')}</AsyncButton>}
          {can('quotations.create') && QUOTABLE.includes(order.operationalStatus) && <Button size="sm" onClick={() => setBuilding(true)} data-testid="build-quote"><Calculator /> {t('quote.build')}</Button>}
          {can('quotations.revise') && ['confirmed', 'scheduled'].includes(order.operationalStatus) && <Button size="sm" variant="outline" onClick={() => setRevising(true)}>{t('quote.revise')}</Button>}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {error !== null && <ErrorAlert error={error} />}
        {can('packages.view') && (
          <section className="flex flex-col gap-2">
            <h3 className="text-base">{t('quote.packages')}</h3>
            {order.carts.map((c) => {
              const options = (pkgs.data?.items ?? []).filter((p) => p.activeVersion && (!p.cartTypeId || p.cartTypeId === c.cartTypeId));
              const current = attached(c.id);
              return (
                <div key={c.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="min-w-32 font-medium">{localized(c.cartType)} <span className="ltr-data text-xs text-muted-foreground">{c.unitCode ?? ''}</span></span>
                  {editable ? (
                    <NativeSelect className="w-auto" aria-label={t('quote.packages')} value={current[0] ?? ''} onChange={(e) => run(() => api(`/api/order-carts/${c.id}/packages`, { method: 'PUT', body: { packageVersionIds: e.target.value ? [e.target.value] : [] } }))} data-testid="package-select">
                      <option value="">—</option>
                      {options.map((p) => <option key={p.id} value={p.activeVersion!.id}>{localized(p)} (v{p.activeVersion!.version}{p.activeVersion!.price ? ` · ${money(parseMoney(p.activeVersion!.price))}` : ''})</option>)}
                    </NativeSelect>
                  ) : (
                    <span className="text-muted-foreground">{current.length ? (pkgs.data?.items.find((p) => p.activeVersion?.id === current[0]) ? localized(pkgs.data!.items.find((p) => p.activeVersion?.id === current[0])!) : `${current.length}`) : '—'}</span>
                  )}
                </div>
              );
            })}
          </section>
        )}
        <section className="flex flex-col gap-2">
          <h3 className="text-base">{t('quote.items')}</h3>
          {items.isPending ? <TableSkeleton rows={2} /> : !items.data?.items.length ? <p className="text-sm text-muted-foreground">{t('common.none')}</p> : (
            <Table data-testid="order-items">
              <THead><TR><TH>{t('recipes.product')}</TH><TH>{t('recipes.quantity')}</TH>{costing.data && <TH>{t('quote.costing')}</TH>}<TH /></TR></THead>
              <TBody>
                {items.data.items.map((i) => {
                  const cl = costing.data?.lines.find((l) => l.itemId === i.id);
                  return (
                    <TR key={i.id}>
                      <TD><span className="ltr-data text-xs text-muted-foreground">{i.sku}</span> {localized(i)}</TD>
                      <TD className="ltr-data">{i.quantity} {i.unitCode}{i.calculatedQuantity && i.calculatedQuantity !== i.quantity && <span className="block text-xs text-wood-dark">{t('quote.calculated', { q: i.calculatedQuantity })} · {i.adjustmentReason}</span>}</TD>
                      {costing.data && <TD className="ltr-data">{cl?.cost ? money(parseMoney(cl.cost)) : cl?.warning ? <Badge tone="warning">{t(`costWarning.${cl.warning}`)}</Badge> : '—'}</TD>}
                      <TD>{order.editable && can('recipes.adjust_quantities') && !i.isAdditional && <Button size="sm" variant="ghost" onClick={() => { setAdjusting(i); setAdjQty(i.quantity); }}>{t('quote.adjust')}</Button>}</TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          )}
        </section>
        {costing.data && (
          <section className="flex flex-col gap-2 rounded-md bg-muted/50 p-3" data-testid="costing">
            <h3 className="flex items-center gap-2 text-base">{t('quote.costing')} <Badge tone="warning">{t('quote.internalOnly')}</Badge></h3>
            <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              {Object.entries(costing.data.costs).filter(([, v]) => v !== '0.000').map(([k, v]) => <div key={k} className="flex justify-between"><dt>{t(`costBucket.${k}`)}</dt><dd className="tabular-nums">{money(parseMoney(v))}</dd></div>)}
            </dl>
            {costing.data.warnings.map((w) => <Alert key={w} tone="warning">{t(`costWarning.${w}`)}</Alert>)}
          </section>
        )}
        {can('quotations.view') && (
          <section className="flex flex-col gap-2">
            <h3 className="text-base">{t('quote.versions')}</h3>
            {versions.isPending ? <TableSkeleton rows={2} /> : versions.isError ? <ErrorAlert error={versions.error} onRetry={() => void versions.refetch()} /> : !versions.data?.versions.length ? <EmptyState title={t('quote.noVersions')} icon={<FileText className="size-6" aria-hidden />} /> : (
              <ul className="flex flex-col divide-y divide-border" data-testid="quote-versions">
                {versions.data.versions.map((v) => (
                  <li key={v.id} className="flex flex-col gap-2 py-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">v{v.version}</span>
                      <Badge tone={v.status === 'accepted' ? 'success' : v.status === 'sent' ? 'berry' : v.status === 'rejected' || v.status === 'expired' ? 'danger' : 'outline'}>{t(`status.quotation.${v.status}`)}</Badge>
                      <span className="tabular-nums font-semibold">{money(parseMoney(v.total))}</span>
                      {v.marginPercent && <span className="text-xs text-muted-foreground">{t('quote.margin')}: {v.marginPercent}%</span>}
                      <span className="ms-auto flex gap-1">
                        <Button size="sm" variant="ghost" asChild><Link to={`/quotations/${v.id}/print`} target="_blank"><Printer /> {t('quote.print')}</Link></Button>
                        {can('quotations.send') && (v.status === 'draft' || v.status === 'sent') && !v.approvals.some((a) => a.status !== 'approved') && (
                          <AsyncButton size="sm" action={async () => { setError(null); try { setLink(await api(`/api/quotation-versions/${v.id}/send`, { method: 'POST' })); await refresh(); } catch (err) { setError(err); } }} data-testid={`send-quote-${v.version}`}>
                            <Send /> {v.status === 'sent' ? t('quote.resend') : t('quote.send')}
                          </AsyncButton>
                        )}
                      </span>
                    </div>
                    {v.approvals.filter((a) => a.status !== 'approved').map((a) => <Alert key={a.id} tone={a.status === 'rejected' ? 'danger' : 'warning'}>{t('quote.approvalNeeded', { reason: a.reason })} — {t(`status.approval.${a.status}`)}</Alert>)}
                    {v.decisionName && v.acceptedAt && <span className="text-xs text-success">{t('quote.acceptedBy', { name: v.decisionName, date: dateTime(v.acceptedAt) })}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </CardContent>
      <ConfirmDialog open={adjusting !== null} onOpenChange={(o) => !o && setAdjusting(null)} title={t('quote.adjust')} requireReason onConfirm={async (reason) => { await api(`/api/order-items/${adjusting!.id}`, { method: 'PATCH', body: { quantity: adjQty, reason } }); await refresh(); }}>
        <Field id="adj-qty" label={`${t('recipes.quantity')} (${adjusting?.unitCode ?? ''})`}><Input id="adj-qty" dir="ltr" inputMode="decimal" value={adjQty} onChange={(e) => setAdjQty(e.target.value)} /></Field>
      </ConfirmDialog>
      <ConfirmDialog open={revising} onOpenChange={setRevising} title={t('quote.revise')} body={t('quote.reviseBody')} requireReason onConfirm={async (reason) => { await api(`/api/orders/${order.id}/revise`, { method: 'POST', body: { reason } }); await refresh(); }} />
      {building && <BuildQuotationDialog order={order} costing={costing.data ?? null} configured={configured} onClose={() => setBuilding(false)} onDone={refresh} />}
      {link && <LinkDialog link={link} order={order} onClose={() => setLink(null)} />}
    </Card>
  );
}

function LinkDialog({ link, order, onClose }: { link: { url: string; validUntil: string }; order: OrderDetail; onClose: () => void }) {
  const { t } = useTranslation();
  const { me } = useAuth();
  const { dateTime } = useFormat();
  const [copied, setCopied] = useState(false);
  const company = me?.settings.companyNameEn ?? 'DIP & JOY';
  const phone = (order.customer.phonePrimary ?? '').replace(/\D/g, '').replace(/^0/, '962');
  const wa = `https://wa.me/${phone}?text=${encodeURIComponent(t('quote.whatsappText', { company, url: link.url }))}`;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('quote.linkTitle')} description={t('quote.linkBody', { date: dateTime(link.validUntil) })}>
        <div className="flex items-center gap-2 rounded-md border border-border bg-muted p-2">
          <code className="ltr-data flex-1 break-all text-xs" data-testid="quote-link">{link.url}</code>
          <AsyncButton size="sm" variant="outline" action={async () => { try { await navigator.clipboard.writeText(link.url); setCopied(true); } catch { /* selectable */ } }}><Copy /> {copied ? t('common.copied') : t('common.copy')}</AsyncButton>
        </div>
        <DialogFooter>
          {phone.length > 6 && <Button variant="secondary" asChild><a href={wa} target="_blank" rel="noreferrer"><MessageCircle /> {t('quote.whatsapp')}</a></Button>}
          <Button onClick={onClose}>{t('common.close')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BuildQuotationDialog({ order, costing, configured, onClose, onDone }: { order: OrderDetail; costing: Costing | null; configured: { packagePrice: string | null; pricePerGuest: string | null }; onClose: () => void; onDone: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { money } = useFormat();
  const localized = useLocalized();
  const taxes = useTaxRates();
  const canOverride = can('pricing.override');
  const methods = ['package', 'per_guest', 'cost_plus_markup', 'target_margin', ...(canOverride ? ['manual_fixed', 'combined'] : [])];
  const [f, setF] = useState({ pricingMethod: 'package', manualPrice: '', pricePerGuest: '', packagePrice: '', markupPercent: '40', targetMarginPercent: '40', minimumGuests: '', discountType: 'percent', discountValue: '', taxRateId: '', pricesIncludeTax: false, depositPercent: '', includeZoneFee: true, equipmentCost: '0', cartOperatingCost: '0', otherCost: '0' });
  const [extras, setExtras] = useState<{ kind: string; labelAr: string; labelEn: string; quantity: string; unitPrice: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const rate = taxes.data?.items.find((x) => x.id === f.taxRateId)?.ratePercent ?? '0';

  // Live preview with the same engine the server uses (server recomputes and is authoritative).
  const preview = useMemo(() => {
    try {
      const c = costing?.costs ?? {};
      const m = (v?: string) => (v ? parseMoney(v) : 0n);
      const input: PricingInput = {
        method: f.pricingMethod as PricingInput['method'], guestCount: order.guestCount ?? 0,
        costs: { food: m(c.food), consumables: m(c.consumables), labour: m(c.labour), transport: m(c.transport), equipment: m(c.equipment) + m(f.equipmentCost), cartOperating: m(c.cartOperating) + m(f.cartOperatingCost), other: m(c.other) + m(f.otherCost) },
        manualPrice: f.manualPrice ? parseMoney(f.manualPrice) : null, pricePerGuest: (f.pricePerGuest || configured.pricePerGuest) ? parseMoney(f.pricePerGuest || configured.pricePerGuest!) : null, packagePrice: (f.packagePrice || configured.packagePrice) ? parseMoney(f.packagePrice || configured.packagePrice!) : null,
        markupPercent: f.markupPercent || null, targetMarginPercent: f.targetMarginPercent || null, minimumGuests: f.minimumGuests ? Number(f.minimumGuests) : null,
        extras: extras.filter((x) => x.unitPrice).map((x) => ({ ...x, kind: x.kind as 'other', unitPrice: parseMoney(x.unitPrice) })),
        discount: f.discountValue ? { type: f.discountType as 'percent', value: f.discountValue } : null, taxRatePercent: rate, pricesIncludeTax: f.pricesIncludeTax, depositPercent: f.depositPercent || null,
      };
      return { ok: true as const, r: calculatePrice(input) };
    } catch (e) {
      return { ok: false as const, code: e instanceof PricingError ? e.code : 'VALIDATION_FAILED' };
    }
  }, [f, extras, costing, order.guestCount, rate, configured.packagePrice, configured.pricePerGuest]);
  const needsPackagePrice = f.pricingMethod === 'package' || f.pricingMethod === 'per_guest';

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('quote.build')} className="max-w-3xl">
        <form className="flex flex-col gap-4" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError(null);
          try {
            await api(`/api/orders/${order.id}/quotations`, {
              method: 'POST',
              body: {
                pricingMethod: f.pricingMethod, manualPrice: f.manualPrice || null, pricePerGuest: canOverride && f.pricePerGuest ? f.pricePerGuest : null, packagePrice: canOverride && f.packagePrice ? f.packagePrice : null,
                markupPercent: f.markupPercent || null, targetMarginPercent: f.targetMarginPercent || null, minimumGuests: f.minimumGuests ? Number(f.minimumGuests) : null,
                extras: extras.filter((x) => x.unitPrice && x.labelAr && x.labelEn), includeZoneFee: f.includeZoneFee,
                discount: f.discountValue ? { type: f.discountType, value: f.discountValue } : null, taxRateId: f.taxRateId || null, pricesIncludeTax: f.pricesIncludeTax, depositPercent: f.depositPercent || null,
                equipmentCost: f.equipmentCost || '0', cartOperatingCost: f.cartOperatingCost || '0', otherCost: f.otherCost || '0',
              },
            });
            await onDone(); onClose();
          } catch (err) { setError(err); } finally { setBusy(false); }
        }}>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field id="qb-method" label={t('quote.method')}><NativeSelect id="qb-method" value={f.pricingMethod} onChange={set('pricingMethod')}>{methods.map((m) => <option key={m} value={m}>{t(`method.${m}`)}</option>)}</NativeSelect></Field>
            {(f.pricingMethod === 'manual_fixed' || f.pricingMethod === 'combined') && <Field id="qb-manual" label={t('quote.manualPrice')}><Input id="qb-manual" dir="ltr" inputMode="decimal" value={f.manualPrice} onChange={set('manualPrice')} /></Field>}
            {needsPackagePrice && canOverride && <Field id="qb-pkg" label={f.pricingMethod === 'package' ? t('packages.price') : t('packages.pricePerGuest')} hint={t('common.optional')}><Input id="qb-pkg" dir="ltr" inputMode="decimal" placeholder={(f.pricingMethod === 'package' ? configured.packagePrice : configured.pricePerGuest) ?? ''} value={f.pricingMethod === 'package' ? f.packagePrice : f.pricePerGuest} onChange={set(f.pricingMethod === 'package' ? 'packagePrice' : 'pricePerGuest')} /></Field>}
            {f.pricingMethod === 'cost_plus_markup' && <Field id="qb-markup" label={t('quote.markup')}><Input id="qb-markup" dir="ltr" inputMode="decimal" value={f.markupPercent} onChange={set('markupPercent')} /></Field>}
            {f.pricingMethod === 'target_margin' && <Field id="qb-margin" label={t('quote.targetMargin')}><Input id="qb-margin" dir="ltr" inputMode="decimal" value={f.targetMarginPercent} onChange={set('targetMarginPercent')} /></Field>}
            {(f.pricingMethod === 'per_guest' || f.pricingMethod === 'combined') && <Field id="qb-min" label={t('quote.minGuests')}><Input id="qb-min" type="number" min={0} dir="ltr" value={f.minimumGuests} onChange={set('minimumGuests')} /></Field>}
          </div>
          {can('pricing.discount.apply') && (
            <div className="grid gap-4 sm:grid-cols-3">
              <Field id="qb-dtype" label={t('quote.discount')}><NativeSelect id="qb-dtype" value={f.discountType} onChange={set('discountType')}><option value="percent">{t('quote.discountPercent')}</option><option value="amount">{t('quote.discountAmount')}</option></NativeSelect></Field>
              <Field id="qb-dval" label={t('quote.discount')}><Input id="qb-dval" dir="ltr" inputMode="decimal" value={f.discountValue} onChange={set('discountValue')} /></Field>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field id="qb-tax" label={t('quote.tax')}><NativeSelect id="qb-tax" value={f.taxRateId} onChange={set('taxRateId')}><option value="">{t('quote.noTax')}</option>{taxes.data?.items.filter((x) => x.isActive).map((x) => <option key={x.id} value={x.id}>{localized(x)} ({x.ratePercent}%)</option>)}</NativeSelect></Field>
            <Field id="qb-dep" label={t('quote.deposit')}><Input id="qb-dep" dir="ltr" inputMode="decimal" value={f.depositPercent} onChange={set('depositPercent')} /></Field>
            <div className="flex flex-col justify-end gap-2 text-sm">
              <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-berry" checked={f.pricesIncludeTax} onChange={(e) => setF({ ...f, pricesIncludeTax: e.target.checked })} />{t('quote.includesTax')}</label>
              <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-berry" checked={f.includeZoneFee} onChange={(e) => setF({ ...f, includeZoneFee: e.target.checked })} />{t('quote.zoneFee')}</label>
            </div>
          </div>
          {can('pricing.view_costs') && (
            <div className="grid gap-4 sm:grid-cols-3">
              <Field id="qb-eq" label={t('costBucket.equipment')}><Input id="qb-eq" dir="ltr" inputMode="decimal" value={f.equipmentCost} onChange={set('equipmentCost')} /></Field>
              <Field id="qb-co" label={t('costBucket.cartOperating')}><Input id="qb-co" dir="ltr" inputMode="decimal" value={f.cartOperatingCost} onChange={set('cartOperatingCost')} /></Field>
              <Field id="qb-ot" label={t('costBucket.other')}><Input id="qb-ot" dir="ltr" inputMode="decimal" value={f.otherCost} onChange={set('otherCost')} /></Field>
            </div>
          )}
          <div className="flex flex-col gap-2">
            <h3 className="text-base">{t('quote.extras')}</h3>
            {extras.map((x, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_6rem_8rem_auto] sm:items-end">
                <Input aria-label={t('carts.nameAr')} dir="rtl" value={x.labelAr} onChange={(e) => setExtras(extras.map((y, j) => (j === i ? { ...y, labelAr: e.target.value } : y)))} placeholder={t('carts.nameAr')} />
                <Input aria-label={t('carts.nameEn')} dir="ltr" value={x.labelEn} onChange={(e) => setExtras(extras.map((y, j) => (j === i ? { ...y, labelEn: e.target.value } : y)))} placeholder={t('carts.nameEn')} />
                <Input aria-label={t('doc.qty')} dir="ltr" inputMode="decimal" value={x.quantity} onChange={(e) => setExtras(extras.map((y, j) => (j === i ? { ...y, quantity: e.target.value } : y)))} />
                <Input aria-label={t('doc.unitPrice')} dir="ltr" inputMode="decimal" value={x.unitPrice} onChange={(e) => setExtras(extras.map((y, j) => (j === i ? { ...y, unitPrice: e.target.value } : y)))} placeholder={t('doc.unitPrice')} />
                <Button type="button" size="icon" variant="ghost" aria-label={t('common.remove')} onClick={() => setExtras(extras.filter((_, j) => j !== i))}><Trash2 /></Button>
              </div>
            ))}
            <Button type="button" size="sm" variant="secondary" className="self-start" onClick={() => setExtras([...extras, { kind: 'service', labelAr: '', labelEn: '', quantity: '1', unitPrice: '' }])}><Plus /> {t('quote.addExtra')}</Button>
          </div>
          <div className="rounded-md border border-border bg-muted/50 p-3 text-sm" data-testid="quote-preview">
            <h3 className="mb-2 text-base">{t('quote.preview')}</h3>
            {preview.ok ? (
              <dl className="grid gap-1 sm:grid-cols-2">
                <div className="flex justify-between"><dt>{t('quote.subtotal')}</dt><dd className="tabular-nums">{money(preview.r.subtotal)}</dd></div>
                <div className="flex justify-between"><dt>{t('doc.discount')}</dt><dd className="tabular-nums">{money(preview.r.discountAmount)}</dd></div>
                <div className="flex justify-between"><dt>{t('quote.tax')}</dt><dd className="tabular-nums">{money(preview.r.taxAmount)}</dd></div>
                <div className="flex justify-between font-semibold text-berry"><dt>{t('quote.total')}</dt><dd className="tabular-nums">{money(preview.r.total)}</dd></div>
                {can('pricing.view_margins') && costing && <>
                  <div className="flex justify-between"><dt>{t('quote.profit')}</dt><dd className="tabular-nums">{money(preview.r.grossProfit)}</dd></div>
                  <div className="flex justify-between"><dt>{t('quote.margin')} / {t('quote.markupResult')}</dt><dd className="tabular-nums">{preview.r.marginPercent ?? '—'}% / {preview.r.markupPercent ?? '—'}%</dd></div>
                </>}
              </dl>
            ) : <span className="text-danger">{t(`errors.${preview.code}`, { defaultValue: t('errors.generic') })}</span>}
          </div>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy} data-testid="create-quote">{t('quote.build')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
