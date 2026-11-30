import { parseMoney } from '@dj/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ClipboardList, PackageOpen, Truck } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { StatusBadge } from '@/components/data/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { api } from '@/lib/api';
import { useDraft } from '@/lib/drafts';
import { useAuth } from '@/lib/auth';
import { useFormat, useLocalized } from '@/lib/format';
import { SuppliesCard } from './SuppliesCard';
import { AsyncButton } from '@/components/ui/async-button';

const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

interface ChecklistItem { id: string; labelAr: string; labelEn: string; itemType: string; isMandatory: boolean; requiresManagerApproval: boolean; completedAt: string | null; completedBy: string | null; completedByName: string | null; approvedAt: string | null; value: Record<string, unknown> | null }
interface Material { id: string; productId: string; sku: string; nameAr: string; nameEn: string; unitCode: string; plannedQuantity: string; issuedQuantity: string; additionalIssuedQuantity: string; returnedUsableQuantity: string; consumedQuantity: string; wastedQuantity: string; damagedQuantity: string; missingQuantity: string; quarantinedQuantity: string; reconciledAt: string | null }
interface EventDetail {
  orderId: string; reference: string; status: string; customerName: string; customerPhone: string; guests: number; specialInstructions: string | null; allergyNotes: string | null;
  venue: { name: string | null; address: string | null; city: string | null; area: string | null; contactName: string | null; contactPhone: string | null };
  event: { plannedServiceStartAt: string; plannedServiceEndAt: string; actualDepartureAt: string | null; actualArrivalAt: string | null; setupCompletedAt: string | null; actualServiceStartAt: string | null; actualServiceEndAt: string | null; actualReturnAt: string | null; incidentNotes: string | null; additionalHours: string | null };
  carts: { id: string; typeAr: string; typeEn: string; unitCode: string | null }[];
  checklists: { id: string; stage: string; status: string; items: ChecklistItem[] }[];
  materials: Material[];
}

