import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { CustomerPicker, type PickedCustomer } from '@/components/data/CustomerPicker';
import { DateTimeInput } from '@/components/data/DateTimeInput';
import { StatusBadge } from '@/components/data/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, Input, NativeSelect, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat, useLocalized } from '@/lib/format';
import { useLookups } from '@/lib/lookups';
import type { Paged } from '@/lib/types';

export interface InquiryRow {
  id: string; reference: string; kind: string; status: string; source: string; contactName: string | null; contactPhone: string | null; eventDate: string | null;
  preferredTime: string | null; guestCount: number | null; city: string | null; address: string | null; details: string | null; nextFollowUpAt: string | null; lostReason: string | null;
  assignedUserId: string | null; assignedName: string | null; eventTypeId: string | null; customerId: string | null; createdAt: string;
  customer: { id: string; fullName: string; code: string } | null; eventType: { nameAr: string; nameEn: string } | null; allowedStatuses: string[];
}

export function InquiriesListPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { date, dateTime } = useFormat();
  const [status, setStatus] = useState('open');
  const [kind, setKind] = useState('');
  const [due, setDue] = useState(false);
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const h = setTimeout(() => { setDebounced(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(h);
  }, [search]);
  const q = useQuery({ queryKey: ['inquiries', { status, kind, due, debounced, page }], queryFn: () => api<Paged<InquiryRow>>(`/api/inquiries${qs({ status, kind, followUpDue: due ? 'true' : undefined, search: debounced, page, pageSize: 20 })}`), placeholderData: keepPreviousData });

  return (
    <div>
      <PageHeader title={t('inquiries.title')} subtitle={t('inquiries.subtitle')} actions={can('inquiries.create') && <Button onClick={() => setOpen(true)} data-testid="new-inquiry"><Plus /> {t('inquiries.new')}</Button>} />
      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('common.search')} aria-label={t('common.search')} className="max-w-xs" />
          <NativeSelect value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label={t('common.status')} className="w-auto">
            <option value="">{t('common.all')}</option>
            {['open', 'new', 'contacted', 'follow_up_required', 'interested', 'converted', 'lost', 'cancelled'].map((s) => <option key={s} value={s}>{t(`status.inquiry.${s}`)}</option>)}
          </NativeSelect>
          <NativeSelect value={kind} onChange={(e) => { setKind(e.target.value); setPage(1); }} aria-label={t('inquiries.kind')} className="w-auto">
            <option value="">{t('inquiries.kind')}: {t('common.all')}</option>
            <option value="inquiry">{t('inquiries.kindInquiry')}</option>
            <option value="booking_request">{t('inquiries.kindBooking')}</option>
          </NativeSelect>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-berry" checked={due} onChange={(e) => { setDue(e.target.checked); setPage(1); }} />{t('inquiries.followUpDue')}</label>
        </div>
        {q.isError && <div className="p-4"><ErrorAlert error={q.error} onRetry={() => q.refetch()} /></div>}
        {q.isPending ? <TableSkeleton /> : q.data && q.data.items.length === 0 ? <EmptyState title={t('inquiries.empty')} /> : q.data && (
          <>
            <Table data-testid="inquiries-table">
              <THead><TR><TH>{t('inquiries.reference')}</TH><TH>{t('inquiries.customer')}</TH><TH>{t('inquiries.kind')}</TH><TH>{t('inquiries.eventDate')}</TH><TH>{t('common.status')}</TH><TH>{t('inquiries.followUp')}</TH><TH>{t('inquiries.assignee')}</TH></TR></THead>
              <TBody>
                {q.data.items.map((i) => (
                  <TR key={i.id}>
                    <TD><Link to={`/inquiries/${i.id}`} className="ltr-data text-berry hover:underline">{i.reference}</Link></TD>
                    <TD>{i.customer?.fullName ?? i.contactName ?? '—'}</TD>
                    <TD><Badge tone={i.kind === 'booking_request' ? 'berry' : 'outline'}>{t(i.kind === 'booking_request' ? 'inquiries.kindBooking' : 'inquiries.kindInquiry')}</Badge></TD>
                    <TD>{i.eventDate ? date(i.eventDate) : '—'}</TD>
                    <TD><StatusBadge kind="inquiry" status={i.status} /></TD>
                    <TD className={i.nextFollowUpAt && new Date(i.nextFollowUpAt) < new Date() ? 'text-danger' : 'text-muted-foreground'}>{i.nextFollowUpAt ? dateTime(i.nextFollowUpAt) : '—'}</TD>
                    <TD className="text-muted-foreground">{i.assignedName ?? t('inquiries.unassigned')}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
          </>
        )}
      </Card>
      {can('inquiries.create') && <CreateInquiryDialog open={open} onOpenChange={setOpen} />}
    </div>
  );
}

function CreateInquiryDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const localized = useLocalized();
  const lookups = useLookups();
  const [customer, setCustomer] = useState<PickedCustomer | null>(null);
  const [form, setForm] = useState({ kind: 'inquiry', source: 'whatsapp', contactName: '', contactPhone: '', eventTypeId: '', eventDate: '', preferredTime: '', guestCount: '', city: '', address: '', details: '', nextFollowUpAt: null as string | null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t('inquiries.new')} className="max-w-2xl">
        <form
          className="flex flex-col gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              const res = await api<{ inquiry: { id: string } }>('/api/inquiries', {
                method: 'POST',
                body: { ...form, customerId: customer?.id, eventTypeId: form.eventTypeId || undefined, eventDate: form.eventDate || undefined, guestCount: form.guestCount ? Number(form.guestCount) : undefined },
              });
              await qc.invalidateQueries({ queryKey: ['inquiries'] });
              onOpenChange(false);
              navigate(`/inquiries/${res.inquiry.id}`);
            } catch (err) {
              setError(err);
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="iq-kind" label={t('inquiries.kind')}>
              <NativeSelect id="iq-kind" value={form.kind} onChange={set('kind')}><option value="inquiry">{t('inquiries.kindInquiry')}</option><option value="booking_request">{t('inquiries.kindBooking')}</option></NativeSelect>
            </Field>
            <Field id="iq-source" label={t('customers.source')}>
              <NativeSelect id="iq-source" value={form.source} onChange={set('source')}>{['instagram', 'whatsapp', 'phone_call', 'website', 'referral', 'other'].map((s) => <option key={s} value={s}>{t(`source.${s}`)}</option>)}</NativeSelect>
            </Field>
            <Field id="iq-customer" label={`${t('inquiries.customer')} (${t('common.optional')})`} className="sm:col-span-2"><CustomerPicker id="iq-customer" value={customer} onChange={setCustomer} /></Field>
            {!customer && (
              <>
                <Field id="iq-name" label={t('inquiries.contactName')}><Input id="iq-name" value={form.contactName} onChange={set('contactName')} /></Field>
                <Field id="iq-phone" label={t('inquiries.contactPhone')}><Input id="iq-phone" type="tel" dir="ltr" value={form.contactPhone} onChange={set('contactPhone')} /></Field>
              </>
            )}
            <Field id="iq-type" label={t('inquiries.eventType')}>
              <NativeSelect id="iq-type" value={form.eventTypeId} onChange={set('eventTypeId')}><option value="">—</option>{lookups.data?.eventTypes.filter((x) => x.isActive).map((x) => <option key={x.id} value={x.id}>{localized(x)}</option>)}</NativeSelect>
            </Field>
            <Field id="iq-date" label={t('inquiries.eventDate')}><Input id="iq-date" type="date" dir="ltr" value={form.eventDate} onChange={set('eventDate')} /></Field>
            <Field id="iq-guests" label={t('inquiries.guests')}><Input id="iq-guests" type="number" min={1} dir="ltr" value={form.guestCount} onChange={set('guestCount')} /></Field>
            <Field id="iq-city" label={t('customers.city')}><Input id="iq-city" value={form.city} onChange={set('city')} /></Field>
            <Field id="iq-follow" label={t('inquiries.followUp')} className="sm:col-span-2"><DateTimeInput id="iq-follow" value={form.nextFollowUpAt} onChange={(v) => setForm({ ...form, nextFollowUpAt: v })} /></Field>
            <Field id="iq-details" label={t('inquiries.details')} className="sm:col-span-2"><Textarea id="iq-details" value={form.details} onChange={set('details')} maxLength={4000} /></Field>
          </div>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
            <Button type="submit" loading={busy} disabled={!customer && !(form.contactName && form.contactPhone)}>{t('common.create')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
