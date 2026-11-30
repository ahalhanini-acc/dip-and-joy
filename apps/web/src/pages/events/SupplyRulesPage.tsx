import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, Input, NativeSelect } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { api } from '@/lib/api';
import { useLocalized } from '@/lib/format';

interface Rule {
  id: string;
  cartTypeId: string | null;
  cartType: { nameAr: string; nameEn: string } | null;
  nameAr: string;
  nameEn: string;
  unitAr: string;
  unitEn: string;
  quantity: string;
  perGuests: number;
  extraPercent: number;
  minQuantity: string;
  sortOrder: number;
  isActive: boolean;
}
type Draft = Omit<Rule, 'id' | 'cartType'>;
const blank: Draft = { cartTypeId: null, nameAr: '', nameEn: '', unitAr: '', unitEn: '', quantity: '1', perGuests: 1, extraPercent: 0, minQuantity: '0', sortOrder: 0, isActive: true };
/** numeric(14,4) from the API → short form ("1.0000" → "1"). */
const num = (v: string) => String(Number(v));

export function SupplyRulesPage() {
  const { t } = useTranslation();
  const localized = useLocalized();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['supply-rules'], queryFn: () => api<{ items: Rule[] }>('/api/supply-rules') });
  const [editing, setEditing] = useState<Rule | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Rule | null>(null);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('supplies.rulesTitle')} subtitle={t('supplies.rulesSubtitle')} actions={<Button onClick={() => setEditing('new')}><Plus /> {t('supplies.newRule')}</Button>} />
      {q.isPending ? <TableSkeleton /> : q.isError ? <ErrorAlert error={q.error} onRetry={() => q.refetch()} /> : !q.data.items.length ? <Card><EmptyState title={t('supplies.noRules')} /></Card> : (
        <Card className="overflow-x-auto">
          <Table>
            <THead><TR><TH>{t('supplies.item')}</TH><TH>{t('supplies.rule')}</TH><TH>{t('supplies.extra')}</TH><TH>{t('supplies.minimum')}</TH><TH>{t('events.carts')}</TH><TH /></TR></THead>
            <TBody>
              {q.data.items.map((r) => (
                <TR key={r.id} className={r.isActive ? undefined : 'opacity-60'}>
                  <TD className="font-medium">{localized(r)} {!r.isActive && <Badge tone="neutral">{t('supplies.inactive')}</Badge>}</TD>
                  <TD>{t('supplies.ruleText', { qty: num(r.quantity), unit: localized({ nameAr: r.unitAr, nameEn: r.unitEn }), guests: r.perGuests })}</TD>
                  <TD className="tabular-nums">{r.extraPercent}%</TD>
                  <TD className="tabular-nums">{num(r.minQuantity)}</TD>
                  <TD>{r.cartType ? localized(r.cartType) : t('checklists.allCarts')}</TD>
                  <TD className="whitespace-nowrap text-end">
                    <Button size="icon-sm" variant="ghost" aria-label={t('common.edit')} onClick={() => setEditing(r)}><Pencil /></Button>
                    <Button size="icon-sm" variant="ghost" aria-label={t('common.remove')} onClick={() => setDeleting(r)}><Trash2 /></Button>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
      {editing && <RuleDialog rule={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={t('supplies.deleteRule')}
        body={deleting ? localized(deleting) : undefined}
        tone="danger"
        requireReason
        onConfirm={async (reason) => {
          await api(`/api/supply-rules/${deleting!.id}/delete`, { method: 'POST', body: { reason } });
          await qc.invalidateQueries({ queryKey: ['supply-rules'] });
          setDeleting(null);
        }}
      />
    </div>
  );
}

function RuleDialog({ rule, onClose }: { rule: Rule | null; onClose: () => void }) {
  const { t } = useTranslation();
  const localized = useLocalized();
  const qc = useQueryClient();
  const cartTypes = useQuery({ queryKey: ['cart-types'], queryFn: () => api<{ items: { id: string; nameAr: string; nameEn: string }[] }>('/api/cart-types') });
  const [f, setF] = useState<Draft>(rule ? { ...rule, quantity: num(rule.quantity), minQuantity: num(rule.minQuantity) } : blank);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = (p: Partial<Draft>) => setF({ ...f, ...p });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={rule ? t('supplies.editRule') : t('supplies.newRule')} className="max-w-2xl">
        <form
          className="flex flex-col gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              const { cartTypeId, nameAr, nameEn, unitAr, unitEn, quantity, perGuests, extraPercent, minQuantity, sortOrder, isActive } = f;
              const body = { cartTypeId, nameAr, nameEn, unitAr, unitEn, quantity, perGuests, extraPercent, minQuantity, sortOrder, isActive };
              if (rule) await api(`/api/supply-rules/${rule.id}`, { method: 'PATCH', body: { ...body, reason } });
              else await api('/api/supply-rules', { method: 'POST', body });
              await qc.invalidateQueries({ queryKey: ['supply-rules'] });
              onClose();
            } catch (err) {
              setError(err);
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="sr-ar" label={t('supplies.nameAr')}><Input id="sr-ar" value={f.nameAr} onChange={(e) => set({ nameAr: e.target.value })} required /></Field>
            <Field id="sr-en" label={t('supplies.nameEn')}><Input id="sr-en" dir="ltr" value={f.nameEn} onChange={(e) => set({ nameEn: e.target.value })} required /></Field>
            <Field id="sr-uar" label={t('supplies.unitAr')}><Input id="sr-uar" value={f.unitAr} onChange={(e) => set({ unitAr: e.target.value })} required /></Field>
            <Field id="sr-uen" label={t('supplies.unitEn')}><Input id="sr-uen" dir="ltr" value={f.unitEn} onChange={(e) => set({ unitEn: e.target.value })} required /></Field>
            <Field id="sr-qty" label={t('supplies.quantity')}><Input id="sr-qty" dir="ltr" inputMode="decimal" value={f.quantity} onChange={(e) => set({ quantity: e.target.value })} required /></Field>
            <Field id="sr-per" label={t('supplies.perGuests')}><Input id="sr-per" type="number" min={1} dir="ltr" value={f.perGuests} onChange={(e) => set({ perGuests: Number(e.target.value) })} required /></Field>
            <Field id="sr-extra" label={t('supplies.extraPercent')}><Input id="sr-extra" type="number" min={0} max={100} dir="ltr" value={f.extraPercent} onChange={(e) => set({ extraPercent: Number(e.target.value) })} /></Field>
            <Field id="sr-min" label={t('supplies.minimum')}><Input id="sr-min" dir="ltr" inputMode="decimal" value={f.minQuantity} onChange={(e) => set({ minQuantity: e.target.value })} /></Field>
            <Field id="sr-cart" label={t('events.carts')}>
              <NativeSelect id="sr-cart" value={f.cartTypeId ?? ''} onChange={(e) => set({ cartTypeId: e.target.value || null })}>
                <option value="">{t('checklists.allCarts')}</option>
                {cartTypes.data?.items.map((c) => <option key={c.id} value={c.id}>{localized(c)}</option>)}
              </NativeSelect>
            </Field>
            <Field id="sr-sort" label={t('supplies.sortOrder')}><Input id="sr-sort" type="number" min={0} dir="ltr" value={f.sortOrder} onChange={(e) => set({ sortOrder: Number(e.target.value) })} /></Field>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-berry" checked={f.isActive} onChange={(e) => set({ isActive: e.target.checked })} />{t('supplies.active')}</label>
          <p className="text-xs text-muted-foreground">{t('supplies.example', { qty: f.quantity || '0', unit: localized({ nameAr: f.unitAr, nameEn: f.unitEn }), guests: f.perGuests || 1 })}</p>
          {rule && <Field id="sr-reason" label={t('common.reason')}><Input id="sr-reason" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} /></Field>}
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
