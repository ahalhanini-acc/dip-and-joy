import { parseMoney } from '@dj/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PackageCheck, Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LinesEditor, type DocLine } from '@/components/data/LinesEditor';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, Input, NativeSelect } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat, useLocalized } from '@/lib/format';
import { useSuppliers } from './SuppliersPage';
import { todayInBusinessTz } from '@/lib/dates';
import { AsyncButton } from '@/components/ui/async-button';

const tone = (s: string) => (['approved', 'received', 'posted', 'paid', 'converted'].includes(s) ? 'success' : ['rejected', 'cancelled'].includes(s) ? 'danger' : ['submitted', 'partially_received', 'sent'].includes(s) ? 'warning' : 'outline');
const today = () => todayInBusinessTz();
const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

export function PurchasingPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  return (
    <div>
      <PageHeader title={t('purchasing.title')} subtitle={t('purchasing.subtitle')} />
      <Card>
        <Tabs defaultValue={can('purchasing.requests.view') ? 'requests' : 'orders'}>
          <TabsList className="px-2">
            {can('purchasing.requests.view') && <TabsTrigger value="requests">{t('purchasing.requests')}</TabsTrigger>}
            {can('purchasing.view') && <TabsTrigger value="orders">{t('purchasing.orders')}</TabsTrigger>}
            {can('purchasing.view') && <TabsTrigger value="receipts">{t('purchasing.receipts')}</TabsTrigger>}
            {can('purchasing.view') && <TabsTrigger value="invoices">{t('purchasing.invoices')}</TabsTrigger>}
          </TabsList>
          {can('purchasing.requests.view') && <TabsContent value="requests"><RequestsTab /></TabsContent>}
          {can('purchasing.view') && <TabsContent value="orders"><OrdersTab /></TabsContent>}
          {can('purchasing.view') && <TabsContent value="receipts"><ReceiptsTab /></TabsContent>}
          {can('purchasing.view') && <TabsContent value="invoices"><InvoicesTab /></TabsContent>}
        </Tabs>
      </Card>
    </div>
  );
}

function useDocs<T>(path: string) {
  return useQuery({ queryKey: [path], queryFn: () => api<{ items: T[] }>(path) });
}

