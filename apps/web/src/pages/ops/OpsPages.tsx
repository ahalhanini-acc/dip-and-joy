import { ASSET_FUNDING, parseMoney } from '@dj/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Wrench } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, Input, NativeSelect } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat, useLocalized } from '@/lib/format';
import { AmountReasonDialog } from '../finance/InvoicesPage';
import { useEmployees } from '../hr/EmployeesPage';
import { LeaveDialog, useLeave } from '../hr/AttendancePage';
import { TaskDialog, TaskList } from './TasksPage';
import { todayInBusinessTz } from '@/lib/dates';
import { AsyncButton } from '@/components/ui/async-button';

interface Vehicle { id: string; code: string; plateNumber: string | null; makeModel: string | null; ownership: string; status: string }
interface Provider { id: string; name: string; phone: string | null; isActive: boolean }
const useTransport = () => useQuery({ queryKey: ['transport'], queryFn: () => api<{ vehicles: Vehicle[]; providers: Provider[] }>('/api/transport') });

// ───────────── Transport ─────────────
export function TransportPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const qc = useQueryClient();
  const q = useTransport();
  const [v, setV] = useState({ code: '', plateNumber: '', makeModel: '', ownership: 'company' });
  const [p, setP] = useState({ name: '', phone: '' });
  const [error, setError] = useState<unknown>(null);
  const save = async (path: string, body: unknown): Promise<boolean> => { setError(null); try { await api(path, { method: 'POST', body }); await qc.invalidateQueries({ queryKey: ['transport'] }); return true; } catch (e) { setError(e); return false; } };
  return (
    <div>
      <PageHeader title={t('ops.transport')} subtitle={t('ops.transportSubtitle')} />
      {error !== null && <ErrorAlert error={error} />}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>{t('ops.vehicles')}</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3">
            {q.isPending ? <TableSkeleton rows={2} /> : q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : !q.data?.vehicles.length ? <EmptyState title={t('common.none')} /> : (
              <Table data-testid="vehicles-table">
                <THead><TR><TH>{t('carts.code')}</TH><TH>{t('ops.plate')}</TH><TH>{t('ops.ownership')}</TH><TH>{t('common.status')}</TH></TR></THead>
                <TBody>{q.data.vehicles.map((x) => <TR key={x.id}><TD className="ltr-data">{x.code}</TD><TD className="ltr-data">{x.plateNumber ?? '—'}<span className="block text-xs text-muted-foreground">{x.makeModel}</span></TD><TD>{t(`ops.owned.${x.ownership}`)}</TD><TD>{can('transportation.vehicles.manage') ? <NativeSelect className="h-8 w-auto" aria-label={t('common.status')} value={x.status} onChange={(e) => save(`/api/vehicles/${x.id}/status`, { status: e.target.value, reason: 'status update' })}>{['available', 'in_use', 'under_maintenance', 'retired'].map((s) => <option key={s} value={s}>{t(`ops.vehicleStatus.${s}`)}</option>)}</NativeSelect> : t(`ops.vehicleStatus.${x.status}`)}</TD></TR>)}</TBody>
              </Table>
            )}
            {can('transportation.vehicles.manage') && (
              <form className="grid gap-2 sm:grid-cols-5 sm:items-end" onSubmit={(e) => { e.preventDefault(); void save('/api/vehicles', v).then((ok) => ok && setV({ code: '', plateNumber: '', makeModel: '', ownership: 'company' })); }}>
                <Input aria-label={t('carts.code')} placeholder={t('carts.code')} dir="ltr" value={v.code} onChange={(e) => setV({ ...v, code: e.target.value })} required />
                <Input aria-label={t('ops.plate')} placeholder={t('ops.plate')} dir="ltr" value={v.plateNumber} onChange={(e) => setV({ ...v, plateNumber: e.target.value })} />
                <Input aria-label={t('ops.makeModel')} placeholder={t('ops.makeModel')} value={v.makeModel} onChange={(e) => setV({ ...v, makeModel: e.target.value })} />
                <NativeSelect aria-label={t('ops.ownership')} value={v.ownership} onChange={(e) => setV({ ...v, ownership: e.target.value })}><option value="company">{t('ops.owned.company')}</option><option value="outsourced">{t('ops.owned.outsourced')}</option></NativeSelect>
                <Button type="submit" size="sm"><Plus /> {t('ops.newVehicle')}</Button>
              </form>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>{t('ops.providers')}</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3">
            {q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : !q.data?.providers.length ? <EmptyState title={t('common.none')} /> : <ul className="text-sm">{q.data.providers.map((x) => <li key={x.id}>{x.name} <span className="ltr-data text-muted-foreground">{x.phone}</span></li>)}</ul>}
            {can('transportation.vehicles.manage') && (
              <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void save('/api/transport-providers', p).then((ok) => ok && setP({ name: '', phone: '' })); }}>
                <Input className="w-48" aria-label={t('hr.name')} placeholder={t('hr.name')} value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} required minLength={2} />
                <Input className="w-40" aria-label={t('customers.phone')} placeholder={t('customers.phone')} dir="ltr" value={p.phone} onChange={(e) => setP({ ...p, phone: e.target.value })} />
                <Button type="submit" size="sm"><Plus /> {t('ops.newProvider')}</Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

// ───────────── Assets ─────────────
interface Asset { id: string; assetCode: string; name: string; categoryAr: string; categoryEn: string; purchaseDate: string; acquisitionCost: string; accumulatedDepreciation: string; bookValue: string; status: string; custodianName: string | null; location: string | null; maintenanceDue: { title: string; nextDueOn: string }[] }

export function AssetsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { money } = useFormat();
  const localized = useLocalized();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['assets'], queryFn: () => api<{ items: Asset[] }>('/api/assets') });
  const cats = useQuery({ queryKey: ['asset-categories'], queryFn: () => api<{ items: { id: string; code: string; nameAr: string; nameEn: string; defaultUsefulLifeMonths: number }[] }>('/api/asset-categories') });
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<Asset | null>(null);
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [cat, setCat] = useState({ code: '', nameAr: '', nameEn: '', defaultUsefulLifeMonths: '60' });
  const [error, setError] = useState<unknown>(null);
  return (
    <div>
      <PageHeader title={t('ops.assets')} subtitle={t('ops.assetsSubtitle')} actions={<div className="flex flex-wrap items-end gap-2">
        {can('assets.depreciation.run') && <><Input className="w-36" type="month" dir="ltr" aria-label={t('ops.month')} value={month} onChange={(e) => setMonth(e.target.value)} /><AsyncButton variant="outline" action={async () => { setError(null); try { const r = await api<{ total: string }>('/api/depreciation-runs', { method: 'POST', body: { periodMonth: month } }); toast.success(t('ops.depreciationDone', { total: money(parseMoney(r.total)) })); await qc.invalidateQueries({ queryKey: ['assets'] }); } catch (e) { setError(e); } }}>{t('ops.runDepreciation')}</AsyncButton></>}
        {can('assets.manage') && <Button onClick={() => setCreating(true)}><Plus /> {t('ops.newAsset')}</Button>}
      </div>} />
      {error !== null && <ErrorAlert error={error} />}
      <Card>
        {q.isPending ? <TableSkeleton /> : q.isError ? <div className="p-4"><ErrorAlert error={q.error} /></div> : !q.data.items.length ? <EmptyState title={t('common.none')} /> : (
          <Table data-testid="assets-table">
            <THead><TR><TH>{t('ops.assetCode')}</TH><TH>{t('hr.name')}</TH><TH>{t('ops.category')}</TH><TH>{t('ops.cost')}</TH><TH>{t('ops.bookValue')}</TH><TH>{t('ops.custodian')}</TH><TH>{t('common.status')}</TH></TR></THead>
            <TBody>{q.data.items.map((a) => (
              <TR key={a.id} className="cursor-pointer" onClick={() => setOpen(a)}>
                <TD className="ltr-data">{a.assetCode}</TD><TD>{a.name} {a.maintenanceDue.length > 0 && <Badge tone="warning"><Wrench className="size-3" /> {t('ops.maintenanceDue')}</Badge>}</TD><TD>{localized({ nameAr: a.categoryAr, nameEn: a.categoryEn })}</TD>
                <TD className="tabular-nums">{money(parseMoney(a.acquisitionCost))}</TD><TD className="tabular-nums">{money(parseMoney(a.bookValue))}</TD><TD>{a.custodianName ?? a.location ?? '—'}</TD>
                <TD><Badge tone={a.status === 'active' ? 'success' : a.status === 'disposed' ? 'outline' : 'warning'}>{t(`ops.assetStatus.${a.status}`)}</Badge></TD>
              </TR>
            ))}</TBody>
          </Table>
        )}
      </Card>
      {can('assets.manage') && (
        <Card className="mt-4">
          <CardHeader><CardTitle className="text-base">{t('ops.newCategory')}</CardTitle></CardHeader>
          <CardContent>
            <form className="flex flex-wrap gap-2" onSubmit={async (e) => { e.preventDefault(); setError(null); try { await api('/api/asset-categories', { method: 'POST', body: { ...cat, defaultUsefulLifeMonths: Number(cat.defaultUsefulLifeMonths) } }); await qc.invalidateQueries({ queryKey: ['asset-categories'] }); setCat({ code: '', nameAr: '', nameEn: '', defaultUsefulLifeMonths: '60' }); } catch (err) { setError(err); } }}>
              <Input className="w-32" aria-label={t('carts.code')} placeholder={t('carts.code')} dir="ltr" value={cat.code} onChange={(e) => setCat({ ...cat, code: e.target.value })} required />
              <Input className="w-40" aria-label={t('carts.nameAr')} placeholder={t('carts.nameAr')} value={cat.nameAr} onChange={(e) => setCat({ ...cat, nameAr: e.target.value })} required />
              <Input className="w-40" aria-label={t('carts.nameEn')} placeholder={t('carts.nameEn')} dir="ltr" value={cat.nameEn} onChange={(e) => setCat({ ...cat, nameEn: e.target.value })} required />
              <Input className="w-28" aria-label={t('ops.life')} placeholder={t('ops.life')} dir="ltr" inputMode="numeric" value={cat.defaultUsefulLifeMonths} onChange={(e) => setCat({ ...cat, defaultUsefulLifeMonths: e.target.value })} />
              <Button type="submit" size="sm"><Plus /> {t('common.add')}</Button>
            </form>
            <p className="mt-2 text-xs text-muted-foreground">{cats.data?.items.map((c) => `${localized(c)} (${c.defaultUsefulLifeMonths})`).join(' · ')}</p>
          </CardContent>
        </Card>
      )}
      {creating && <AssetDialog categories={cats.data?.items ?? []} onClose={() => setCreating(false)} />}
      {open && <AssetDetail asset={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function AssetDialog({ categories, onClose }: { categories: { id: string; nameAr: string; nameEn: string; defaultUsefulLifeMonths: number }[]; onClose: () => void }) {
  const { t } = useTranslation();
  const localized = useLocalized();
  const qc = useQueryClient();
  const emps = useEmployees();
  const [f, setF] = useState({ assetCode: '', name: '', categoryId: '', purchaseDate: todayInBusinessTz(), acquisitionCost: '', residualValue: '0', usefulLifeMonths: '', custodianEmployeeId: '', location: '', funding: 'opening_balance_equity' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('ops.newAsset')} className="max-w-2xl">
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(null); try { await api('/api/assets', { method: 'POST', body: { ...f, usefulLifeMonths: f.usefulLifeMonths ? Number(f.usefulLifeMonths) : undefined, custodianEmployeeId: f.custodianEmployeeId || null } }); await qc.invalidateQueries({ queryKey: ['assets'] }); onClose(); } catch (err) { setError(err); } finally { setBusy(false); } }}>
          <Field id="as-code" label={t('ops.assetCode')}><Input id="as-code" dir="ltr" value={f.assetCode} onChange={set('assetCode')} required /></Field>
          <Field id="as-name" label={t('hr.name')}><Input id="as-name" value={f.name} onChange={set('name')} required /></Field>
          <Field id="as-cat" label={t('ops.category')}><NativeSelect id="as-cat" value={f.categoryId} onChange={set('categoryId')} required><option value="">—</option>{categories.map((c) => <option key={c.id} value={c.id}>{localized(c)}</option>)}</NativeSelect></Field>
          <Field id="as-date" label={t('ops.purchaseDate')}><Input id="as-date" type="date" dir="ltr" value={f.purchaseDate} onChange={set('purchaseDate')} /></Field>
          <Field id="as-cost" label={t('ops.cost')}><Input id="as-cost" dir="ltr" inputMode="decimal" value={f.acquisitionCost} onChange={set('acquisitionCost')} required /></Field>
          <Field id="as-res" label={t('ops.residual')}><Input id="as-res" dir="ltr" inputMode="decimal" value={f.residualValue} onChange={set('residualValue')} /></Field>
          <Field id="as-life" label={t('ops.life')}><Input id="as-life" dir="ltr" inputMode="numeric" value={f.usefulLifeMonths} onChange={set('usefulLifeMonths')} /></Field>
          <Field id="as-fund" label={t('ops.funding')}><NativeSelect id="as-fund" value={f.funding} onChange={set('funding')}>{ASSET_FUNDING.map((x) => <option key={x} value={x}>{t(`ops.fundings.${x}`)}</option>)}</NativeSelect></Field>
          <Field id="as-cust" label={t('ops.custodian')}><NativeSelect id="as-cust" value={f.custodianEmployeeId} onChange={set('custodianEmployeeId')}><option value="">—</option>{emps.data?.items.map((x) => <option key={x.id} value={x.id}>{x.fullName}</option>)}</NativeSelect></Field>
          <Field id="as-loc" label={t('ops.location')}><Input id="as-loc" value={f.location} onChange={set('location')} /></Field>
          {error !== null && <div className="sm:col-span-2"><ErrorAlert error={error} /></div>}
          <DialogFooter className="sm:col-span-2"><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AssetDetail({ asset, onClose }: { asset: Asset; onClose: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { date, dateTime, money } = useFormat();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['asset', asset.id], queryFn: () => api<{ maintenance: { id: string; kind: string; description: string; reportedAt: string; completedAt: string | null; cost: string }[]; depreciation: { e: { amount: string }; month: string }[] }>(`/api/assets/${asset.id}`) });
  const [m, setM] = useState({ kind: 'corrective', description: '', vendor: '', cost: '0', completed: false });
  const [disposing, setDisposing] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['asset', asset.id] }), qc.invalidateQueries({ queryKey: ['assets'] })]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`${asset.assetCode} · ${asset.name}`} className="max-w-3xl">
        <div className="grid gap-2 text-sm sm:grid-cols-4">
          <div><span className="text-muted-foreground">{t('ops.cost')}: </span>{money(parseMoney(asset.acquisitionCost))}</div>
          <div><span className="text-muted-foreground">{t('ops.accumulated')}: </span>{money(parseMoney(asset.accumulatedDepreciation))}</div>
          <div><span className="text-muted-foreground">{t('ops.bookValue')}: </span>{money(parseMoney(asset.bookValue))}</div>
          <div><span className="text-muted-foreground">{t('ops.purchaseDate')}: </span>{date(asset.purchaseDate)}</div>
        </div>
        {error !== null && <ErrorAlert error={error} />}
        <div className="flex flex-col gap-2">
          <span className="font-semibold">{t('ops.maintenance')}</span>
          {q.data?.maintenance.map((r) => <div key={r.id} className="flex flex-wrap items-center gap-2 text-sm">{t(`ops.kinds.${r.kind}`)} · {r.description} · {money(parseMoney(r.cost))} · {dateTime(r.reportedAt)} {r.completedAt ? <Badge tone="success">{t('ops.completed')}</Badge> : can('assets.maintenance.manage') && <AsyncButton size="sm" variant="ghost" action={async () => { await api(`/api/maintenance-records/${r.id}/complete`, { method: 'POST' }); await refresh(); }}>{t('ops.complete')}</AsyncButton>}</div>)}
          {can('assets.maintenance.manage') && asset.status !== 'disposed' && (
            <form className="grid gap-2 sm:grid-cols-[8rem_1fr_8rem_6rem_auto] sm:items-center" onSubmit={async (e) => { e.preventDefault(); setError(null); try { await api(`/api/assets/${asset.id}/maintenance`, { method: 'POST', body: m }); setM({ ...m, description: '' }); await refresh(); } catch (err) { setError(err); } }}>
              <NativeSelect aria-label={t('ops.kind')} value={m.kind} onChange={(e) => setM({ ...m, kind: e.target.value })}>{['preventive', 'corrective', 'damage_repair'].map((k) => <option key={k} value={k}>{t(`ops.kinds.${k}`)}</option>)}</NativeSelect>
              <Input aria-label={t('finance.description')} placeholder={t('finance.description')} value={m.description} onChange={(e) => setM({ ...m, description: e.target.value })} required minLength={3} />
              <Input aria-label={t('ops.vendor')} placeholder={t('ops.vendor')} value={m.vendor} onChange={(e) => setM({ ...m, vendor: e.target.value })} />
              <Input aria-label={t('ops.cost')} dir="ltr" inputMode="decimal" value={m.cost} onChange={(e) => setM({ ...m, cost: e.target.value })} />
              <Button type="submit" size="sm"><Wrench /> {t('ops.recordMaintenance')}</Button>
            </form>
          )}
        </div>
        {q.data && q.data.depreciation.length > 0 && <p className="text-xs text-muted-foreground">{q.data.depreciation.map((d) => `${d.month.slice(0, 7)}: ${money(parseMoney(d.e.amount))}`).join(' · ')}</p>}
        <DialogFooter>{can('assets.dispose') && asset.status !== 'disposed' && <Button variant="outline" onClick={() => setDisposing(true)}>{t('ops.dispose')}</Button>}</DialogFooter>
        {disposing && <AmountReasonDialog title={t('ops.dispose')} max="0" onClose={() => setDisposing(false)} submit={async (proceeds, reason) => { await api(`/api/assets/${asset.id}/dispose`, { method: 'POST', body: { proceeds, reason, disposedOn: todayInBusinessTz() } }); toast.success(t('ops.disposeSent')); }} />}
      </DialogContent>
    </Dialog>
  );
}

