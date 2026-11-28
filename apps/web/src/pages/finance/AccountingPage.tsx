import { ACCOUNT_TYPES, parseMoney } from '@dj/shared';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Alert, EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, Input, NativeSelect } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat, useLocalized } from '@/lib/format';
import type { Paged } from '@/lib/types';
import { todayInBusinessTz } from '@/lib/dates';
import { AsyncButton } from '@/components/ui/async-button';

export interface Account { id: string; code: string; nameAr: string; nameEn: string; accountType: string; parentId: string | null; isPostable: boolean; systemKey: string | null; isActive: boolean; balance: string }
export const useAccounts = () => useQuery({ queryKey: ['accounts'], queryFn: () => api<{ items: Account[] }>('/api/accounts') });

export function AccountingPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  return (
    <div>
      <PageHeader title={t('finance.accounting')} subtitle={t('finance.accountingSubtitle')} />
      <Alert tone="info" className="mb-4">{t('finance.accountantReview')}</Alert>
      <Card>
        <Tabs defaultValue={can('accounting.accounts.view') ? 'chart' : 'journal'}>
          <TabsList className="px-2">
            {can('accounting.accounts.view') && <TabsTrigger value="chart">{t('finance.chart')}</TabsTrigger>}
            {can('accounting.journal.view') && <TabsTrigger value="journal">{t('finance.journal')}</TabsTrigger>}
            {can('accounting.journal.view') && <TabsTrigger value="periods">{t('finance.periods')}</TabsTrigger>}
          </TabsList>
          {can('accounting.accounts.view') && <TabsContent value="chart"><ChartTab /></TabsContent>}
          {can('accounting.journal.view') && <TabsContent value="journal"><JournalTab /></TabsContent>}
          {can('accounting.journal.view') && <TabsContent value="periods"><PeriodsTab /></TabsContent>}
        </Tabs>
      </Card>
    </div>
  );
}

function ChartTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { money } = useFormat();
  const localized = useLocalized();
  const q = useAccounts();
  const [creating, setCreating] = useState(false);
  if (q.isPending) return <TableSkeleton />;
  if (q.isError) return <div className="p-4"><ErrorAlert error={q.error} /></div>;
  return (
    <div>
      {can('accounting.accounts.manage') && <div className="flex justify-end p-4"><Button onClick={() => setCreating(true)}><Plus /> {t('finance.newAccount')}</Button></div>}
      <Table data-testid="accounts-table">
        <THead><TR><TH>{t('finance.code')}</TH><TH>{t('finance.account')}</TH><TH>{t('finance.type')}</TH><TH>{t('finance.balance')}</TH></TR></THead>
        <TBody>
          {q.data.items.map((a) => (
            <TR key={a.id} className={a.isPostable ? '' : 'bg-muted/40 font-semibold'}>
              <TD className="ltr-data">{a.code}</TD>
              <TD style={{ paddingInlineStart: a.parentId ? '2rem' : undefined }}>{localized(a)} {!a.isPostable && <Badge tone="outline">{t('finance.header')}</Badge>} {a.systemKey && <Badge tone="neutral">{t('finance.system')}</Badge>} {!a.isActive && <Badge tone="outline">{t('users.status.inactive')}</Badge>}</TD>
              <TD>{t(`finance.accountTypes.${a.accountType}`)}</TD>
              <TD className="tabular-nums">{a.isPostable ? money(parseMoney(a.balance)) : ''}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
      {creating && <AccountDialog accounts={q.data.items} onClose={() => setCreating(false)} />}
    </div>
  );
}

function AccountDialog({ accounts, onClose }: { accounts: Account[]; onClose: () => void }) {
  const { t } = useTranslation();
  const localized = useLocalized();
  const qc = useQueryClient();
  const [f, setF] = useState({ code: '', nameAr: '', nameEn: '', accountType: 'expense', parentId: '', isPostable: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('finance.newAccount')}>
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(null); try { await api('/api/accounts', { method: 'POST', body: { ...f, parentId: f.parentId || null } }); await qc.invalidateQueries({ queryKey: ['accounts'] }); onClose(); } catch (err) { setError(err); } finally { setBusy(false); } }}>
          <Field id="ac-code" label={t('finance.code')}><Input id="ac-code" dir="ltr" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} required /></Field>
          <Field id="ac-type" label={t('finance.type')}><NativeSelect id="ac-type" value={f.accountType} onChange={(e) => setF({ ...f, accountType: e.target.value })}>{ACCOUNT_TYPES.map((x) => <option key={x} value={x}>{t(`finance.accountTypes.${x}`)}</option>)}</NativeSelect></Field>
          <Field id="ac-ar" label={t('carts.nameAr')}><Input id="ac-ar" value={f.nameAr} onChange={(e) => setF({ ...f, nameAr: e.target.value })} required /></Field>
          <Field id="ac-en" label={t('carts.nameEn')}><Input id="ac-en" dir="ltr" value={f.nameEn} onChange={(e) => setF({ ...f, nameEn: e.target.value })} required /></Field>
          <Field id="ac-parent" label={t('finance.parent')}><NativeSelect id="ac-parent" value={f.parentId} onChange={(e) => setF({ ...f, parentId: e.target.value })}><option value="">—</option>{accounts.filter((a) => !a.isPostable).map((a) => <option key={a.id} value={a.id}>{a.code} · {localized(a)}</option>)}</NativeSelect></Field>
          <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" className="size-4 accent-berry" checked={f.isPostable} onChange={(e) => setF({ ...f, isPostable: e.target.checked })} />{t('finance.postable')}</label>
          {error !== null && <div className="sm:col-span-2"><ErrorAlert error={error} /></div>}
          <DialogFooter className="sm:col-span-2"><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface Entry { id: string; entryNumber: string; entryDate: string; description: string; status: string; sourceType: string; reversalOfId: string | null; createdBy: string | null; postedByName: string | null; amount: string }

function JournalTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { date, money } = useFormat();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const q = useQuery({ queryKey: ['journal', page], queryFn: () => api<Paged<Entry>>(`/api/journal-entries${qs({ page, pageSize: 25 })}`), placeholderData: keepPreviousData });
  return (
    <div>
      <div className="flex flex-wrap justify-end gap-2 p-4">
        {can('accounting.journal.post') && <AsyncButton variant="outline" action={async () => { const r = await api<{ movements: number; supplierInvoices: number }>('/api/accounting/backfill', { method: 'POST' }); toast.success(t('finance.backfillDone', r)); await qc.invalidateQueries({ queryKey: ['journal'] }); }}>{t('finance.backfill')}</AsyncButton>}
        {can('accounting.journal.create') && <Button onClick={() => setCreating(true)}><Plus /> {t('finance.newEntry')}</Button>}
      </div>
      {q.isPending ? <TableSkeleton /> : q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : !q.data?.items.length ? <EmptyState title={t('common.noResults')} /> : (
        <>
          <Table data-testid="journal-table">
            <THead><TR><TH>{t('finance.number')}</TH><TH>{t('finance.entryDate')}</TH><TH>{t('finance.description')}</TH><TH>{t('finance.source')}</TH><TH>{t('finance.amount')}</TH><TH>{t('common.status')}</TH></TR></THead>
            <TBody>
              {q.data.items.map((e) => (
                <TR key={e.id} className="cursor-pointer" onClick={() => setOpen(e.id)}>
                  <TD className="ltr-data">{e.entryNumber}</TD><TD>{date(e.entryDate)}</TD><TD>{e.description}</TD><TD className="ltr-data text-xs">{e.sourceType}</TD><TD className="tabular-nums">{money(parseMoney(e.amount))}</TD>
                  <TD>{e.status === 'draft' ? <Badge tone="warning">{t('finance.draft')}</Badge> : e.reversalOfId ? <Badge tone="danger">{t('finance.reverse')}</Badge> : <Badge tone="success">{t('finance.posted')}</Badge>}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
        </>
      )}
      {open && <EntryDialog id={open} onClose={() => setOpen(null)} />}
      {creating && <ManualEntryDialog onClose={() => setCreating(false)} />}
    </div>
  );
}

function EntryDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can, me } = useAuth();
  const { money } = useFormat();
  const localized = useLocalized();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['journal-entry', id], queryFn: () => api<{ entry: Entry; reversedBy: { id: string; entryNumber: string } | null; lines: { id: string; code: string; nameAr: string; nameEn: string; debit: string; credit: string; description: string | null }[] }>(`/api/journal-entries/${id}`) });
  const [reversing, setReversing] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['journal'] }), qc.invalidateQueries({ queryKey: ['journal-entry', id] }), qc.invalidateQueries({ queryKey: ['accounts'] })]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={q.data ? `${q.data.entry.entryNumber} · ${q.data.entry.description}` : ''} className="max-w-3xl">
        {q.isPending ? <TableSkeleton rows={2} /> : q.isError ? <ErrorAlert error={q.error} /> : (
          <>
            <Table>
              <THead><TR><TH>{t('finance.account')}</TH><TH>{t('finance.debit')}</TH><TH>{t('finance.credit')}</TH></TR></THead>
              <TBody>{q.data.lines.map((l) => <TR key={l.id}><TD><span className="ltr-data text-xs text-muted-foreground">{l.code}</span> {localized(l)}{l.description && <span className="block text-xs text-muted-foreground">{l.description}</span>}</TD><TD className="tabular-nums">{parseMoney(l.debit) > 0n ? money(parseMoney(l.debit)) : ''}</TD><TD className="tabular-nums">{parseMoney(l.credit) > 0n ? money(parseMoney(l.credit)) : ''}</TD></TR>)}</TBody>
            </Table>
            {q.data.reversedBy && <p className="text-sm text-muted-foreground">{t('finance.reversedBy')}: <span className="ltr-data">{q.data.reversedBy.entryNumber}</span></p>}
            {error !== null && <ErrorAlert error={error} />}
            <DialogFooter>
              {q.data.entry.status === 'draft' && can('accounting.journal.post') && q.data.entry.createdBy !== me?.user.id && <AsyncButton action={async () => { setError(null); try { await api(`/api/journal-entries/${id}/post`, { method: 'POST' }); await refresh(); } catch (e) { setError(e); } }}>{t('finance.post')}</AsyncButton>}
              {q.data.entry.status === 'posted' && !q.data.entry.reversalOfId && !q.data.reversedBy && can('accounting.journal.reverse') && <Button variant="outline" onClick={() => setReversing(true)}>{t('finance.reverse')}</Button>}
            </DialogFooter>
          </>
        )}
        <ConfirmDialog open={reversing} onOpenChange={setReversing} title={t('finance.reverse')} tone="danger" requireReason onConfirm={async (reason) => { await api(`/api/journal-entries/${id}/reverse`, { method: 'POST', body: { reason } }); await refresh(); }} />
      </DialogContent>
    </Dialog>
  );
}

function ManualEntryDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const localized = useLocalized();
  const qc = useQueryClient();
  const accounts = useAccounts();
  const [head, setHead] = useState({ entryDate: todayInBusinessTz(), description: '' });
  const [lines, setLines] = useState([{ accountId: '', debit: '', credit: '' }, { accountId: '', debit: '', credit: '' }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = (i: number, p: Partial<(typeof lines)[number]>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const total = (k: 'debit' | 'credit') => lines.reduce((a, l) => a + (l[k] ? parseMoney(l[k]) : 0n), 0n);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('finance.newEntry')} className="max-w-3xl">
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError(null);
          try { await api('/api/journal-entries', { method: 'POST', body: { ...head, lines: lines.filter((l) => l.accountId).map((l) => ({ accountId: l.accountId, debit: l.debit || '0', credit: l.credit || '0' })) } }); await qc.invalidateQueries({ queryKey: ['journal'] }); onClose(); }
          catch (err) { setError(err); } finally { setBusy(false); }
        }}>
          <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
            <Field id="je-date" label={t('finance.entryDate')}><Input id="je-date" type="date" dir="ltr" value={head.entryDate} onChange={(e) => setHead({ ...head, entryDate: e.target.value })} /></Field>
            <Field id="je-desc" label={t('finance.description')}><Input id="je-desc" value={head.description} onChange={(e) => setHead({ ...head, description: e.target.value })} required minLength={3} /></Field>
          </div>
          {lines.map((l, i) => (
            <div key={i} className="grid gap-2 sm:grid-cols-[1fr_8rem_8rem_auto]">
              <NativeSelect aria-label={t('finance.account')} value={l.accountId} onChange={(e) => set(i, { accountId: e.target.value })}><option value="">{t('finance.account')}…</option>{accounts.data?.items.filter((a) => a.isPostable && a.isActive).map((a) => <option key={a.id} value={a.id}>{a.code} · {localized(a)}</option>)}</NativeSelect>
              <Input aria-label={t('finance.debit')} placeholder={t('finance.debit')} dir="ltr" inputMode="decimal" value={l.debit} onChange={(e) => set(i, { debit: e.target.value, credit: e.target.value ? '' : l.credit })} />
              <Input aria-label={t('finance.credit')} placeholder={t('finance.credit')} dir="ltr" inputMode="decimal" value={l.credit} onChange={(e) => set(i, { credit: e.target.value, debit: e.target.value ? '' : l.debit })} />
              <Button type="button" size="icon" variant="ghost" aria-label={t('common.remove')} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 /></Button>
            </div>
          ))}
          <div className="flex items-center justify-between text-sm">
            <Button type="button" size="sm" variant="secondary" onClick={() => setLines([...lines, { accountId: '', debit: '', credit: '' }])}><Plus /> {t('purchasing.addLine')}</Button>
            <Badge tone={total('debit') === total('credit') && total('debit') > 0n ? 'success' : 'warning'}>{total('debit') === total('credit') && total('debit') > 0n ? t('finance.balanced') : t('finance.notBalanced')}</Badge>
          </div>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PeriodsTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { date } = useFormat();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['periods'], queryFn: () => api<{ items: { id: string; fiscalYear: number; periodNumber: number; startDate: string; endDate: string; status: string }[] }>('/api/accounting-periods') });
  const [year, setYear] = useState(todayInBusinessTz().slice(0, 4));
  const [action, setAction] = useState<{ id: string; action: 'close' | 'reopen' | 'lock' } | null>(null);
  const [error, setError] = useState<unknown>(null);
  return (
    <div>
      {can('accounting.periods.manage') && (
        <div className="flex flex-wrap items-end justify-end gap-2 p-4">
          <Field id="fy" label={t('finance.fiscalYear')}><Input id="fy" className="w-28" dir="ltr" inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value)} /></Field>
          <AsyncButton action={async () => { setError(null); try { await api('/api/accounting-periods/year', { method: 'POST', body: { fiscalYear: Number(year) } }); await qc.invalidateQueries({ queryKey: ['periods'] }); } catch (e) { setError(e); } }}>{t('finance.createYear')}</AsyncButton>
        </div>
      )}
      {error !== null && <div className="px-4"><ErrorAlert error={error} /></div>}
      {q.isPending ? <TableSkeleton /> : q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : !q.data?.items.length ? <EmptyState title={t('common.none')} /> : (
        <Table data-testid="periods-table">
          <THead><TR><TH>{t('finance.period')}</TH><TH>{t('finance.from')}</TH><TH>{t('finance.to')}</TH><TH>{t('common.status')}</TH><TH /></TR></THead>
          <TBody>
            {q.data.items.map((p) => (
              <TR key={p.id}>
                <TD className="ltr-data">{p.fiscalYear}-{String(p.periodNumber).padStart(2, '0')}</TD><TD>{date(p.startDate)}</TD><TD>{date(p.endDate)}</TD>
                <TD><Badge tone={p.status === 'open' ? 'success' : p.status === 'closed' ? 'warning' : 'outline'}>{t(`finance.periodStatus.${p.status}`)}</Badge></TD>
                <TD className="flex gap-1">{can('accounting.periods.manage') && p.status !== 'locked' && (<>
                  {p.status === 'open' && <Button size="sm" variant="ghost" onClick={() => setAction({ id: p.id, action: 'close' })}>{t('finance.close')}</Button>}
                  {p.status === 'closed' && <Button size="sm" variant="ghost" onClick={() => setAction({ id: p.id, action: 'reopen' })}>{t('finance.reopen')}</Button>}
                  <Button size="sm" variant="ghost" onClick={() => setAction({ id: p.id, action: 'lock' })}>{t('finance.lock')}</Button>
                </>)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      <ConfirmDialog open={action !== null} onOpenChange={(o) => !o && setAction(null)} title={action ? t(`finance.${action.action}`) : ''} tone={action?.action === 'lock' ? 'danger' : 'primary'} requireReason onConfirm={async (reason) => { await api(`/api/accounting-periods/${action!.id}/${action!.action}`, { method: 'POST', body: { reason } }); await qc.invalidateQueries({ queryKey: ['periods'] }); }} />
    </div>
  );
}
