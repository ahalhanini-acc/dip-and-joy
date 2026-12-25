import { COMPLAINT_STATUSES } from '@dj/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, MessageCircle, Plus, Star } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { CustomerPicker, type PickedCustomer } from '@/components/data/CustomerPicker';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Alert, EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, Input, NativeSelect, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, ApiClientError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat, useLocalized } from '@/lib/format';
import { newKey } from '../finance/InvoicesPage';
import { AsyncButton } from '@/components/ui/async-button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';

// ───────────── Website content ─────────────
interface Page { id: string; slug: string; titleAr: string; titleEn: string; bodyAr: string | null; bodyEn: string | null; seoDescriptionAr: string | null; seoDescriptionEn: string | null; isPublished: boolean }
interface Faq { id: string; questionAr: string; questionEn: string; answerAr: string; answerEn: string; sortOrder: number; isPublished: boolean }

export function WebsiteAdminPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  return (
    <div>
      <PageHeader title={t('eng.website')} subtitle={t('eng.websiteSubtitle')} actions={<Button asChild variant="outline"><a href="/site" target="_blank" rel="noopener"><ExternalLink /> {t('eng.openSite')}</a></Button>} />
      <Card>
        <Tabs defaultValue={can('website.content.manage') ? 'pages' : 'submissions'}>
          <TabsList className="px-2">
            {can('website.content.manage') && <TabsTrigger value="pages">{t('eng.pages')}</TabsTrigger>}
            {can('website.content.manage') && <TabsTrigger value="faqs">{t('eng.faqs')}</TabsTrigger>}
            {can('website.submissions.view') && <TabsTrigger value="submissions">{t('eng.submissions')}</TabsTrigger>}
          </TabsList>
          {can('website.content.manage') && <TabsContent value="pages"><PagesTab /></TabsContent>}
          {can('website.content.manage') && <TabsContent value="faqs"><FaqsTab /></TabsContent>}
          {can('website.submissions.view') && <TabsContent value="submissions"><SubmissionsTab /></TabsContent>}
        </Tabs>
      </Card>
    </div>
  );
}

const PublishedBadge = ({ on }: { on: boolean }) => { const { t } = useTranslation(); return <Badge tone={on ? 'success' : 'outline'}>{on ? t('eng.published') : t('eng.draft')}</Badge>; };

