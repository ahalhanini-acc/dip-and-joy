import { parseMoney } from '@dj/shared';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck, Layers, Plus, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Alert, EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, Input, NativeSelect } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat, useLocalized } from '@/lib/format';
import type { Paged } from '@/lib/types';
import { AsyncButton } from '@/components/ui/async-button';

interface Balance { productId: string; sku: string; nameAr: string; nameEn: string; unitCode: string; warehouse: string; quarantine: string; eventCustody: string; reserved: string; available: string; minStock: string; lowStock: boolean; averageUnitCost: string | null; totalValue: string | null }
const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

export function InventoryPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  return (
    <div>
      <PageHeader title={t('inventory.title')} subtitle={t('inventory.subtitle')} />
      <Card>
        <Tabs defaultValue="stock">
          <TabsList className="px-2">
            <TabsTrigger value="stock">{t('inventory.stock')}</TabsTrigger>
            <TabsTrigger value="movements">{t('inventory.movements')}</TabsTrigger>
            <TabsTrigger value="alerts">{t('inventory.alerts')}</TabsTrigger>
            {can('inventory.counts.manage') && <TabsTrigger value="counts">{t('inventory.counts')}</TabsTrigger>}
          </TabsList>
          <TabsContent value="stock"><StockTab /></TabsContent>
          <TabsContent value="movements"><MovementsTab /></TabsContent>
          <TabsContent value="alerts"><AlertsTab /></TabsContent>
          {can('inventory.counts.manage') && <TabsContent value="counts"><CountsTab /></TabsContent>}
        </Tabs>
      </Card>
    </div>
  );
}

function StockTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { money } = useFormat();
  const localized = useLocalized();
  const q = useQuery({ queryKey: ['inventory', 'balances'], queryFn: () => api<{ items: Balance[]; valuationVisible: boolean }>('/api/inventory/balances') });
  const [detail, setDetail] = useState<Balance | null>(null);
  if (q.isPending) return <TableSkeleton />;
  if (q.isError) return <div className="p-4"><ErrorAlert error={q.error} /></div>;
  if (!q.data.items.length) return <EmptyState title={t('common.noResults')} />;
  const v = q.data.valuationVisible;
  return (
    <>
      <Table data-testid="stock-table">
        <THead><TR><TH>{t('recipes.product')}</TH><TH>{t('inventory.warehouse')}</TH><TH>{t('inventory.reserved')}</TH><TH>{t('inventory.available')}</TH><TH>{t('inventory.quarantine')}</TH><TH>{t('inventory.custody')}</TH>{v && <><TH>{t('inventory.avgCost')}</TH><TH>{t('inventory.value')}</TH></>}<TH /></TR></THead>
        <TBody>
          {q.data.items.map((b) => (
            <TR key={b.productId}>
              <TD><span className="ltr-data text-xs text-muted-foreground">{b.sku}</span> {localized(b)} {b.lowStock && <Badge tone="warning">{t('inventory.low')}</Badge>}</TD>
              <TD className="ltr-data tabular-nums">{b.warehouse} {b.unitCode}</TD>
              <TD className="ltr-data tabular-nums">{b.reserved}</TD>
              <TD className="ltr-data tabular-nums font-medium">{b.available}</TD>
              <TD className="ltr-data tabular-nums">{b.quarantine}</TD>
              <TD className="ltr-data tabular-nums">{b.eventCustody}</TD>
              {v && <><TD className="ltr-data tabular-nums">{b.averageUnitCost}</TD><TD className="tabular-nums">{b.totalValue ? money(parseMoney(b.totalValue)) : '—'}</TD></>}
              <TD><Button size="sm" variant="ghost" onClick={() => setDetail(b)}><Layers /> {t('inventory.batches')}</Button></TD>
            </TR>
          ))}
        </TBody>
      </Table>
      {detail && <ProductStockDialog balance={detail} onClose={() => setDetail(null)} canAdjust={can('inventory.adjust')} canQuarantine={can('inventory.quarantine.manage')} canOpening={can('inventory.adjust.approve')} />}
    </>
  );
}

