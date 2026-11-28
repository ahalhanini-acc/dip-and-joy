import { parseMoney } from '@dj/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, Input, NativeSelect, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat, useLocalized } from '@/lib/format';
import { AmountReasonDialog, newKey, usePaymentMethods } from './InvoicesPage';

const BUCKETS = ['current', 'd1_30', 'd31_60', 'd61_90', 'd90_plus'] as const;
interface Aging<T> { items: T[]; buckets: Record<(typeof BUCKETS)[number], string>; total: string }
interface ArItem { invoiceId: string; number: string; customerId: string; customerName: string; dueDate: string | null; total: string; outstanding: string; daysOverdue: number; bucket: string }
interface ApItem { supplierInvoiceId: string; number: string; supplierInvoiceNumber: string; supplierId: string; supplierName: string; dueDate: string; total: string; outstanding: string; daysOverdue: number; bucket: string }

function Buckets({ data }: { data: Aging<unknown> }) {
  const { t } = useTranslation();
  const { money } = useFormat();
  return (
    <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-6" data-testid="aging-buckets">
      {BUCKETS.map((b) => <div key={b} className="rounded-md border border-border p-2 text-sm"><div className="text-muted-foreground">{t(`finance.aging.${b}`)}</div><div className="font-semibold tabular-nums">{money(parseMoney(data.buckets[b]))}</div></div>)}
      <div className="rounded-md border border-primary p-2 text-sm"><div className="text-muted-foreground">{t('finance.total')}</div><div className="font-semibold tabular-nums">{money(parseMoney(data.total))}</div></div>
    </div>
  );
}

export function ReceivablesPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  return (
    <div>
      <PageHeader title={t('nav.receivables')} subtitle={t('finance.receivablesSubtitle')} />
      <Card>
        <Tabs defaultValue={can('receivables.view') ? 'ar' : 'ap'}>
          <TabsList className="px-2">
            {can('receivables.view') && <TabsTrigger value="ar">{t('finance.receivables')}</TabsTrigger>}
            {can('payables.view') && <TabsTrigger value="ap">{t('finance.payables')}</TabsTrigger>}
          </TabsList>
          {can('receivables.view') && <TabsContent value="ar"><ReceivablesTab /></TabsContent>}
          {can('payables.view') && <TabsContent value="ap"><PayablesTab /></TabsContent>}
        </Tabs>
      </Card>
    </div>
  );
}

function ReceivablesTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { date, money } = useFormat();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['receivables'], queryFn: () => api<Aging<ArItem>>('/api/receivables') });
  const [follow, setFollow] = useState<ArItem | null>(null);
  const [writeOff, setWriteOff] = useState<ArItem | null>(null);
  if (q.isPending) return <TableSkeleton />;
  if (q.isError) return <div className="p-4"><ErrorAlert error={q.error} /></div>;
  return (
    <div>
      <Buckets data={q.data} />
      {!q.data.items.length ? <EmptyState title={t('common.noResults')} /> : (
        <Table data-testid="receivables-table">
          <THead><TR><TH>{t('finance.number')}</TH><TH>{t('finance.customer')}</TH><TH>{t('finance.dueDate')}</TH><TH>{t('finance.daysOverdue')}</TH><TH>{t('finance.outstanding')}</TH><TH /></TR></THead>
          <TBody>
            {q.data.items.map((i) => (
              <TR key={i.invoiceId}>
                <TD><Link className="ltr-data text-primary hover:underline" to={`/invoices/${i.invoiceId}`}>{i.number}</Link></TD><TD>{i.customerName}</TD><TD>{date(i.dueDate)}</TD>
                <TD>{i.daysOverdue > 0 ? <Badge tone={i.daysOverdue > 60 ? 'danger' : 'warning'}>{i.daysOverdue}</Badge> : '—'}</TD><TD className="tabular-nums font-medium">{money(parseMoney(i.outstanding))}</TD>
                <TD className="flex gap-1">
                  {can('receivables.collect') && <Button size="sm" variant="ghost" onClick={() => setFollow(i)}>{t('finance.followUp')}</Button>}
                  {can('receivables.write_off.request') && <Button size="sm" variant="ghost" onClick={() => setWriteOff(i)}>{t('finance.writeOff')}</Button>}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      {follow && <FollowUpDialog item={follow} onClose={() => setFollow(null)} />}
      {writeOff && <AmountReasonDialog title={`${t('finance.writeOff')} · ${writeOff.number}`} max={writeOff.outstanding} onClose={() => setWriteOff(null)} submit={async (amount, reason) => { await api('/api/receivables/write-offs', { method: 'POST', body: { invoiceId: writeOff.invoiceId, amount, reason } }); toast.success(t('finance.writeOffSent')); await qc.invalidateQueries({ queryKey: ['receivables'] }); }} />}
    </div>
  );
}

function FollowUpDialog({ item, onClose }: { item: ArItem; onClose: () => void }) {
  const { t } = useTranslation();
  const { dateTime } = useFormat();
  const qc = useQueryClient();
  const hist = useQuery({ queryKey: ['customer-balance', item.customerId], queryFn: () => api<{ followUps: { id: string; note: string; createdAt: string; userName: string | null; promisedAmount: string | null }[] }>(`/api/customers/${item.customerId}/balance`) });
  const [f, setF] = useState({ note: '', promisedAmount: '', nextFollowUpAt: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`${t('finance.followUp')} · ${item.customerName}`}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError(null);
          try { await api('/api/receivables/follow-ups', { method: 'POST', body: { customerId: item.customerId, invoiceId: item.invoiceId, note: f.note, promisedAmount: f.promisedAmount || undefined, nextFollowUpAt: f.nextFollowUpAt ? new Date(f.nextFollowUpAt).toISOString() : undefined } }); await qc.invalidateQueries({ queryKey: ['customer-balance', item.customerId] }); onClose(); }
          catch (err) { setError(err); } finally { setBusy(false); }
        }}>
          <Field id="fu-note" label={t('finance.note')}><Textarea id="fu-note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} required /></Field>
          <Field id="fu-prom" label={t('finance.promised')}><Input id="fu-prom" dir="ltr" inputMode="decimal" value={f.promisedAmount} onChange={(e) => setF({ ...f, promisedAmount: e.target.value })} /></Field>
          <Field id="fu-next" label={t('finance.nextFollowUp')}><Input id="fu-next" type="datetime-local" dir="ltr" value={f.nextFollowUpAt} onChange={(e) => setF({ ...f, nextFollowUpAt: e.target.value })} /></Field>
          {error !== null && <ErrorAlert error={error} />}
          <ul className="max-h-40 overflow-auto text-xs text-muted-foreground">{hist.data?.followUps.map((x) => <li key={x.id}>{dateTime(x.createdAt)} · {x.userName}: {x.note}</li>)}</ul>
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PayablesTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { date, money } = useFormat();
  const q = useQuery({ queryKey: ['payables'], queryFn: () => api<Aging<ApItem>>('/api/payables') });
  const [paying, setPaying] = useState<ApItem | null>(null);
  if (q.isPending) return <TableSkeleton />;
  if (q.isError) return <div className="p-4"><ErrorAlert error={q.error} /></div>;
  return (
    <div>
      <Buckets data={q.data} />
      {!q.data.items.length ? <EmptyState title={t('common.noResults')} /> : (
        <Table data-testid="payables-table">
          <THead><TR><TH>{t('finance.number')}</TH><TH>{t('finance.supplier')}</TH><TH>{t('finance.dueDate')}</TH><TH>{t('finance.daysOverdue')}</TH><TH>{t('finance.outstanding')}</TH><TH /></TR></THead>
          <TBody>
            {q.data.items.map((i) => (
              <TR key={i.supplierInvoiceId}>
                <TD className="ltr-data">{i.number}<span className="block text-xs text-muted-foreground">{i.supplierInvoiceNumber}</span></TD><TD>{i.supplierName}</TD><TD>{date(i.dueDate)}</TD><TD>{i.daysOverdue || '—'}</TD><TD className="tabular-nums font-medium">{money(parseMoney(i.outstanding))}</TD>
                <TD>{can('payables.pay') && <Button size="sm" onClick={() => setPaying(i)}>{t('finance.paySupplier')}</Button>}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      {paying && <SupplierPaymentDialog item={paying} onClose={() => setPaying(null)} />}
    </div>
  );
}

function SupplierPaymentDialog({ item, onClose }: { item: ApItem; onClose: () => void }) {
  const { t } = useTranslation();
  const localized = useLocalized();
  const qc = useQueryClient();
  const pm = usePaymentMethods();
  const [f, setF] = useState({ paymentMethodId: '', amount: item.outstanding, reference: '' });
  const [key] = useState(newKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`${t('finance.paySupplier')} · ${item.supplierName}`}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError(null);
          try { await api('/api/supplier-payments', { method: 'POST', body: { idempotencyKey: key, supplierId: item.supplierId, paymentMethodId: f.paymentMethodId, amount: f.amount, reference: f.reference || undefined, allocations: [{ supplierInvoiceId: item.supplierInvoiceId, amount: f.amount }] } }); await qc.invalidateQueries({ queryKey: ['payables'] }); onClose(); }
          catch (err) { setError(err); } finally { setBusy(false); }
        }}>
          <CardContent className="p-0 text-sm">{t('finance.supplierInvoice')}: <span className="ltr-data">{item.supplierInvoiceNumber}</span></CardContent>
          <Field id="sp-m" label={t('finance.method')}><NativeSelect id="sp-m" value={f.paymentMethodId} onChange={(e) => setF({ ...f, paymentMethodId: e.target.value })} required><option value="">—</option>{pm.data?.methods.map((m) => <option key={m.id} value={m.id}>{localized(m)}</option>)}</NativeSelect></Field>
          <Field id="sp-a" label={t('finance.amount')}><Input id="sp-a" dir="ltr" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /></Field>
          <Field id="sp-r" label={t('finance.reference')}><Input id="sp-r" dir="ltr" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.confirm')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
