import { Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { useProducts, useUnits } from '@/lib/catalog';
import { useLocalized } from '@/lib/format';

export interface DocLine { productId: string; quantity: string; unitId: string; [k: string]: string | null | undefined }
export interface ExtraColumn { key: string; label: string; type?: 'text' | 'date' | 'decimal'; width?: string }

/** Product / quantity / unit lines with optional extra columns (price, batch, expiry…). */
export function LinesEditor({ lines, onChange, extra = [], productFilter }: { lines: DocLine[]; onChange: (l: DocLine[]) => void; extra?: ExtraColumn[]; productFilter?: (p: { isStockTracked: boolean }) => boolean }) {
  const { t } = useTranslation();
  const localized = useLocalized();
  const products = useProducts();
  const units = useUnits();
  const set = (i: number, patch: Partial<DocLine>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div className="flex flex-col gap-2">
      {lines.map((l, i) => (
        <div key={i} className="grid gap-2 rounded-md border border-border p-2 sm:grid-cols-[2fr_7rem_6rem_repeat(var(--extra),minmax(7rem,1fr))_auto] sm:items-center" style={{ ['--extra' as string]: String(extra.length) }}>
          <NativeSelect aria-label={t('recipes.product')} value={l.productId} onChange={(e) => { const p = products.data?.items.find((x) => x.id === e.target.value); set(i, { productId: e.target.value, unitId: l.unitId || p?.purchaseUnitId || '' }); }}>
            <option value="">{t('recipes.product')}…</option>
            {products.data?.items.filter((p) => p.isActive && (!productFilter || productFilter(p))).map((p) => <option key={p.id} value={p.id}>{p.sku} · {localized(p)}</option>)}
          </NativeSelect>
          <Input aria-label={t('recipes.quantity')} dir="ltr" inputMode="decimal" value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value })} placeholder={t('recipes.quantity')} />
          <NativeSelect aria-label={t('recipes.unit')} value={l.unitId} onChange={(e) => set(i, { unitId: e.target.value })}>
            <option value="">—</option>
            {units.data?.units.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}
          </NativeSelect>
          {extra.map((x) => (
            <Input key={x.key} aria-label={x.label} placeholder={x.label} dir="ltr" type={x.type === 'date' ? 'date' : 'text'} inputMode={x.type === 'decimal' ? 'decimal' : undefined} value={l[x.key] ?? ''} onChange={(e) => set(i, { [x.key]: e.target.value })} />
          ))}
          <Button type="button" size="icon" variant="ghost" aria-label={t('common.remove')} onClick={() => onChange(lines.filter((_, j) => j !== i))}><Trash2 /></Button>
        </div>
      ))}
      <Button type="button" size="sm" variant="secondary" className="self-start" onClick={() => onChange([...lines, { productId: '', quantity: '', unitId: '' }])}><Plus /> {t('purchasing.addLine')}</Button>
    </div>
  );
}