function PagesTab() {
  const { t } = useTranslation();
  const localized = useLocalized();
  const q = useQuery({ queryKey: ['website-pages'], queryFn: () => api<{ items: Page[] }>('/api/website/pages') });
  const [editing, setEditing] = useState<Partial<Page> | null>(null);
  return (
    <div>
      <div className="flex justify-end p-4"><Button onClick={() => setEditing({ isPublished: false })}><Plus /> {t('eng.newPage')}</Button></div>
      {q.isPending ? <TableSkeleton /> : q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : !q.data?.items.length ? <EmptyState title={t('common.none')} /> : (
        <Table>
          <THead><TR><TH>{t('eng.slug')}</TH><TH>{t('tasks.taskTitle')}</TH><TH>{t('common.status')}</TH><TH /></TR></THead>
          <TBody>{q.data.items.map((p) => <TR key={p.id}><TD className="ltr-data">/site/p/{p.slug}</TD><TD>{localized({ nameAr: p.titleAr, nameEn: p.titleEn })}</TD><TD><PublishedBadge on={p.isPublished} /></TD><TD><Button size="sm" variant="ghost" onClick={() => setEditing(p)}>{t('common.edit')}</Button></TD></TR>)}</TBody>
        </Table>
      )}
      {editing && <PageDialog value={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function PageDialog({ value, onClose }: { value: Partial<Page>; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [f, setF] = useState({ slug: value.slug ?? '', titleAr: value.titleAr ?? '', titleEn: value.titleEn ?? '', bodyAr: value.bodyAr ?? '', bodyEn: value.bodyEn ?? '', seoDescriptionAr: value.seoDescriptionAr ?? '', seoDescriptionEn: value.seoDescriptionEn ?? '', isPublished: !!value.isPublished });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={value.id ? t('common.edit') : t('eng.newPage')} className="max-w-3xl">
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(null); try { await api(value.id ? `/api/website/pages/${value.id}` : '/api/website/pages', { method: value.id ? 'PATCH' : 'POST', body: f }); await qc.invalidateQueries({ queryKey: ['website-pages'] }); onClose(); } catch (err) { setError(err); } finally { setBusy(false); } }}>
          <Field id="wp-slug" label={t('eng.slug')}><Input id="wp-slug" dir="ltr" value={f.slug} onChange={set('slug')} required disabled={!!value.id} /></Field>
          <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" className="size-4 accent-berry" checked={f.isPublished} onChange={(e) => setF({ ...f, isPublished: e.target.checked })} />{t('eng.published')}</label>
          <Field id="wp-ar" label={t('carts.nameAr')}><Input id="wp-ar" value={f.titleAr} onChange={set('titleAr')} required /></Field>
          <Field id="wp-en" label={t('carts.nameEn')}><Input id="wp-en" dir="ltr" value={f.titleEn} onChange={set('titleEn')} required /></Field>
          <Field id="wp-bar" label={t('eng.bodyAr')}><Textarea id="wp-bar" rows={8} value={f.bodyAr} onChange={set('bodyAr')} /></Field>
          <Field id="wp-ben" label={t('eng.bodyEn')}><Textarea id="wp-ben" rows={8} dir="ltr" value={f.bodyEn} onChange={set('bodyEn')} /></Field>
          <Field id="wp-sar" label={t('eng.seoAr')}><Input id="wp-sar" value={f.seoDescriptionAr} onChange={set('seoDescriptionAr')} maxLength={170} /></Field>
          <Field id="wp-sen" label={t('eng.seoEn')}><Input id="wp-sen" dir="ltr" value={f.seoDescriptionEn} onChange={set('seoDescriptionEn')} maxLength={170} /></Field>
          {error !== null && <div className="sm:col-span-2"><ErrorAlert error={error} /></div>}
          <DialogFooter className="sm:col-span-2"><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function FaqsTab() {
  const { t } = useTranslation();
  const localized = useLocalized();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['website-faqs'], queryFn: () => api<{ items: Faq[] }>('/api/website/faqs') });
  const [f, setF] = useState({ questionAr: '', questionEn: '', answerAr: '', answerEn: '', isPublished: true });
  const [error, setError] = useState<unknown>(null);
  return (
    <div className="flex flex-col gap-4 p-4">
      <form className="grid gap-2 sm:grid-cols-2" onSubmit={async (e) => { e.preventDefault(); setError(null); try { await api('/api/website/faqs', { method: 'POST', body: f }); setF({ questionAr: '', questionEn: '', answerAr: '', answerEn: '', isPublished: true }); await qc.invalidateQueries({ queryKey: ['website-faqs'] }); } catch (err) { setError(err); } }}>
        <Input aria-label={t('eng.questionAr')} placeholder={t('eng.questionAr')} value={f.questionAr} onChange={(e) => setF({ ...f, questionAr: e.target.value })} required />
        <Input aria-label={t('eng.questionEn')} placeholder={t('eng.questionEn')} dir="ltr" value={f.questionEn} onChange={(e) => setF({ ...f, questionEn: e.target.value })} required />
        <Textarea aria-label={t('eng.answerAr')} placeholder={t('eng.answerAr')} value={f.answerAr} onChange={(e) => setF({ ...f, answerAr: e.target.value })} required />
        <Textarea aria-label={t('eng.answerEn')} placeholder={t('eng.answerEn')} dir="ltr" value={f.answerEn} onChange={(e) => setF({ ...f, answerEn: e.target.value })} required />
        <Button type="submit" size="sm" className="self-start"><Plus /> {t('eng.newFaq')}</Button>
      </form>
      {error !== null && <ErrorAlert error={error} />}
      <ul className="flex flex-col gap-2">{q.data?.items.map((x) => <li key={x.id} className="flex items-center justify-between gap-2 rounded-md border border-border p-2 text-sm"><span>{localized({ nameAr: x.questionAr, nameEn: x.questionEn })}</span><AsyncButton size="sm" variant="ghost" action={async () => { await api(`/api/website/faqs/${x.id}`, { method: 'PATCH', body: { isPublished: !x.isPublished } }); await qc.invalidateQueries({ queryKey: ['website-faqs'] }); }}><PublishedBadge on={x.isPublished} /></AsyncButton></li>)}</ul>
    </div>
  );
}

function SubmissionsTab() {
  const { t } = useTranslation();
  const { dateTime, date } = useFormat();
  const q = useQuery({ queryKey: ['website-submissions'], queryFn: () => api<{ items: { id: string; reference: string; status: string; contactName: string | null; contactPhone: string | null; eventDate: string | null; guestCount: number | null; city: string | null; createdAt: string }[] }>('/api/website/submissions') });
  if (q.isPending) return <TableSkeleton />;
  if (!q.data?.items.length) return <EmptyState title={t('common.none')} />;
  return (
    <Table data-testid="website-submissions">
      <THead><TR><TH>{t('purchasing.number')}</TH><TH>{t('audit.time')}</TH><TH>{t('site.name')}</TH><TH>{t('site.phone')}</TH><TH>{t('site.eventDate')}</TH><TH>{t('site.guestCount')}</TH><TH>{t('common.status')}</TH></TR></THead>
      <TBody>{q.data.items.map((s) => <TR key={s.id}><TD><Link to="/inquiries" className="ltr-data text-primary hover:underline">{s.reference}</Link></TD><TD className="text-xs">{dateTime(s.createdAt)}</TD><TD>{s.contactName}</TD><TD className="ltr-data">{s.contactPhone}</TD><TD>{date(s.eventDate)}</TD><TD>{s.guestCount ?? '—'}</TD><TD>{t(`status.inquiry.${s.status}`)}</TD></TR>)}</TBody>
    </Table>
  );
}

// ───────────── Feedback & complaints ─────────────
export function FeedbackAdminPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  return (
    <div>
      <PageHeader title={t('eng.feedback')} subtitle={t('eng.feedbackSubtitle')} />
      <Card>
        <Tabs defaultValue={can('feedback.view') ? 'ratings' : 'complaints'}>
          <TabsList className="px-2">
            {can('feedback.view') && <TabsTrigger value="ratings">{t('eng.ratings')}</TabsTrigger>}
            {can('complaints.view') && <TabsTrigger value="complaints">{t('eng.complaints')}</TabsTrigger>}
          </TabsList>
          {can('feedback.view') && <TabsContent value="ratings"><RatingsTab /></TabsContent>}
          {can('complaints.view') && <TabsContent value="complaints"><ComplaintsTab /></TabsContent>}
        </Tabs>
      </Card>
    </div>
  );
}

function RatingsTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { dateTime } = useFormat();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['feedback-list'], queryFn: () => api<{ items: { id: string; orderReference: string; customerName: string; productQuality: number; cartPresentation: number; staffProfessionalism: number; punctuality: number; overallExperience: number; comments: string | null; publishConsent: boolean; publishedAt: string | null; createdAt: string }[]; averages: Record<string, string | null>; count: number }>('/api/feedback') });
  if (q.isPending) return <TableSkeleton />;
  if (q.isError) return <div className="p-4"><ErrorAlert error={q.error} /></div>;
  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">{(['productQuality', 'cartPresentation', 'staffProfessionalism', 'punctuality', 'overallExperience'] as const).map((k) => <div key={k} className="rounded-md border border-border p-2 text-sm"><div className="text-muted-foreground">{t(`fb.${k}`)}</div><div className="flex items-center gap-1 text-lg font-semibold"><Star className="size-4 fill-wood-light text-wood-light" /> {q.data.averages[k] ?? '—'}</div></div>)}</div>
      {!q.data.items.length ? <EmptyState title={t('common.none')} /> : (
        <Table>
          <THead><TR><TH>{t('orders.reference')}</TH><TH>{t('finance.customer')}</TH><TH>{t('fb.overallExperience')}</TH><TH>{t('fb.comments')}</TH><TH>{t('eng.consent')}</TH><TH /></TR></THead>
          <TBody>{q.data.items.map((f) => <TR key={f.id}><TD className="ltr-data">{f.orderReference}<span className="block text-xs text-muted-foreground">{dateTime(f.createdAt)}</span></TD><TD>{f.customerName}</TD><TD><Badge tone={f.overallExperience >= 4 ? 'success' : f.overallExperience <= 2 ? 'danger' : 'warning'}>{f.overallExperience}/5</Badge></TD><TD className="max-w-xs text-sm">{f.comments}</TD><TD>{f.publishConsent ? '✓' : '—'}</TD><TD>{can('feedback.publish') && f.publishConsent && <AsyncButton size="sm" variant="ghost" action={async () => { await api(`/api/feedback/${f.id}/publish`, { method: 'POST' }); await qc.invalidateQueries({ queryKey: ['feedback-list'] }); }}>{f.publishedAt ? t('eng.unpublish') : t('eng.publish')}</AsyncButton>}</TD></TR>)}</TBody>
        </Table>
      )}
    </div>
  );
}