function RequestsTab() {
  const { t } = useTranslation();
  const { can, me } = useAuth();
  const { date } = useFormat();
  const qc = useQueryClient();
  const q = useDocs<{ id: string; number: string; status: string; requestedBy: string; requesterName: string; neededBy: string | null; createdAt: string }>('/api/purchase-requests');
  const [creating, setCreating] = useState(false);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const act = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); await qc.invalidateQueries({ queryKey: ['/api/purchase-requests'] }); } catch (e) { setError(e); } };
  return (
    <div>
      {can('purchasing.requests.create') && <div className="flex justify-end p-4"><Button onClick={() => setCreating(true)}><Plus /> {t('purchasing.newRequest')}</Button></div>}
      {error !== null && <div className="px-4"><ErrorAlert error={error} /></div>}
      {q.isPending ? <TableSkeleton /> : q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : !q.data?.items.length ? <EmptyState title={t('purchasing.empty')} /> : (
        <Table>
          <THead><TR><TH>{t('purchasing.number')}</TH><TH>{t('purchasing.requester')}</TH><TH>{t('purchasing.neededBy')}</TH><TH>{t('common.status')}</TH><TH /></TR></THead>
          <TBody>
            {q.data.items.map((r) => (
              <TR key={r.id}>
                <TD className="ltr-data">{r.number}</TD><TD>{r.requesterName}</TD><TD>{r.neededBy ? date(r.neededBy) : '—'}</TD>
                <TD><Badge tone={tone(r.status)}>{t(`status.doc.${r.status}`)}</Badge></TD>
                <TD className="flex gap-1">{r.status === 'submitted' && can('purchasing.requests.approve') && r.requestedBy !== me?.user.id && (<><AsyncButton size="sm" action={() => act(() => api(`/api/purchase-requests/${r.id}/approve`, { method: 'POST' }))}>{t('purchasing.approve')}</AsyncButton><Button size="sm" variant="outline" onClick={() => setRejecting(r.id)}>{t('purchasing.reject')}</Button></>)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      {creating && <DocDialog title={t('purchasing.newRequest')} onClose={() => setCreating(false)} submit={(lines, head) => api('/api/purchase-requests', { method: 'POST', body: { neededBy: head.neededBy || null, lines } })} headFields={[{ key: 'neededBy', label: t('purchasing.neededBy'), type: 'date' }]} invalidate="/api/purchase-requests" />}
      <ConfirmDialog open={rejecting !== null} onOpenChange={(o) => !o && setRejecting(null)} title={t('purchasing.reject')} requireReason tone="danger" onConfirm={async (reason) => { await api(`/api/purchase-requests/${rejecting}/reject`, { method: 'POST', body: { reason } }); await qc.invalidateQueries({ queryKey: ['/api/purchase-requests'] }); }} />
    </div>
  );
}

interface HeadField { key: string; label: string; type?: 'date' | 'text' | 'supplier' }

/** Generic document dialog: header fields + product lines (+ extra line columns). */
function DocDialog({ title, onClose, submit, headFields = [], extra = [], invalidate, initialLines }: { title: string; onClose: () => void; submit: (lines: DocLine[], head: Record<string, string>) => Promise<unknown>; headFields?: HeadField[]; extra?: { key: string; label: string; type?: 'decimal' | 'date' | 'text' }[]; invalidate: string; initialLines?: DocLine[] }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const suppliers = useSuppliers();
  const [head, setHead] = useState<Record<string, string>>({});
  const [lines, setLines] = useState<DocLine[]>(initialLines ?? [{ productId: '', quantity: '', unitId: '' }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={title} className="max-w-4xl">
        <form className="flex flex-col gap-4" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError(null);
          try { await submit(lines.filter((l) => l.productId && l.quantity), head); await qc.invalidateQueries({ queryKey: [invalidate] }); onClose(); }
          catch (err) { setError(err); } finally { setBusy(false); }
        }}>
          {headFields.length > 0 && (
            <div className="grid gap-4 sm:grid-cols-3">
              {headFields.map((h) => (
                <Field key={h.key} id={`h-${h.key}`} label={h.label}>
                  {h.type === 'supplier' ? (
                    <NativeSelect id={`h-${h.key}`} value={head[h.key] ?? ''} onChange={(e) => setHead({ ...head, [h.key]: e.target.value })} required>
                      <option value="">—</option>
                      {suppliers.data?.items.filter((s) => s.isActive).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </NativeSelect>
                  ) : (
                    <Input id={`h-${h.key}`} dir="ltr" type={h.type === 'date' ? 'date' : 'text'} value={head[h.key] ?? ''} onChange={(e) => setHead({ ...head, [h.key]: e.target.value })} />
                  )}
                </Field>
              ))}
            </div>
          )}
          <LinesEditor lines={lines} onChange={setLines} extra={extra} />
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface PO { id: string; number: string; status: string; supplierId: string; supplierName: string; orderDate: string; total: string; createdBy: string | null }

function OrdersTab() {
  const { t } = useTranslation();
  const { can, me } = useAuth();
  const { date, money } = useFormat();
  const qc = useQueryClient();
  const q = useDocs<PO>('/api/purchase-orders');
  const [creating, setCreating] = useState(false);
  const [receiving, setReceiving] = useState<PO | null>(null);
  const [error, setError] = useState<unknown>(null);
  const act = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); await qc.invalidateQueries({ queryKey: ['/api/purchase-orders'] }); } catch (e) { setError(e); } };
  return (
    <div>
      {can('purchasing.orders.create') && <div className="flex justify-end p-4"><Button onClick={() => setCreating(true)} data-testid="new-po"><Plus /> {t('purchasing.newOrder')}</Button></div>}
      {error !== null && <div className="px-4"><ErrorAlert error={error} /></div>}
      {q.isPending ? <TableSkeleton /> : q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : !q.data?.items.length ? <EmptyState title={t('purchasing.empty')} /> : (
        <Table data-testid="po-table">
          <THead><TR><TH>{t('purchasing.number')}</TH><TH>{t('purchasing.supplier')}</TH><TH>{t('purchasing.orderDate')}</TH><TH>{t('purchasing.total')}</TH><TH>{t('common.status')}</TH><TH /></TR></THead>
          <TBody>
            {q.data.items.map((po) => (
              <TR key={po.id}>
                <TD className="ltr-data">{po.number}</TD><TD>{po.supplierName}</TD><TD>{date(po.orderDate)}</TD><TD className="tabular-nums">{money(parseMoney(po.total))}</TD>
                <TD><Badge tone={tone(po.status)}>{t(`status.doc.${po.status}`)}</Badge></TD>
                <TD className="flex gap-1">
                  {po.status === 'draft' && can('purchasing.orders.approve') && po.createdBy !== me?.user.id && <AsyncButton size="sm" action={() => act(() => api(`/api/purchase-orders/${po.id}/approve`, { method: 'POST' }))}>{t('purchasing.approve')}</AsyncButton>}
                  {['approved', 'sent', 'partially_received'].includes(po.status) && can('purchasing.receipts.create') && <Button size="sm" variant="secondary" onClick={() => setReceiving(po)} data-testid="receive-po"><PackageCheck /> {t('purchasing.receive')}</Button>}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      {creating && <DocDialog title={t('purchasing.newOrder')} onClose={() => setCreating(false)} invalidate="/api/purchase-orders" headFields={[{ key: 'supplierId', label: t('purchasing.supplier'), type: 'supplier' }, { key: 'orderDate', label: t('purchasing.orderDate'), type: 'date' }, { key: 'expectedDate', label: t('purchasing.expectedDate'), type: 'date' }]} extra={[{ key: 'unitPrice', label: t('purchasing.unitPrice'), type: 'decimal' }]} submit={(lines, head) => api('/api/purchase-orders', { method: 'POST', body: { supplierId: head.supplierId, orderDate: head.orderDate || today(), expectedDate: head.expectedDate || null, lines: lines.map((l) => ({ productId: l.productId, quantity: l.quantity, unitId: l.unitId, unitPrice: l.unitPrice || '0' })) } })} />}
      {receiving && <ReceiveFromPo po={receiving} onClose={() => setReceiving(null)} />}
    </div>
  );
}

function ReceiveFromPo({ po, onClose }: { po: PO; onClose: () => void }) {
  const { t } = useTranslation();
  const localized = useLocalized();
  const qc = useQueryClient();
  const d = useQuery({ queryKey: ['po', po.id], queryFn: () => api<{ lines: { id: string; productId: string; unitId: string; quantity: string; receivedQuantity: string; unitPrice: string; sku: string; nameAr: string; nameEn: string; unitCode: string }[] }>(`/api/purchase-orders/${po.id}`) });
  const [rows, setRows] = useState<Record<string, { quantity: string; batchNumber: string; expiryDate: string; unitCost: string }>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [key] = useState(newKey);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`${t('purchasing.receive')} · ${po.number}`} className="max-w-4xl">
        {d.isPending ? <TableSkeleton rows={2} /> : d.isError ? <ErrorAlert error={d.error} /> : (
          <form className="flex flex-col gap-3" onSubmit={async (e) => {
            e.preventDefault(); setBusy(true); setError(null);
            try {
              const lines = d.data.lines.filter((l) => rows[l.id]?.quantity && Number(rows[l.id]!.quantity) > 0).map((l) => ({ purchaseOrderLineId: l.id, productId: l.productId, unitId: l.unitId, quantity: rows[l.id]!.quantity, unitCost: rows[l.id]!.unitCost || l.unitPrice, batchNumber: rows[l.id]!.batchNumber, expiryDate: rows[l.id]!.expiryDate || null }));
              await api('/api/goods-receipts', { method: 'POST', body: { supplierId: po.supplierId, purchaseOrderId: po.id, receivedAt: new Date().toISOString(), idempotencyKey: key, lines } });
              await Promise.all([qc.invalidateQueries({ queryKey: ['/api/purchase-orders'] }), qc.invalidateQueries({ queryKey: ['/api/goods-receipts'] }), qc.invalidateQueries({ queryKey: ['inventory'] })]);
              onClose();
            } catch (err) { setError(err); } finally { setBusy(false); }
          }}>
            {d.data.lines.map((l) => {
              const remaining = (Number(l.quantity) - Number(l.receivedQuantity)).toFixed(4);
              const r = rows[l.id] ?? { quantity: remaining, batchNumber: '', expiryDate: '', unitCost: '' };
              const set = (patch: Partial<typeof r>) => setRows({ ...rows, [l.id]: { ...r, ...patch } });
              return (
                <div key={l.id} className="grid gap-2 rounded-md border border-border p-2 sm:grid-cols-[2fr_1fr_1fr_1fr_1fr] sm:items-end">
                  <div className="text-sm"><span className="ltr-data text-xs text-muted-foreground">{l.sku}</span> {localized(l)}<br /><span className="text-xs text-muted-foreground">{t('purchasing.ordered')}: {l.quantity} {l.unitCode} · {t('purchasing.received')}: {l.receivedQuantity}</span></div>
                  <Input aria-label={t('recipes.quantity')} dir="ltr" inputMode="decimal" value={r.quantity} onChange={(e) => set({ quantity: e.target.value })} />
                  <Input aria-label={t('purchasing.batch')} placeholder={t('purchasing.batch')} dir="ltr" value={r.batchNumber} onChange={(e) => set({ batchNumber: e.target.value })} required={Number(r.quantity) > 0} />
                  <Input aria-label={t('purchasing.expiry')} type="date" dir="ltr" value={r.expiryDate} onChange={(e) => set({ expiryDate: e.target.value })} />
                  <Input aria-label={t('purchasing.unitCost')} placeholder={l.unitPrice} dir="ltr" inputMode="decimal" value={r.unitCost} onChange={(e) => set({ unitCost: e.target.value })} />
                </div>
              );
            })}
            {error !== null && <ErrorAlert error={error} />}
            <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('purchasing.receive')}</Button></DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ReceiptsTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { dateTime } = useFormat();
  const q = useDocs<{ id: string; number: string; supplierName: string; receivedAt: string; status: string }>('/api/goods-receipts');
  const [direct, setDirect] = useState(false);
  const [returning, setReturning] = useState(false);
  // DJ-AUDIT-0005: one idempotency key per receipt (new each time the dialog opens). Retries inside the same dialog
  // reuse it (no double posting); a second receipt never reuses the first one's key.
  const [key, setKey] = useState(newKey);
  const openDirect = () => { setKey(newKey()); setDirect(true); };
  return (
    <div>
      <div className="flex flex-wrap justify-end gap-2 p-4">
        {can('purchasing.receipts.create') && <Button variant="secondary" onClick={openDirect} data-testid="direct-receipt"><Plus /> {t('purchasing.direct')}</Button>}
        {can('purchasing.returns.create') && <Button variant="outline" onClick={() => setReturning(true)}>{t('purchasing.newReturn')}</Button>}
      </div>
      {q.isPending ? <TableSkeleton /> : q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : !q.data?.items.length ? <EmptyState title={t('purchasing.empty')} /> : (
        <Table>
          <THead><TR><TH>{t('purchasing.number')}</TH><TH>{t('purchasing.supplier')}</TH><TH>{t('audit.time')}</TH><TH>{t('common.status')}</TH></TR></THead>
          <TBody>{q.data.items.map((r) => <TR key={r.id}><TD className="ltr-data">{r.number}</TD><TD>{r.supplierName}</TD><TD>{dateTime(r.receivedAt)}</TD><TD><Badge tone={tone(r.status)}>{t(`status.doc.${r.status}`)}</Badge></TD></TR>)}</TBody>
        </Table>
      )}
      {direct && <DocDialog title={t('purchasing.direct')} onClose={() => setDirect(false)} invalidate="/api/goods-receipts" headFields={[{ key: 'supplierId', label: t('purchasing.supplier'), type: 'supplier' }]} extra={[{ key: 'unitCost', label: t('purchasing.unitCost'), type: 'decimal' }, { key: 'batchNumber', label: t('purchasing.batch') }, { key: 'expiryDate', label: t('purchasing.expiry'), type: 'date' }]} submit={(lines, head) => api('/api/goods-receipts', { method: 'POST', body: { supplierId: head.supplierId, receivedAt: new Date().toISOString(), idempotencyKey: key, lines: lines.map((l) => ({ productId: l.productId, quantity: l.quantity, unitId: l.unitId, unitCost: l.unitCost || '0', batchNumber: l.batchNumber, expiryDate: l.expiryDate || null })) } })} />}
      {returning && <ReturnDialog onClose={() => setReturning(false)} />}
    </div>
  );
}

function ReturnDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const suppliers = useSuppliers();
  const [f, setF] = useState({ supplierId: '', productId: '', batchId: '', quantity: '', reason: '' });
  const batches = useQuery({ queryKey: ['inv-product', f.productId], queryFn: () => api<{ stock: { batchId: string | null; batchNumber: string | null; locationCode: string; onHand: string }[] }>(`/api/inventory/products/${f.productId}`), enabled: !!f.productId });
  const products = useQuery({ queryKey: ['products'], queryFn: () => api<{ items: { id: string; sku: string; nameAr: string; nameEn: string; isStockTracked: boolean }[] }>('/api/products') });
  const localized = useLocalized();
  const [key] = useState(newKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('purchasing.newReturn')}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError(null);
          try { await api('/api/purchase-returns', { method: 'POST', body: { supplierId: f.supplierId, reason: f.reason, idempotencyKey: key, lines: [{ productId: f.productId, batchId: f.batchId, quantity: f.quantity }] } }); await qc.invalidateQueries({ queryKey: ['inventory'] }); onClose(); }
          catch (err) { setError(err); } finally { setBusy(false); }
        }}>
          <Field id="rt-sup" label={t('purchasing.supplier')}><NativeSelect id="rt-sup" value={f.supplierId} onChange={(e) => setF({ ...f, supplierId: e.target.value })} required><option value="">—</option>{suppliers.data?.items.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</NativeSelect></Field>
          <Field id="rt-p" label={t('recipes.product')}><NativeSelect id="rt-p" value={f.productId} onChange={(e) => setF({ ...f, productId: e.target.value, batchId: '' })} required><option value="">—</option>{products.data?.items.filter((p) => p.isStockTracked).map((p) => <option key={p.id} value={p.id}>{p.sku} · {localized(p)}</option>)}</NativeSelect></Field>
          <Field id="rt-b" label={t('purchasing.batch')}><NativeSelect id="rt-b" value={f.batchId} onChange={(e) => setF({ ...f, batchId: e.target.value })} required><option value="">—</option>{batches.data?.stock.filter((s) => s.locationCode === 'MAIN' && s.batchId).map((s) => <option key={s.batchId!} value={s.batchId!}>{s.batchNumber} ({s.onHand})</option>)}</NativeSelect></Field>
          <Field id="rt-q" label={t('recipes.quantity')}><Input id="rt-q" dir="ltr" inputMode="decimal" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} required /></Field>
          <Field id="rt-r" label={t('common.reason')}><Input id="rt-r" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} required minLength={3} /></Field>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function InvoicesTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { date, money } = useFormat();
  const qc = useQueryClient();
  const q = useDocs<{ id: string; number: string; supplierInvoiceNumber: string; supplierName: string; invoiceDate: string; dueDate: string; total: string; status: string }>('/api/supplier-invoices');
  const [creating, setCreating] = useState(false);
  const [f, setF] = useState({ supplierId: '', supplierInvoiceNumber: '', invoiceDate: today(), dueDate: today(), landedCosts: '0', description: '', quantity: '1', unitPrice: '' });
  const suppliers = useSuppliers();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <div>
      {can('purchasing.invoices.create') && <div className="flex justify-end p-4"><Button onClick={() => setCreating(true)}><Plus /> {t('purchasing.newInvoice')}</Button></div>}
      {error !== null && <div className="px-4"><ErrorAlert error={error} /></div>}
      {q.isPending ? <TableSkeleton /> : q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : !q.data?.items.length ? <EmptyState title={t('purchasing.empty')} /> : (
        <Table>
          <THead><TR><TH>{t('purchasing.number')}</TH><TH>{t('purchasing.supplierInvoiceNo')}</TH><TH>{t('purchasing.supplier')}</TH><TH>{t('purchasing.dueDate')}</TH><TH>{t('purchasing.total')}</TH><TH>{t('common.status')}</TH><TH /></TR></THead>
          <TBody>
            {q.data.items.map((i) => (
              <TR key={i.id}>
                <TD className="ltr-data">{i.number}</TD><TD className="ltr-data">{i.supplierInvoiceNumber}</TD><TD>{i.supplierName}</TD><TD>{date(i.dueDate)}</TD><TD className="tabular-nums">{money(parseMoney(i.total))}</TD>
                <TD><Badge tone={tone(i.status)}>{t(`status.doc.${i.status}`)}</Badge></TD>
                <TD>{i.status === 'draft' && can('purchasing.invoices.create') && <AsyncButton size="sm" action={async () => { setError(null); try { await api(`/api/supplier-invoices/${i.id}/post`, { method: 'POST' }); await qc.invalidateQueries({ queryKey: ['/api/supplier-invoices'] }); } catch (e) { setError(e); } }}>{t('purchasing.post')}</AsyncButton>}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent title={t('purchasing.newInvoice')} className="max-w-2xl">
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={async (e) => {
            e.preventDefault(); setBusy(true); setError(null);
            try { await api('/api/supplier-invoices', { method: 'POST', body: { supplierId: f.supplierId, supplierInvoiceNumber: f.supplierInvoiceNumber, invoiceDate: f.invoiceDate, dueDate: f.dueDate, landedCosts: f.landedCosts || '0', lines: [{ description: f.description, quantity: f.quantity, unitPrice: f.unitPrice }] } }); setCreating(false); await qc.invalidateQueries({ queryKey: ['/api/supplier-invoices'] }); }
            catch (err) { setError(err); } finally { setBusy(false); }
          }}>
            <Field id="si-sup" label={t('purchasing.supplier')}><NativeSelect id="si-sup" value={f.supplierId} onChange={(e) => setF({ ...f, supplierId: e.target.value })} required><option value="">—</option>{suppliers.data?.items.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</NativeSelect></Field>
            <Field id="si-no" label={t('purchasing.supplierInvoiceNo')}><Input id="si-no" dir="ltr" value={f.supplierInvoiceNumber} onChange={(e) => setF({ ...f, supplierInvoiceNumber: e.target.value })} required /></Field>
            <Field id="si-date" label={t('purchasing.invoiceDate')}><Input id="si-date" type="date" dir="ltr" value={f.invoiceDate} onChange={(e) => setF({ ...f, invoiceDate: e.target.value })} /></Field>
            <Field id="si-due" label={t('purchasing.dueDate')}><Input id="si-due" type="date" dir="ltr" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
            <Field id="si-desc" label={t('purchasing.description')} className="sm:col-span-2"><Input id="si-desc" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} required /></Field>
            <Field id="si-qty" label={t('recipes.quantity')}><Input id="si-qty" dir="ltr" inputMode="decimal" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} /></Field>
            <Field id="si-price" label={t('purchasing.unitPrice')}><Input id="si-price" dir="ltr" inputMode="decimal" value={f.unitPrice} onChange={(e) => setF({ ...f, unitPrice: e.target.value })} required /></Field>
            <Field id="si-landed" label={t('purchasing.landed')}><Input id="si-landed" dir="ltr" inputMode="decimal" value={f.landedCosts} onChange={(e) => setF({ ...f, landedCosts: e.target.value })} /></Field>
            {error !== null && <div className="sm:col-span-2"><ErrorAlert error={error} /></div>}
            <DialogFooter className="sm:col-span-2"><Button type="button" variant="outline" onClick={() => setCreating(false)}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.save')}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