function ProductStockDialog({ balance, onClose, canAdjust, canQuarantine, canOpening }: { balance: Balance; onClose: () => void; canAdjust: boolean; canQuarantine: boolean; canOpening: boolean }) {
  const { t } = useTranslation();
  const localized = useLocalized();
  const { date } = useFormat();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['inventory', 'product', balance.productId], queryFn: () => api<{ stock: { locationCode: string; batchId: string | null; batchNumber: string | null; expiryDate: string | null; onHand: string }[] }>(`/api/inventory/products/${balance.productId}`) });
  const [mode, setMode] = useState<'adjust' | 'quarantine' | 'opening' | null>(null);
  const [f, setF] = useState({ batchId: '', direction: 'decrease', action: 'quarantine', quantity: '', reason: '', unitCost: '', batchNumber: '', expiryDate: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [openingKey, setOpeningKey] = useState(newKey); // FE-02: one key per opening-balance attempt (retries replay)
  const done = async () => { await qc.invalidateQueries({ queryKey: ['inventory'] }); setMode(null); setOpeningKey(newKey()); };
  const submit = async () => {
    setBusy(true); setError(null);
    try {
      if (mode === 'adjust') { await api('/api/inventory/adjustments', { method: 'POST', body: { productId: balance.productId, batchId: f.batchId || null, direction: f.direction, quantity: f.quantity, unitCost: f.unitCost || null, reason: f.reason } }); toast.success(t('inventory.adjustSent')); }
      if (mode === 'quarantine') await api('/api/inventory/quarantine', { method: 'POST', body: { productId: balance.productId, batchId: f.batchId, quantity: f.quantity, action: f.action, reason: f.reason } });
      if (mode === 'opening') await api('/api/inventory/opening-balance', { method: 'POST', body: { productId: balance.productId, batchNumber: f.batchNumber, expiryDate: f.expiryDate || null, quantity: f.quantity, unitCost: f.unitCost, idempotencyKey: openingKey } });
      await done();
    } catch (err) { setError(err); } finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`${localized(balance)} · ${balance.sku}`} className="max-w-3xl">
        {q.isPending ? <TableSkeleton rows={2} /> : q.isError ? <ErrorAlert error={q.error} /> : q.data.stock.length === 0 ? <EmptyState title={t('common.none')} /> : (
          <Table>
            <THead><TR><TH>{t('inventory.location')}</TH><TH>{t('purchasing.batch')}</TH><TH>{t('purchasing.expiry')}</TH><TH>{t('inventory.onHand')}</TH></TR></THead>
            <TBody>{q.data.stock.map((s, i) => <TR key={i}><TD>{s.locationCode}</TD><TD className="ltr-data">{s.batchNumber ?? '—'}</TD><TD>{s.expiryDate ? date(s.expiryDate) : '—'}</TD><TD className="ltr-data tabular-nums">{s.onHand}</TD></TR>)}</TBody>
          </Table>
        )}
        <div className="flex flex-wrap gap-2">
          {canAdjust && <Button size="sm" variant="outline" onClick={() => setMode('adjust')}><SlidersHorizontal /> {t('inventory.adjust')}</Button>}
          {canQuarantine && <Button size="sm" variant="outline" onClick={() => setMode('quarantine')}>{t('inventory.quarantineAction')}</Button>}
          {canOpening && q.data?.stock.length === 0 && <Button size="sm" variant="outline" onClick={() => setMode('opening')}>{t('inventory.opening')}</Button>}
        </div>
        {mode && (
          <div className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-2">
            {mode !== 'opening' && (
              <Field id="iv-batch" label={t('purchasing.batch')}>
                <NativeSelect id="iv-batch" value={f.batchId} onChange={(e) => setF({ ...f, batchId: e.target.value })}>
                  <option value="">—</option>
                  {q.data?.stock.filter((s) => s.batchId && (mode === 'quarantine' && f.action !== 'quarantine' ? s.locationCode === 'QUAR' : s.locationCode === 'MAIN')).map((s) => <option key={`${s.locationCode}-${s.batchId}`} value={s.batchId!}>{s.batchNumber} ({s.onHand})</option>)}
                </NativeSelect>
              </Field>
            )}
            {mode === 'adjust' && <Field id="iv-dir" label={t('inventory.adjust')}><NativeSelect id="iv-dir" value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })}><option value="decrease">{t('inventory.decrease')}</option><option value="increase">{t('inventory.increase')}</option></NativeSelect></Field>}
            {mode === 'quarantine' && <Field id="iv-act" label={t('inventory.quarantineAction')}><NativeSelect id="iv-act" value={f.action} onChange={(e) => setF({ ...f, action: e.target.value, batchId: '' })}><option value="quarantine">{t('inventory.toQuarantine')}</option><option value="release">{t('inventory.release')}</option><option value="dispose">{t('inventory.dispose')}</option></NativeSelect></Field>}
            {mode === 'opening' && <><Field id="iv-bn" label={t('purchasing.batch')}><Input id="iv-bn" dir="ltr" value={f.batchNumber} onChange={(e) => setF({ ...f, batchNumber: e.target.value })} /></Field><Field id="iv-exp" label={t('purchasing.expiry')}><Input id="iv-exp" type="date" dir="ltr" value={f.expiryDate} onChange={(e) => setF({ ...f, expiryDate: e.target.value })} /></Field></>}
            <Field id="iv-qty" label={`${t('recipes.quantity')} (${balance.unitCode})`}><Input id="iv-qty" dir="ltr" inputMode="decimal" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} /></Field>
            {(mode === 'opening' || (mode === 'adjust' && f.direction === 'increase')) && <Field id="iv-cost" label={t('purchasing.unitCost')}><Input id="iv-cost" dir="ltr" inputMode="decimal" value={f.unitCost} onChange={(e) => setF({ ...f, unitCost: e.target.value })} /></Field>}
            {mode !== 'opening' && <Field id="iv-reason" label={t('common.reason')} className="sm:col-span-2"><Input id="iv-reason" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>}
            {error !== null && <div className="sm:col-span-2"><ErrorAlert error={error} /></div>}
            <div className="flex gap-2 sm:col-span-2"><Button loading={busy} onClick={submit} disabled={!f.quantity || (mode !== 'opening' && f.reason.trim().length < 3)}>{t('common.confirm')}</Button><Button variant="outline" onClick={() => setMode(null)}>{t('common.cancel')}</Button></div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function MovementsTab() {
  const { t } = useTranslation();
  const { dateTime } = useFormat();
  const localized = useLocalized();
  const [page, setPage] = useState(1);
  const [type, setType] = useState('');
  const q = useQuery({ queryKey: ['inventory', 'movements', page, type], queryFn: () => api<Paged<{ id: string; number: string; type: string; sku: string; nameAr: string; nameEn: string; batchNumber: string | null; from: string | null; to: string | null; quantity: string; reason: string | null; postedAt: string; postedBy: string }>>(`/api/inventory/movements${qs({ page, pageSize: 25, type })}`), placeholderData: keepPreviousData });
  return (
    <div>
      <div className="border-b border-border p-4">
        <NativeSelect className="w-auto" value={type} onChange={(e) => { setType(e.target.value); setPage(1); }} aria-label={t('common.status')}>
          <option value="">{t('common.all')}</option>
          {['purchase_receipt', 'opening_balance', 'event_issuance', 'event_return', 'consumption', 'waste', 'damage', 'supplier_return', 'stock_adjustment', 'stock_count_correction', 'quarantine_transfer'].map((m) => <option key={m} value={m}>{t(`movement.${m}`)}</option>)}
        </NativeSelect>
      </div>
      {q.isPending ? <TableSkeleton /> : q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : !q.data?.items.length ? <EmptyState title={t('common.noResults')} /> : (
        <>
          <Table data-testid="movements-table">
            <THead><TR><TH>{t('purchasing.number')}</TH><TH>{t('audit.time')}</TH><TH>{t('common.status')}</TH><TH>{t('recipes.product')}</TH><TH>{t('purchasing.batch')}</TH><TH>{t('catalog.from')} → {t('catalog.to')}</TH><TH>{t('recipes.quantity')}</TH><TH>{t('inventory.by')}</TH></TR></THead>
            <TBody>
              {q.data.items.map((m) => (
                <TR key={m.id}>
                  <TD className="ltr-data text-xs">{m.number}</TD><TD className="whitespace-nowrap text-xs">{dateTime(m.postedAt)}</TD><TD>{t(`movement.${m.type}`)}</TD>
                  <TD>{localized(m)}</TD><TD className="ltr-data">{m.batchNumber ?? '—'}</TD><TD className="ltr-data text-xs">{m.from ?? '∅'} → {m.to ?? '∅'}</TD>
                  <TD className="ltr-data tabular-nums">{m.quantity}</TD><TD className="text-xs">{m.postedBy}{m.reason && <span className="block text-muted-foreground">{m.reason}</span>}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}

function AlertsTab() {
  const { t } = useTranslation();
  const { date } = useFormat();
  const localized = useLocalized();
  const q = useQuery({ queryKey: ['inventory', 'alerts'], queryFn: () => api<{ lowStock: { productId: string; sku: string; nameAr: string; nameEn: string; onHand: string; minStock: string }[]; expiring: { batchId: string; batchNumber: string; nameAr: string; nameEn: string; expiryDate: string; onHand: string }[]; expired: { batchId: string; batchNumber: string; nameAr: string; nameEn: string; expiryDate: string; onHand: string }[] }>('/api/inventory/alerts') });
  if (q.isPending) return <TableSkeleton />;
  if (q.isError) return <div className="p-4"><ErrorAlert error={q.error} /></div>;
  const empty = !q.data.lowStock.length && !q.data.expiring.length && !q.data.expired.length;
  return (
    <div className="grid gap-4 p-4 lg:grid-cols-3" data-testid="inventory-alerts">
      {empty && <EmptyState title={t('inventory.noAlerts')} />}
      {[['inventory.lowStock', q.data.lowStock.map((x) => `${localized(x)}: ${x.onHand} / ${x.minStock}`)], ['inventory.expiring', q.data.expiring.map((x) => `${localized(x)} · ${x.batchNumber} · ${date(x.expiryDate)} (${x.onHand})`)], ['inventory.expired', q.data.expired.map((x) => `${localized(x)} · ${x.batchNumber} · ${date(x.expiryDate)} (${x.onHand})`)]].filter(([, rows]) => (rows as string[]).length).map(([title, rows]) => (
        <Card key={title as string}>
          <CardHeader><CardTitle className="text-base">{t(title as string)}</CardTitle></CardHeader>
          <CardContent><ul className="flex flex-col gap-1 text-sm">{(rows as string[]).map((r, i) => <li key={i}>• {r}</li>)}</ul></CardContent>
        </Card>
      ))}
    </div>
  );
}

function CountsTab() {
  const { t } = useTranslation();
  const { can, me } = useAuth();
  const { dateTime } = useFormat();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['inventory', 'counts'], queryFn: () => api<{ items: { id: string; number: string; status: string; startedAt: string; submittedBy: string | null }[] }>('/api/stock-counts') });
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  return (
    <div>
      <div className="flex justify-end p-4"><AsyncButton action={async () => { setError(null); try { await api('/api/stock-counts', { method: 'POST' }); await qc.invalidateQueries({ queryKey: ['inventory', 'counts'] }); } catch (e) { setError(e); } }}><Plus /> {t('inventory.newCount')}</AsyncButton></div>
      {error !== null && <div className="px-4"><ErrorAlert error={error} /></div>}
      {q.isPending ? <TableSkeleton /> : q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : !q.data?.items.length ? <EmptyState title={t('common.none')} /> : (
        <Table>
          <THead><TR><TH>{t('purchasing.number')}</TH><TH>{t('audit.time')}</TH><TH>{t('common.status')}</TH><TH /></TR></THead>
          <TBody>{q.data.items.map((c) => <TR key={c.id}><TD className="ltr-data">{c.number}</TD><TD>{dateTime(c.startedAt)}</TD><TD><Badge tone={c.status === 'posted' ? 'success' : c.status === 'submitted' ? 'warning' : 'outline'}>{t(`status.doc.${c.status}`)}</Badge></TD><TD><Button size="sm" variant="ghost" onClick={() => setOpen(c.id)}><ClipboardCheck /> {t('common.open')}</Button></TD></TR>)}</TBody>
        </Table>
      )}
      {open && <CountDialog id={open} canApprove={can('inventory.counts.approve')} meId={me?.user.id ?? ''} onClose={() => setOpen(null)} />}
    </div>
  );
}

function CountDialog({ id, canApprove, meId, onClose }: { id: string; canApprove: boolean; meId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const localized = useLocalized();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['inventory', 'count', id], queryFn: () => api<{ count: { status: string; number: string; submittedBy: string | null }; lines: { id: string; sku: string; nameAr: string; nameEn: string; batchNumber: string | null; systemQuantity: string; countedQuantity: string | null; reason: string | null }[] }>(`/api/stock-counts/${id}`) });
  const [edits, setEdits] = useState<Record<string, { countedQuantity: string; reason: string }>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); setError(null); try { await fn(); await qc.invalidateQueries({ queryKey: ['inventory'] }); } catch (e) { setError(e); } finally { setBusy(false); } };
  /** Typed but unsaved quantities are part of the count (FE-09): they are saved first, then the count is submitted. */
  const saveLines = () => api(`/api/stock-counts/${id}/lines`, { method: 'PUT', body: { lines: Object.entries(edits).filter(([, v]) => v.countedQuantity !== '').map(([lid, v]) => ({ id: lid, countedQuantity: v.countedQuantity, reason: v.reason || undefined })) } });
  const saveThenSubmit = async () => {
    if (Object.values(edits).some((v) => v.countedQuantity !== '' || v.reason !== '')) await saveLines();
    await api(`/api/stock-counts/${id}/submit`, { method: 'POST' });
  };
  if (q.isPending) return null;
  const counting = q.data?.count.status === 'counting';
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`${t('inventory.counts')} · ${q.data?.count.number ?? ''}`} className="max-w-4xl">
        {q.isError ? <ErrorAlert error={q.error} /> : (
          <>
            <Table>
              <THead><TR><TH>{t('recipes.product')}</TH><TH>{t('purchasing.batch')}</TH><TH>{t('inventory.system')}</TH><TH>{t('inventory.counted')}</TH><TH>{t('common.reason')}</TH></TR></THead>
              <TBody>
                {q.data!.lines.map((l) => {
                  const e = edits[l.id] ?? { countedQuantity: l.countedQuantity ?? '', reason: l.reason ?? '' };
                  return (
                    <TR key={l.id}>
                      <TD>{localized(l)}</TD><TD className="ltr-data">{l.batchNumber ?? '—'}</TD><TD className="ltr-data tabular-nums">{l.systemQuantity}</TD>
                      <TD>{counting ? <Input aria-label={t('inventory.counted')} dir="ltr" inputMode="decimal" value={e.countedQuantity} onChange={(ev) => setEdits({ ...edits, [l.id]: { ...e, countedQuantity: ev.target.value } })} /> : <span className="ltr-data">{l.countedQuantity}</span>}</TD>
                      <TD>{counting ? <Input aria-label={t('common.reason')} value={e.reason} onChange={(ev) => setEdits({ ...edits, [l.id]: { ...e, reason: ev.target.value } })} /> : l.reason}</TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
            {error !== null && <ErrorAlert error={error} />}
            {q.data!.count.status === 'submitted' && q.data!.count.submittedBy === meId && <Alert tone="info">{t('errors.SELF_APPROVAL_FORBIDDEN')}</Alert>}
            <DialogFooter>
              {counting && <Button variant="outline" loading={busy} onClick={() => act(saveLines)}>{t('common.save')}</Button>}
              {counting && <Button loading={busy} onClick={() => act(saveThenSubmit)} data-testid="count-submit">{t('inventory.submit')}</Button>}
              {q.data!.count.status === 'submitted' && canApprove && q.data!.count.submittedBy !== meId && <Button loading={busy} onClick={() => act(() => api(`/api/stock-counts/${id}/approve`, { method: 'POST' }))}>{t('inventory.approveCount')}</Button>}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Order page section: required vs available stock, reserve / release (inventory.* keys). */
export function OrderStock({ orderId, terminal }: { orderId: string; terminal: boolean }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const localized = useLocalized();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['order-stock', orderId], queryFn: () => api<{ lines: { productId: string; sku: string; nameAr: string; nameEn: string; required: string; reserved: string; available: string; shortage: string }[] }>(`/api/orders/${orderId}/stock`), enabled: can('inventory.view') });
  const [error, setError] = useState<unknown>(null);
  if (!can('inventory.view')) return null;
  if (q.isError) return <Card><CardContent className="pt-6"><ErrorAlert error={q.error} onRetry={() => void q.refetch()} /></CardContent></Card>;
  if (!q.data?.lines.length) return null; // loaded, and this order needs no stock
  const act = async (path: string) => { setError(null); try { await api(path, { method: 'POST' }); await Promise.all([qc.invalidateQueries({ queryKey: ['order-stock', orderId] }), qc.invalidateQueries({ queryKey: ['inventory'] })]); } catch (e) { setError(e); } };
  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{t('inventory.orderStock')}</CardTitle>
        {can('inventory.reservations.manage') && !terminal && <div className="flex gap-2"><AsyncButton size="sm" action={() => act(`/api/orders/${orderId}/stock-reservations`)} data-testid="reserve-stock">{t('inventory.reserve')}</AsyncButton><AsyncButton size="sm" variant="outline" action={() => act(`/api/orders/${orderId}/stock-reservations/release`)}>{t('inventory.releaseAll')}</AsyncButton></div>}
      </CardHeader>
      <CardContent>
        {error !== null && <ErrorAlert error={error} />}
        <Table data-testid="order-stock">
          <THead><TR><TH>{t('recipes.product')}</TH><TH>{t('inventory.required')}</TH><TH>{t('inventory.reserved')}</TH><TH>{t('inventory.available')}</TH><TH>{t('inventory.shortage')}</TH></TR></THead>
          <TBody>{q.data.lines.map((l) => <TR key={l.productId}><TD>{localized(l)}</TD><TD className="ltr-data tabular-nums">{l.required}</TD><TD className="ltr-data tabular-nums">{l.reserved}</TD><TD className="ltr-data tabular-nums">{l.available}</TD><TD className={l.shortage !== '0.0000' ? 'ltr-data font-semibold text-danger' : 'ltr-data text-muted-foreground'}>{l.shortage}</TD></TR>)}</TBody>
        </Table>
      </CardContent>
    </Card>
  );
}
