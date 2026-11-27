import { useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Alert, EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, Input, NativeSelect } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { type Product, useCategories, useProducts, useTaxRates, useUnits } from '@/lib/catalog';
import { useLocalized } from '@/lib/format';

export function ProductsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  return (
    <div>
      <PageHeader title={t('nav.products')} subtitle={t('catalog.subtitle')} />
      <Card>
        <Tabs defaultValue="products">
          <TabsList className="px-2">
            <TabsTrigger value="products">{t('catalog.products')}</TabsTrigger>
            <TabsTrigger value="categories">{t('catalog.categories')}</TabsTrigger>
            <TabsTrigger value="units">{t('catalog.units')}</TabsTrigger>
            {can('quotations.view') && <TabsTrigger value="taxes">{t('catalog.taxes')}</TabsTrigger>}
          </TabsList>
          <TabsContent value="products"><ProductsTab /></TabsContent>
          <TabsContent value="categories"><CategoriesTab /></TabsContent>
          <TabsContent value="units"><UnitsTab /></TabsContent>
          {can('quotations.view') && <TabsContent value="taxes"><TaxesTab /></TabsContent>}
        </Tabs>
      </Card>
    </div>
  );
}

function ProductsTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const localized = useLocalized();
  const q = useProducts();
  const cats = useCategories();
  const units = useUnits();
  const [editing, setEditing] = useState<Partial<Product> | null>(null);
  const unitCode = (id: string) => units.data?.units.find((u) => u.id === id)?.code ?? '';
  return (
    <div>
      {can('products.manage') && <div className="flex justify-end p-4"><Button onClick={() => setEditing({ isActive: true, isStockTracked: true, allergens: [], minStock: '0' })} data-testid="new-product"><Plus /> {t('catalog.newProduct')}</Button></div>}
      {q.isPending ? <TableSkeleton /> : q.isError ? <div className="p-4"><ErrorAlert error={q.error} /></div> : q.data.items.length === 0 ? <EmptyState title={t('common.noResults')} /> : (
        <Table>
          <THead><TR><TH>{t('catalog.sku')}</TH><TH>{t('customers.name')}</TH><TH>{t('catalog.category')}</TH><TH>{t('catalog.inventoryUnit')}</TH><TH>{t('catalog.standardCost')}</TH><TH>{t('common.status')}</TH><TH /></TR></THead>
          <TBody>
            {q.data.items.map((p) => (
              <TR key={p.id}>
                <TD className="ltr-data text-muted-foreground">{p.sku}</TD>
                <TD className="font-medium">{localized(p)}</TD>
                <TD>{(() => { const c = cats.data?.items.find((x) => x.id === p.categoryId); return c ? localized(c) : '—'; })()}</TD>
                <TD className="ltr-data">{unitCode(p.inventoryUnitId)}</TD>
                <TD className="ltr-data">{p.costHidden ? <Badge tone="outline">{t('catalog.costHidden')}</Badge> : (p.standardCost ?? '—')}</TD>
                <TD>{p.isActive ? <Badge tone="success">{t('carts.active')}</Badge> : <Badge tone="outline">{t('users.status.inactive')}</Badge>}</TD>
                <TD>{can('products.manage') && <Button size="sm" variant="ghost" onClick={() => setEditing(p)}>{t('common.edit')}</Button>}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      {editing && <ProductDialog value={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function ProductDialog({ value, onClose }: { value: Partial<Product>; onClose: () => void }) {
  const { t } = useTranslation();
  const localized = useLocalized();
  const qc = useQueryClient();
  const cats = useCategories();
  const units = useUnits();
  const [f, setF] = useState({ ...value, allergensText: (value.allergens ?? []).join(', ') });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const unitSelect = (k: 'purchaseUnitId' | 'inventoryUnitId' | 'recipeUnitId', label: string) => (
    <Field id={`p-${k}`} label={label}>
      <NativeSelect id={`p-${k}`} value={f[k] ?? ''} onChange={set(k)} required>
        <option value="" disabled>—</option>
        {units.data?.units.filter((u) => u.isActive).map((u) => <option key={u.id} value={u.id}>{u.code} · {localized(u)}</option>)}
      </NativeSelect>
    </Field>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={value.id ? t('common.edit') : t('catalog.newProduct')} className="max-w-3xl">
        <form className="flex flex-col gap-4" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError(null);
          try {
            const body = { sku: f.sku, categoryId: f.categoryId, nameAr: f.nameAr, nameEn: f.nameEn, purchaseUnitId: f.purchaseUnitId, inventoryUnitId: f.inventoryUnitId, recipeUnitId: f.recipeUnitId, standardCost: f.costHidden ? undefined : f.standardCost || null, sellingPrice: f.sellingPrice || null, minStock: f.minStock || '0', shelfLifeDays: f.shelfLifeDays ? Number(f.shelfLifeDays) : null, allergens: f.allergensText.split(',').map((x) => x.trim()).filter(Boolean), isStockTracked: !!f.isStockTracked, isService: !!f.isService, isActive: !!f.isActive };
            await api(value.id ? `/api/products/${value.id}` : '/api/products', { method: value.id ? 'PATCH' : 'POST', body });
            await qc.invalidateQueries({ queryKey: ['products'] }); onClose();
          } catch (err) { setError(err); } finally { setBusy(false); }
        }}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="p-sku" label={t('catalog.sku')}><Input id="p-sku" dir="ltr" value={f.sku ?? ''} onChange={set('sku')} required /></Field>
            <Field id="p-cat" label={t('catalog.category')}>
              <NativeSelect id="p-cat" value={f.categoryId ?? ''} onChange={set('categoryId')} required>
                <option value="" disabled>—</option>
                {cats.data?.items.filter((c) => c.isActive).map((c) => <option key={c.id} value={c.id}>{localized(c)}</option>)}
              </NativeSelect>
            </Field>
            <Field id="p-ar" label={t('carts.nameAr')}><Input id="p-ar" dir="rtl" value={f.nameAr ?? ''} onChange={set('nameAr')} required /></Field>
            <Field id="p-en" label={t('carts.nameEn')}><Input id="p-en" dir="ltr" value={f.nameEn ?? ''} onChange={set('nameEn')} required /></Field>
            {unitSelect('purchaseUnitId', t('catalog.purchaseUnit'))}
            {unitSelect('inventoryUnitId', t('catalog.inventoryUnit'))}
            {unitSelect('recipeUnitId', t('catalog.recipeUnit'))}
            {!f.costHidden && <Field id="p-cost" label={t('catalog.standardCost')}><Input id="p-cost" dir="ltr" inputMode="decimal" value={f.standardCost ?? ''} onChange={set('standardCost')} pattern="\d+(\.\d{1,6})?" /></Field>}
            <Field id="p-price" label={t('catalog.sellingPrice')}><Input id="p-price" dir="ltr" inputMode="decimal" value={f.sellingPrice ?? ''} onChange={set('sellingPrice')} pattern="\d+(\.\d{1,3})?" /></Field>
            <Field id="p-min" label={t('catalog.minStock')}><Input id="p-min" dir="ltr" inputMode="decimal" value={f.minStock ?? '0'} onChange={set('minStock')} /></Field>
            <Field id="p-shelf" label={t('catalog.shelfLife')}><Input id="p-shelf" type="number" min={0} dir="ltr" value={f.shelfLifeDays ?? ''} onChange={set('shelfLifeDays')} /></Field>
            <Field id="p-allergens" label={t('catalog.allergens')} className="sm:col-span-2"><Input id="p-allergens" value={f.allergensText} onChange={set('allergensText')} /></Field>
            <div className="flex flex-wrap gap-4 sm:col-span-2 text-sm">
              {(['isStockTracked', 'isService', 'isActive'] as const).map((k) => (
                <label key={k} className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-berry" checked={!!f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} />{t(k === 'isActive' ? 'carts.active' : k === 'isService' ? 'catalog.isService' : 'catalog.stockTracked')}</label>
              ))}
            </div>
          </div>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SimpleCrud({ title, rows, columns, onAdd }: { title?: string; rows: React.ReactNode[][]; columns: string[]; onAdd?: () => void }) {
  const { t } = useTranslation();
  return (
    <div>
      {onAdd && <div className="flex justify-end p-4"><Button onClick={onAdd}><Plus /> {t('common.add')}</Button></div>}
      {rows.length === 0 ? <EmptyState title={title ?? t('common.noResults')} /> : (
        <Table>
          <THead><TR>{columns.map((c) => <TH key={c}>{c}</TH>)}</TR></THead>
          <TBody>{rows.map((r, i) => <TR key={i}>{r.map((cell, j) => <TD key={j}>{cell}</TD>)}</TR>)}</TBody>
        </Table>
      )}
    </div>
  );
}

function CategoriesTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const localized = useLocalized();
  const q = useCategories();
  const [adding, setAdding] = useState(false);
  if (q.isPending) return <TableSkeleton />;
  if (q.isError) return <div className="p-4"><ErrorAlert error={q.error} /></div>;
  return (
    <>
      <SimpleCrud columns={[t('carts.code'), t('customers.name'), t('common.status')]} rows={q.data.items.map((c) => [<span className="ltr-data">{c.code}</span>, localized(c), c.isActive ? t('carts.active') : t('users.status.inactive')])} onAdd={can('products.manage') ? () => setAdding(true) : undefined} />
      {adding && <CodeNameDialog title={t('catalog.categories')} path="/api/product-categories" invalidate="product-categories" onClose={() => setAdding(false)} />}
    </>
  );
}

function CodeNameDialog({ title, path, invalidate, extra, onClose }: { title: string; path: string; invalidate: string; extra?: (f: Record<string, string>, set: (k: string, v: string) => void) => React.ReactNode; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [f, setF] = useState<Record<string, string>>({ code: '', nameAr: '', nameEn: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={title}>
        <form className="flex flex-col gap-4" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError(null);
          try { await api(path, { method: 'POST', body: f }); await qc.invalidateQueries({ queryKey: [invalidate] }); onClose(); }
          catch (err) { setError(err); } finally { setBusy(false); }
        }}>
          <Field id="cn-code" label={t('carts.code')}><Input id="cn-code" dir="ltr" value={f.code} onChange={(e) => set('code', e.target.value)} required /></Field>
          <Field id="cn-ar" label={t('carts.nameAr')}><Input id="cn-ar" dir="rtl" value={f.nameAr} onChange={(e) => set('nameAr', e.target.value)} required /></Field>
          <Field id="cn-en" label={t('carts.nameEn')}><Input id="cn-en" dir="ltr" value={f.nameEn} onChange={(e) => set('nameEn', e.target.value)} required /></Field>
          {extra?.(f, set)}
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
  const q = useUnits();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [conv, setConv] = useState({ fromUnitId: '', toUnitId: '', factor: '' });
  const [error, setError] = useState<unknown>(null);
  if (q.isPending) return <TableSkeleton />;
  if (q.isError) return <div className="p-4"><ErrorAlert error={q.error} /></div>;
  const code = (id: string) => q.data.units.find((u) => u.id === id)?.code ?? '?';
  return (
    <div className="flex flex-col gap-2">
      <SimpleCrud columns={[t('carts.code'), t('customers.name'), t('catalog.dimension')]} rows={q.data.units.map((u) => [<span className="ltr-data">{u.code}</span>, localized(u), u.dimension])} onAdd={can('products.manage') ? () => setAdding(true) : undefined} />
      <div className="border-t border-border p-4">
        <h3 className="mb-2 text-base">{t('catalog.factor')}</h3>
        <ul className="mb-3 flex flex-col gap-1 text-sm ltr-data">
          {q.data.conversions.map((c) => <li key={c.id}>1 {code(c.fromUnitId)} = {Number(c.factor)} {code(c.toUnitId)}{c.productId ? ' *' : ''}</li>)}
        </ul>
        {can('products.manage') && (
          <form className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end" onSubmit={async (e) => {
            e.preventDefault(); setError(null);
            try { await api('/api/unit-conversions', { method: 'POST', body: conv }); setConv({ fromUnitId: '', toUnitId: '', factor: '' }); await qc.invalidateQueries({ queryKey: ['units'] }); } catch (err) { setError(err); }
          }}>
            <Field id="cv-from" label={t('catalog.from')}><NativeSelect id="cv-from" value={conv.fromUnitId} onChange={(e) => setConv({ ...conv, fromUnitId: e.target.value })}><option value="">—</option>{q.data.units.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}</NativeSelect></Field>
            <Field id="cv-to" label={t('catalog.to')}><NativeSelect id="cv-to" value={conv.toUnitId} onChange={(e) => setConv({ ...conv, toUnitId: e.target.value })}><option value="">—</option>{q.data.units.map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}</NativeSelect></Field>
            <Field id="cv-f" label={t('catalog.factor')} hint={t('catalog.factorHint')}><Input id="cv-f" dir="ltr" inputMode="decimal" value={conv.factor} onChange={(e) => setConv({ ...conv, factor: e.target.value })} /></Field>
            <Button type="submit" variant="secondary" disabled={!conv.fromUnitId || !conv.toUnitId || !conv.factor}>{t('common.add')}</Button>
          </form>
        )}
        {error !== null && <ErrorAlert error={error} />}
      </div>
      {adding && <CodeNameDialog title={t('catalog.units')} path="/api/units" invalidate="units" onClose={() => setAdding(false)} extra={(f, set) => (
        <Field id="u-dim" label={t('catalog.dimension')}><NativeSelect id="u-dim" value={f.dimension ?? ''} onChange={(e) => set('dimension', e.target.value)} required><option value="">—</option>{['mass', 'volume', 'count', 'length', 'time'].map((d) => <option key={d} value={d}>{d}</option>)}</NativeSelect></Field>
      )} />}
    </div>
  );
}

function TaxesTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const localized = useLocalized();
  const q = useTaxRates();
  const [adding, setAdding] = useState(false);
  if (q.isPending) return <TableSkeleton />;
  if (q.isError) return <div className="p-4"><ErrorAlert error={q.error} /></div>;
  return (
    <div>
      {q.data.items.length === 0 && <div className="p-4"><Alert tone="warning">{t('catalog.noTaxNote')}</Alert></div>}
      <SimpleCrud columns={[t('carts.code'), t('customers.name'), t('catalog.rate'), t('catalog.effectiveFrom'), '']} rows={q.data.items.map((x) => [<span className="ltr-data">{x.code}</span>, localized(x), <span className="ltr-data">{x.ratePercent}</span>, <span className="ltr-data">{x.effectiveFrom}</span>, x.isDefault ? <Badge tone="berry">{t('catalog.default')}</Badge> : null])} onAdd={can('pricing.taxes.manage') ? () => setAdding(true) : undefined} />
      {adding && <CodeNameDialog title={t('catalog.taxes')} path="/api/tax-rates" invalidate="tax-rates" onClose={() => setAdding(false)} extra={(f, set) => (
        <>
          <Field id="tx-rate" label={t('catalog.rate')}><Input id="tx-rate" dir="ltr" inputMode="decimal" value={f.ratePercent ?? ''} onChange={(e) => set('ratePercent', e.target.value)} required /></Field>
          <Field id="tx-from" label={t('catalog.effectiveFrom')}><Input id="tx-from" type="date" dir="ltr" value={f.effectiveFrom ?? ''} onChange={(e) => set('effectiveFrom', e.target.value)} required /></Field>
        </>
      )} />}
    </div>
  );
}