// ───────────── Order panel: staff + transport ─────────────
export function OrderCrew({ orderId, terminal }: { orderId: string; terminal: boolean }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { dateTime } = useFormat();
  const qc = useQueryClient();
  const staff = useQuery({ queryKey: ['order-staff', orderId], queryFn: () => api<{ items: { id: string; employeeName: string; employeeCode: string; assignmentRole: string }[] }>(`/api/orders/${orderId}/assignments`), enabled: can('assignments.view') });
  const transport = useQuery({ queryKey: ['order-transport', orderId], queryFn: () => api<{ items: { id: string; vehicleCode: string | null; providerName: string | null; driverName: string | null; plannedDepartureAt: string | null; plannedReturnAt: string | null }[] }>(`/api/orders/${orderId}/transport`), enabled: can('transportation.view') });
  const emps = useEmployees(can('assignments.manage') && can('employees.view'));
  const fleet = useQuery({ queryKey: ['transport'], queryFn: () => api<{ vehicles: Vehicle[]; providers: Provider[] }>('/api/transport'), enabled: can('transportation.manage') });
  const [a, setA] = useState({ employeeId: '', assignmentRole: 'server' });
  const [tr, setTr] = useState({ vehicleId: '', driverEmployeeId: '' });
  const [cancel, setCancel] = useState<{ kind: 'staff' | 'transport'; id: string } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['order-staff', orderId] }), qc.invalidateQueries({ queryKey: ['order-transport', orderId] })]);
  if (!can('assignments.view') && !can('transportation.view')) return null;
  return (
    <Card>
      <CardHeader><CardTitle>{t('hr.assignments')} · {t('ops.orderTransport')}</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {error !== null && <ErrorAlert error={error} />}
        {can('assignments.view') && <ul data-testid="order-staff">{staff.data?.items.map((s) => <li key={s.id} className="flex items-center gap-2">{s.employeeName} <span className="ltr-data text-xs text-muted-foreground">{s.employeeCode}</span> · {s.assignmentRole}{can('assignments.manage') && !terminal && <Button size="sm" variant="ghost" onClick={() => setCancel({ kind: 'staff', id: s.id })}>{t('common.remove')}</Button>}</li>)}</ul>}
        {can('assignments.manage') && can('employees.view') && !terminal && (
          <form className="flex flex-wrap gap-2" onSubmit={async (e) => { e.preventDefault(); setError(null); try { await api(`/api/orders/${orderId}/assignments`, { method: 'POST', body: a }); await refresh(); } catch (err) { setError(err); } }}>
            <NativeSelect className="w-auto" aria-label={t('hr.name')} value={a.employeeId} onChange={(e) => setA({ ...a, employeeId: e.target.value })} required><option value="">{t('hr.assign')}…</option>{emps.data?.items.filter((x) => x.employmentStatus === 'active').map((x) => <option key={x.id} value={x.id}>{x.code} · {x.fullName}</option>)}</NativeSelect>
            <Input className="w-36" aria-label={t('hr.role')} value={a.assignmentRole} onChange={(e) => setA({ ...a, assignmentRole: e.target.value })} required minLength={2} />
            <Button type="submit" size="sm"><Plus /> {t('hr.assign')}</Button>
          </form>
        )}
        {can('transportation.view') && <ul data-testid="order-transport">{transport.data?.items.map((x) => <li key={x.id} className="flex flex-wrap items-center gap-2">{x.vehicleCode ?? x.providerName ?? '—'} · {x.driverName ?? '—'} · {dateTime(x.plannedDepartureAt)} → {dateTime(x.plannedReturnAt)}{can('transportation.manage') && !terminal && <Button size="sm" variant="ghost" onClick={() => setCancel({ kind: 'transport', id: x.id })}>{t('common.remove')}</Button>}</li>)}</ul>}
        {can('transportation.manage') && !terminal && (
          <form className="flex flex-wrap gap-2" onSubmit={async (e) => { e.preventDefault(); setError(null); try { await api(`/api/orders/${orderId}/transport`, { method: 'POST', body: { vehicleId: tr.vehicleId || null, driverEmployeeId: tr.driverEmployeeId || null } }); await refresh(); } catch (err) { setError(err); } }}>
            <NativeSelect className="w-auto" aria-label={t('ops.vehicle')} value={tr.vehicleId} onChange={(e) => setTr({ ...tr, vehicleId: e.target.value })}><option value="">{t('ops.vehicle')}…</option>{fleet.data?.vehicles.filter((v) => v.status === 'available' || v.status === 'in_use').map((v) => <option key={v.id} value={v.id}>{v.code} {v.plateNumber ?? ''}</option>)}</NativeSelect>
            {can('employees.view') && <NativeSelect className="w-auto" aria-label={t('ops.driver')} value={tr.driverEmployeeId} onChange={(e) => setTr({ ...tr, driverEmployeeId: e.target.value })}><option value="">{t('ops.driver')}…</option>{emps.data?.items.map((x) => <option key={x.id} value={x.id}>{x.fullName}</option>)}</NativeSelect>}
            <Button type="submit" size="sm" variant="secondary">{t('ops.assignVehicle')}</Button>
          </form>
        )}
      </CardContent>
      <ConfirmDialog open={cancel !== null} onOpenChange={(o) => !o && setCancel(null)} title={t('common.remove')} requireReason onConfirm={async (reason) => { await api(cancel!.kind === 'staff' ? `/api/assignments/${cancel!.id}/cancel` : `/api/transport-assignments/${cancel!.id}/cancel`, { method: 'POST', body: { reason } }); await refresh(); }} />
    </Card>
  );
}

