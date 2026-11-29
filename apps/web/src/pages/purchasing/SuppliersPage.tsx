import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, Input, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Link } from 'react-router';

export interface Supplier { id: string; code: string; name: string; contactPerson: string | null; phone: string | null; email: string | null; address: string | null; taxNumber: string | null; paymentTermsDays: number; notes: string | null; isActive: boolean }
export const useSuppliers = () => useQuery({ queryKey: ['suppliers'], queryFn: () => api<{ items: Supplier[] }>('/api/suppliers') });

export function SuppliersPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const q = useSuppliers();
  const [editing, setEditing] = useState<Partial<Supplier> | null>(null);
  return (
    <div>
      <PageHeader title={t('suppliers.title')} subtitle={t('suppliers.subtitle')} actions={can('suppliers.manage') && <Button onClick={() => setEditing({ isActive: true, paymentTermsDays: 30 })}><Plus /> {t('suppliers.new')}</Button>} />
      <Card>
        {q.isPending ? <TableSkeleton /> : q.isError ? <div className="p-4"><ErrorAlert error={q.error} /></div> : q.data.items.length === 0 ? <EmptyState title={t('purchasing.empty')} /> : (
          <Table>
            <THead><TR><TH>{t('carts.code')}</TH><TH>{t('suppliers.name')}</TH><TH>{t('suppliers.contact')}</TH><TH>{t('customers.phone')}</TH><TH>{t('suppliers.terms')}</TH><TH>{t('common.status')}</TH><TH /></TR></THead>
            <TBody>
              {q.data.items.map((x) => (
                <TR key={x.id}>
                  <TD className="ltr-data text-muted-foreground">{x.code}</TD><TD className="font-medium">{x.name}</TD><TD>{x.contactPerson ?? '—'}</TD><TD className="ltr-data">{x.phone ?? '—'}</TD><TD>{x.paymentTermsDays}</TD>
                  <TD>{x.isActive ? <Badge tone="success">{t('carts.active')}</Badge> : <Badge tone="outline">{t('users.status.inactive')}</Badge>}</TD>
                  <TD className="flex gap-1">{can('payables.statements.view') && <Button size="sm" variant="ghost" asChild><Link to={`/suppliers/${x.id}/statement`} target="_blank">{t('statement.open')}</Link></Button>}{can('suppliers.manage') && <Button size="sm" variant="ghost" onClick={() => setEditing(x)}>{t('common.edit')}</Button>}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
      {editing && <SupplierDialog value={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function SupplierDialog({ value, onClose }: { value: Partial<Supplier>; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [f, setF] = useState(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = (k: keyof Supplier) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={value.id ? t('common.edit') : t('suppliers.new')} className="max-w-2xl">
        <form className="flex flex-col gap-4" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError(null);
          try {
            const body = { code: f.code, name: f.name, contactPerson: f.contactPerson ?? '', phone: f.phone ?? '', email: f.email ?? '', address: f.address ?? '', taxNumber: f.taxNumber ?? '', paymentTermsDays: Number(f.paymentTermsDays ?? 0), notes: f.notes ?? '', isActive: !!f.isActive };
            await api(value.id ? `/api/suppliers/${value.id}` : '/api/suppliers', { method: value.id ? 'PATCH' : 'POST', body });
            await qc.invalidateQueries({ queryKey: ['suppliers'] }); onClose();
          } catch (err) { setError(err); } finally { setBusy(false); }
        }}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="s-code" label={t('carts.code')}><Input id="s-code" dir="ltr" value={f.code ?? ''} onChange={set('code')} required /></Field>
            <Field id="s-name" label={t('suppliers.name')}><Input id="s-name" value={f.name ?? ''} onChange={set('name')} required /></Field>
            <Field id="s-contact" label={t('suppliers.contact')}><Input id="s-contact" value={f.contactPerson ?? ''} onChange={set('contactPerson')} /></Field>
            <Field id="s-phone" label={t('customers.phone')}><Input id="s-phone" type="tel" dir="ltr" value={f.phone ?? ''} onChange={set('phone')} /></Field>
            <Field id="s-email" label={t('customers.email')}><Input id="s-email" type="email" dir="ltr" value={f.email ?? ''} onChange={set('email')} /></Field>
            <Field id="s-terms" label={t('suppliers.terms')}><Input id="s-terms" type="number" min={0} dir="ltr" value={f.paymentTermsDays ?? 0} onChange={set('paymentTermsDays')} /></Field>
            <Field id="s-tax" label={t('suppliers.taxNumber')}><Input id="s-tax" dir="ltr" value={f.taxNumber ?? ''} onChange={set('taxNumber')} /></Field>
            <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" className="size-4 accent-berry" checked={!!f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} />{t('carts.active')}</label>
            <Field id="s-address" label={t('customers.address')} className="sm:col-span-2"><Input id="s-address" value={f.address ?? ''} onChange={set('address')} /></Field>
            <Field id="s-notes" label={t('customers.notes')} className="sm:col-span-2"><Textarea id="s-notes" value={f.notes ?? ''} onChange={set('notes')} /></Field>
          </div>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