interface Complaint { id: string; number: string; customerName: string; orderReference: string | null; category: string; description: string; status: string; responsibleName: string | null; resolutionNotes: string | null; createdAt: string }

function ComplaintsTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { dateTime } = useFormat();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['complaints'], queryFn: () => api<{ items: Complaint[] }>('/api/complaints') });
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Complaint | null>(null);
  return (
    <div>
      {can('complaints.manage') && <div className="flex justify-end p-4"><Button onClick={() => setCreating(true)}><Plus /> {t('eng.newComplaint')}</Button></div>}
      {q.isPending ? <TableSkeleton /> : q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : !q.data?.items.length ? <EmptyState title={t('common.none')} /> : (
        <Table data-testid="complaints-table">
          <THead><TR><TH>{t('purchasing.number')}</TH><TH>{t('finance.customer')}</TH><TH>{t('eng.category')}</TH><TH>{t('eng.responsible')}</TH><TH>{t('common.status')}</TH><TH /></TR></THead>
          <TBody>{q.data.items.map((x) => <TR key={x.id}><TD className="ltr-data">{x.number}<span className="block text-xs text-muted-foreground">{dateTime(x.createdAt)}</span></TD><TD>{x.customerName}{x.orderReference && <span className="ltr-data block text-xs text-muted-foreground">{x.orderReference}</span>}</TD><TD>{x.category}<span className="block max-w-xs text-xs text-muted-foreground">{x.description}</span></TD><TD>{x.responsibleName ?? '—'}</TD><TD><Badge tone={x.status === 'resolved' || x.status === 'closed' ? 'success' : x.status === 'open' ? 'danger' : 'warning'}>{t(`eng.complaintStatus.${x.status}`)}</Badge></TD><TD>{can('complaints.manage') && <Button size="sm" variant="ghost" onClick={() => setEditing(x)}>{t('common.edit')}</Button>}</TD></TR>)}</TBody>
        </Table>
      )}
      {creating && <ComplaintDialog onClose={() => setCreating(false)} />}
      {editing && <ComplaintUpdateDialog complaint={editing} onClose={() => { setEditing(null); void qc.invalidateQueries({ queryKey: ['complaints'] }); }} />}
    </div>
  );
}

function ComplaintDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [customer, setCustomer] = useState<PickedCustomer | null>(null);
  const [f, setF] = useState({ category: '', description: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('eng.newComplaint')}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => { e.preventDefault(); if (!customer) return; setBusy(true); setError(null); try { await api('/api/complaints', { method: 'POST', body: { customerId: customer.id, ...f } }); await qc.invalidateQueries({ queryKey: ['complaints'] }); onClose(); } catch (err) { setError(err); } finally { setBusy(false); } }}>
          <Field id="cp-c" label={t('finance.customer')}><CustomerPicker id="cp-c" value={customer} onChange={setCustomer} /></Field>
          <Field id="cp-cat" label={t('eng.category')}><Input id="cp-cat" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} required minLength={2} /></Field>
          <Field id="cp-d" label={t('tasks.description')}><Textarea id="cp-d" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} required minLength={3} /></Field>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy} disabled={!customer}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ComplaintUpdateDialog({ complaint, onClose }: { complaint: Complaint; onClose: () => void }) {
  const { t } = useTranslation();
  const [f, setF] = useState({ status: complaint.status, resolutionNotes: complaint.resolutionNotes ?? '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={complaint.number}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(null); try { await api(`/api/complaints/${complaint.id}`, { method: 'PATCH', body: { status: f.status, resolutionNotes: f.resolutionNotes || undefined } }); onClose(); } catch (err) { setError(err); } finally { setBusy(false); } }}>
          <Field id="cu-s" label={t('common.status')}><NativeSelect id="cu-s" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{COMPLAINT_STATUSES.map((s) => <option key={s} value={s}>{t(`eng.complaintStatus.${s}`)}</option>)}</NativeSelect></Field>
          <Field id="cu-r" label={t('eng.resolution')}><Textarea id="cu-r" value={f.resolutionNotes} onChange={(e) => setF({ ...f, resolutionNotes: e.target.value })} /></Field>
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── WhatsApp, delivery log, recurring tasks, jobs ─────────────
export function MessagingPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { dateTime } = useFormat();
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['wa-status'], queryFn: () => api<{ configured: boolean; provider: string | null }>('/api/whatsapp/status'), enabled: can('notifications.whatsapp.send') });
  const templates = useQuery({ queryKey: ['wa-templates'], queryFn: () => api<{ items: { id: string; name: string; language: string; category: string; body: string; isActive: boolean }[] }>('/api/whatsapp/templates'), enabled: can('notifications.whatsapp.send') });
  const log = useQuery({ queryKey: ['wa-log'], queryFn: () => api<{ items: { id: string; customerName: string | null; recipient: string; status: string; attempts: number; nextAttemptAt: string | null; lastError: string | null; createdAt: string }[] }>('/api/notification-deliveries'), enabled: can('notifications.delivery_logs.view') });
  const recurring = useQuery({ queryKey: ['recurring'], queryFn: () => api<{ items: { id: string; title: string; rrule: string; nextRunAt: string | null; isActive: boolean }[] }>('/api/recurring-tasks'), enabled: can('tasks.templates.manage') });
  const [tpl, setTpl] = useState({ name: '', language: 'ar', category: 'utility', body: '' });
  const [rec, setRec] = useState({ title: '', freq: 'DAILY' });
  const [resending, setResending] = useState<{ id: string; name: string | null; key: string } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const run = async (fn: () => Promise<unknown>, key: string): Promise<boolean> => { setError(null); try { await fn(); await qc.invalidateQueries({ queryKey: [key] }); return true; } catch (e) { setError(e); return false; } };
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('eng.messaging')} subtitle={t('eng.messagingSubtitle')} actions={can('system.jobs.run') && <AsyncButton variant="outline" action={() => run(async () => { const r = await api<{ recurringTasks: number; notifications: number }>('/api/system/jobs/run', { method: 'POST' }); toast.success(t('eng.jobsDone', { tasks: r.recurringTasks, notifications: r.notifications })); }, 'notifications')}>{t('eng.runJobs')}</AsyncButton>} />
      {error !== null && <ErrorAlert error={error} />}
      {status.data && (status.data.configured ? <Alert tone="info">{t('eng.configured', { provider: status.data.provider })}</Alert> : <div data-testid="wa-unconfigured"><Alert tone="warning">{t('eng.notConfigured')}</Alert></div>)}
      {can('notifications.whatsapp.send') && (
        <Card>
          <CardHeader><CardTitle>{t('eng.templates')}</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3">
            <ul className="text-sm">{templates.data?.items.map((x) => <li key={x.id}><span className="ltr-data font-medium">{x.name}</span> · {x.language} · <span className="text-muted-foreground">{x.body}</span></li>)}</ul>
            {can('notifications.whatsapp.configure') && (
              <form className="grid gap-2 sm:grid-cols-[10rem_6rem_8rem_1fr_auto]" onSubmit={(e) => { e.preventDefault(); void run(() => api('/api/whatsapp/templates', { method: 'POST', body: { ...tpl, variables: [...tpl.body.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)].map((m) => m[1]).filter((v) => v !== 'customer_name') } }), 'wa-templates').then((ok) => ok && setTpl({ ...tpl, name: '', body: '' })); }}>
                <Input aria-label={t('eng.templateName')} placeholder={t('eng.templateName')} dir="ltr" value={tpl.name} onChange={(e) => setTpl({ ...tpl, name: e.target.value })} required />
                <NativeSelect aria-label={t('eng.language')} value={tpl.language} onChange={(e) => setTpl({ ...tpl, language: e.target.value })}><option value="ar">AR</option><option value="en">EN</option></NativeSelect>
                <NativeSelect aria-label={t('eng.category')} value={tpl.category} onChange={(e) => setTpl({ ...tpl, category: e.target.value })}><option value="utility">utility</option><option value="marketing">marketing</option></NativeSelect>
                <Input aria-label={t('eng.templateBody')} placeholder={t('eng.templateBody')} value={tpl.body} onChange={(e) => setTpl({ ...tpl, body: e.target.value })} required />
                <Button type="submit" size="sm"><Plus /> {t('eng.newTemplate')}</Button>
              </form>
            )}
          </CardContent>
        </Card>
      )}
      {can('notifications.delivery_logs.view') && (
        <Card>
          <CardHeader><CardTitle>{t('eng.deliveries')}</CardTitle></CardHeader>
          <CardContent>{log.isError ? <ErrorAlert error={log.error} onRetry={() => void log.refetch()} /> : !log.data?.items.length ? <EmptyState title={t('common.none')} /> : <Table><THead><TR><TH>{t('audit.time')}</TH><TH>{t('eng.recipient')}</TH><TH>{t('common.status')}</TH><TH>{t('eng.attempts')}</TH><TH /></TR></THead><TBody>{log.data.items.map((d) => { const dead = d.status === 'failed' && !d.nextAttemptAt; return <TR key={d.id} data-testid="delivery-row"><TD className="text-xs">{dateTime(d.createdAt)}</TD><TD>{d.customerName} <span className="ltr-data text-xs text-muted-foreground">{d.recipient}</span></TD><TD><Badge tone={d.status === 'submitted' || d.status === 'delivered' || d.status === 'read' ? 'success' : d.status === 'failed' ? 'danger' : 'outline'}>{dead ? t('eng.deadLettered') : t(`eng.deliveryStatus.${d.status}`)}</Badge>{d.status === 'failed' && d.nextAttemptAt && <span className="block text-xs text-muted-foreground">{t('eng.nextAttempt', { time: dateTime(d.nextAttemptAt) })}</span>}{d.lastError && d.status !== 'submitted' && <span className="ltr-data block text-xs text-muted-foreground">{d.lastError}</span>}</TD><TD className="tabular-nums">{d.attempts}</TD><TD className="text-end">{dead && can('notifications.whatsapp.resend') && <Button size="sm" variant="outline" data-testid="resend" onClick={() => setResending({ id: d.id, name: d.customerName, key: newKey() })}><MessageCircle /> {t('eng.resend')}</Button>}</TD></TR>; })}</TBody></Table>}</CardContent>
        </Card>
      )}
      <ConfirmDialog
        open={!!resending}
        onOpenChange={(o) => !o && setResending(null)}
        title={t('eng.resendTitle')}
        body={t('eng.resendBody', { name: resending?.name ?? '' })}
        confirmLabel={t('eng.resend')}
        requireReason
        onConfirm={async (reason) => {
          const r = await api<{ sent: boolean }>(`/api/notification-deliveries/${resending!.id}/resend`, { method: 'POST', body: { idempotencyKey: resending!.key, reason } });
          toast[r.sent ? 'success' : 'info'](t(r.sent ? 'eng.resendSent' : 'eng.resendQueued'));
          await qc.invalidateQueries({ queryKey: ['wa-log'] });
          setResending(null);
        }}
      />
      {can('tasks.templates.manage') && (
        <Card>
          <CardHeader><CardTitle>{t('eng.recurring')}</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3">
            <ul className="text-sm">{recurring.data?.items.map((r) => <li key={r.id} className={r.isActive ? '' : 'text-muted-foreground line-through'}>{r.title} · <span className="ltr-data">{r.rrule}</span> · {t('eng.nextRun')}: {dateTime(r.nextRunAt)}</li>)}</ul>
            <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => api('/api/recurring-tasks', { method: 'POST', body: { title: rec.title, rrule: rec.freq === 'MONTHLY' ? 'FREQ=MONTHLY;BYMONTHDAY=1' : rec.freq === 'WEEKLY' ? 'FREQ=WEEKLY;BYDAY=SA' : 'FREQ=DAILY' } }), 'recurring').then((ok) => ok && setRec({ ...rec, title: '' })); }}>
              <Input className="w-64" aria-label={t('tasks.taskTitle')} placeholder={t('tasks.taskTitle')} value={rec.title} onChange={(e) => setRec({ ...rec, title: e.target.value })} required minLength={2} />
              <NativeSelect className="w-auto" aria-label={t('eng.rrule')} value={rec.freq} onChange={(e) => setRec({ ...rec, freq: e.target.value })}><option value="DAILY">{t('eng.daily')}</option><option value="WEEKLY">{t('eng.weekly')}</option><option value="MONTHLY">{t('eng.monthly')}</option></NativeSelect>
              <Button type="submit" size="sm"><Plus /> {t('common.add')}</Button>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** Customer page action: WhatsApp message (sent via provider, or a manual wa.me link when unconfigured). */
