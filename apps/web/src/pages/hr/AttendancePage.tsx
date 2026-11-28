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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat } from '@/lib/format';
import { useEmployees } from './EmployeesPage';
import { todayInBusinessTz } from '@/lib/dates';
import { AsyncButton } from '@/components/ui/async-button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';

export interface Leave { id: string; employeeId: string; employeeName: string; leaveType: string; startDate: string; endDate: string; status: string; reason: string | null }
export const useLeave = () => useQuery({ queryKey: ['leave'], queryFn: () => api<{ items: Leave[] }>('/api/leave-requests') });

export function AttendancePage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  return (
    <div>
      <PageHeader title={t('nav.attendance')} subtitle={t('hr.attendanceSubtitle')} />
      <Card>
        <Tabs defaultValue={can('attendance.view') ? 'attendance' : 'leave'}>
          <TabsList className="px-2">
            {can('attendance.view') && <TabsTrigger value="attendance">{t('hr.attendance')}</TabsTrigger>}
            <TabsTrigger value="leave">{t('hr.leave')}</TabsTrigger>
          </TabsList>
          {can('attendance.view') && <TabsContent value="attendance"><AttendanceTab /></TabsContent>}
          <TabsContent value="leave"><LeaveTab /></TabsContent>
        </Tabs>
      </Card>
    </div>
  );
}

function AttendanceTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { date, time } = useFormat();
  const q = useQuery({ queryKey: ['attendance'], queryFn: () => api<{ items: { id: string; employeeName: string; employeeCode: string; workDate: string; checkInAt: string | null; checkOutAt: string | null; hours: string | null; source: string }[] }>('/api/attendance') });
  const [recording, setRecording] = useState(false);
  return (
    <div>
      {can('attendance.manage') && <div className="flex justify-end p-4"><Button onClick={() => setRecording(true)}><Plus /> {t('hr.recordAttendance')}</Button></div>}
      {q.isPending ? <TableSkeleton /> : q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : !q.data?.items.length ? <EmptyState title={t('common.none')} /> : (
        <Table>
          <THead><TR><TH>{t('hr.workDate')}</TH><TH>{t('hr.name')}</TH><TH>{t('hr.checkIn')}</TH><TH>{t('hr.checkOut')}</TH><TH>{t('hr.hours')}</TH></TR></THead>
          <TBody>{q.data.items.map((a) => <TR key={a.id}><TD>{date(a.workDate)}</TD><TD>{a.employeeName} <span className="ltr-data text-xs text-muted-foreground">{a.employeeCode}</span></TD><TD>{time(a.checkInAt)}</TD><TD>{time(a.checkOutAt)}</TD><TD className="ltr-data">{a.hours ?? '—'}</TD></TR>)}</TBody>
        </Table>
      )}
      {recording && <RecordDialog onClose={() => setRecording(false)} />}
    </div>
  );
}

function RecordDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const emps = useEmployees();
  const [f, setF] = useState({ employeeId: '', workDate: todayInBusinessTz(), checkIn: '', checkOut: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const iso = (time: string) => (time ? new Date(`${f.workDate}T${time}:00`).toISOString() : null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('hr.recordAttendance')}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(null); try { await api('/api/attendance', { method: 'POST', body: { employeeId: f.employeeId, workDate: f.workDate, checkInAt: iso(f.checkIn), checkOutAt: iso(f.checkOut) } }); await qc.invalidateQueries({ queryKey: ['attendance'] }); onClose(); } catch (err) { setError(err); } finally { setBusy(false); } }}>
          <Field id="at-emp" label={t('hr.name')}><NativeSelect id="at-emp" value={f.employeeId} onChange={(e) => setF({ ...f, employeeId: e.target.value })} required><option value="">—</option>{emps.data?.items.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.fullName}</option>)}</NativeSelect></Field>
          <Field id="at-date" label={t('hr.workDate')}><Input id="at-date" type="date" dir="ltr" value={f.workDate} onChange={(e) => setF({ ...f, workDate: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field id="at-in" label={t('hr.checkIn')}><Input id="at-in" type="time" dir="ltr" value={f.checkIn} onChange={(e) => setF({ ...f, checkIn: e.target.value })} /></Field>
            <Field id="at-out" label={t('hr.checkOut')}><Input id="at-out" type="time" dir="ltr" value={f.checkOut} onChange={(e) => setF({ ...f, checkOut: e.target.value })} /></Field>
          </div>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function LeaveTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { date } = useFormat();
  const qc = useQueryClient();
  const q = useLeave();
  const [requesting, setRequesting] = useState(false);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const decide = async (id: string, decision: 'approve' | 'reject') => { setError(null); try { await api(`/api/leave-requests/${id}/decide`, { method: 'POST', body: { decision } }); await qc.invalidateQueries({ queryKey: ['leave'] }); } catch (e) { setError(e); } };
  return (
    <div>
      {can('leave.request') && <div className="flex justify-end p-4"><Button onClick={() => setRequesting(true)}><Plus /> {t('hr.requestLeave')}</Button></div>}
      {error !== null && <div className="px-4"><ErrorAlert error={error} /></div>}
      {q.isPending ? <TableSkeleton /> : q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : !q.data?.items.length ? <EmptyState title={t('common.none')} /> : (
        <Table>
          <THead><TR><TH>{t('hr.name')}</TH><TH>{t('hr.leaveType')}</TH><TH>{t('hr.from')}</TH><TH>{t('hr.to')}</TH><TH>{t('hr.status')}</TH><TH /></TR></THead>
          <TBody>{q.data.items.map((l) => (
            <TR key={l.id}>
              <TD>{l.employeeName}</TD><TD>{t(`hr.leaveTypes.${l.leaveType}`)}</TD><TD>{date(l.startDate)}</TD><TD>{date(l.endDate)}</TD>
              <TD><Badge tone={l.status === 'approved' ? 'success' : l.status === 'pending' ? 'warning' : 'outline'}>{t(`hr.requestStatus.${l.status}`)}</Badge></TD>
              <TD className="flex gap-1">{l.status === 'pending' && can('leave.approve') && <><AsyncButton size="sm" action={() => decide(l.id, 'approve')}>{t('hr.approve')}</AsyncButton><Button size="sm" variant="outline" onClick={() => setRejecting(l.id)}>{t('hr.reject')}</Button></>}</TD>
            </TR>
          ))}</TBody>
        </Table>
      )}
      {requesting && <LeaveDialog onClose={() => setRequesting(false)} />}
      <ConfirmDialog open={rejecting !== null} onOpenChange={(o) => !o && setRejecting(null)} title={t('hr.reject')} tone="danger" requireReason confirmLabel={t('hr.reject')} onConfirm={async (reason) => { await api(`/api/leave-requests/${rejecting}/decide`, { method: 'POST', body: { decision: 'reject', notes: reason } }); await qc.invalidateQueries({ queryKey: ['leave'] }); }} />
    </div>
  );
}

export function LeaveDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const qc = useQueryClient();
  const emps = useEmployees(can('employees.manage'));
  const [f, setF] = useState({ employeeId: '', leaveType: 'annual', startDate: '', endDate: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('hr.requestLeave')}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(null); try { await api('/api/leave-requests', { method: 'POST', body: { ...f, employeeId: f.employeeId || undefined, reason: f.reason || undefined } }); await qc.invalidateQueries({ queryKey: ['leave'] }); onClose(); } catch (err) { setError(err); } finally { setBusy(false); } }}>
          {can('employees.manage') && <Field id="lv-emp" label={t('hr.name')}><NativeSelect id="lv-emp" value={f.employeeId} onChange={(e) => setF({ ...f, employeeId: e.target.value })}><option value="">{t('hr.myWork')}</option>{emps.data?.items.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.fullName}</option>)}</NativeSelect></Field>}
          <Field id="lv-type" label={t('hr.leaveType')}><NativeSelect id="lv-type" value={f.leaveType} onChange={(e) => setF({ ...f, leaveType: e.target.value })}>{['annual', 'sick', 'unpaid', 'other'].map((x) => <option key={x} value={x}>{t(`hr.leaveTypes.${x}`)}</option>)}</NativeSelect></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field id="lv-from" label={t('hr.from')}><Input id="lv-from" type="date" dir="ltr" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} required /></Field>
            <Field id="lv-to" label={t('hr.to')}><Input id="lv-to" type="date" dir="ltr" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} required /></Field>
          </div>
          <Field id="lv-r" label={t('common.reason')}><Input id="lv-r" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
