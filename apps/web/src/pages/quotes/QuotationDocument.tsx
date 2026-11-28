import { parseMoney } from '@dj/shared';
import { useTranslation } from 'react-i18next';
import { Logo } from '@/components/brand/Logo';
import { useFormat } from '@/lib/format';

export interface QuotationContent {
  company: { nameAr: string; nameEn: string; phone: string; email: string };
  number: string;
  version: number;
  issuedAt: string;
  validUntil: string;
  customer: { name: string; companyName: string | null };
  event: { date: string; start: string; end: string; venue: string | null; city: string | null; area: string | null; guests: number | null; eventTypeAr: string | null; eventTypeEn: string | null };
  carts: { typeAr: string; typeEn: string; serviceMinutes: number; extraHours: string; packages: { nameAr: string; nameEn: string; items: { nameAr: string; nameEn: string }[] }[] }[];
  lines: { kind: string; labelAr: string; labelEn: string; quantity: string; unitPrice: string; total: string }[];
  subtotal: string;
  discountAmount: string;
  taxRatePercent: string;
  taxAmount: string;
  total: string;
  deposit: string;
  pricesIncludeTax: boolean;
  termsAr: string;
  termsEn: string;
}

/** Customer-facing quotation (public-safe snapshot only: never costs or margins). Print-friendly. */
export function QuotationDocument({ content }: { content: QuotationContent }) {
  const { t, i18n } = useTranslation();
  const { money, date, dateTime, time } = useFormat();
  const en = i18n.language === 'en';
  const m = (v: string) => money(parseMoney(v));
  const pick = (ar: string | null, enV: string | null) => (en ? enV : ar) ?? '';
  return (
    <article className="mx-auto flex w-full max-w-3xl flex-col gap-6 rounded-lg border border-border bg-surface p-6 shadow-card print:border-0 print:shadow-none md:p-10" data-testid="quotation-document">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
        <div className="flex flex-col gap-1">
          <Logo variant="primary" className="h-20 print:h-24" />
          <p className="text-sm text-muted-foreground">{pick(content.company.nameAr, content.company.nameEn)}</p>
          {content.company.phone && <p className="ltr-data text-xs text-muted-foreground">{content.company.phone}</p>}
        </div>
        <div className="text-sm">
          <h1 className="text-2xl">{t('doc.quotation')}</h1>
          <p><span className="text-muted-foreground">{t('doc.number')}:</span> <span className="ltr-data">{content.number}</span> · {t('doc.version')} {content.version}</p>
          <p><span className="text-muted-foreground">{t('doc.date')}:</span> {date(content.issuedAt)}</p>
          <p><span className="text-muted-foreground">{t('doc.validUntil')}:</span> {date(content.validUntil)}</p>
        </div>
      </header>
      <section className="grid gap-4 text-sm sm:grid-cols-2">
        <div>
          <h2 className="mb-1 text-base">{t('doc.customer')}</h2>
          <p>{content.customer.name}</p>
          {content.customer.companyName && <p className="text-muted-foreground">{content.customer.companyName}</p>}
        </div>
        <div>
          <h2 className="mb-1 text-base">{t('doc.event')}</h2>
          <p>{pick(content.event.eventTypeAr, content.event.eventTypeEn)}</p>
          <p>{dateTime(content.event.start)} – {time(content.event.end)}</p>
          <p className="text-muted-foreground">{[content.event.venue, content.event.area, content.event.city].filter(Boolean).join(' · ')}</p>
          {content.event.guests != null && <p>{t('doc.guests')}: {content.event.guests}</p>}
        </div>
      </section>
      {content.carts.length > 0 && (
        <section className="text-sm">
          <h2 className="mb-2 text-base">{t('doc.carts')}</h2>
          <ul className="flex flex-col gap-2">
            {content.carts.map((c, i) => (
              <li key={i}>
                <p className="font-medium">{pick(c.typeAr, c.typeEn)}</p>
                {c.packages.map((p, j) => (
                  <p key={j} className="text-muted-foreground">{pick(p.nameAr, p.nameEn)}{p.items.length ? `: ${new Intl.ListFormat(i18n.language).format(p.items.map((x) => pick(x.nameAr, x.nameEn)))}` : ''}</p>
                ))}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-border text-xs text-muted-foreground">
            <tr><th className="py-2 text-start">{t('doc.description')}</th><th className="py-2 text-end">{t('doc.qty')}</th><th className="py-2 text-end">{t('doc.unitPrice')}</th><th className="py-2 text-end">{t('doc.amount')}</th></tr>
          </thead>
          <tbody>
            {content.lines.map((l, i) => (
              <tr key={i} className="border-b border-border/60"><td className="py-2">{pick(l.labelAr, l.labelEn)}</td><td className="py-2 text-end tabular-nums">{l.quantity}</td><td className="py-2 text-end tabular-nums">{m(l.unitPrice)}</td><td className="py-2 text-end tabular-nums">{m(l.total)}</td></tr>
            ))}
          </tbody>
        </table>
        <dl className="ms-auto mt-4 flex w-full max-w-xs flex-col gap-1 text-sm">
          <div className="flex justify-between"><dt>{t('doc.subtotal')}</dt><dd className="tabular-nums">{m(content.subtotal)}</dd></div>
          {parseMoney(content.discountAmount) > 0n && <div className="flex justify-between text-success"><dt>{t('doc.discount')}</dt><dd className="tabular-nums">− {m(content.discountAmount)}</dd></div>}
          <div className="flex justify-between"><dt>{content.pricesIncludeTax ? t('doc.taxIncluded') : t('doc.tax', { rate: content.taxRatePercent })}</dt><dd className="tabular-nums">{m(content.taxAmount)}</dd></div>
          <div className="flex justify-between border-t border-border pt-2 text-lg font-semibold text-berry"><dt>{t('doc.total')}</dt><dd className="tabular-nums">{m(content.total)}</dd></div>
          {parseMoney(content.deposit) > 0n && <div className="flex justify-between"><dt>{t('doc.deposit')}</dt><dd className="tabular-nums">{m(content.deposit)}</dd></div>}
        </dl>
      </section>
      {(en ? content.termsEn : content.termsAr) && (
        <section className="text-xs text-muted-foreground">
          <h2 className="mb-1 text-sm text-foreground">{t('doc.terms')}</h2>
          <p className="whitespace-pre-wrap">{en ? content.termsEn : content.termsAr}</p>
        </section>
      )}
      <footer className="mt-auto flex items-center justify-between gap-4 border-t border-border pt-4 text-xs text-muted-foreground" data-testid="document-footer">
        <Logo variant="wordmark" className="h-10" />
        {content.company.email && <span className="ltr-data">{content.company.email}</span>}
      </footer>
    </article>
  );
}