// ───────────── My work (crew self-service) ─────────────
export function MyWorkPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { dateTime, date } = useFormat();
  const mine = useQuery({ queryKey: ['my-assignments'], queryFn: () => api<{ items: { id: string; orderId: string; role: string; reference: string; status: string; start: string; venue: string | null; city: string | null }[] }>('/api/me/assignments') });
  const leave = useLeave();
  const [requesting, setRequesting] = useState(false);
  const [creatingTask, setCreatingTask] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const attend = async (kind: 'check-in' | 'check-out') => { setError(null); try { await api(`/api/me/attendance/${kind}`, { method: 'POST' }); setMsg(kind === 'check-in' ? t('hr.checkIn') : t('hr.checkOut')); } catch (e) { setError(e); } };
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('hr.myWork')} subtitle={t('hr.myWorkSubtitle')} />
      {error !== null && <ErrorAlert error={error} />}
      {can('attendance.record_own') && <div className="flex gap-2"><Button onClick={() => attend('check-in')}>{t('hr.checkIn')}</Button><Button variant="outline" onClick={() => attend('check-out')}>{t('hr.checkOut')}</Button>{msg && <Badge tone="success">{msg} ✓</Badge>}</div>}
      <Card>
        <CardHeader><CardTitle>{t('hr.myAssignments')}</CardTitle></CardHeader>
        <CardContent>{mine.isError ? <ErrorAlert error={mine.error} onRetry={() => void mine.refetch()} /> : !mine.data?.items.length ? <EmptyState title={t('common.none')} /> : <ul className="flex flex-col gap-1 text-sm">{mine.data.items.map((x) => <li key={x.id}><span className="ltr-data font-medium">{x.reference}</span> · {dateTime(x.start)} · {[x.venue, x.city].filter(Boolean).join(' · ')} · {x.role}</li>)}</ul>}</CardContent>
      </Card>
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2"><CardTitle>{t('tasks.mine')}</CardTitle>{can('tasks.create') && <Button size="sm" onClick={() => setCreatingTask(true)}><Plus /> {t('tasks.new')}</Button>}</CardHeader>
        <TaskList scope="mine" />
      </Card>
      {can('leave.request') && (
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2"><CardTitle>{t('hr.leave')}</CardTitle><Button size="sm" variant="secondary" onClick={() => setRequesting(true)}>{t('hr.requestLeave')}</Button></CardHeader>
          <CardContent>{leave.isError ? <ErrorAlert error={leave.error} onRetry={() => void leave.refetch()} /> : !leave.data?.items.length ? <EmptyState title={t('common.none')} /> : <ul className="text-sm">{leave.data.items.map((l) => <li key={l.id}>{t(`hr.leaveTypes.${l.leaveType}`)} · {date(l.startDate)} – {date(l.endDate)} · {t(`hr.requestStatus.${l.status}`)}</li>)}</ul>}</CardContent>
        </Card>
      )}
      {requesting && <LeaveDialog onClose={() => setRequesting(false)} />}
      {creatingTask && <TaskDialog onClose={() => setCreatingTask(false)} />}
    </div>
  );
}
