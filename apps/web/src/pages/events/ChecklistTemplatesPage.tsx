import { CHECKLIST_ITEM_TYPES, CHECKLIST_STAGES } from '@dj/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, Input, NativeSelect } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { api } from '@/lib/api';
import { useLocalized } from '@/lib/format';

interface Item { labelAr: string; labelEn: string; itemType: string; isMandatory: boolean; requiresManagerApproval: boolean }
interface Template { id: string; code: string; stage: string; nameAr: string; nameEn: string; cartType: { nameAr: string; nameEn: string } | null; activeVersion: { version: number; items: Item[] } | null }
const blank = (): Item => ({ labelAr: '', labelEn: '', itemType: 'checkbox', isMandatory: true, requiresManagerApproval: false });

export function ChecklistTemplatesPage() {
  const { t } = useTranslation();
  const localized = useLocalized();
  const q = useQuery({ queryKey: ['checklist-templates'], queryFn: () => api<{ items: Template[] }>('/api/checklist-templates') });
  const [editing, setEditing] = useState<Template | 'new' | null>(null);
  return (
    <div>
      <PageHeader title={t('checklists.title')} subtitle={t('checklists.subtitle')} actions={<Button onClick={() => setEditing('new')}><Plus /> {t('checklists.new')}</Button>} />
      {q.isPending ? <TableSkeleton /> : q.isError ? <ErrorAlert error={q.error} /> : !q.data.items.length ? <Card><EmptyState title={t('common.none')} /></Card> : (
        <div className="grid gap-4 lg:grid-cols-2">
          {q.data.items.map((tpl) => (
            <Card key={tpl.id}>
              <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base">{localized(tpl)} <Badge tone="outline">{t(`checklists.stage.${tpl.stage}`)}</Badge> <Badge tone="neutral">{tpl.cartType ? localized(tpl.cartType) : t('checklists.allCarts')}</Badge></CardTitle>
                <Button size="sm" variant="ghost" onClick={() => setEditing(tpl)}>{t('checklists.newVersion')}</Button>
              </CardHeader>
              <CardContent>
                <p className="mb-2 text-xs text-muted-foreground">{t('checklists.version')} {tpl.activeVersion?.version}</p>
                <ul className="flex flex-col gap-1 text-sm">{tpl.activeVersion?.items.map((i, idx) => <li key={idx}>• {localized({ nameAr: i.labelAr, nameEn: i.labelEn })} <span className="text-xs text-muted-foreground">({t(`checklists.itemType.${i.itemType}`)}{i.requiresManagerApproval ? ` · ${t('events.needsApproval')}` : ''})</span></li>)}</ul>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      {editing && <TemplateDialog template={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function TemplateDialog({ template, onClose }: { template: Template | null; onClose: () => void }) {
  const { t } = useTranslation();
  const localized = useLocalized();
  const qc = useQueryClient();
  const cartTypes = useQuery({ queryKey: ['cart-types'], queryFn: () => api<{ items: { id: string; nameAr: string; nameEn: string }[] }>('/api/cart-types'), enabled: !template });
  const [head, setHead] = useState({ code: '', stage: 'departure', nameAr: '', nameEn: '', cartTypeId: '' });
  const [items, setItems] = useState<Item[]>(template?.activeVersion?.items.map((i) => ({ ...i })) ?? [blank()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const setItem = (i: number, p: Partial<Item>) => setItems(items.map((x, j) => (j === i ? { ...x, ...p } : x)));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={template ? `${t('checklists.newVersion')} · ${localized(template)}` : t('checklists.new')} className="max-w-3xl">
        <form className="flex flex-col gap-4" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError(null);
          try {
            if (template) await api(`/api/checklist-templates/${template.id}/versions`, { method: 'POST', body: { items } });
            else await api('/api/checklist-templates', { method: 'POST', body: { ...head, cartTypeId: head.cartTypeId || null, items } });
            await qc.invalidateQueries({ queryKey: ['checklist-templates'] }); onClose();
          } catch (err) { setError(err); } finally { setBusy(false); }
        }}>
          {!template && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field id="ct-code" label={t('carts.code')}><Input id="ct-code" dir="ltr" value={head.code} onChange={(e) => setHead({ ...head, code: e.target.value })} required /></Field>
              <Field id="ct-stage" label={t('events.stage')}><NativeSelect id="ct-stage" value={head.stage} onChange={(e) => setHead({ ...head, stage: e.target.value })}>{CHECKLIST_STAGES.map((s) => <option key={s} value={s}>{t(`checklists.stage.${s}`)}</option>)}</NativeSelect></Field>
              <Field id="ct-ar" label={t('carts.nameAr')}><Input id="ct-ar" value={head.nameAr} onChange={(e) => setHead({ ...head, nameAr: e.target.value })} required /></Field>
              <Field id="ct-en" label={t('carts.nameEn')}><Input id="ct-en" dir="ltr" value={head.nameEn} onChange={(e) => setHead({ ...head, nameEn: e.target.value })} required /></Field>
              <Field id="ct-cart" label={t('events.carts')}><NativeSelect id="ct-cart" value={head.cartTypeId} onChange={(e) => setHead({ ...head, cartTypeId: e.target.value })}><option value="">{t('checklists.allCarts')}</option>{cartTypes.data?.items.map((c) => <option key={c.id} value={c.id}>{localized(c)}</option>)}</NativeSelect></Field>
            </div>
          )}
          <div className="flex flex-col gap-2">
            <span className="text-sm font-semibold">{t('checklists.items')}</span>
            {items.length === 0 && <EmptyState title={t('common.none')} />}
            {items.map((it, i) => (
              <div key={i} className="grid gap-2 rounded-md border border-border p-2 sm:grid-cols-[1fr_1fr_8rem_auto] sm:items-center">
                <Input aria-label={t('checklists.labelAr')} placeholder={t('checklists.labelAr')} value={it.labelAr} onChange={(e) => setItem(i, { labelAr: e.target.value })} required />
                <Input aria-label={t('checklists.labelEn')} placeholder={t('checklists.labelEn')} dir="ltr" value={it.labelEn} onChange={(e) => setItem(i, { labelEn: e.target.value })} required />
                <NativeSelect aria-label={t('checklists.type')} value={it.itemType} onChange={(e) => setItem(i, { itemType: e.target.value })}>{CHECKLIST_ITEM_TYPES.map((x) => <option key={x} value={x}>{t(`checklists.itemType.${x}`)}</option>)}</NativeSelect>
                <Button type="button" size="icon" variant="ghost" aria-label={t('common.remove')} onClick={() => setItems(items.filter((_, j) => j !== i))}><Trash2 /></Button>
                <div className="flex gap-4 text-xs sm:col-span-4">
                  <label className="flex items-center gap-1"><input type="checkbox" className="accent-berry" checked={it.isMandatory} onChange={(e) => setItem(i, { isMandatory: e.target.checked })} />{t('events.mandatory')}</label>
                  <label className="flex items-center gap-1"><input type="checkbox" className="accent-berry" checked={it.requiresManagerApproval} onChange={(e) => setItem(i, { requiresManagerApproval: e.target.checked })} />{t('events.needsApproval')}</label>
                </div>
              </div>
            ))}
            <Button type="button" size="sm" variant="secondary" className="self-start" onClick={() => setItems([...items, blank()])}><Plus /> {t('purchasing.addLine')}</Button>
          </div>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