export function EventsPage() {
  const { t } = useTranslation();
  const { dateTime } = useFormat();
  const q = useQuery({ queryKey: ['events'], queryFn: () => api<{ items: { orderId: string; reference: string; status: string; customerName: string; venueName: string | null; city: string | null; start: string }[] }>('/api/events') });
  return (
    <div>
      <PageHeader title={t('events.title')} subtitle={t('events.subtitle')} />
      <Card>
        {q.isPending ? <TableSkeleton /> : q.isError ? <div className="p-4"><ErrorAlert error={q.error} /></div> : !q.data.items.length ? <EmptyState title={t('events.empty')} /> : (
          <Table data-testid="events-table">
            <THead><TR><TH>{t('orders.reference')}</TH><TH>{t('events.when')}</TH><TH>{t('orders.customer')}</TH><TH>{t('events.venue')}</TH><TH>{t('events.stage')}</TH></TR></THead>
            <TBody>
              {q.data.items.map((e) => (
                <TR key={e.orderId}>
                  <TD><Link className="ltr-data font-medium text-primary hover:underline" to={`/events/${e.orderId}`}>{e.reference}</Link></TD>
                  <TD className="whitespace-nowrap">{dateTime(e.start)}</TD><TD>{e.customerName}</TD><TD>{[e.venueName, e.city].filter(Boolean).join(' · ') || '—'}</TD>
                  <TD><StatusBadge kind="order" status={e.status} /></TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  );
}

export function EventDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { can, me } = useAuth();
  const { dateTime, money } = useFormat();
  const localized = useLocalized();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['event', id], queryFn: () => api<{ event: EventDetail }>(`/api/events/${id}`) });
  const cost = useQuery({ queryKey: ['event-cost', id], queryFn: () => api<{ consumption: string; waste: string; damage: string; total: string }>(`/api/events/${id}/cost`), enabled: can('pricing.view_costs') });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [sendBack, setSendBack] = useState(false);
  const [issueKey, setIssueKey] = useState(newKey); // one key per issue attempt: a retry after a lost response is replayed, not re-issued (FE-03)
  const act = async (path: string, body?: unknown, opts: { rethrow?: boolean } = {}): Promise<boolean> => {
    setBusy(true); setError(null);
    try { const r = await api<{ event: EventDetail }>(path, { method: 'POST', body }); qc.setQueryData(['event', id], { event: r.event }); await Promise.all([qc.invalidateQueries({ queryKey: ['events'] }), qc.invalidateQueries({ queryKey: ['event-cost', id] })]); return true; }
    catch (e) { setError(e); if (opts.rethrow) throw e; return false; } finally { setBusy(false); }
  };
  if (q.isPending) return <TableSkeleton />;
  if (q.isError) return <ErrorAlert error={q.error} />;
  const ev = q.data.event;
  const s = ev.status;
  const execButtons: { event: string; when: string[] }[] = [
    { event: 'departed', when: ['ready_for_departure'] }, { event: 'arrived', when: ['departed'] }, { event: 'setup_completed', when: ['at_venue'] },
    { event: 'service_started', when: ['at_venue'] }, { event: 'service_ended', when: ['in_service'] }, { event: 'returning', when: ['service_completed'] }, { event: 'returned', when: ['returning'] },
  ];
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={`${ev.reference} · ${ev.customerName}`} subtitle={`${dateTime(ev.event.plannedServiceStartAt)} — ${[ev.venue.name, ev.venue.address, ev.venue.city].filter(Boolean).join(' · ')}`} actions={<StatusBadge kind="order" status={s} />} />
      {error !== null && <ErrorAlert error={error} />}
      <Card>
        <CardContent className="grid gap-3 pt-4 text-sm sm:grid-cols-4">
          <div><span className="text-muted-foreground">{t('events.guests')}: </span>{ev.guests}</div>
          <div><span className="text-muted-foreground">{t('events.carts')}: </span>{ev.carts.map((c) => `${localized({ nameAr: c.typeAr, nameEn: c.typeEn })}${c.unitCode ? ` (${c.unitCode})` : ''}`).join(' · ')}</div>
          <div className="ltr-data"><span className="text-muted-foreground">{ev.venue.contactName ?? ''} </span>{ev.venue.contactPhone ?? ev.customerPhone}</div>
          {ev.allergyNotes && <div className="font-semibold text-danger">{t('events.allergies')}: {ev.allergyNotes}</div>}
          {ev.specialInstructions && <div className="sm:col-span-4"><span className="text-muted-foreground">{t('events.instructions')}: </span>{ev.specialInstructions}</div>}
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-2" data-testid="event-actions">
        {s === 'scheduled' && can('events.prepare') && <Button loading={busy} onClick={() => act(`/api/events/${id}/start-preparation`)}>{t('events.startPreparation')}</Button>}
        {['confirmed', 'scheduled', 'preparing', 'ready_for_departure'].includes(s) && can('events.prepare') && <Button variant="secondary" loading={busy} onClick={() => act(`/api/events/${id}/checklists/generate`)}><ClipboardList /> {t('events.generateChecklists')}</Button>}
        {['confirmed', 'scheduled', 'preparing'].includes(s) && can('events.prepare') && <Button variant="secondary" loading={busy} onClick={() => act(`/api/events/${id}/materials/plan`)}>{t('events.planMaterials')}</Button>}
        {s === 'preparing' && can('events.materials.issue') && <Button loading={busy} onClick={() => act(`/api/events/${id}/materials/issue`, { idempotencyKey: issueKey, kind: 'planned' }).then((ok) => ok && setIssueKey(newKey()))} data-testid="issue-materials"><PackageOpen /> {t('events.issueMaterials')}</Button>}
        {s === 'preparing' && can('events.materials.issue') && <Button variant="outline" loading={busy} onClick={() => act(`/api/events/${id}/ready`)}>{t('events.ready')}</Button>}
        {can('events.execution.record') && execButtons.filter((b) => b.when.includes(s)).map((b) => <Button key={b.event} loading={busy} variant={b.event === 'setup_completed' ? 'outline' : 'primary'} onClick={() => act(`/api/events/${id}/execution`, { event: b.event })} data-testid={`exec-${b.event}`}><Truck /> {t(`events.exec.${b.event}`)}</Button>)}
        {s === 'under_reconciliation' && can('events.reconcile') && <Button loading={busy} onClick={() => act(`/api/events/${id}/reconcile`)}>{t('events.submitReconciliation')}</Button>}
        {s === 'awaiting_manager_approval' && can('events.approve') && <><Button loading={busy} onClick={() => act(`/api/events/${id}/approve`)}><CheckCircle2 /> {t('events.approveClose')}</Button><Button variant="outline" onClick={() => setSendBack(true)}>{t('events.sendBack')}</Button></>}
      </div>

      {can('events.supplies.view') && <SuppliesCard orderId={id} status={s} />}

      <Card>
        <CardHeader><CardTitle>{t('events.checklists')}</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-4">
          {!ev.checklists.length && <EmptyState title={t('common.none')} />}
          {ev.checklists.map((cl) => (
            <div key={cl.id} data-testid={`checklist-${cl.stage}`}>
              <div className="mb-2 flex items-center gap-2 font-semibold">{t(`checklists.stage.${cl.stage}`)} <Badge tone={cl.status === 'open' ? 'outline' : 'success'}>{t(cl.status === 'open' ? 'common.open' : 'events.done')}</Badge></div>
              <ul className="flex flex-col gap-2">{cl.items.map((it) => <ChecklistRow key={it.id} item={it} canComplete={can('checklists.complete')} canApprove={can('checklists.approve') && it.completedBy !== me?.user.id} onDone={(r) => qc.setQueryData(['event', id], r)} />)}</ul>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>{t('events.materials')}</CardTitle></CardHeader>
        <CardContent>
          {!ev.materials.length ? <EmptyState title={t('common.none')} /> : (
            <Table data-testid="event-materials">
              <THead><TR><TH>{t('recipes.product')}</TH><TH>{t('events.planned')}</TH><TH>{t('events.issued')}</TH><TH>{t('events.extra')}</TH><TH>{t('events.usable')}</TH><TH>{t('events.consumed')}</TH><TH>{t('events.wasted')}</TH><TH>{t('events.missing')}</TH></TR></THead>
              <TBody>{ev.materials.map((m) => <TR key={m.id}><TD>{localized(m)} <span className="ltr-data text-xs text-muted-foreground">{m.unitCode}</span> {m.reconciledAt && <Badge tone="success">{t('events.reconciled')}</Badge>}</TD>{[m.plannedQuantity, m.issuedQuantity, m.additionalIssuedQuantity, m.returnedUsableQuantity, m.consumedQuantity, m.wastedQuantity, m.missingQuantity].map((v, i) => <TD key={i} className="ltr-data tabular-nums">{v}</TD>)}</TR>)}</TBody>
            </Table>
          )}
          {['returned', 'under_reconciliation'].includes(s) && can('events.materials.return') && ev.materials.some((m) => !m.reconciledAt && Number(m.issuedQuantity) + Number(m.additionalIssuedQuantity) > 0) && <ReturnsForm orderId={id} materials={ev.materials.filter((m) => !m.reconciledAt && Number(m.issuedQuantity) + Number(m.additionalIssuedQuantity) > 0)} onDone={(r) => qc.setQueryData(['event', id], r)} />}
          {cost.data && <p className="mt-3 text-sm"><span className="text-muted-foreground">{t('events.cost')}: </span><span className="font-semibold">{money(parseMoney(cost.data.total))}</span></p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>{t('events.timeline')}</CardTitle></CardHeader>
        <CardContent className="grid gap-2 text-sm sm:grid-cols-3">
          {([['departed', ev.event.actualDepartureAt], ['arrived', ev.event.actualArrivalAt], ['setup_completed', ev.event.setupCompletedAt], ['service_started', ev.event.actualServiceStartAt], ['service_ended', ev.event.actualServiceEndAt], ['returned', ev.event.actualReturnAt]] as const).map(([k, v]) => <div key={k}><span className="text-muted-foreground">{t(`events.exec.${k}`)}: </span>{v ? dateTime(v) : '—'}</div>)}
          {can('events.execution.record') && <NotesForm orderId={id} initial={ev.event.incidentNotes ?? ''} hours={ev.event.additionalHours ?? ''} />}
        </CardContent>
      </Card>
      <ConfirmDialog open={sendBack} onOpenChange={setSendBack} title={t('events.sendBack')} requireReason onConfirm={async (reason) => { await act(`/api/events/${id}/send-back`, { reason }, { rethrow: true }); }} />
    </div>
  );
}

function ChecklistRow({ item, canComplete, canApprove, onDone }: { item: ChecklistItem; canComplete: boolean; canApprove: boolean; onDone: (r: { event: EventDetail }) => void }) {
  const { t } = useTranslation();
  const localized = useLocalized();
  const [val, setVal] = useState('');
  const [error, setError] = useState<unknown>(null);
  const call = async (path: string, body?: unknown) => { setError(null); try { onDone(await api<{ event: EventDetail }>(path, { method: 'POST', body })); } catch (e) { setError(e); } };
  const label = localized({ nameAr: item.labelAr, nameEn: item.labelEn });
  const body = item.itemType === 'checkbox' ? { checked: true } : item.itemType === 'quantity' ? { quantity: val } : item.itemType === 'text' ? { text: val } : { note: val };
  return (
    <li className="rounded-md border border-border p-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {item.completedAt ? <CheckCircle2 className="size-4 text-success" /> : <span className="size-4 rounded-full border border-border" />}
        <span className="font-medium">{label}</span>
        {item.isMandatory && <Badge tone="outline">{t('events.mandatory')}</Badge>}
        {item.requiresManagerApproval && !item.approvedAt && <Badge tone="warning">{t('events.needsApproval')}</Badge>}
        {item.completedAt && <span className="text-xs text-muted-foreground">{item.completedByName}{item.value && 'quantity' in item.value ? ` · ${String(item.value.quantity)}` : ''}</span>}
        <span className="ms-auto flex gap-2">
          {!item.completedAt && canComplete && item.itemType !== 'checkbox' && <Input className="h-8 w-32" aria-label={label} dir={item.itemType === 'quantity' ? 'ltr' : undefined} value={val} onChange={(e) => setVal(e.target.value)} />}
          {!item.completedAt && canComplete && <AsyncButton size="sm" action={() => call(`/api/checklist-items/${item.id}/complete`, body)}>{t('events.done')}</AsyncButton>}
          {item.completedAt && item.requiresManagerApproval && !item.approvedAt && canApprove && <AsyncButton size="sm" variant="secondary" action={() => call(`/api/checklist-items/${item.id}/approve`)}>{t('events.approveItem')}</AsyncButton>}
        </span>
      </div>
      {error !== null && <div className="mt-2"><ErrorAlert error={error} /></div>}
    </li>
  );
}

const FIELDS = ['returnedUsable', 'quarantined', 'consumed', 'wasted', 'damaged', 'missing'] as const;
const FIELD_LABEL: Record<(typeof FIELDS)[number], string> = { returnedUsable: 'events.usable', quarantined: 'events.quarantined', consumed: 'events.consumed', wasted: 'events.wasted', damaged: 'events.damaged', missing: 'events.missing' };

function ReturnsForm({ orderId, materials, onDone }: { orderId: string; materials: Material[]; onDone: (r: { event: EventDetail }) => void }) {
  const { t } = useTranslation();
  const localized = useLocalized();
  type Row = Record<(typeof FIELDS)[number], string> & { foodSafetyStatus: string; nothingRemainingConfirmed: boolean };
  const [rows, setRows, clearDraft, restored] = useDraft<Record<string, Row>>(`event-returns-${orderId}`, Object.fromEntries(materials.map((m) => [m.id, { returnedUsable: '0', quarantined: '0', consumed: '0', wasted: '0', damaged: '0', missing: '0', foodSafetyStatus: 'safe_reusable', nothingRemainingConfirmed: false }])));
  // FE-24: the key is kept on the device with the draft, so re-sending after a lost response is replayed, not doubled.
  const [keyDraft, setKeyDraft, clearKeyDraft] = useDraft<{ key: string }>(`event-returns-key-${orderId}`, { key: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <form className="mt-4 flex flex-col gap-3 rounded-md border border-border p-3" data-testid="returns-form" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setError(null);
      const key = keyDraft.key || newKey();
      if (!keyDraft.key) setKeyDraft({ key });
      try { onDone(await api<{ event: EventDetail }>(`/api/events/${orderId}/materials/return`, { method: 'POST', body: { idempotencyKey: key, lines: Object.entries(rows).filter(([id]) => materials.some((m) => m.id === id)).map(([materialLineId, r]) => ({ materialLineId, ...r, foodSafetyStatus: r.foodSafetyStatus || null })) } })); clearDraft(); clearKeyDraft(); }
      catch (err) { setError(err); } finally { setBusy(false); }
    }}>
      {restored && <p className="text-xs text-muted-foreground" data-testid="draft-restored">{t('drafts.restored')}</p>}
      {materials.map((m) => {
        const r = rows[m.id] ?? { returnedUsable: '0', quarantined: '0', consumed: '0', wasted: '0', damaged: '0', missing: '0', foodSafetyStatus: 'safe_reusable', nothingRemainingConfirmed: false };
        const set = (patch: Partial<Row>) => setRows({ ...rows, [m.id]: { ...r, ...patch } });
        const issued = (Number(m.issuedQuantity) + Number(m.additionalIssuedQuantity)).toFixed(4);
        return (
          <div key={m.id} className="flex flex-col gap-2">
            <div className="text-sm font-medium">{localized(m)} — {t('events.issued')}: <span className="ltr-data">{issued} {m.unitCode}</span></div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
              {FIELDS.map((f) => <label key={f} className="flex flex-col gap-1 text-xs">{t(FIELD_LABEL[f])}<Input aria-label={`${t(FIELD_LABEL[f])} ${m.sku}`} dir="ltr" inputMode="decimal" value={r[f]} onChange={(e) => set({ [f]: e.target.value })} /></label>)}
            </div>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <NativeSelect className="w-auto" aria-label={t('events.foodSafety')} value={r.foodSafetyStatus} onChange={(e) => set({ foodSafetyStatus: e.target.value })}>
                <option value="safe_reusable">{t('events.safe')}</option><option value="quarantine">{t('events.toQuarantine')}</option><option value="unsafe_waste">{t('events.unsafe')}</option>
              </NativeSelect>
              <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-berry" checked={r.nothingRemainingConfirmed} onChange={(e) => set({ nothingRemainingConfirmed: e.target.checked })} />{t('events.nothingRemaining')}</label>
            </div>
          </div>
        );
      })}
      {error !== null && <ErrorAlert error={error} />}
      <Button type="submit" className="self-start" loading={busy}>{t('events.recordReturns')}</Button>
    </form>
  );
}

function NotesForm({ orderId, initial, hours }: { orderId: string; initial: string; hours: string }) {
  const { t } = useTranslation();
  const [notes, setNotes] = useState(initial);
  const [h, setH] = useState(hours);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-col gap-2 sm:col-span-3">
      <label className="text-muted-foreground" htmlFor="ev-notes">{t('events.incidents')}</label>
      <Textarea id="ev-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
      <div className="flex items-end gap-2">
        <label className="flex flex-col gap-1 text-xs">{t('events.additionalHours')}<Input className="w-28" dir="ltr" inputMode="decimal" value={h} onChange={(e) => setH(e.target.value)} /></label>
        <AsyncButton size="sm" variant="outline" loading={busy} action={async () => { setBusy(true); setError(null); try { await api(`/api/events/${orderId}/execution-notes`, { method: 'PATCH', body: { incidentNotes: notes, ...(h ? { additionalHours: h } : {}) } }); } catch (e) { setError(e); } finally { setBusy(false); } }}>{t('common.save')}</AsyncButton>
      </div>
      {error !== null && <ErrorAlert error={error} />}
    </div>
  );
}
