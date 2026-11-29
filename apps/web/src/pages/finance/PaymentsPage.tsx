import { parseMoney } from '@dj/shared';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CustomerPicker, type PickedCustomer } from '@/components/data/CustomerPicker';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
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
import { PaymentDialog, newKey, usePaymentMethods } from './InvoicesPage';
import { Link } from 'react-router';

interface Payment { id: string; number: string; kind: string; status: string; customerId: string; customerName: string; methodAr: string; methodEn: string; amount: string; receivedAt: string; reference: string | null; createdByName: string | null }

export function PaymentsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { dateTime, money } = useFormat();
  const localized = useLocalized();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [mode, setMode] = useState<'deposit' | 'refund' | null>(null);
  const [customer, setCustomer] = useState<PickedCustomer | null>(null);
  const [reversing, setReversing] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['payments', page], queryFn: () => api<Paged<Payment>>(`/api/payments${qs({ page, pageSize: 25 })}`), placeholderData: keepPreviousData });
  const refresh = () => qc.invalidateQueries({ queryKey: ['payments'] });
  return (
    <div>
      <PageHeader title={t('finance.payments')} subtitle={t('finance.paymentsSubtitle')} actions={<div className="flex gap-2">{can('payments.record') && <Button onClick={() => setMode('deposit')}><Plus /> {t('finance.recordDeposit')}</Button>}{can('payments.refund') && <Button variant="outline" onClick={() => setMode('refund')}>{t('finance.refund')}</Button>}</div>} />
      <Card>
        {q.isPending ? <TableSkeleton /> : q.isError ? <div className="p-4"><ErrorAlert error={q.error} /></div> : !q.data.items.length ? <EmptyState title={t('common.noResults')} /> : (
          <>
            <Table data-testid="payments-table">
              <THead><TR><TH>{t('finance.number')}</TH><TH>{t('finance.kind')}</TH><TH>{t('finance.customer')}</TH><TH>{t('finance.method')}</TH><TH>{t('audit.time')}</TH><TH>{t('finance.amount')}</TH><TH>{t('common.status')}</TH><TH /></TR></THead>
              <TBody>
                {q.data.items.map((p) => (
                  <TR key={p.id}>
                    <TD className="ltr-data">{p.number}</TD><TD>{t(`finance.kinds.${p.kind}`)}</TD><TD>{p.customerName}</TD><TD>{localized({ nameAr: p.methodAr, nameEn: p.methodEn })}{p.reference && <span className="ltr-data block text-xs text-muted-foreground">{p.reference}</span>}</TD>
                    <TD className="whitespace-nowrap text-xs">{dateTime(p.receivedAt)}</TD><TD className="tabular-nums">{money(parseMoney(p.amount))}</TD>
                    <TD>{p.status === 'reversed' ? <Badge tone="danger">{t('finance.reversed')}</Badge> : <Badge tone="success">{t('finance.posted')}</Badge>}</TD>
                    <TD className="flex gap-1">{can('payments.receipts.view') && <Button size="sm" variant="ghost" asChild><Link to={`/payments/${p.id}/receipt`} target="_blank" data-testid="payment-receipt">{t('receipt.open')}</Link></Button>}{p.status === 'posted' && p.kind !== 'refund' && can('accounting.journal.reverse') && <Button size="sm" variant="ghost" onClick={() => setReversing(p.id)}>{t('finance.reverse')}</Button>}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
          </>
        )}
      </Card>
      {mode && !customer && (
        <Dialog open onOpenChange={(o) => !o && setMode(null)}>
          <DialogContent title={t('finance.customer')}>
            <CustomerPicker value={customer} onChange={setCustomer} />
          </DialogContent>
        </Dialog>
      )}
      {mode === 'deposit' && customer && <PaymentDialog kind="deposit" customerId={customer.id} orderId={null} onClose={() => { setMode(null); setCustomer(null); }} onDone={refresh} />}
      {mode === 'refund' && customer && <RefundDialog customer={customer} onClose={() => { setMode(null); setCustomer(null); }} onDone={refresh} />}
      <ConfirmDialog open={reversing !== null} onOpenChange={(o) => !o && setReversing(null)} title={t('finance.reverse')} tone="danger" requireReason onConfirm={async (reason) => { await api(`/api/payments/${reversing}/reverse`, { method: 'POST', body: { reason } }); await refresh(); }} />
    </div>
  );
}

function RefundDialog({ customer, onClose, onDone }: { customer: PickedCustomer; onClose: () => void; onDone: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const localized = useLocalized();
  const { money } = useFormat();
  const pm = usePaymentMethods();
  const bal = useQuery({ queryKey: ['customer-balance', customer.id], queryFn: () => api<{ deposits: string }>(`/api/customers/${customer.id}/balance`) });
  const [f, setF] = useState({ paymentMethodId: '', amount: '', reason: '' });
  const [key] = useState(newKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`${t('finance.refund')} · ${customer.fullName}`}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(null); try { await api('/api/refunds', { method: 'POST', body: { idempotencyKey: key, customerId: customer.id, ...f } }); await onDone(); onClose(); } catch (err) { setError(err); } finally { setBusy(false); } }}>
          {bal.data && <p className="text-sm"><span className="text-muted-foreground">{t('finance.depositBalance')}: </span>{money(parseMoney(bal.data.deposits))}</p>}
          <Field id="rf-m" label={t('finance.method')}><NativeSelect id="rf-m" value={f.paymentMethodId} onChange={(e) => setF({ ...f, paymentMethodId: e.target.value })} required><option value="">—</option>{pm.data?.methods.map((m) => <option key={m.id} value={m.id}>{localized(m)}</option>)}</NativeSelect></Field>
          <Field id="rf-a" label={t('finance.amount')}><Input id="rf-a" dir="ltr" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /></Field>
          <Field id="rf-r" label={t('common.reason')}><Input id="rf-r" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} required minLength={3} /></Field>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.confirm')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
