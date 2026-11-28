import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, NativeSelect, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { api, qs } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { AsyncButton } from '@/components/ui/async-button';

interface Approval { id: string; requestType: string; status: string; reason: string; requesterName: string; requestedAt: string; canDecide: boolean; decisionNotes: string | null; payload: { orderId?: string; quotationNumber?: string; version?: number } | null }

export function ApprovalsPage() {
  const { t } = useTranslation();
  const { dateTime } = useFormat();
  const qc = useQueryClient();
  const [status, setStatus] = useState('pending');
  const q = useQuery({ queryKey: ['approvals', status], queryFn: () => api<{ items: Approval[] }>(`/api/approvals${qs({ status })}`) });
  const [deciding, setDeciding] = useState<{ a: Approval; decision: 'approve' | 'reject' } | null>(null);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const tone = (s: string) => (s === 'pending' ? 'warning' : s === 'approved' ? 'success' : 'danger');
  return (
    <div>
      <PageHeader title={t('approvals.title')} subtitle={t('approvals.subtitle')} />
      <Card>
        <div className="flex gap-3 border-b border-border p-4">
          <NativeSelect value={status} onChange={(e) => setStatus(e.target.value)} className="w-auto" aria-label={t('common.status')}>
            {['pending', 'approved', 'rejected', ''].map((s) => <option key={s} value={s}>{s ? t(`status.approval.${s}`) : t('common.all')}</option>)}
          </NativeSelect>
        </div>
        {q.isPending ? <TableSkeleton /> : q.isError ? <div className="p-4"><ErrorAlert error={q.error} /></div> : q.data.items.length === 0 ? <EmptyState title={t('approvals.empty')} /> : (
          <Table data-testid="approvals-table">
            <THead><TR><TH>{t('approvals.type')}</TH><TH>{t('common.reason')}</TH><TH>{t('approvals.requestedBy')}</TH><TH>{t('audit.time')}</TH><TH>{t('common.status')}</TH><TH /></TR></THead>
            <TBody>
              {q.data.items.map((a) => (
                <TR key={a.id}>
                  <TD>{t(`approvals.type_${a.requestType}`, { defaultValue: a.requestType })}{a.payload?.orderId && <><br /><Link to={`/orders/${a.payload.orderId}`} className="ltr-data text-xs text-berry underline">{a.payload.quotationNumber} v{a.payload.version}</Link></>}</TD>
                  <TD className="ltr-data text-xs">{a.reason}</TD>
                  <TD>{a.requesterName}</TD>
                  <TD className="whitespace-nowrap text-muted-foreground">{dateTime(a.requestedAt)}</TD>
                  <TD><Badge tone={tone(a.status)}>{t(`status.approval.${a.status}`)}</Badge></TD>
                  <TD className="flex gap-1">{a.canDecide && (<><Button size="sm" onClick={() => setDeciding({ a, decision: 'approve' })}>{t('approvals.approve')}</Button><Button size="sm" variant="outline" onClick={() => setDeciding({ a, decision: 'reject' })}>{t('approvals.reject')}</Button></>)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
      <Dialog open={deciding !== null} onOpenChange={(o) => { if (!o) { setDeciding(null); setNotes(''); setError(null); } }}>
        <DialogContent title={deciding ? t(deciding.decision === 'approve' ? 'approvals.approve' : 'approvals.reject') : ''}>
          <Field id="ap-notes" label={deciding?.decision === 'reject' ? t('common.reason') : t('common.notes')} hint={deciding?.decision === 'reject' ? t('common.reasonHint') : undefined}><Textarea id="ap-notes" value={notes} onChange={(e) => setNotes(e.target.value)} required={deciding?.decision === 'reject'} minLength={deciding?.decision === 'reject' ? 3 : undefined} /></Field>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeciding(null)}>{t('common.cancel')}</Button>
            <AsyncButton loading={busy} disabled={deciding?.decision === 'reject' && notes.trim().length < 3} variant={deciding?.decision === 'reject' ? 'danger' : 'primary'} action={async () => {
              setBusy(true); setError(null);
              try { await api(`/api/approvals/${deciding!.a.id}/decide`, { method: 'POST', body: { decision: deciding!.decision, notes: notes || undefined } }); setDeciding(null); setNotes(''); await qc.invalidateQueries({ queryKey: ['approvals'] }); }
              catch (err) { setError(err); } finally { setBusy(false); }
            }}>{t('common.confirm')}</AsyncButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
