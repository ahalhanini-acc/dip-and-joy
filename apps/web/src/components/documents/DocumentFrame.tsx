import { Printer } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Logo } from '@/components/brand/Logo';
import { LanguageSwitch } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/button';

export interface DocCompany { nameAr: string; nameEn: string; phone: string; email: string }

/** Screen chrome around a printable document: hint, language switch and a print button (hidden when printing). */
export function PrintShell({ children, tools }: { children: ReactNode; tools?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="min-h-dvh bg-background px-4 py-6 print:bg-white print:p-0">
      <div className="no-print mx-auto mb-4 flex max-w-3xl flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t('doc.printHint')}</p>
        <div className="flex flex-wrap items-center gap-2">{tools}<LanguageSwitch /><Button onClick={() => window.print()} data-testid="print"><Printer /> {t('quote.print')}</Button></div>
      </div>
      {children}
    </div>
  );
}

/**
 * Printable business document in the quotation style: logo-primary in the header, logo-wordmark in the footer,
 * Arabic RTL by default, JOD with 3 decimals (formatting comes from useFormat()).
 */
export function DocumentFrame({ company, title, meta, children, footerNote, testId }: { company: DocCompany; title: string; meta: ReactNode; children: ReactNode; footerNote?: ReactNode; testId?: string }) {
  const { i18n } = useTranslation();
  const en = i18n.language === 'en';
  return (
    <article className="mx-auto flex w-full max-w-3xl flex-col gap-6 rounded-lg border border-border bg-surface p-6 shadow-card print:border-0 print:shadow-none md:p-10" data-testid={testId}>
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
        <div className="flex flex-col gap-1">
          <Logo variant="primary" className="h-20 print:h-24" />
          <p className="text-sm text-muted-foreground">{en ? company.nameEn : company.nameAr}</p>
          {company.phone && <p className="ltr-data text-xs text-muted-foreground">{company.phone}</p>}
        </div>
        <div className="text-sm">
          <h1 className="text-2xl">{title}</h1>
          {meta}
        </div>
      </header>
      {children}
      <footer className="mt-auto flex items-center justify-between gap-4 border-t border-border pt-4 text-xs text-muted-foreground" data-testid="document-footer">
        <Logo variant="wordmark" className="h-10" />
        <span className="flex flex-col items-end gap-0.5">
          {footerNote}
          {company.email && <span className="ltr-data">{company.email}</span>}
        </span>
      </footer>
    </article>
  );
}
