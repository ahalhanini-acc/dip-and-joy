import { parseMoney } from '@dj/shared';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Plus, Trash2, Printer } from 'lucide-react';
import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { CustomerPicker, type PickedCustomer } from '@/components/data/CustomerPicker';
import { StatusBadge } from '@/components/data/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, Input, NativeSelect } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat, useLocalized } from '@/lib/format';
import type { Paged } from '@/lib/types';
import { AsyncButton } from '@/components/ui/async-button';

export const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
export interface Invoice { id: string; number: string; kind: string; status: string; customerId: string; customerName: string; orderId: string | null; orderReference: string | null; issueDate: string | null; dueDate: string | null; subtotal: string; discountAmount: string; taxAmount: string; total: string; amountPaid: string; amountCredited: string; amountWrittenOff: string; outstanding: string; notes: string | null }
interface InvoiceDetail extends Invoice { lines: { id: string; descriptionAr: string; descriptionEn: string; quantity: string; unitPrice: string; taxAmount: string; lineTotal: string }[]; allocations: { id: string; amount: string; allocatedAt: string; paymentNumber: string; paymentKind: string; paymentStatus: string }[]; creditNotes: Invoice[] }
export interface PaymentMethodsResponse { methods: { id: string; code: string; nameAr: string; nameEn: string; isActive: boolean }[]; cashBankAccounts: { id: string; code: string; nameAr: string; nameEn: string }[] }
export const usePaymentMethods = () => useQuery({ queryKey: ['payment-methods'], queryFn: () => api<PaymentMethodsResponse>('/api/payment-methods') });

export function InvoiceStatus({ status }: { status: string }) {
  const { t } = useTranslation();
  const tone = status === 'paid' ? 'success' : status === 'cancelled' ? 'outline' : status === 'written_off' ? 'danger' : status === 'draft' ? 'neutral' : 'warning';
  return <Badge tone={tone} data-status={status}>{t(`status.invoice.${status}`)}</Badge>;
}

