import { COMPENSATION_TYPES, EMPLOYMENT_STATUSES, parseMoney } from '@dj/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Lock, Plus, Upload } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Alert, EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, Input, NativeSelect } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat } from '@/lib/format';
import { newKey, usePaymentMethods } from '../finance/InvoicesPage';
import { AsyncButton } from '@/components/ui/async-button';

export interface Employee { id: string; code: string; fullName: string; phone: string | null; email: string | null; position: string | null; employmentStatus: string; employmentDate: string | null; compensationType: string; baseSalary: string | null; hourlyRate: string | null; perEventRate: string | null; compensationHidden: boolean; userId: string | null; userEmail?: string | null; emergencyContactName: string | null; emergencyContactPhone: string | null }
export const useEmployees = (enabled = true) => useQuery({ queryKey: ['employees'], queryFn: () => api<{ items: Employee[] }>('/api/employees'), enabled });

export function EmployeesPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const q = useEmployees();
  const [creating, setCreating] = useState(false);
  return (
    <div>
      <PageHeader title={t('hr.employees')} subtitle={t('hr.employeesSubtitle')} actions={can('employees.manage') && <Button onClick={() => setCreating(true)}><Plus /> {t('hr.newEmployee')}</Button>} />
      <Card>
        {q.isPending ? <TableSkeleton /> : q.isError ? <div className="p-4"><ErrorAlert error={q.error} /></div> : !q.data.items.length ? <EmptyState title={t('common.none')} /> : (
          <Table data-testid="employees-table">
            <THead><TR><TH>{t('hr.code')}</TH><TH>{t('hr.name')}</TH><TH>{t('hr.position')}</TH><TH>{t('hr.compensationType')}</TH><TH>{t('hr.status')}</TH></TR></THead>
            <TBody>
              {q.data.items.map((e) => (
                <TR key={e.id}>
                  <TD className="ltr-data">{e.code}</TD>
                  <TD><Link className="font-medium text-primary hover:underline" to={`/employees/${e.id}`}>{e.fullName}</Link></TD>
                  <TD>{e.position ?? '—'}</TD><TD>{t(`hr.compTypes.${e.compensationType}`)}</TD>
                  <TD><Badge tone={e.employmentStatus === 'active' ? 'success' : e.employmentStatus === 'terminated' ? 'outline' : 'warning'}>{t(`hr.statuses.${e.employmentStatus}`)}</Badge></TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
      {creating && <EmployeeDialog onClose={() => setCreating(false)} />}
    </div>
  );
}

function EmployeeDialog({ employee, onClose }: { employee?: Employee; onClose: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const qc = useQueryClient();
  const canComp = can('employees.compensation.manage');
  const [f, setF] = useState({ code: employee?.code ?? '', fullName: employee?.fullName ?? '', phone: employee?.phone ?? '', email: employee?.email ?? '', position: employee?.position ?? '', employmentDate: employee?.employmentDate ?? '', compensationType: employee?.compensationType ?? 'monthly_salary', baseSalary: employee?.baseSalary ?? '', hourlyRate: employee?.hourlyRate ?? '', perEventRate: employee?.perEventRate ?? '', emergencyContactName: employee?.emergencyContactName ?? '', emergencyContactPhone: employee?.emergencyContactPhone ?? '', employmentStatus: employee?.employmentStatus ?? 'active', reason: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={employee ? employee.fullName : t('hr.newEmployee')} className="max-w-2xl">
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError(null);
          const comp = canComp ? { baseSalary: f.baseSalary || null, hourlyRate: f.hourlyRate || null, perEventRate: f.perEventRate || null } : {};
          const body = { code: f.code, fullName: f.fullName, phone: f.phone, email: f.email, position: f.position, employmentDate: f.employmentDate || null, compensationType: f.compensationType, emergencyContactName: f.emergencyContactName, emergencyContactPhone: f.emergencyContactPhone, ...comp };
          try {
            await api(employee ? `/api/employees/${employee.id}` : '/api/employees', { method: employee ? 'PATCH' : 'POST', body: employee ? { ...body, employmentStatus: f.employmentStatus, reason: f.reason || undefined } : body });
            await qc.invalidateQueries({ queryKey: ['employees'] }); if (employee) await qc.invalidateQueries({ queryKey: ['employee', employee.id] }); onClose();
          } catch (err) { setError(err); } finally { setBusy(false); }
        }}>
          <Field id="em-code" label={t('hr.code')}><Input id="em-code" dir="ltr" value={f.code} onChange={set('code')} required /></Field>
          <Field id="em-name" label={t('hr.name')}><Input id="em-name" value={f.fullName} onChange={set('fullName')} required /></Field>
          <Field id="em-pos" label={t('hr.position')}><Input id="em-pos" value={f.position} onChange={set('position')} /></Field>
          <Field id="em-phone" label={t('customers.phone')}><Input id="em-phone" type="tel" dir="ltr" value={f.phone} onChange={set('phone')} /></Field>
          <Field id="em-email" label={t('customers.email')}><Input id="em-email" type="email" dir="ltr" value={f.email} onChange={set('email')} /></Field>
          <Field id="em-date" label={t('hr.employmentDate')}><Input id="em-date" type="date" dir="ltr" value={f.employmentDate} onChange={set('employmentDate')} /></Field>
          <Field id="em-type" label={t('hr.compensationType')}><NativeSelect id="em-type" value={f.compensationType} onChange={set('compensationType')}>{COMPENSATION_TYPES.map((x) => <option key={x} value={x}>{t(`hr.compTypes.${x}`)}</option>)}</NativeSelect></Field>
          {canComp && f.compensationType === 'monthly_salary' && <Field id="em-sal" label={t('hr.baseSalary')}><Input id="em-sal" dir="ltr" inputMode="decimal" value={f.baseSalary} onChange={set('baseSalary')} /></Field>}
          {canComp && f.compensationType === 'hourly_wage' && <Field id="em-hr" label={t('hr.hourlyRate')}><Input id="em-hr" dir="ltr" inputMode="decimal" value={f.hourlyRate} onChange={set('hourlyRate')} /></Field>}
          {canComp && f.compensationType === 'per_event' && <Field id="em-ev" label={t('hr.perEventRate')}><Input id="em-ev" dir="ltr" inputMode="decimal" value={f.perEventRate} onChange={set('perEventRate')} /></Field>}
          <Field id="em-ec" label={t('hr.emergency')}><Input id="em-ec" value={f.emergencyContactName} onChange={set('emergencyContactName')} /></Field>
          <Field id="em-ecp" label={`${t('hr.emergency')} · ${t('customers.phone')}`}><Input id="em-ecp" type="tel" dir="ltr" value={f.emergencyContactPhone} onChange={set('emergencyContactPhone')} /></Field>
          {employee && <Field id="em-st" label={t('hr.status')}><NativeSelect id="em-st" value={f.employmentStatus} onChange={set('employmentStatus')}>{EMPLOYMENT_STATUSES.map((x) => <option key={x} value={x}>{t(`hr.statuses.${x}`)}</option>)}</NativeSelect></Field>}
          {employee && f.employmentStatus !== employee.employmentStatus && <Field id="em-reason" label={t('common.reason')}><Input id="em-reason" value={f.reason} onChange={set('reason')} required minLength={3} /></Field>}
          {error !== null && <div className="sm:col-span-2"><ErrorAlert error={error} /></div>}
          <DialogFooter className="sm:col-span-2"><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface EmployeeDetail { employee: Employee; compensationItems: { id: string; kind: string; name: string; amount: string; isActive: boolean }[]; documents: { id: string; documentType: string; filename: string; expiresOn: string | null; createdAt: string }[]; advances: { id: string; amount: string; repaidAmount: string; issuedOn: string; status: string }[]; leave: { id: string; leaveType: string; startDate: string; endDate: string; status: string }[] }

const fileToBase64 = (file: File) => new Promise<string>((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1] ?? ''); r.onerror = () => reject(r.error); r.readAsDataURL(file); });

export function EmployeeDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { can } = useAuth();
  const { date, money } = useFormat();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['employee', id], queryFn: () => api<EmployeeDetail>(`/api/employees/${id}`) });
  const [editing, setEditing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [advance, setAdvance] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [item, setItem] = useState({ kind: 'allowance', name: '', amount: '' });
  const refresh = () => qc.invalidateQueries({ queryKey: ['employee', id] });
  const [removingItem, setRemovingItem] = useState<{ id: string; name: string } | null>(null);
  if (q.isPending) return <TableSkeleton />;
  if (q.isError) return <ErrorAlert error={q.error} />;
  const e = q.data.employee;
  const rate = e.compensationType === 'monthly_salary' ? e.baseSalary : e.compensationType === 'hourly_wage' ? e.hourlyRate : e.perEventRate;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={`${e.fullName} · ${e.code}`} subtitle={e.position ?? undefined} actions={can('employees.manage') && <Button variant="outline" onClick={() => setEditing(true)}>{t('common.edit')}</Button>} />
      {error !== null && <ErrorAlert error={error} />}
      <Card>
        <CardContent className="grid gap-3 pt-4 text-sm sm:grid-cols-4">
          <div><span className="text-muted-foreground">{t('hr.status')}: </span>{t(`hr.statuses.${e.employmentStatus}`)}</div>
          <div><span className="text-muted-foreground">{t('hr.compensationType')}: </span>{t(`hr.compTypes.${e.compensationType}`)}</div>
          <div data-testid="employee-rate"><span className="text-muted-foreground">{t('hr.baseSalary')}: </span>{e.compensationHidden ? <Badge tone="outline"><Lock className="size-3" /> {t('hr.hidden')}</Badge> : rate ? money(parseMoney(rate)) : '—'}</div>
          <div className="ltr-data">{e.phone ?? ''} {e.userEmail ?? ''}</div>
        </CardContent>
      </Card>
      {!e.compensationHidden && (
        <Card>
          <CardHeader><CardTitle>{t('hr.compItems')}</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3">
            <ul className="text-sm">{q.data.compensationItems.filter((i) => i.isActive).map((i) => <li key={i.id} className="flex items-center gap-2">{t(`hr.${i.kind}`)} · {i.name} · <span className="tabular-nums">{money(parseMoney(i.amount))}</span>{can('employees.compensation.manage') && <Button size="sm" variant="ghost" onClick={() => setRemovingItem({ id: i.id, name: i.name })}>{t('common.remove')}</Button>}</li>)}</ul>
            {can('employees.compensation.manage') && (
              <form className="flex flex-wrap items-end gap-2" onSubmit={async (ev) => { ev.preventDefault(); setError(null); try { await api(`/api/employees/${id}/compensation-items`, { method: 'POST', body: item }); setItem({ kind: 'allowance', name: '', amount: '' }); await refresh(); } catch (err) { setError(err); } }}>
                <NativeSelect className="w-auto" aria-label={t('hr.compItems')} value={item.kind} onChange={(ev) => setItem({ ...item, kind: ev.target.value })}><option value="allowance">{t('hr.allowance')}</option><option value="deduction">{t('hr.deduction')}</option></NativeSelect>
                <Input className="w-48" aria-label={t('hr.name')} placeholder={t('hr.name')} value={item.name} onChange={(ev) => setItem({ ...item, name: ev.target.value })} required />
                <Input className="w-32" aria-label={t('finance.amount')} placeholder={t('finance.amount')} dir="ltr" inputMode="decimal" value={item.amount} onChange={(ev) => setItem({ ...item, amount: ev.target.value })} required />
                <Button type="submit" size="sm"><Plus /> {t('common.add')}</Button>
              </form>
            )}
          </CardContent>
        </Card>
      )}
      {can('employees.documents.view') && (
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2"><CardTitle>{t('hr.documents')}</CardTitle>{can('employees.documents.manage') && <Button size="sm" onClick={() => setUploading(true)}><Upload /> {t('hr.upload')}</Button>}</CardHeader>
          <CardContent className="flex flex-col gap-2">
            <Alert tone="info">{t('hr.privateNote')}</Alert>
            {!q.data.documents.length ? <EmptyState title={t('common.none')} /> : (
              <Table>
                <THead><TR><TH>{t('hr.documentType')}</TH><TH>{t('hr.name')}</TH><TH>{t('hr.expiresOn')}</TH><TH /></TR></THead>
                <TBody>{q.data.documents.map((d) => (
                  <TR key={d.id}>
                    <TD>{d.documentType}</TD><TD className="ltr-data text-xs">{d.filename}</TD><TD>{date(d.expiresOn)}</TD>
                    <TD className="flex gap-1">
                      <AsyncButton size="sm" variant="ghost" action={async () => { setError(null); try { const r = await api<{ url: string }>(`/api/employee-documents/${d.id}/link`, { method: 'POST' }); window.open(r.url, '_blank', 'noopener'); } catch (err) { setError(err); } }}><Download /> {t('hr.download')}</AsyncButton>
                      {can('employees.documents.manage') && <Button size="sm" variant="ghost" onClick={() => setDeleting(d.id)}>{t('common.remove')}</Button>}
                    </TD>
                  </TR>
                ))}</TBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}
      {can('payroll.view') && (
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2"><CardTitle>{t('hr.advances')}</CardTitle>{can('payroll.advances.manage') && <Button size="sm" variant="secondary" onClick={() => setAdvance(true)}>{t('hr.newAdvance')}</Button>}</CardHeader>
          <CardContent>{!q.data.advances.length ? <EmptyState title={t('common.none')} /> : <ul className="text-sm">{q.data.advances.map((a) => <li key={a.id}>{date(a.issuedOn)} · {money(parseMoney(a.amount))} · {t('hr.repaid')}: {money(parseMoney(a.repaidAmount))} · {a.status}</li>)}</ul>}</CardContent>
        </Card>
      )}
      {editing && <EmployeeDialog employee={e} onClose={() => setEditing(false)} />}
      {uploading && <UploadDialog employeeId={id} onClose={() => setUploading(false)} onDone={refresh} />}
      {advance && <AdvanceDialog employeeId={id} onClose={() => setAdvance(false)} onDone={refresh} />}
      <ConfirmDialog open={removingItem !== null} onOpenChange={(o) => !o && setRemovingItem(null)} title={t('hr.removeCompItem')} body={removingItem?.name} tone="danger" confirmLabel={t('common.remove')} onConfirm={async () => { await api(`/api/compensation-items/${removingItem!.id}/deactivate`, { method: 'POST' }); await refresh(); }} />
      <ConfirmDialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)} title={t('common.remove')} tone="danger" requireReason onConfirm={async (reason) => { await api(`/api/employee-documents/${deleting}/delete`, { method: 'POST', body: { reason } }); await refresh(); }} />
    </div>
  );
}

function UploadDialog({ employeeId, onClose, onDone }: { employeeId: string; onClose: () => void; onDone: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const [file, setFile] = useState<File | null>(null);
  const [type, setType] = useState('');
  const [expires, setExpires] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('hr.upload')}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault(); if (!file) return; setBusy(true); setError(null);
          try { await api(`/api/employees/${employeeId}/documents`, { method: 'POST', body: { documentType: type, filename: file.name, mimeType: file.type, contentBase64: await fileToBase64(file), expiresOn: expires || null } }); await onDone(); onClose(); }
          catch (err) { setError(err); } finally { setBusy(false); }
        }}>
          <Field id="doc-type" label={t('hr.documentType')}><Input id="doc-type" value={type} onChange={(e) => setType(e.target.value)} required minLength={2} /></Field>
          <Field id="doc-file" label={t('hr.upload')}><Input id="doc-file" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} required /></Field>
          <Field id="doc-exp" label={t('hr.expiresOn')}><Input id="doc-exp" type="date" dir="ltr" value={expires} onChange={(e) => setExpires(e.target.value)} /></Field>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy} disabled={!file}>{t('hr.upload')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AdvanceDialog({ employeeId, onClose, onDone }: { employeeId: string; onClose: () => void; onDone: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const pm = usePaymentMethods();
  const [f, setF] = useState({ amount: '', paymentMethodId: '', notes: '' });
  const [key] = useState(newKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('hr.newAdvance')}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(null); try { await api('/api/employee-advances', { method: 'POST', body: { idempotencyKey: key, employeeId, ...f } }); await onDone(); onClose(); } catch (err) { setError(err); } finally { setBusy(false); } }}>
          <Field id="adv-a" label={t('finance.amount')}><Input id="adv-a" dir="ltr" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /></Field>
          <Field id="adv-m" label={t('finance.method')}><NativeSelect id="adv-m" value={f.paymentMethodId} onChange={(e) => setF({ ...f, paymentMethodId: e.target.value })} required><option value="">—</option>{pm.data?.methods.map((m) => <option key={m.id} value={m.id}>{m.nameEn} · {m.nameAr}</option>)}</NativeSelect></Field>
          <Field id="adv-n" label={t('customers.notes')}><Input id="adv-n" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
