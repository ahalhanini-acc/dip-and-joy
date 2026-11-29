import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, Plus, Trash2, FileText } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { CommunicationsPanel } from '@/components/data/CommunicationsPanel';
import { StatusBadge } from '@/components/data/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Alert, EmptyState, ErrorAlert, Skeleton } from '@/components/ui/feedback';
import { Field, Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { WhatsAppButton } from '@/pages/engagement/EngagementPages';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat } from '@/lib/format';
import { NotFoundPage } from '../StatusPages';
import { CustomerFields, type CustomerFormValue } from './CustomerForm';
import type { CustomerRow } from './CustomersListPage';

interface Detail {
  customer: CustomerRow;
  contacts: { id: string; name: string; position: string | null; phone: string | null; email: string | null; isPrimary: boolean }[];
  inquiries: { id: string; reference: string; status: string; kind: string; createdAt: string; eventDate: string | null }[];
  orders: { id: string; reference: string; operationalStatus: string; financialStatus?: string; createdAt: string }[];
}

export function CustomerDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { can } = useAuth();
  const { date } = useFormat();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['customer', id], queryFn: () => api<Detail>(`/api/customers/${id}`) });
  const [editing, setEditing] = useState<CustomerFormValue | null>(null);
  const [dialog, setDialog] = useState<'archive' | 'restore' | null>(null);
  const [contactOpen, setContactOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [removingContact, setRemovingContact] = useState<{ id: string; name: string } | null>(null);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['customer', id] }), qc.invalidateQueries({ queryKey: ['customers'] })]);

  if (q.isPending) return <Skeleton className="h-64" />;
  if (q.isError) return (q.error as { status?: number }).status === 404 ? <NotFoundPage /> : <ErrorAlert error={q.error} onRetry={() => q.refetch()} />;
  const { customer: c, contacts, inquiries, orders } = q.data;
  const canEdit = can('customers.edit') && !c.archived && !c.contactMasked;

  const info: [string, React.ReactNode][] = [
    [t('customers.code'), <span className="ltr-data">{c.code}</span>],
    [t('customers.type'), t(`customers.${c.customerType}`)],
    [t('customers.phone'), <span className="ltr-data">{c.phonePrimary}</span>],
    [t('customers.phone2'), c.phoneSecondary ? <span className="ltr-data">{c.phoneSecondary}</span> : '—'],
    [t('customers.whatsapp'), c.whatsapp ? <span className="ltr-data">{c.whatsapp}{c.whatsappConsent ? ' ✓' : ''}</span> : '—'],
    [t('customers.email'), c.email ? <span className="ltr-data">{c.email}</span> : '—'],
    [t('customers.city'), [c.city, c.area].filter(Boolean).join(' · ') || '—'],
    [t('customers.address'), c.address ?? '—'],
    [t('customers.source'), t(`source.${c.contactSource}`)],
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={c.fullName}
        subtitle={c.companyName ?? undefined}
        actions={
          <>
            {c.archived && <Badge tone="danger">{t('customers.archived')}</Badge>}
            {!c.archived && <WhatsAppButton customerId={c.id} />}
            {can('receivables.statements.view') && <Button variant="outline" asChild><Link to={`/customers/${c.id}/statement`} target="_blank" data-testid="customer-statement"><FileText /> {t('statement.open')}</Link></Button>}
            {canEdit && !editing && (
              <Button variant="outline" onClick={() => setEditing({ customerType: c.customerType as 'individual', fullName: c.fullName, companyName: c.companyName ?? '', phonePrimary: c.phonePrimary ?? '', phoneSecondary: c.phoneSecondary ?? '', whatsapp: c.whatsapp ?? '', whatsappConsent: c.whatsappConsent, email: c.email ?? '', city: c.city ?? '', area: c.area ?? '', address: c.address ?? '', contactSource: c.contactSource, notes: c.notes ?? '' })}>
                {t('common.edit')}
              </Button>
            )}
            {can('customers.archive') &&
              (c.archived ? (
                <Button variant="outline" onClick={() => setDialog('restore')}><ArchiveRestore /> {t('customers.restore')}</Button>
              ) : (
                <Button variant="outline" className="text-danger" onClick={() => setDialog('archive')}><Archive /> {t('customers.archive')}</Button>
              ))}
          </>
        }
      />
      {c.contactMasked && <Alert tone="info">{t('customers.maskedNotice')}</Alert>}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>{t('users.profile')}</CardTitle></CardHeader>
          <CardContent>
            {editing ? (
              <form
                className="flex flex-col gap-4"
                onSubmit={async (e) => {
                  e.preventDefault();
                  setBusy(true);
                  setError(null);
                  try {
                    await api(`/api/customers/${c.id}`, { method: 'PATCH', body: editing });
                    toast.success(t('users.updated'));
                    setEditing(null);
                    await refresh();
                  } catch (err) {
                    setError(err);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <CustomerFields value={editing} onChange={setEditing} />
                {error !== null && <ErrorAlert error={error} />}
                <div className="flex gap-2">
                  <Button type="submit" loading={busy}>{t('common.saveChanges')}</Button>
                  <Button type="button" variant="outline" onClick={() => setEditing(null)}>{t('common.cancel')}</Button>
                </div>
              </form>
            ) : (
              <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
                {info.map(([k, v]) => (
                  <div key={k} className="flex flex-col">
                    <dt className="text-xs text-muted-foreground">{k}</dt>
                    <dd className="text-sm">{v}</dd>
                  </div>
                ))}
                {c.notes && (
                  <div className="flex flex-col sm:col-span-2">
                    <dt className="text-xs text-muted-foreground">{t('customers.notes')}</dt>
                    <dd className="whitespace-pre-wrap text-sm">{c.notes}</dd>
                  </div>
                )}
              </dl>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle>{t('customers.contacts')}</CardTitle>
            {canEdit && <Button size="icon-sm" variant="ghost" aria-label={t('customers.addContact')} onClick={() => setContactOpen(true)}><Plus /></Button>}
          </CardHeader>
          <CardContent>
            {contacts.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('common.none')}</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {contacts.map((k) => (
                  <li key={k.id} className="flex items-start justify-between gap-2">
                    <div className="text-sm">
                      <p className="font-medium">{k.name} {k.isPrimary && <Badge tone="accent">{t('customers.primary')}</Badge>}</p>
                      {k.position && <p className="text-xs text-muted-foreground">{k.position}</p>}
                      {k.phone && <p className="ltr-data text-xs">{k.phone}</p>}
                    </div>
                    {canEdit && (
                      <Button size="icon-sm" variant="ghost" aria-label={t('common.remove')} onClick={() => setRemovingContact({ id: k.id, name: k.name })}>
                        <Trash2 />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>{t('nav.inquiries')}</CardTitle></CardHeader>
          <CardContent>
            {inquiries.length === 0 ? <EmptyState title={t('inquiries.empty')} /> : (
              <ul className="flex flex-col divide-y divide-border">
                {inquiries.map((i) => (
                  <li key={i.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                    <Link to={`/inquiries/${i.id}`} className="ltr-data text-berry hover:underline">{i.reference}</Link>
                    <span className="text-xs text-muted-foreground">{date(i.createdAt)}</span>
                    <StatusBadge kind="inquiry" status={i.status} />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>{t('nav.orders')}</CardTitle></CardHeader>
          <CardContent>
            {orders.length === 0 ? <EmptyState title={t('orders.empty')} /> : (
              <ul className="flex flex-col divide-y divide-border">
                {orders.map((o) => (
                  <li key={o.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                    <Link to={`/orders/${o.id}`} className="ltr-data text-berry hover:underline">{o.reference}</Link>
                    <StatusBadge kind="order" status={o.operationalStatus} />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
      <CommunicationsPanel customerId={c.id} />
      <ConfirmDialog
        open={dialog === 'archive'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={t('customers.archiveTitle', { name: c.fullName })}
        tone="danger"
        requireReason
        confirmLabel={t('customers.archive')}
        onConfirm={async (reason) => { await api(`/api/customers/${c.id}/archive`, { method: 'POST', body: { reason } }); await refresh(); }}
      />
      <ConfirmDialog
        open={dialog === 'restore'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={t('customers.restoreTitle', { name: c.fullName })}
        requireReason
        confirmLabel={t('customers.restore')}
        onConfirm={async (reason) => { await api(`/api/customers/${c.id}/restore`, { method: 'POST', body: { reason } }); await refresh(); }}
      />
      <AddContactDialog open={contactOpen} onOpenChange={setContactOpen} customerId={c.id} onDone={refresh} />
      <ConfirmDialog
        open={removingContact !== null}
        onOpenChange={(o) => !o && setRemovingContact(null)}
        title={t('customers.removeContact')}
        body={removingContact?.name}
        tone="danger"
        confirmLabel={t('common.remove')}
        onConfirm={async () => { await api(`/api/customer-contacts/${removingContact!.id}`, { method: 'DELETE' }); await refresh(); }}
      />
    </div>
  );
}

function AddContactDialog({ open, onOpenChange, customerId, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; customerId: string; onDone: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const [form, setForm] = useState({ name: '', position: '', phone: '', email: '', isPrimary: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t('customers.addContact')}>
        <form
          className="flex flex-col gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              await api(`/api/customers/${customerId}/contacts`, { method: 'POST', body: form });
              setForm({ name: '', position: '', phone: '', email: '', isPrimary: false });
              onOpenChange(false);
              await onDone();
            } catch (err) {
              setError(err);
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field id="ct-name" label={t('customers.name')}><Input id="ct-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required minLength={2} /></Field>
          <Field id="ct-pos" label={t('customers.position')}><Input id="ct-pos" value={form.position} onChange={(e) => setForm({ ...form, position: e.target.value })} /></Field>
          <Field id="ct-phone" label={t('customers.phone')}><Input id="ct-phone" type="tel" dir="ltr" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
          <Field id="ct-email" label={t('customers.email')}><Input id="ct-email" type="email" dir="ltr" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-berry" checked={form.isPrimary} onChange={(e) => setForm({ ...form, isPrimary: e.target.checked })} />{t('customers.primary')}</label>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
            <Button type="submit" loading={busy} disabled={form.name.trim().length < 2}>{t('common.add')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