export function InvoicesPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { date, money } = useFormat();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const q = useQuery({ queryKey: ['invoices', page, status], queryFn: () => api<Paged<Invoice>>(`/api/invoices${qs({ page, pageSize: 25, status })}`), placeholderData: keepPreviousData });
  return (
    <div>
      <PageHeader title={t('finance.invoices')} subtitle={t('finance.invoicesSubtitle')} actions={can('invoices.create') && <Button onClick={() => setCreating(true)}><Plus /> {t('finance.newInvoice')}</Button>} />
      <Card>
        <div className="border-b border-border p-4">
          <NativeSelect className="w-auto" aria-label={t('common.status')} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">{t('common.all')}</option>
            {['draft', 'issued', 'partially_paid', 'paid', 'written_off', 'cancelled'].map((s) => <option key={s} value={s}>{t(`status.invoice.${s}`)}</option>)}
          </NativeSelect>
        </div>
        {q.isPending ? <TableSkeleton /> : q.isError ? <div className="p-4"><ErrorAlert error={q.error} /></div> : !q.data.items.length ? <EmptyState title={t('common.noResults')} /> : (
          <>
            <Table data-testid="invoices-table">
              <THead><TR><TH>{t('finance.number')}</TH><TH>{t('finance.kind')}</TH><TH>{t('finance.customer')}</TH><TH>{t('finance.order')}</TH><TH>{t('finance.dueDate')}</TH><TH>{t('finance.total')}</TH><TH>{t('finance.outstanding')}</TH><TH>{t('common.status')}</TH></TR></THead>
              <TBody>
                {q.data.items.map((i) => (
                  <TR key={i.id}>
                    <TD><Link to={`/invoices/${i.id}`} className="ltr-data font-medium text-primary hover:underline">{i.number}</Link></TD>
                    <TD>{t(`finance.kinds.${i.kind}`)}</TD><TD>{i.customerName}</TD><TD className="ltr-data">{i.orderReference ?? '—'}</TD><TD>{date(i.dueDate)}</TD>
                    <TD className="tabular-nums">{money(parseMoney(i.total))}</TD><TD className="tabular-nums font-medium">{money(parseMoney(i.outstanding))}</TD><TD><InvoiceStatus status={i.status} /></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
          </>
        )}
      </Card>
      {creating && <ManualInvoiceDialog onClose={() => setCreating(false)} />}
    </div>
  );
}

function ManualInvoiceDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [customer, setCustomer] = useState<PickedCustomer | null>(null);
  const [lines, setLines] = useState([{ descriptionAr: '', descriptionEn: '', quantity: '1', unitPrice: '' }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = (i: number, p: Partial<(typeof lines)[number]>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...p } : l)));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('finance.newInvoice')} className="max-w-3xl">
        <form className="flex flex-col gap-4" onSubmit={async (e) => {
          e.preventDefault(); if (!customer) return; setBusy(true); setError(null);
          try { await api('/api/invoices', { method: 'POST', body: { customerId: customer.id, lines } }); await qc.invalidateQueries({ queryKey: ['invoices'] }); onClose(); }
          catch (err) { setError(err); } finally { setBusy(false); }
        }}>
          <Field id="inv-cust" label={t('finance.customer')}><CustomerPicker id="inv-cust" value={customer} onChange={setCustomer} /></Field>
          {lines.map((l, i) => (
            <div key={i} className="grid gap-2 rounded-md border border-border p-2 sm:grid-cols-[1fr_1fr_5rem_7rem_auto]">
              <Input aria-label={t('finance.descriptionAr')} placeholder={t('finance.descriptionAr')} value={l.descriptionAr} onChange={(e) => set(i, { descriptionAr: e.target.value })} required />
              <Input aria-label={t('finance.descriptionEn')} placeholder={t('finance.descriptionEn')} dir="ltr" value={l.descriptionEn} onChange={(e) => set(i, { descriptionEn: e.target.value })} required />
              <Input aria-label={t('finance.quantity')} dir="ltr" inputMode="decimal" value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value })} />
              <Input aria-label={t('finance.unitPrice')} placeholder={t('finance.unitPrice')} dir="ltr" inputMode="decimal" value={l.unitPrice} onChange={(e) => set(i, { unitPrice: e.target.value })} required />
              <Button type="button" size="icon" variant="ghost" aria-label={t('common.remove')} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 /></Button>
            </div>
          ))}
          <Button type="button" size="sm" variant="secondary" className="self-start" onClick={() => setLines([...lines, { descriptionAr: '', descriptionEn: '', quantity: '1', unitPrice: '' }])}><Plus /> {t('purchasing.addLine')}</Button>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy} disabled={!customer}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function InvoiceDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { can } = useAuth();
  const { date, dateTime, money } = useFormat();
  const localized = useLocalized();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['invoice', id], queryFn: () => api<{ invoice: InvoiceDetail }>(`/api/invoices/${id}`) });
  const [dialog, setDialog] = useState<'pay' | 'credit' | 'deposit' | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['invoice', id] }), qc.invalidateQueries({ queryKey: ['invoices'] })]);
  if (q.isPending) return <TableSkeleton />;
  if (q.isError) return <ErrorAlert error={q.error} />;
  const inv = q.data.invoice;
  const open = ['issued', 'partially_paid'].includes(inv.status) && inv.kind === 'invoice';
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={`${t(`finance.kinds.${inv.kind}`)} ${inv.number}`} subtitle={`${inv.customerName}${inv.orderReference ? ` · ${inv.orderReference}` : ''}`} actions={<InvoiceStatus status={inv.status} />} />
      {error !== null && <ErrorAlert error={error} />}
      <div className="flex flex-wrap gap-2" data-testid="invoice-actions">
        {can('invoices.print') && <Button variant="outline" asChild><Link to={`/invoices/${inv.id}/print`} target="_blank" data-testid="invoice-print"><Printer /> {t('quote.print')}</Link></Button>}
        {inv.status === 'draft' && can('invoices.issue') && <AsyncButton loading={busy} action={async () => { setBusy(true); setError(null); try { await api(`/api/invoices/${id}/issue`, { method: 'POST', body: {} }); await refresh(); } catch (e) { setError(e); } finally { setBusy(false); } }}><FileText /> {t('finance.issue')}</AsyncButton>}
        {open && can('payments.record') && <Button onClick={() => setDialog('pay')} data-testid="record-payment">{t('finance.recordPayment')}</Button>}
        {open && can('payments.record') && <Button variant="secondary" onClick={() => setDialog('deposit')}>{t('finance.applyDeposit')}</Button>}
        {open && can('invoices.credit_note') && <Button variant="outline" onClick={() => setDialog('credit')}>{t('finance.creditNote')}</Button>}
      </div>
      <Card>
        <CardContent className="grid gap-3 pt-4 text-sm sm:grid-cols-4">
          <div><span className="text-muted-foreground">{t('finance.issueDate')}: </span>{date(inv.issueDate)}</div>
          <div><span className="text-muted-foreground">{t('finance.dueDate')}: </span>{date(inv.dueDate)}</div>
          <div><span className="text-muted-foreground">{t('finance.total')}: </span><span className="font-semibold">{money(parseMoney(inv.total))}</span></div>
          <div data-testid="invoice-outstanding"><span className="text-muted-foreground">{t('finance.outstanding')}: </span><span className="font-semibold">{money(parseMoney(inv.outstanding))}</span></div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>{t('finance.lines')}</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <THead><TR><TH>{t('finance.description')}</TH><TH>{t('finance.quantity')}</TH><TH>{t('finance.unitPrice')}</TH><TH>{t('finance.total')}</TH></TR></THead>
            <TBody>{inv.lines.map((l) => <TR key={l.id}><TD>{localized({ nameAr: l.descriptionAr, nameEn: l.descriptionEn })}</TD><TD className="ltr-data">{l.quantity}</TD><TD className="tabular-nums">{money(parseMoney(l.unitPrice))}</TD><TD className="tabular-nums">{money(parseMoney(l.lineTotal))}</TD></TR>)}</TBody>
          </Table>
          <dl className="mt-3 grid grid-cols-2 gap-1 text-sm sm:max-w-sm sm:ms-auto">
            {([['finance.subtotal', inv.subtotal], ['finance.discount', inv.discountAmount], ['finance.tax', inv.taxAmount], ['finance.total', inv.total], ['finance.paid', inv.amountPaid], ['finance.credited', inv.amountCredited], ['finance.writtenOff', inv.amountWrittenOff]] as const).map(([k, v]) => <Fragment key={k}><dt className="text-muted-foreground">{t(k)}</dt><dd className="text-end tabular-nums">{money(parseMoney(v))}</dd></Fragment>)}
          </dl>
        </CardContent>
      </Card>
      {(inv.allocations.length > 0 || inv.creditNotes.length > 0) && (
        <Card>
          <CardHeader><CardTitle>{t('finance.allocations')}</CardTitle></CardHeader>
          <CardContent>
            <Table>
              <THead><TR><TH>{t('finance.number')}</TH><TH>{t('finance.kind')}</TH><TH>{t('audit.time')}</TH><TH>{t('finance.amount')}</TH></TR></THead>
              <TBody>
                {inv.allocations.map((a) => <TR key={a.id}><TD className="ltr-data">{a.paymentNumber} {a.paymentStatus === 'reversed' && <Badge tone="danger">{t('finance.reversed')}</Badge>}</TD><TD>{t(`finance.kinds.${a.paymentKind}`)}</TD><TD>{dateTime(a.allocatedAt)}</TD><TD className="tabular-nums">{money(parseMoney(a.amount))}</TD></TR>)}
                {inv.creditNotes.map((c) => <TR key={c.id}><TD><Link to={`/invoices/${c.id}`} className="ltr-data text-primary hover:underline">{c.number}</Link></TD><TD>{t('finance.kinds.credit_note')}</TD><TD>{date(c.issueDate)}</TD><TD className="tabular-nums">{money(parseMoney(c.total))}</TD></TR>)}
              </TBody>
            </Table>
          </CardContent>
        </Card>
      )}
      {dialog === 'pay' && <PaymentDialog kind="payment" customerId={inv.customerId} orderId={inv.orderId} invoiceId={inv.id} defaultAmount={inv.outstanding} onClose={() => setDialog(null)} onDone={refresh} />}
      {dialog === 'credit' && <AmountReasonDialog title={t('finance.creditNote')} max={inv.outstanding} onClose={() => setDialog(null)} submit={async (amount, reason) => { await api(`/api/invoices/${id}/credit-note`, { method: 'POST', body: { amount, reason } }); await refresh(); }} />}
      {dialog === 'deposit' && <ApplyDepositDialog invoice={inv} onClose={() => setDialog(null)} onDone={refresh} />}
    </div>
  );
}

