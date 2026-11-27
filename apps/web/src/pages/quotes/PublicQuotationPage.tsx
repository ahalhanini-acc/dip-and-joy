import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { LanguageSwitch } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Alert, ErrorAlert, Skeleton } from '@/components/ui/feedback';
import { Field, Input, Textarea } from '@/components/ui/input';
import { ApiClientError, api } from '@/lib/api';
import { QuotationDocument, type QuotationContent } from './QuotationDocument';

interface PublicQuote { number: string; version: number; status: string; validUntil: string; content: QuotationContent }

/** Customer-facing page: view, accept or decline a quotation. No account needed; the link token is the key. */
export function PublicQuotationPage() {
  const { token = '' } = useParams();
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['public-quote', token], queryFn: () => api<PublicQuote>(`/api/public/quotations/${token}`), retry: false });
  const [name, setName] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<'accept' | 'reject' | null>(null);
  const [error, setError] = useState<unknown>(null);
  const decide = async (kind: 'accept' | 'reject') => {
    setBusy(kind);
    setError(null);
    try {
      await api(`/api/public/quotations/${token}/${kind}`, { method: 'POST', body: { name, reason: reason || undefined } });
      await q.refetch();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };
  const status = q.data?.status;
  return (
    <div className="min-h-dvh bg-background px-4 py-6">
      <div className="mx-auto flex max-w-3xl flex-col gap-4">
        <div className="no-print flex justify-end"><LanguageSwitch /></div>
        {q.isPending && <Skeleton className="h-96" />}
        {q.isError && (q.error instanceof ApiClientError && q.error.status === 404 ? <Alert tone="danger">{t('doc.notFound')}</Alert> : <ErrorAlert error={q.error} />)}
        {q.data && (
          <>
            {status === 'accepted' && <Alert tone="info" title={t('status.quotation.accepted')}>{t('doc.accepted')}</Alert>}
            {status === 'rejected' && <Alert tone="info">{t('doc.rejected')}</Alert>}
            {status === 'expired' && <Alert tone="warning">{t('doc.expired')}</Alert>}
            {status === 'superseded' && <Alert tone="warning">{t('doc.superseded')}</Alert>}
            <QuotationDocument content={q.data.content} />
            {status === 'sent' && (
              <Card className="no-print">
                <CardContent className="flex flex-col gap-4 p-5">
                  <Field id="pq-name" label={t('doc.yourName')}><Input id="pq-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>
                  <Field id="pq-reason" label={t('doc.reason')}><Textarea id="pq-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
                  {error !== null && <ErrorAlert error={error} />}
                  <div className="flex flex-wrap gap-2">
                    <Button size="lg" loading={busy === 'accept'} disabled={name.trim().length < 2 || busy !== null} onClick={() => decide('accept')} data-testid="accept-quote">{t('doc.accept')}</Button>
                    <Button size="lg" variant="outline" loading={busy === 'reject'} disabled={name.trim().length < 2 || busy !== null} onClick={() => decide('reject')}>{t('doc.reject')}</Button>
                  </div>
                </CardContent>
              </Card>
            )}
          </>
        )}
      </div>
    </div>
  );
}