export function WhatsAppButton({ customerId }: { customerId: string }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [key, setKey] = useState(newKey);
  const [result, setResult] = useState<{ sent: boolean; manualLink?: string } | null>(null);
  const [fallbackLink, setFallbackLink] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const templates = useQuery({ queryKey: ['wa-templates'], queryFn: () => api<{ items: { id: string; name: string; language: string; isActive: boolean }[] }>('/api/whatsapp/templates'), enabled: open });
  if (!can('notifications.whatsapp.send')) return null;
  return (
    <>
      <Button variant="outline" onClick={() => { setOpen(true); setResult(null); setKey(newKey()); }}><MessageCircle /> {t('eng.sendWhatsApp')}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title={t('eng.sendWhatsApp')}>
          {result ? (result.sent ? <p className="text-success">{t('eng.sentOk')}</p> : <div className="flex flex-col gap-3"><Alert tone="warning">{t('eng.notConfigured')}</Alert>{result.manualLink && <Button asChild><a href={result.manualLink} target="_blank" rel="noopener noreferrer" data-testid="wa-manual-link">{t('eng.openWhatsApp')}</a></Button>}</div>) : (
            <form className="flex flex-col gap-3" onSubmit={async (e) => { e.preventDefault(); setError(null); setFallbackLink(null); try { setResult(await api('/api/whatsapp/messages', { method: 'POST', body: { idempotencyKey: key, customerId, templateId: templateId || undefined, text: templateId ? undefined : text } })); } catch (err) { setError(err); const link = err instanceof ApiClientError ? (err.details as { manualLink?: string } | undefined)?.manualLink : undefined; setFallbackLink(link ?? null); } }}>
              <Field id="wa-t" label={t('eng.templates')}><NativeSelect id="wa-t" value={templateId} onChange={(e) => setTemplateId(e.target.value)}><option value="">—</option>{templates.data?.items.filter((x) => x.isActive).map((x) => <option key={x.id} value={x.id}>{x.name} ({x.language})</option>)}</NativeSelect></Field>
              {!templateId && <Field id="wa-m" label={t('eng.message')}><Textarea id="wa-m" value={text} onChange={(e) => setText(e.target.value)} required /></Field>}
              {error !== null && <ErrorAlert error={error} />}
              {error !== null && fallbackLink && <Button asChild variant="outline"><a href={fallbackLink} target="_blank" rel="noopener noreferrer" data-testid="wa-manual-link">{t('eng.openWhatsApp')}</a></Button>}
              <DialogFooter><Button type="submit">{t('common.confirm')}</Button></DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Order page action: create a feedback link (after service) and copy it. */
export function FeedbackLinkButton({ orderId, status }: { orderId: string; status: string }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const [error, setError] = useState<unknown>(null);
  const [link, setLink] = useState<string | null>(null);
  if (!can('feedback.request') || !['service_completed', 'returning', 'returned', 'under_reconciliation', 'awaiting_manager_approval', 'operationally_closed'].includes(status)) return null;
  const create = async () => {
    setError(null);
    try {
      const r = await api<{ url: string }>(`/api/orders/${orderId}/feedback-link`, { method: 'POST' });
      setLink(r.url); // always shown, so the link is never lost (FE-14)
      try {
        await navigator.clipboard.writeText(r.url);
        toast.success(t('eng.linkCopied'));
      } catch {
        toast.info(t('eng.linkCreatedCopyManually'));
      }
    } catch (e) {
      setError(e);
    }
  };
  return (
    <span className="inline-flex flex-col gap-1">
      <AsyncButton size="sm" variant="outline" action={create}><Star /> {t('eng.feedbackLink')}</AsyncButton>
      {link && <Input readOnly dir="ltr" value={link} aria-label={t('eng.feedbackLink')} onFocus={(e) => e.currentTarget.select()} data-testid="feedback-link-url" />}
      {error !== null && <ErrorAlert error={error} />}
    </span>
  );
}
