import { parseMoney } from '@dj/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { DocumentFrame, PrintShell, type DocCompany } from '@/components/documents/DocumentFrame';
import { ErrorAlert, Skeleton } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { api, qs } from '@/lib/api';
import { useFormat } from '@/lib/format';

interface Line { date: string; entryNumber: string; documentNumber: string | null; description: string; sourceType: string; debit: string; credit: string; balance: string }
interface Statement { company: DocCompany; from: string | null; to: string; opening: string; lines: Line[]; closing: string; totalDebit: string; totalCredit: string }

/** Customer / supplier statement of account (DJ-AUDIT-0018): read from the general ledger, printable, Arabic RTL. */
function StatementView({ kind }: { kind: 'customer' | 'supplier' }) {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { money, date } = useFormat();
  const [range, setRange] = useState({ from: '', to: '' });
  const path = kind === 'customer' ? `/api/customers/${id}/statement` : `/api/suppliers/${id}/statement`;
  const q = useQuery({ queryKey: ['statement', kind, id, range], queryFn: () => api<{ statement: Statement & { customer?: { fullName: string; code: string; companyName: string | null }; supplier?: { name: string; code: string }; unappliedDeposits?: string } }>(`${path}${qs(range)}`) });
  const m = (v: string) => money(parseMoney(v));
  const tools = (
    <>
      <Input type="date" dir="ltr" className="w-40" aria-label={t('hr.from')} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
      <Input type="date" dir="ltr" className="w-40" aria-label={t('hr.to')} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
    </>
  );
  return (
    <PrintShell tools={tools}>
      {q.isPending ? <Skeleton className="mx-auto h-96 max-w-3xl" /> : q.isError ? <div className="mx-auto max-w-3xl"><ErrorAlert error={q.error} onRetry={() => void q.refetch()} /></div> : (() => {
        const st = q.data.statement;
        const party = kind === 'customer' ? st.customer!.fullName : st.supplier!.name;
        const code = kind === 'customer' ? st.customer!.code : st.supplier!.code;
        return (
          <DocumentFrame
            company={st.company}
            title={t(kind === 'customer' ? 'statement.customerTitle' : 'statement.supplierTitle')}
            testId="statement-document"
            meta={<>
              <p><span className="text-muted-foreground">{t(kind === 'customer' ? 'doc.customer' : 'statement.supplier')}:</span> {party} <span className="ltr-data text-muted-foreground">{code}</span></p>
              <p><span className="text-muted-foreground">{t('statement.period')}:</span> {st.from ? date(st.from) : t('statement.fromStart')} – {date(st.to)}</p>
            </>}
            footerNote={<span>{t('statement.ledgerNote')}</span>}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="statement-lines">
                <thead className="border-b border-border text-xs text-muted-foreground">
                  <tr><th className="py-2 text-start">{t('doc.date')}</th><th className="text-start">{t('statement.document')}</th><th className="text-start">{t('statement.description')}</th><th className="text-end">{t('statement.debit')}</th><th className="text-end">{t('statement.credit')}</th><th className="text-end">{t('statement.balance')}</th></tr>
                </thead>
                <tbody>
                  <tr className="border-b border-border/60 bg-muted/30"><td className="py-2" colSpan={5}>{t('statement.opening')}</td><td className="text-end tabular-nums">{m(st.opening)}</td></tr>
                  {st.lines.map((l, i) => (
                    <tr key={i} className="border-b border-border/60">
                      <td className="py-1.5 whitespace-nowrap">{date(l.date)}</td>
                      <td className="ltr-data">{l.documentNumber ?? l.entryNumber}</td>
                      <td>{t(`statement.source.${l.sourceType.replace(':', '_')}`, { defaultValue: l.description })}</td>
                      <td className="text-end tabular-nums">{parseMoney(l.debit) ? m(l.debit) : ''}</td>
                      <td className="text-end tabular-nums">{parseMoney(l.credit) ? m(l.credit) : ''}</td>
                      <td className="text-end tabular-nums">{m(l.balance)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="font-semibold">
                  <tr><td className="py-2" colSpan={3}>{t('statement.totals')}</td><td className="text-end tabular-nums">{m(st.totalDebit)}</td><td className="text-end tabular-nums">{m(st.totalCredit)}</td><td /></tr>
                  <tr className="text-berry"><td className="py-2" colSpan={5}>{t(kind === 'customer' ? 'statement.closingCustomer' : 'statement.closingSupplier')}</td><td className="text-end tabular-nums" data-testid="statement-closing">{m(st.closing)}</td></tr>
                </tfoot>
              </table>
            </div>
            {kind === 'customer' && st.unappliedDeposits && parseMoney(st.unappliedDeposits) > 0n && <p className="text-sm text-muted-foreground">{t('statement.unappliedDeposits')}: <span className="tabular-nums">{m(st.unappliedDeposits)}</span></p>}
          </DocumentFrame>
        );
      })()}
    </PrintShell>
  );
}

export function CustomerStatementPage() {
  return <StatementView kind="customer" />;
}
export function SupplierStatementPage() {
  return <StatementView kind="supplier" />;
}

interface Receipt {
  company: DocCompany;
  payment: { id: string; number: string; kind: string; status: string; amount: string; reference: string | null; receivedAt: string };
  customer: { fullName: string; code: string; companyName: string | null };
  methodNameAr: string;
  methodNameEn: string;
  receivedByName: string | null;
  allocations: { invoiceNumber: string; amount: string }[];
  unallocated: string;
}

/** Payment receipt (سند قبض) for a customer payment or deposit (DJ-AUDIT-0018). */
export function PaymentReceiptPage() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation();
  const { money, dateTime } = useFormat();
  const q = useQuery({ queryKey: ['receipt', id], queryFn: () => api<{ receipt: Receipt }>(`/api/payments/${id}/receipt`) });
  const m = (v: string) => money(parseMoney(v));
  return (
    <PrintShell>
      {q.isPending ? <Skeleton className="mx-auto h-96 max-w-3xl" /> : q.isError ? <div className="mx-auto max-w-3xl"><ErrorAlert error={q.error} onRetry={() => void q.refetch()} /></div> : (() => {
        const r = q.data.receipt;
        return (
          <DocumentFrame
            company={r.company}
            title={t(r.payment.kind === 'refund' ? 'receipt.refundTitle' : 'receipt.title')}
            testId="receipt-document"
            meta={<>
              <p><span className="text-muted-foreground">{t('doc.number')}:</span> <span className="ltr-data">{r.payment.number}</span></p>
              <p><span className="text-muted-foreground">{t('doc.date')}:</span> {dateTime(r.payment.receivedAt)}</p>
              {r.payment.status === 'reversed' && <p className="font-semibold text-danger">{t('finance.reversed')}</p>}
            </>}
            footerNote={r.receivedByName ? <span>{t('receipt.receivedBy')}: {r.receivedByName}</span> : undefined}
          >
            <section className="grid gap-3 text-sm sm:grid-cols-2">
              <div><p className="text-muted-foreground">{t(r.payment.kind === 'refund' ? 'receipt.paidTo' : 'receipt.receivedFrom')}</p><p className="font-medium">{r.customer.fullName}</p>{r.customer.companyName && <p className="text-muted-foreground">{r.customer.companyName}</p>}</div>
              <div><p className="text-muted-foreground">{t('finance.method')}</p><p>{i18n.language === 'en' ? r.methodNameEn : r.methodNameAr}{r.payment.reference && <span className="ltr-data block text-xs text-muted-foreground">{r.payment.reference}</span>}</p></div>
            </section>
            <div className="rounded-lg bg-rose/40 p-4 text-center">
              <p className="text-sm text-muted-foreground">{t('receipt.amount')}</p>
              <p className="text-3xl font-semibold tabular-nums text-berry" data-testid="receipt-amount">{m(r.payment.amount)}</p>
              <p className="text-xs text-muted-foreground">{t(`finance.kinds.${r.payment.kind}`)}</p>
            </div>
            {r.allocations.length > 0 && (
              <table className="w-full text-sm">
                <thead className="border-b border-border text-xs text-muted-foreground"><tr><th className="py-2 text-start">{t('receipt.forInvoice')}</th><th className="text-end">{t('finance.amount')}</th></tr></thead>
                <tbody>{r.allocations.map((a) => <tr key={a.invoiceNumber} className="border-b border-border/60"><td className="ltr-data py-1.5">{a.invoiceNumber}</td><td className="text-end tabular-nums">{m(a.amount)}</td></tr>)}</tbody>
              </table>
            )}
            {parseMoney(r.unallocated) > 0n && <p className="text-sm text-muted-foreground">{t('receipt.unallocated')}: <span className="tabular-nums">{m(r.unallocated)}</span></p>}
          </DocumentFrame>
        );
      })()}
    </PrintShell>
  );
}
