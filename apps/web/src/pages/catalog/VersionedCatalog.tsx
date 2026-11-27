import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { EmptyState, ErrorAlert, Skeleton } from '@/components/ui/feedback';
import { Field, Input, NativeSelect } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useProducts, useUnits } from '@/lib/catalog';
import { parseMoney } from '@dj/shared';
import { useFormat, useLocalized } from '@/lib/format';

interface Item { productId?: string | null; recipeVersionId?: string | null; quantity: string; unitId?: string | null; quantityBasis?: string }
interface Version { id: string; version: number; status: 'draft' | 'active' | 'retired'; items: Item[]; [k: string]: unknown }
interface Entity { id: string; code: string; nameAr: string; nameEn: string; versions: { id: string; version: number; status: string }[] }
type Kind = 'recipe' | 'package';

const VTONE = { draft: 'outline', active: 'success', retired: 'neutral' } as const;

export function RecipesPage() {
  return <VersionedCatalog kind="recipe" />;
}
export function PackagesPage() {
  return <VersionedCatalog kind="package" />;
}

function VersionedCatalog({ kind }: { kind: Kind }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const localized = useLocalized();
  const base = kind === 'recipe' ? 'recipes' : 'packages';
  const list = useQuery({ queryKey: [base], queryFn: () => api<{ items: Entity[] }>(`/api/${base}`) });
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const manage = can(`${base}.manage`);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t(`${base}.title`)} subtitle={t(`${base}.subtitle`)} actions={manage && <Button onClick={() => setCreating(true)} data-testid={`new-${kind}`}><Plus /> {t(`${base}.new`)}</Button>} />
      {list.isError && <ErrorAlert error={list.error} />}
      {list.isPending ? <Skeleton className="h-40" /> : list.data && list.data.items.length === 0 ? <Card><EmptyState title={t('common.noResults')} /></Card> : (
        <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
          <Card>
            <ul className="flex flex-col divide-y divide-border">
              {list.data?.items.map((e) => {
                const active = e.versions.find((v) => v.status === 'active');
                return (
                  <li key={e.id}>
                    <button type="button" onClick={() => setSelected(e.id)} className={`flex w-full cursor-pointer flex-col gap-1 p-3 text-start hover:bg-muted ${selected === e.id ? 'bg-rose/40' : ''}`}>
                      <span className="font-medium">{localized(e)}</span>
                      <span className="text-xs text-muted-foreground ltr-data">{e.code} · {active ? `v${active.version}` : t('packages.noActive')}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Card>
          {selected ? <EntityDetail kind={kind} id={selected} /> : <Card><EmptyState title={t(`${base}.title`)} /></Card>}
        </div>
      )}
      {creating && <VersionDialog kind={kind} mode="create" onClose={() => setCreating(false)} />}
    </div>
  );
}

function EntityDetail({ kind, id }: { kind: Kind; id: string }) {
  const { t } = useTranslation();
  const { money } = useFormat();
  const { can } = useAuth();
  const localized = useLocalized();
  const qc = useQueryClient();
  const base = kind === 'recipe' ? 'recipes' : 'packages';
  const q = useQuery({ queryKey: [base, id], queryFn: () => api<{ recipe?: Entity; package?: Entity; versions: Version[] }>(`/api/${base}/${id}`) });
  const products = useProducts();
  const units = useUnits();
  const [dialog, setDialog] = useState<{ mode: 'newVersion' | 'editDraft'; version?: Version } | null>(null);
  const [activating, setActivating] = useState<string | null>(null);
  if (q.isPending) return <Skeleton className="h-64" />;
  if (q.isError) return <ErrorAlert error={q.error} />;
  const entity = (q.data.recipe ?? q.data.package)!;
  const manage = can(`${base}.manage`);
  const pname = (pid?: string | null) => { const p = products.data?.items.find((x) => x.id === pid); return p ? localized(p) : '—'; };
  const ucode = (uid?: string | null) => units.data?.units.find((u) => u.id === uid)?.code ?? '';
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl">{localized(entity)}</h2>
        {manage && <Button variant="secondary" onClick={() => setDialog({ mode: 'newVersion', version: q.data.versions[0] })}><Plus /> {t('recipes.newVersion')}</Button>}
      </div>
      {q.data.versions.map((v) => (
        <Card key={v.id}>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base">{t('recipes.version', { n: v.version })} <Badge tone={VTONE[v.status]}>{t(`status.version.${v.status}`)}</Badge></CardTitle>
            {manage && v.status === 'draft' && (
              <div className="flex gap-2">
                {kind === 'recipe' && <Button size="sm" variant="outline" onClick={() => setDialog({ mode: 'editDraft', version: v })}>{t('common.edit')}</Button>}
                <Button size="sm" onClick={() => setActivating(v.id)} data-testid={`activate-${v.version}`}>{t('recipes.activate')}</Button>
              </div>
            )}
          </CardHeader>
          <CardContent className="text-sm">
            {kind === 'recipe' ? (
              <p className="mb-2 text-muted-foreground">{t('recipes.yieldBasis')}: {t(`basis.${String(v.yieldBasis)}`)} · {t('recipes.yieldQuantity')}: {String(v.yieldQuantity)} · {t('recipes.allowance')}: {String(v.prepAllowancePercent)}</p>
            ) : (
              <p className="mb-2 text-muted-foreground">{t(`method.${String(v.pricingMethod)}`)}{v.price ? ` · ${t('packages.price')}: ${money(parseMoney(String(v.price)))}` : ''}{v.pricePerGuest ? ` · ${t('packages.pricePerGuest')}: ${money(parseMoney(String(v.pricePerGuest)))}` : ''} · {t('packages.duration')}: {String(v.durationMinutes)}</p>
            )}
            <ul className="flex flex-col gap-1">
              {v.items.map((i, idx) => <li key={idx} className="flex gap-2"><span>•</span><span>{i.recipeVersionId ? t('packages.recipe') : pname(i.productId)}</span><span className="ltr-data text-muted-foreground">{i.quantity} {ucode(i.unitId)}</span>{i.quantityBasis && <Badge tone="outline">{t(`basis.${i.quantityBasis}`)}</Badge>}</li>)}
            </ul>
          </CardContent>
        </Card>
      ))}
      {dialog && <VersionDialog kind={kind} mode={dialog.mode} entityId={id} initial={dialog.version} onClose={() => setDialog(null)} />}
      <ConfirmDialog open={activating !== null} onOpenChange={(o) => !o && setActivating(null)} title={t('recipes.activate')} body={t('recipes.activateTitle')} onConfirm={async () => {
        await api(`/api/${kind}-versions/${activating}/activate`, { method: 'POST' });
        await Promise.all([qc.invalidateQueries({ queryKey: [base] }), qc.invalidateQueries({ queryKey: [base, id] })]);
      }} />
    </div>
  );
}

function VersionDialog({ kind, mode, entityId, initial, onClose }: { kind: Kind; mode: 'create' | 'newVersion' | 'editDraft'; entityId?: string; initial?: Version; onClose: () => void }) {
  const { t } = useTranslation();
  const localized = useLocalized();
  const qc = useQueryClient();
  const products = useProducts();
  const units = useUnits();
  const recipes = useQuery({ queryKey: ['recipes'], queryFn: () => api<{ items: Entity[] }>('/api/recipes'), enabled: kind === 'package' });
  const base = kind === 'recipe' ? 'recipes' : 'packages';
  const [head, setHead] = useState({ code: '', nameAr: '', nameEn: '' });
  const [v, setV] = useState<Record<string, string>>({
    yieldBasis: String(initial?.yieldBasis ?? 'per_guest'), yieldQuantity: String(initial?.yieldQuantity ?? '1'), prepAllowancePercent: String(initial?.prepAllowancePercent ?? '0'),
    pricingMethod: String(initial?.pricingMethod ?? 'package'), price: String(initial?.price ?? ''), pricePerGuest: String(initial?.pricePerGuest ?? ''), durationMinutes: String(initial?.durationMinutes ?? '180'), staffCount: String(initial?.staffCount ?? '1'), minGuests: String(initial?.minGuests ?? ''), maxGuests: String(initial?.maxGuests ?? ''),
  });
  const [items, setItems] = useState<Item[]>(initial?.items.map((i) => ({ ...i })) ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const activeRecipeVersions = (recipes.data?.items ?? []).flatMap((r) => r.versions.filter((x) => x.status === 'active').map((x) => ({ id: x.id, label: `${localized(r)} v${x.version}` })));
  const versionBody = kind === 'recipe'
    ? { yieldBasis: v.yieldBasis, yieldQuantity: v.yieldQuantity, prepAllowancePercent: v.prepAllowancePercent, items: items.map((i) => ({ productId: i.productId, quantity: i.quantity, unitId: i.unitId })) }
    : { pricingMethod: v.pricingMethod, price: v.price || null, pricePerGuest: v.pricePerGuest || null, durationMinutes: Number(v.durationMinutes), staffCount: Number(v.staffCount), minGuests: v.minGuests ? Number(v.minGuests) : null, maxGuests: v.maxGuests ? Number(v.maxGuests) : null, items: items.map((i) => ({ productId: i.productId || null, recipeVersionId: i.recipeVersionId || null, quantity: i.quantity, unitId: i.unitId || null, quantityBasis: i.quantityBasis ?? 'fixed' })) };
  const num = (k: string, label: string, extra = {}) => <Field id={`vd-${k}`} label={label}><Input id={`vd-${k}`} dir="ltr" inputMode="decimal" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} {...extra} /></Field>;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={mode === 'create' ? t(`${base}.new`) : mode === 'newVersion' ? t('recipes.newVersion') : t('common.edit')} className="max-w-3xl">
        <form className="flex flex-col gap-4" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError(null);
          try {
            if (mode === 'create') await api(`/api/${base}`, { method: 'POST', body: { ...head, version: versionBody } });
            else if (mode === 'newVersion') await api(`/api/${base}/${entityId}/versions`, { method: 'POST', body: versionBody });
            else await api(`/api/recipe-versions/${initial!.id}`, { method: 'PUT', body: versionBody });
            await qc.invalidateQueries({ queryKey: [base] }); onClose();
          } catch (err) { setError(err); } finally { setBusy(false); }
        }}>
          {mode === 'create' && (
            <div className="grid gap-4 sm:grid-cols-3">
              <Field id="vd-code" label={t('carts.code')}><Input id="vd-code" dir="ltr" value={head.code} onChange={(e) => setHead({ ...head, code: e.target.value })} required /></Field>
              <Field id="vd-ar" label={t('carts.nameAr')}><Input id="vd-ar" dir="rtl" value={head.nameAr} onChange={(e) => setHead({ ...head, nameAr: e.target.value })} required /></Field>
              <Field id="vd-en" label={t('carts.nameEn')}><Input id="vd-en" dir="ltr" value={head.nameEn} onChange={(e) => setHead({ ...head, nameEn: e.target.value })} required /></Field>
            </div>
          )}
          {kind === 'recipe' ? (
            <div className="grid gap-4 sm:grid-cols-3">
              <Field id="vd-basis" label={t('recipes.yieldBasis')}><NativeSelect id="vd-basis" value={v.yieldBasis} onChange={(e) => setV({ ...v, yieldBasis: e.target.value })}>{['per_guest', 'fixed', 'per_hour'].map((b) => <option key={b} value={b}>{t(`basis.${b}`)}</option>)}</NativeSelect></Field>
              {num('yieldQuantity', t('recipes.yieldQuantity'))}
              {num('prepAllowancePercent', t('recipes.allowance'))}
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-3">
              <Field id="vd-method" label={t('quote.method')}><NativeSelect id="vd-method" value={v.pricingMethod} onChange={(e) => setV({ ...v, pricingMethod: e.target.value })}>{['package', 'per_guest', 'combined'].map((m) => <option key={m} value={m}>{t(`method.${m}`)}</option>)}</NativeSelect></Field>
              {num('price', t('packages.price'))}
              {num('pricePerGuest', t('packages.pricePerGuest'))}
              {num('durationMinutes', t('packages.duration'))}
              {num('staffCount', t('carts.staffCount'))}
              <div className="grid grid-cols-2 gap-2">{num('minGuests', t('packages.minGuests'))}{num('maxGuests', t('packages.maxGuests'))}</div>
            </div>
          )}
          <div className="flex flex-col gap-2">
            <h3 className="text-base">{t(kind === 'recipe' ? 'recipes.items' : 'packages.includes')}</h3>
            {items.map((i, idx) => (
              <div key={idx} className="grid gap-2 rounded-md border border-border p-2 sm:grid-cols-[1.5fr_1fr_1fr_1fr_auto] sm:items-end">
                {kind === 'package' && i.recipeVersionId !== undefined && i.productId == null ? (
                  <Field id={`it-r-${idx}`} label={t('packages.recipe')}><NativeSelect id={`it-r-${idx}`} value={i.recipeVersionId ?? ''} onChange={(e) => setItems(items.map((x, j) => (j === idx ? { ...x, recipeVersionId: e.target.value } : x)))}><option value="">—</option>{activeRecipeVersions.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</NativeSelect></Field>
                ) : (
                  <Field id={`it-p-${idx}`} label={t('recipes.product')}><NativeSelect id={`it-p-${idx}`} value={i.productId ?? ''} onChange={(e) => { const p = products.data?.items.find((x) => x.id === e.target.value); setItems(items.map((x, j) => (j === idx ? { ...x, productId: e.target.value, unitId: x.unitId || p?.recipeUnitId } : x))); }}><option value="">—</option>{products.data?.items.filter((p) => p.isActive).map((p) => <option key={p.id} value={p.id}>{p.sku} · {localized(p)}</option>)}</NativeSelect></Field>
                )}
                <Field id={`it-q-${idx}`} label={t('recipes.quantity')}><Input id={`it-q-${idx}`} dir="ltr" inputMode="decimal" value={i.quantity} onChange={(e) => setItems(items.map((x, j) => (j === idx ? { ...x, quantity: e.target.value } : x)))} required /></Field>
                <Field id={`it-u-${idx}`} label={t('recipes.unit')}><NativeSelect id={`it-u-${idx}`} value={i.unitId ?? ''} onChange={(e) => setItems(items.map((x, j) => (j === idx ? { ...x, unitId: e.target.value } : x)))}><option value="">—</option>{units.data?.units.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}</NativeSelect></Field>
                {kind === 'package' ? <Field id={`it-b-${idx}`} label={t('recipes.yieldBasis')}><NativeSelect id={`it-b-${idx}`} value={i.quantityBasis ?? 'fixed'} onChange={(e) => setItems(items.map((x, j) => (j === idx ? { ...x, quantityBasis: e.target.value } : x)))}>{['fixed', 'per_guest', 'per_hour'].map((b) => <option key={b} value={b}>{t(`basis.${b}`)}</option>)}</NativeSelect></Field> : <span />}
                <Button type="button" size="icon" variant="ghost" aria-label={t('common.remove')} onClick={() => setItems(items.filter((_, j) => j !== idx))}><Trash2 /></Button>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => setItems([...items, { productId: '', quantity: '1', unitId: '', quantityBasis: kind === 'package' ? 'fixed' : undefined }])}><Plus /> {t('recipes.addItem')}</Button>
              {kind === 'package' && <Button type="button" variant="secondary" size="sm" onClick={() => setItems([...items, { productId: null, recipeVersionId: '', quantity: '1', quantityBasis: 'per_guest' }])}><Plus /> {t('packages.recipe')}</Button>}
            </div>
          </div>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy} disabled={kind === 'recipe' && items.length === 0}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
