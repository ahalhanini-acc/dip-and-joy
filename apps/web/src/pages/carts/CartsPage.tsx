import { useQuery, useQueryClient } from '@tanstack/react-query';
import { History, Plus, Wrench } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DateTimeInput } from '@/components/data/DateTimeInput';
import { StatusBadge } from '@/components/data/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, Input, NativeSelect, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat, useLocalized } from '@/lib/format';
import { CART_UNIT_STATUSES } from '@dj/shared';

interface CartTypeRow { id: string; code: string; nameAr: string; nameEn: string; descriptionAr: string | null; descriptionEn: string | null; setupMinutes: number; cleanupMinutes: number; defaultServiceMinutes: number; defaultStaffCount: number; isActive: boolean }
interface UnitRow { id: string; assetCode: string; cartTypeId: string; serialNumber: string | null; status: string; condition: string | null; currentLocation: string | null; cartType: { nameAr: string; nameEn: string } }

export function CartsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  return (
    <div>
      <PageHeader title={t('carts.title')} subtitle={t('carts.subtitle')} />
      <Card>
        <Tabs defaultValue={can('carts.units.view') ? 'units' : 'types'}>
          <TabsList className="px-2">
            {can('carts.units.view') && <TabsTrigger value="units">{t('carts.units')}</TabsTrigger>}
            {can('carts.types.view') && <TabsTrigger value="types">{t('carts.types')}</TabsTrigger>}
          </TabsList>
          {can('carts.units.view') && <TabsContent value="units"><UnitsTab /></TabsContent>}
          {can('carts.types.view') && <TabsContent value="types"><TypesTab /></TabsContent>}
        </Tabs>
      </Card>
    </div>
  );
}

function TypesTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const localized = useLocalized();
  const q = useQuery({ queryKey: ['cart-types'], queryFn: () => api<{ items: CartTypeRow[] }>('/api/cart-types') });
  const [editing, setEditing] = useState<Partial<CartTypeRow> | null>(null);
  return (
    <div>
      {can('carts.types.manage') && <div className="flex justify-end p-4"><Button onClick={() => setEditing({ isActive: true, setupMinutes: 60, cleanupMinutes: 60, defaultServiceMinutes: 120, defaultStaffCount: 1 })}><Plus /> {t('carts.newType')}</Button></div>}
      {q.isPending ? <TableSkeleton /> : q.isError ? <div className="p-4"><ErrorAlert error={q.error} /></div> : q.data.items.length === 0 ? <EmptyState title={t('carts.empty')} /> : (
        <Table>
          <THead><TR><TH>{t('carts.code')}</TH><TH>{t('customers.name')}</TH><TH>{t('carts.setupMinutes')}</TH><TH>{t('carts.cleanupMinutes')}</TH><TH>{t('carts.serviceMinutes')}</TH><TH>{t('common.status')}</TH><TH /></TR></THead>
          <TBody>
            {q.data.items.map((x) => (
              <TR key={x.id}>
                <TD className="ltr-data text-muted-foreground">{x.code}</TD>
                <TD className="font-medium">{localized(x)}</TD>
                <TD>{x.setupMinutes}</TD><TD>{x.cleanupMinutes}</TD><TD>{x.defaultServiceMinutes}</TD>
                <TD>{x.isActive ? <Badge tone="success">{t('carts.active')}</Badge> : <Badge tone="outline">{t('users.status.inactive')}</Badge>}</TD>
                <TD>{can('carts.types.manage') && <Button size="sm" variant="ghost" onClick={() => setEditing(x)}>{t('common.edit')}</Button>}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      {editing && <TypeDialog value={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function TypeDialog({ value, onClose }: { value: Partial<CartTypeRow>; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [f, setF] = useState(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const num = (k: keyof CartTypeRow) => (e: { target: { value: string } }) => setF({ ...f, [k]: Number(e.target.value) });
  const str = (k: keyof CartTypeRow) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={value.id ? t('common.edit') : t('carts.newType')} className="max-w-2xl">
        <form className="flex flex-col gap-4" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError(null);
          try {
            const { id, ...body } = f;
            await api(id ? `/api/cart-types/${id}` : '/api/cart-types', { method: id ? 'PATCH' : 'POST', body: { code: body.code, nameAr: body.nameAr, nameEn: body.nameEn, descriptionAr: body.descriptionAr ?? '', descriptionEn: body.descriptionEn ?? '', setupMinutes: body.setupMinutes, cleanupMinutes: body.cleanupMinutes, defaultServiceMinutes: body.defaultServiceMinutes, defaultStaffCount: body.defaultStaffCount, isActive: body.isActive } });
            await qc.invalidateQueries({ queryKey: ['cart-types'] }); onClose();
          } catch (err) { setError(err); } finally { setBusy(false); }
        }}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="ct-code" label={t('carts.code')}><Input id="ct-code" dir="ltr" value={f.code ?? ''} onChange={str('code')} required pattern="[a-z0-9_-]+" /></Field>
            <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" className="size-4 accent-berry" checked={!!f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} />{t('carts.active')}</label>
            <Field id="ct-ar" label={t('carts.nameAr')}><Input id="ct-ar" dir="rtl" value={f.nameAr ?? ''} onChange={str('nameAr')} required /></Field>
            <Field id="ct-en" label={t('carts.nameEn')}><Input id="ct-en" dir="ltr" value={f.nameEn ?? ''} onChange={str('nameEn')} required /></Field>
            <Field id="ct-setup" label={t('carts.setupMinutes')}><Input id="ct-setup" type="number" min={0} dir="ltr" value={f.setupMinutes ?? 0} onChange={num('setupMinutes')} /></Field>
            <Field id="ct-clean" label={t('carts.cleanupMinutes')}><Input id="ct-clean" type="number" min={0} dir="ltr" value={f.cleanupMinutes ?? 0} onChange={num('cleanupMinutes')} /></Field>
            <Field id="ct-svc" label={t('carts.serviceMinutes')}><Input id="ct-svc" type="number" min={15} dir="ltr" value={f.defaultServiceMinutes ?? 120} onChange={num('defaultServiceMinutes')} /></Field>
            <Field id="ct-staff" label={t('carts.staffCount')}><Input id="ct-staff" type="number" min={0} dir="ltr" value={f.defaultStaffCount ?? 1} onChange={num('defaultStaffCount')} /></Field>
            <Field id="ct-dar" label={t('carts.descriptionAr')} className="sm:col-span-2"><Textarea id="ct-dar" dir="rtl" value={f.descriptionAr ?? ''} onChange={str('descriptionAr')} /></Field>
            <Field id="ct-den" label={t('carts.descriptionEn')} className="sm:col-span-2"><Textarea id="ct-den" dir="ltr" value={f.descriptionEn ?? ''} onChange={str('descriptionEn')} /></Field>
          </div>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function UnitsTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const localized = useLocalized();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['cart-units'], queryFn: () => api<{ items: UnitRow[] }>('/api/cart-units') });
  const types = useQuery({ queryKey: ['cart-types'], queryFn: () => api<{ items: CartTypeRow[] }>('/api/cart-types') });
  const [creating, setCreating] = useState(false);
  const [statusFor, setStatusFor] = useState<UnitRow | null>(null);
  const [statusTo, setStatusTo] = useState('');
  const [historyFor, setHistoryFor] = useState<UnitRow | null>(null);
  const [blockFor, setBlockFor] = useState<UnitRow | null>(null);
  return (
    <div>
      {can('carts.units.manage') && <div className="flex justify-end p-4"><Button onClick={() => setCreating(true)} disabled={!types.data?.items.length}><Plus /> {t('carts.newUnit')}</Button></div>}
      {q.isPending ? <TableSkeleton /> : q.isError ? <div className="p-4"><ErrorAlert error={q.error} /></div> : q.data.items.length === 0 ? <EmptyState title={t('carts.empty')} /> : (
        <Table data-testid="cart-units-table">
          <THead><TR><TH>{t('carts.assetCode')}</TH><TH>{t('orders.cartType')}</TH><TH>{t('carts.status')}</TH><TH>{t('carts.location')}</TH><TH>{t('common.actions')}</TH></TR></THead>
          <TBody>
            {q.data.items.map((u) => (
              <TR key={u.id}>
                <TD className="ltr-data font-medium">{u.assetCode}</TD>
                <TD>{localized(u.cartType)}</TD>
                <TD><StatusBadge kind="cartUnit" status={u.status} /></TD>
                <TD className="text-muted-foreground">{u.currentLocation ?? '—'}</TD>
                <TD className="flex flex-wrap gap-1">
                  {can('carts.units.change_status') && u.status !== 'retired' && <Button size="sm" variant="ghost" onClick={() => { setStatusFor(u); setStatusTo(''); }}>{t('carts.changeStatus')}</Button>}
                  {can('reservations.create') && <Button size="icon-sm" variant="ghost" aria-label={t('carts.block')} onClick={() => setBlockFor(u)}><Wrench /></Button>}
                  <Button size="icon-sm" variant="ghost" aria-label={t('carts.history')} onClick={() => setHistoryFor(u)}><History /></Button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      {creating && <UnitDialog types={types.data?.items ?? []} onClose={() => setCreating(false)} />}
      <ConfirmDialog
        open={statusFor !== null}
        onOpenChange={(o) => !o && setStatusFor(null)}
        title={`${t('carts.changeStatus')} · ${statusFor?.assetCode ?? ''}`}
        requireReason
        onConfirm={async (reason) => { if (!statusTo) throw new Error('VALIDATION_FAILED'); await api(`/api/cart-units/${statusFor!.id}/status`, { method: 'POST', body: { to: statusTo, reason } }); await qc.invalidateQueries({ queryKey: ['cart-units'] }); }}
      >
        <Field id="cu-status" label={t('carts.status')}>
          <NativeSelect id="cu-status" value={statusTo} onChange={(e) => setStatusTo(e.target.value)}>
            <option value="">—</option>
            {CART_UNIT_STATUSES.filter((s) => s !== statusFor?.status).map((s) => <option key={s} value={s}>{t(`status.cartUnit.${s}`)}</option>)}
          </NativeSelect>
        </Field>
      </ConfirmDialog>
      {historyFor && <UnitHistory unit={historyFor} onClose={() => setHistoryFor(null)} />}
      {blockFor && <BlockDialog unit={blockFor} onClose={() => setBlockFor(null)} />}
    </div>
  );
}

function UnitDialog({ types, onClose }: { types: CartTypeRow[]; onClose: () => void }) {
  const { t } = useTranslation();
  const localized = useLocalized();
  const qc = useQueryClient();
  const [f, setF] = useState({ assetCode: '', cartTypeId: types[0]?.id ?? '', serialNumber: '', purchaseDate: '', purchaseCost: '', condition: '', currentLocation: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const s = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('carts.newUnit')}>
        <form className="flex flex-col gap-4" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError(null);
          try { await api('/api/cart-units', { method: 'POST', body: { ...f, purchaseDate: f.purchaseDate || null, purchaseCost: f.purchaseCost || null } }); await qc.invalidateQueries({ queryKey: ['cart-units'] }); onClose(); }
          catch (err) { setError(err); } finally { setBusy(false); }
        }}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="cu-code" label={t('carts.assetCode')}><Input id="cu-code" dir="ltr" value={f.assetCode} onChange={s('assetCode')} required /></Field>
            <Field id="cu-type" label={t('orders.cartType')}><NativeSelect id="cu-type" value={f.cartTypeId} onChange={s('cartTypeId')}>{types.map((x) => <option key={x.id} value={x.id}>{localized(x)}</option>)}</NativeSelect></Field>
            <Field id="cu-serial" label={t('carts.serial')}><Input id="cu-serial" dir="ltr" value={f.serialNumber} onChange={s('serialNumber')} /></Field>
            <Field id="cu-date" label={t('carts.purchaseDate')}><Input id="cu-date" type="date" dir="ltr" value={f.purchaseDate} onChange={s('purchaseDate')} /></Field>
            <Field id="cu-cost" label={t('carts.purchaseCost')}><Input id="cu-cost" inputMode="decimal" dir="ltr" value={f.purchaseCost} onChange={s('purchaseCost')} pattern="\d+(\.\d{1,3})?" /></Field>
            <Field id="cu-loc" label={t('carts.location')}><Input id="cu-loc" value={f.currentLocation} onChange={s('currentLocation')} /></Field>
          </div>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy} disabled={!f.assetCode || !f.cartTypeId}>{t('common.create')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function UnitHistory({ unit, onClose }: { unit: UnitRow; onClose: () => void }) {
  const { t } = useTranslation();
  const { dateTime } = useFormat();
  const q = useQuery({ queryKey: ['cart-unit-history', unit.id], queryFn: () => api<{ items: { id: string; fromStatus: string | null; toStatus: string; reason: string | null; changedAt: string; userName: string | null }[] }>(`/api/cart-units/${unit.id}/history`) });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`${t('carts.history')} · ${unit.assetCode}`}>
        {q.isPending ? <TableSkeleton rows={3} /> : q.isError ? <ErrorAlert error={q.error} /> : (
          <ol className="flex flex-col gap-2">
            {q.data.items.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center gap-2 text-sm">
                <StatusBadge kind="cartUnit" status={h.toStatus} />
                <span className="text-xs text-muted-foreground">{dateTime(h.changedAt)}{h.userName ? ` · ${h.userName}` : ''}</span>
                {h.reason && <span className="w-full text-xs">{h.reason}</span>}
              </li>
            ))}
          </ol>
        )}
      </DialogContent>
    </Dialog>
  );
}

function BlockDialog({ unit, onClose }: { unit: UnitRow; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [f, setF] = useState<{ purpose: string; startsAt: string | null; endsAt: string | null; notes: string }>({ purpose: 'maintenance', startsAt: null, endsAt: null, notes: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`${t('carts.block')} · ${unit.assetCode}`}>
        <form className="flex flex-col gap-4" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError(null);
          try { await api('/api/reservations', { method: 'POST', body: { resourceType: 'cart_unit', resourceId: unit.id, ...f } }); await qc.invalidateQueries({ queryKey: ['calendar'] }); onClose(); }
          catch (err) { setError(err); } finally { setBusy(false); }
        }}>
          <Field id="bl-purpose" label={t('common.status')}><NativeSelect id="bl-purpose" value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })}>{['maintenance', 'cleaning', 'other'].map((p) => <option key={p} value={p}>{t(`purpose.${p}`)}</option>)}</NativeSelect></Field>
          <Field id="bl-from" label={t('carts.blockFrom')}><DateTimeInput id="bl-from" value={f.startsAt} onChange={(v) => setF({ ...f, startsAt: v })} /></Field>
          <Field id="bl-to" label={t('carts.blockTo')}><DateTimeInput id="bl-to" value={f.endsAt} onChange={(v) => setF({ ...f, endsAt: v })} /></Field>
          <Field id="bl-notes" label={t('common.notes')}><Textarea id="bl-notes" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy} disabled={!f.startsAt || !f.endsAt || new Date(f.endsAt) <= new Date(f.startsAt)}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
