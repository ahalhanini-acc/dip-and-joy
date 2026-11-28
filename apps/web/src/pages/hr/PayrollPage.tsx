import { parseMoney } from '@dj/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, Input, NativeSelect } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat, useLocalized } from '@/lib/format';
import { newKey, usePaymentMethods } from '../finance/InvoicesPage';
import { todayInBusinessTz } from '@/lib/dates';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';

interface Run { id: string; number: string; periodStart: string; periodEnd: string; status: string; createdBy: string | null }

export function PayrollPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { date } = useFormat();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['payroll'], queryFn: () => api<{ items: Run[] }>('/api/payroll-runs') });
  const [open, setOpen] = useState<string | null>(null);
  const [creatingBusy, setCreatingBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [period, setPeriod] = useState(() => {
    const [y, m] = todayInBusinessTz().split('-').map(Number) as [number, number];
    const mm = String(m).padStart(2, '0');
    return { periodStart: `${y}-${mm}-01`, periodEnd: `${y}-${mm}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}` };
  });
  const [error, setError] = useState<unknown>(null);
  return (
    <div>
      <PageHeader title={t('hr.payroll')} subtitle={t('hr.payrollSubtitle')} actions={can('payroll.run') && <Button onClick={() => setCreating(true)}><Plus /> {t('hr.newRun')}</Button>} />
      <Card>
        {q.isPending ? <TableSkeleton /> : q.isError ? <div className="p-4"><ErrorAlert error={q.error} /></div> : !q.data.items.length ? <EmptyState title={t('common.none')} /> : (
          <Table>
            <THead><TR><TH>{t('finance.number')}</TH><TH>{t('hr.period')}</TH><TH>{t('hr.status')}</TH><TH /></TR></THead>
            <TBody>{q.data.items.map((r) => <TR key={r.id}><TD className="ltr-data">{r.number}</TD><TD>{date(r.periodStart)} – {date(r.periodEnd)}</TD><TD><Badge tone={r.status === 'posted' ? 'success' : r.status === 'cancelled' ? 'outline' : 'warning'}>{t(`hr.runStatus.${r.status}`)}</Badge></TD><TD><Button size="sm" variant="ghost" onClick={() => setOpen(r.id)}>{t('common.open')}</Button></TD></TR>)}</TBody>
          </Table>
        )}
      </Card>
      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent title={t('hr.newRun')}>
          <form className="flex flex-col gap-3" onSubmit={async (e) => { e.preventDefault(); if (creatingBusy) return; setCreatingBusy(true); setError(null); try { const r = await api<{ id: string }>('/api/payroll-runs', { method: 'POST', body: period }); await qc.invalidateQueries({ queryKey: ['payroll'] }); setCreating(false); setOpen(r.id); } catch (err) { setError(err); } finally { setCreatingBusy(false); } }}>
            <div className="grid grid-cols-2 gap-3">
              <Field id="pr-from" label={t('hr.from')}><Input id="pr-from" type="date" dir="ltr" value={period.periodStart} onChange={(e) => setPeriod({ ...period, periodStart: e.target.value })} /></Field>
              <Field id="pr-to" label={t('hr.to')}><Input id="pr-to" type="date" dir="ltr" value={period.periodEnd} onChange={(e) => setPeriod({ ...period, periodEnd: e.target.value })} /></Field>
            </div>
            {error !== null && <ErrorAlert error={error} />}
            <DialogFooter><Button type="button" variant="outline" onClick={() => setCreating(false)}>{t('common.cancel')}</Button><Button type="submit" loading={creatingBusy}>{t('hr.newRun')}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {open && <RunDialog id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function RunDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can, me } = useAuth();
  const { money } = useFormat();
  const localized = useLocalized();
  const qc = useQueryClient();
  const pm = usePaymentMethods();
  const q = useQuery({ queryKey: ['payroll-run', id], queryFn: () => api<{ run: Run; paid: boolean; lines: { id: string; employeeName: string; employeeCode: string; grossPay: string; allowances: string; deductions: string; advancesRecovered: string; netPay: string; eventLaborAllocated: string }[] }>(`/api/payroll-runs/${id}`) });
  const [method, setMethod] = useState('');
  const [key] = useState(newKey);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'cancel' | 'post' | null>(null);
  const refreshRun = () => Promise.all([qc.invalidateQueries({ queryKey: ['payroll'] }), qc.invalidateQueries({ queryKey: ['payroll-run', id] })]);
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); setError(null); try { await fn(); await Promise.all([qc.invalidateQueries({ queryKey: ['payroll'] }), qc.invalidateQueries({ queryKey: ['payroll-run', id] })]); } catch (e) { setError(e); } finally { setBusy(false); } };
  const f = (v: string) => money(parseMoney(v));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={q.data ? `${q.data.run.number}` : ''} className="max-w-5xl">
        {q.isPending ? <TableSkeleton rows={3} /> : q.isError ? <ErrorAlert error={q.error} /> : (
          <>
            <Table data-testid="payroll-lines">
              <THead><TR><TH>{t('hr.name')}</TH><TH>{t('hr.gross')}</TH><TH>{t('hr.allowances')}</TH><TH>{t('hr.deductions')}</TH><TH>{t('hr.advancesRecovered')}</TH><TH>{t('hr.net')}</TH><TH>{t('hr.eventLabor')}</TH></TR></THead>
              <TBody>{q.data.lines.map((l) => <TR key={l.id}><TD>{l.employeeName} <span className="ltr-data text-xs text-muted-foreground">{l.employeeCode}</span></TD>{[l.grossPay, l.allowances, l.deductions, l.advancesRecovered].map((v, i) => <TD key={i} className="tabular-nums">{f(v)}</TD>)}<TD className="font-semibold tabular-nums">{f(l.netPay)}</TD><TD className="tabular-nums text-muted-foreground">{f(l.eventLaborAllocated)}</TD></TR>)}</TBody>
            </Table>
            {error !== null && <ErrorAlert error={error} />}
            <DialogFooter className="flex-wrap">
              {/* FE-12: cancelling needs a confirmation and the user's own reason (audit trail); posting needs a confirmation. */}
              {q.data.run.status === 'calculated' && can('payroll.run') && <Button variant="danger" disabled={busy} onClick={() => setConfirm('cancel')} data-testid="payroll-cancel">{t('hr.cancelRun')}</Button>}
              {q.data.run.status === 'calculated' && can('payroll.post') && q.data.run.createdBy !== me?.user.id && <Button disabled={busy} onClick={() => setConfirm('post')}>{t('hr.post')}</Button>}
              {q.data.run.status === 'posted' && !q.data.paid && can('payroll.post') && (
                <div className="flex items-center gap-2">
                  <NativeSelect className="w-auto" aria-label={t('finance.method')} value={method} onChange={(e) => setMethod(e.target.value)}><option value="">{t('finance.method')}…</option>{pm.data?.methods.map((m) => <option key={m.id} value={m.id}>{localized(m)}</option>)}</NativeSelect>
                  <Button loading={busy} disabled={!method} onClick={() => act(() => api(`/api/payroll-runs/${id}/pay`, { method: 'POST', body: { idempotencyKey: key, paymentMethodId: method } }))}>{t('hr.pay')}</Button>
                </div>
              )}
              {q.data.paid && <Badge tone="success">{t('hr.paid')}</Badge>}
            </DialogFooter>
          </>
        )}
      </DialogContent>
      <ConfirmDialog
        open={confirm === 'cancel'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={t('hr.cancelRun')}
        body={t('hr.cancelRunBody')}
        tone="danger"
        requireReason
        confirmLabel={t('hr.cancelRun')}
        onConfirm={async (reason) => { await api(`/api/payroll-runs/${id}/cancel`, { method: 'POST', body: { reason } }); await refreshRun(); }}
      />
      <ConfirmDialog
        open={confirm === 'post'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={t('hr.post')}
        body={t('hr.postRunBody')}
        confirmLabel={t('hr.post')}
        onConfirm={async () => { await api(`/api/payroll-runs/${id}/post`, { method: 'POST' }); await refreshRun(); }}
      />
    </Dialog>
  );
}
