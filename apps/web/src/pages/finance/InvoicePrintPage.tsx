import { parseMoney } from '@dj/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { DocumentFrame, PrintShell, type DocCompany } from '@/components/documents/DocumentFrame';
import { ErrorAlert, Skeleton } from '@/components/ui/feedback';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';

interface InvoiceDocument {
  kind: 'invoice' | 'credit_note';
  status: string;
  isDraft: boolean;
  number: string;
  issueDate: string | null;
  dueDate: string | null;
  pricesIncludeTax: boolean;
  subtotal: string;
  discountAmount: string;
  taxAmount: string;
  total: string;
  amountPaid: string;
  amountCredited: string;
  amountWrittenOff: string;
  outstanding: string;
  notes: string | null;
  orderReference: string | null;
  eventDate: string | null;
  originalInvoiceNumber: string | null;
  customer: { code: string; fullName: string; companyName: string | null; city: string | null };
  company: DocCompany & { addressAr: string; addressEn: string };
  lines: { descriptionAr: string; descriptionEn: string; quantity: string; unitPrice: string; discountAmount: string; taxAmount: string; lineTotal: string }[];
  eInvoicing: { status: string; sellerTaxNumber: string | null; jofotaraUuid: string | null; qrPayload: string | null };
}

/** Printable invoice / credit note (browser print → PDF), quotation style: logo-primary header, logo-wordmark footer. */
export function InvoicePrintPage() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation();
  const { money, date } = useFormat();
  const en = i18n.language === 'en';
  const q = useQuery({ queryKey: ['invoice-document', id], queryFn: () => api<{ document: InvoiceDocument }>(`/api/invoices/${id}/document`) });
  const m = (v: string) => money(parseMoney(v));
  return (
    <PrintShell>
      {q.isPending ? <Skeleton className="mx-auto h-96 max-w-3xl" /> : q.isError ? <div className="mx-auto max-w-3xl"><ErrorAlert error={q.error} onRetry={() => void q.refetch()} /></div> : (() => {
        const d = q.data.document;
        const credit = d.kind === 'credit_note';
        return (
          <DocumentFrame
            company={d.company}
            title={t(credit ? 'invoiceDoc.creditNoteTitle' : 'invoiceDoc.title')}
            testId="invoice-document"
            meta={<>
              {d.isDraft && <p className="font-semibold text-danger" data-testid="draft-mark">{t('invoiceDoc.draft')}</p>}
              <p><span className="text-muted-foreground">{t('doc.number')}:</span> <span className="ltr-data">{d.number}</span></p>
              {d.issueDate && <p><span className="text-muted-foreground">{t('invoiceDoc.issueDate')}:</span> {date(d.issueDate)}</p>}
              {!credit && d.dueDate && <p><span className="text-muted-foreground">{t('invoiceDoc.dueDate')}:</span> {date(d.dueDate)}</p>}
              {credit && d.originalInvoiceNumber && <p><span className="text-muted-foreground">{t('invoiceDoc.forInvoice')}:</span> <span className="ltr-data">{d.originalInvoiceNumber}</span></p>}
              {d.status === 'cancelled' && <p className="font-semibold text-danger">{t('invoiceDoc.cancelled')}</p>}
            </>}
            footerNote={(en ? d.company.addressEn : d.company.addressAr) ? <span>{en ? d.company.addressEn : d.company.addressAr}</span> : undefined}
          >
            <section className="grid gap-4 text-sm sm:grid-cols-2">
              <div>
                <h2 className="mb-1 text-base">{t('invoiceDoc.billTo')}</h2>
                <p className="font-medium">{d.customer.fullName}</p>
                {d.customer.companyName && <p className="text-muted-foreground">{d.customer.companyName}</p>}
                <p className="ltr-data text-xs text-muted-foreground">{d.customer.code}{d.customer.city ? ` · ${d.customer.city}` : ''}</p>
              </div>
              {(d.orderReference || d.eventDate) && (
                <div>
                  <h2 className="mb-1 text-base">{t('doc.event')}</h2>
                  {d.orderReference && <p className="ltr-data">{d.orderReference}</p>}
                  {d.eventDate && <p>{date(d.eventDate)}</p>}
                </div>
              )}
            </section>
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="invoice-lines">
                <thead className="border-b border-border text-xs text-muted-foreground">
                  <tr><th className="py-2 text-start">{t('invoiceDoc.item')}</th><th className="text-end">{t('invoiceDoc.qty')}</th><th className="text-end">{t('invoiceDoc.unitPrice')}</th><th className="text-end">{t('invoiceDoc.lineTotal')}</th></tr>
                </thead>
                <tbody>
                  {d.lines.map((l, i) => (
                    <tr key={i} className="border-b border-border/60">
                      <td className="py-1.5">{en ? l.descriptionEn : l.descriptionAr}</td>
                      <td className="ltr-data text-end tabular-nums">{Number(l.quantity).toString()}</td>
                      <td className="text-end tabular-nums">{m(l.unitPrice)}</td>
                      <td className="text-end tabular-nums">{m(l.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="ms-auto grid w-full max-w-xs grid-cols-2 gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">{t('invoiceDoc.subtotal')}</dt><dd className="text-end tabular-nums">{m(d.subtotal)}</dd>
              {parseMoney(d.discountAmount) > 0n && <><dt className="text-muted-foreground">{t('invoiceDoc.discount')}</dt><dd className="text-end tabular-nums">−{m(d.discountAmount)}</dd></>}
              <dt className="text-muted-foreground">{t('invoiceDoc.tax')}{d.pricesIncludeTax ? ` (${t('invoiceDoc.included')})` : ''}</dt><dd className="text-end tabular-nums">{m(d.taxAmount)}</dd>
              <dt className="font-semibold">{t(credit ? 'invoiceDoc.creditTotal' : 'invoiceDoc.total')}</dt><dd className="text-end font-semibold tabular-nums text-berry" data-testid="invoice-total">{m(d.total)}</dd>
              {!credit && !d.isDraft && <>
                {parseMoney(d.amountPaid) > 0n && <><dt className="text-muted-foreground">{t('invoiceDoc.paid')}</dt><dd className="text-end tabular-nums">{m(d.amountPaid)}</dd></>}
                {parseMoney(d.amountCredited) > 0n && <><dt className="text-muted-foreground">{t('invoiceDoc.credited')}</dt><dd className="text-end tabular-nums">{m(d.amountCredited)}</dd></>}
                <dt className="font-semibold">{t('invoiceDoc.outstanding')}</dt><dd className="text-end font-semibold tabular-nums" data-testid="invoice-outstanding-doc">{m(d.outstanding)}</dd>
              </>}
            </dl>
            {/* Tax / e-invoicing: explicit placeholders until the accountant specifies the JoFotara requirements. */}
            <section className="rounded-md border border-dashed border-wood-light p-3 text-xs" data-testid="tax-placeholders">
              <p className="mb-1 font-semibold text-wood-dark">{t('invoiceDoc.placeholderTitle')}</p>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                <dt className="text-muted-foreground">{t('invoiceDoc.sellerTaxNumber')}</dt><dd>{d.eInvoicing.sellerTaxNumber ?? t('invoiceDoc.pendingAccountant')}</dd>
                <dt className="text-muted-foreground">{t('invoiceDoc.jofotaraId')}</dt><dd>{d.eInvoicing.jofotaraUuid ?? t('invoiceDoc.notConnected')}</dd>
                <dt className="text-muted-foreground">{t('invoiceDoc.qr')}</dt><dd>{d.eInvoicing.qrPayload ? '' : t('invoiceDoc.notConnected')}</dd>
              </dl>
            </section>
            {d.notes && <p className="text-xs text-muted-foreground whitespace-pre-wrap">{d.notes}</p>}
          </DocumentFrame>
        );
      })()}
    </PrintShell>
  );
}
