import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { LanguageSwitch } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/button';
import { ErrorAlert, Skeleton } from '@/components/ui/feedback';
import { api } from '@/lib/api';
import { QuotationDocument, type QuotationContent } from './QuotationDocument';

/** Printable bilingual quotation (browser print → PDF). Internal route; content is the frozen public-safe snapshot. */
export function QuotationPrintPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['quotation-version', id], queryFn: () => api<{ version: { content: QuotationContent } }>(`/api/quotation-versions/${id}`) });
  return (
    <div className="min-h-dvh bg-background px-4 py-6 print:bg-white print:p-0">
      <div className="no-print mx-auto mb-4 flex max-w-3xl flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t('doc.printHint')}</p>
        <div className="flex gap-2"><LanguageSwitch /><Button onClick={() => window.print()}><Printer /> {t('quote.print')}</Button></div>
      </div>
      {q.isPending ? <Skeleton className="mx-auto h-96 max-w-3xl" /> : q.isError ? <ErrorAlert error={q.error} /> : <QuotationDocument content={q.data.version.content} />}
    </div>
  );
}
