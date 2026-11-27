import { useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useLocalized } from '@/lib/format';
import { type Lookup, type Zone, useLookups } from '@/lib/lookups';

type Kind = 'event-types' | 'transportation-zones';

export function LookupsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const localized = useLocalized();
  const q = useLookups();
  const [editing, setEditing] = useState<{ kind: Kind; value: Partial<Zone> } | null>(null);
  const manage = can('lookups.manage');
  const table = (kind: Kind, items: (Lookup | Zone)[]) => (
    <Table>
      <THead><TR><TH>{t('carts.code')}</TH><TH>{t('customers.name')}</TH>{kind === 'transportation-zones' && <><TH>{t('lookups.fee')}</TH><TH>{t('lookups.travel')}</TH></>}<TH>{t('common.status')}</TH><TH /></TR></THead>
      <TBody>
        {items.map((x) => (
          <TR key={x.id}>
            <TD className="ltr-data text-muted-foreground">{x.code}</TD>
            <TD>{localized(x)}</TD>
            {kind === 'transportation-zones' && <><TD className="ltr-data">{(x as Zone).fee}</TD><TD>{(x as Zone).estimatedTravelMinutes}</TD></>}
            <TD>{x.isActive ? <Badge tone="success">{t('carts.active')}</Badge> : <Badge tone="outline">{t('users.status.inactive')}</Badge>}</TD>
            <TD>{manage && <Button size="sm" variant="ghost" onClick={() => setEditing({ kind, value: x })}>{t('common.edit')}</Button>}</TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('lookups.title')} subtitle={t('lookups.subtitle')} />
      {q.isError && <ErrorAlert error={q.error} />}
      {(['event-types', 'transportation-zones'] as Kind[]).map((kind) => (
        <Card key={kind}>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>{t(kind === 'event-types' ? 'lookups.eventTypes' : 'lookups.zones')}</CardTitle>
            {manage && <Button size="sm" onClick={() => setEditing({ kind, value: { isActive: true, fee: '0', estimatedTravelMinutes: 30 } })}><Plus /> {t('lookups.add')}</Button>}
          </CardHeader>
          <CardContent className="p-0">{q.isPending ? <TableSkeleton rows={3} /> : q.data && table(kind, kind === 'event-types' ? q.data.eventTypes : q.data.transportationZones)}</CardContent>
        </Card>
      ))}
      {editing && <LookupDialog kind={editing.kind} value={editing.value} onClose={() => setEditing(null)} />}
    </div>
  );
}

function LookupDialog({ kind, value, onClose }: { kind: Kind; value: Partial<Zone>; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [f, setF] = useState(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const zone = kind === 'transportation-zones';
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t(zone ? 'lookups.zones' : 'lookups.eventTypes')}>
        <form className="flex flex-col gap-4" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError(null);
          try {
            const body = { code: f.code, nameAr: f.nameAr, nameEn: f.nameEn, isActive: f.isActive, ...(zone ? { fee: f.fee, estimatedTravelMinutes: Number(f.estimatedTravelMinutes) } : {}) };
            await api(f.id ? `/api/${kind}/${f.id}` : `/api/${kind}`, { method: f.id ? 'PATCH' : 'POST', body });
            await qc.invalidateQueries({ queryKey: ['lookups'] }); onClose();
          } catch (err) { setError(err); } finally { setBusy(false); }
        }}>
          <Field id="lk-code" label={t('carts.code')}><Input id="lk-code" dir="ltr" value={f.code ?? ''} onChange={(e) => setF({ ...f, code: e.target.value })} required pattern="[a-z0-9_-]+" /></Field>
          <Field id="lk-ar" label={t('carts.nameAr')}><Input id="lk-ar" dir="rtl" value={f.nameAr ?? ''} onChange={(e) => setF({ ...f, nameAr: e.target.value })} required /></Field>
          <Field id="lk-en" label={t('carts.nameEn')}><Input id="lk-en" dir="ltr" value={f.nameEn ?? ''} onChange={(e) => setF({ ...f, nameEn: e.target.value })} required /></Field>
          {zone && <>
            <Field id="lk-fee" label={t('lookups.fee')}><Input id="lk-fee" dir="ltr" inputMode="decimal" value={f.fee ?? '0'} onChange={(e) => setF({ ...f, fee: e.target.value })} pattern="\d+(\.\d{1,3})?" /></Field>
            <Field id="lk-travel" label={t('lookups.travel')}><Input id="lk-travel" type="number" min={0} dir="ltr" value={f.estimatedTravelMinutes ?? 0} onChange={(e) => setF({ ...f, estimatedTravelMinutes: Number(e.target.value) })} /></Field>
          </>}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-berry" checked={!!f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} />{t('carts.active')}</label>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