export function PaymentDialog({ kind, customerId, orderId, invoiceId, defaultAmount, onClose, onDone }: { kind: 'payment' | 'deposit'; customerId: string; orderId: string | null; invoiceId?: string; defaultAmount?: string; onClose: () => void; onDone: () => Promise<unknown> | void }) {
  const { t } = useTranslation();
  const localized = useLocalized();
  const pm = usePaymentMethods();
  const [f, setF] = useState({ paymentMethodId: '', amount: defaultAmount ?? '', reference: '' });
  const [key] = useState(newKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={kind === 'deposit' ? t('finance.recordDeposit') : t('finance.recordPayment')}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError(null);
          try {
            await api('/api/payments', { method: 'POST', body: { idempotencyKey: key, kind, customerId, orderId, paymentMethodId: f.paymentMethodId, amount: f.amount, reference: f.reference || undefined, allocations: kind === 'payment' && invoiceId ? [{ invoiceId, amount: f.amount }] : [] } });
            await onDone(); onClose();
          } catch (err) { setError(err); } finally { setBusy(false); }
        }}>
          <Field id="pay-method" label={t('finance.method')}><NativeSelect id="pay-method" value={f.paymentMethodId} onChange={(e) => setF({ ...f, paymentMethodId: e.target.value })} required><option value="">—</option>{pm.data?.methods.filter((m) => m.isActive).map((m) => <option key={m.id} value={m.id}>{localized(m)}</option>)}</NativeSelect></Field>
          <Field id="pay-amount" label={t('finance.amount')}><Input id="pay-amount" dir="ltr" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /></Field>
          <Field id="pay-ref" label={t('finance.reference')}><Input id="pay-ref" dir="ltr" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AmountReasonDialog({ title, max, onClose, submit }: { title: string; max?: string; onClose: () => void; submit: (amount: string, reason: string) => Promise<void> }) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState(max ?? '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={title}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(null); try { await submit(amount, reason); onClose(); } catch (err) { setError(err); } finally { setBusy(false); } }}>
          <Field id="ar-amount" label={t('finance.amount')}><Input id="ar-amount" dir="ltr" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required /></Field>
          <Field id="ar-reason" label={t('common.reason')}><Input id="ar-reason" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} /></Field>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.confirm')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ApplyDepositDialog({ invoice, onClose, onDone }: { invoice: Invoice; onClose: () => void; onDone: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const { money } = useFormat();
  const deposits = useQuery({ queryKey: ['payments', 'deposits', invoice.customerId], queryFn: () => api<Paged<{ id: string; number: string; kind: string; status: string; amount: string }>>(`/api/payments${qs({ customerId: invoice.customerId, pageSize: 100 })}`) });
  const [paymentId, setPaymentId] = useState('');
  const [amount, setAmount] = useState(invoice.outstanding);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('finance.applyDeposit')}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(null); try { await api(`/api/payments/${paymentId}/allocate`, { method: 'POST', body: { invoiceId: invoice.id, amount } }); await onDone(); onClose(); } catch (err) { setError(err); } finally { setBusy(false); } }}>
          <Field id="dep-p" label={t('finance.kinds.deposit')}><NativeSelect id="dep-p" value={paymentId} onChange={(e) => setPaymentId(e.target.value)} required><option value="">—</option>{deposits.data?.items.filter((p) => p.kind === 'deposit' && p.status === 'posted').map((p) => <option key={p.id} value={p.id}>{p.number} · {money(parseMoney(p.amount))}</option>)}</NativeSelect></Field>
          <Field id="dep-a" label={t('finance.amount')}><Input id="dep-a" dir="ltr" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required /></Field>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.confirm')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Order page panel: invoice from the accepted quotation, deposits, financial status. */
export function OrderFinance({ orderId, customerId }: { orderId: string; customerId: string }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { money } = useFormat();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['order-finance', orderId], queryFn: () => api<{ financialStatus: string; invoices: Invoice[]; payments: { id: string; number: string; kind: string; status: string; amount: string }[]; depositBalance: string }>(`/api/orders/${orderId}/finance`), enabled: can('invoices.view') });
  const [deposit, setDeposit] = useState(false);
  const [error, setError] = useState<unknown>(null);
  if (!can('invoices.view')) return null;
  if (q.isError) return <Card><CardContent className="pt-6"><ErrorAlert error={q.error} onRetry={() => void q.refetch()} /></CardContent></Card>;
  if (!q.data) return null; // still loading
  const refresh = () => qc.invalidateQueries({ queryKey: ['order-finance', orderId] });
  const hasInvoice = q.data.invoices.some((i) => i.kind === 'invoice' && i.status !== 'cancelled');
  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{t('finance.orderFinance')} <StatusBadge kind="financial" status={q.data.financialStatus} /></CardTitle>
        <div className="flex gap-2">
          {!hasInvoice && can('invoices.create') && <AsyncButton size="sm" data-testid="create-invoice" action={async () => { setError(null); try { await api(`/api/orders/${orderId}/invoice`, { method: 'POST' }); await refresh(); } catch (e) { setError(e); } }}>{t('finance.createInvoice')}</AsyncButton>}
          {can('payments.record') && <Button size="sm" variant="secondary" onClick={() => setDeposit(true)}>{t('finance.recordDeposit')}</Button>}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 text-sm">
        {error !== null && <ErrorAlert error={error} />}
        {q.data.invoices.map((i) => <div key={i.id} className="flex flex-wrap items-center gap-2"><Link to={`/invoices/${i.id}`} className="ltr-data font-medium text-primary hover:underline">{i.number}</Link><InvoiceStatus status={i.status} /><span className="tabular-nums">{money(parseMoney(i.total))}</span><span className="text-muted-foreground">{t('finance.outstanding')}: {money(parseMoney(i.outstanding))}</span></div>)}
        {q.data.payments.map((p) => <div key={p.id} className="flex gap-2 text-muted-foreground"><span className="ltr-data">{p.number}</span><span>{t(`finance.kinds.${p.kind}`)}</span><span className="tabular-nums">{money(parseMoney(p.amount))}</span>{p.status === 'reversed' && <Badge tone="danger">{t('finance.reversed')}</Badge>}</div>)}
        <div><span className="text-muted-foreground">{t('finance.depositBalance')}: </span>{money(parseMoney(q.data.depositBalance))}</div>
      </CardContent>
      {deposit && <PaymentDialog kind="deposit" customerId={customerId} orderId={orderId} onClose={() => setDeposit(false)} onDone={refresh} />}
    </Card>
  );
}
