import { OPERATIONAL_STATUSES, TASK_PRIORITIES, TASK_STATUSES } from '@dj/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckSquare, Plus, Square } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, Input, NativeSelect, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { TBody, TD, TH, THead, TR, Table } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, qs } from '@/lib/api';
import { useDraft } from '@/lib/drafts';
import { useAuth } from '@/lib/auth';
import { useFormat, useLocalized } from '@/lib/format';
import { AsyncButton } from '@/components/ui/async-button';

export interface Task { id: string; title: string; description: string | null; kind: string; status: string; priority: string; assignedUserId: string | null; assigneeName: string | null; orderId: string | null; orderReference: string | null; isMandatory: boolean; dueAt: string | null }
const PRIORITY_TONE: Record<string, 'outline' | 'neutral' | 'warning' | 'danger'> = { low: 'outline', normal: 'neutral', high: 'warning', urgent: 'danger' };
const useAssignees = (enabled: boolean) => useQuery({ queryKey: ['task-assignees'], queryFn: () => api<{ users: { id: string; fullName: string }[]; roles: { id: string; key: string; nameAr: string; nameEn: string }[] }>('/api/tasks/assignees'), enabled });

export function TasksPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [creating, setCreating] = useState(false);
  return (
    <div>
      <PageHeader title={t('tasks.title')} subtitle={t('tasks.subtitle')} actions={can('tasks.create') && <Button onClick={() => setCreating(true)}><Plus /> {t('tasks.new')}</Button>} />
      <Card>
        <Tabs defaultValue="board">
          <div className="flex flex-wrap items-center justify-between gap-2 px-2">
            <TabsList>
              <TabsTrigger value="board">{t('tasks.board')}</TabsTrigger>
              <TabsTrigger value="list">{t('tasks.list')}</TabsTrigger>
              {can('tasks.templates.manage') && <TabsTrigger value="templates">{t('tasks.templates')}</TabsTrigger>}
            </TabsList>
            {can('tasks.view_all') && <NativeSelect className="w-auto" aria-label={t('tasks.all')} value={scope} onChange={(e) => setScope(e.target.value as 'mine' | 'all')}><option value="mine">{t('tasks.mine')}</option><option value="all">{t('tasks.all')}</option></NativeSelect>}
          </div>
          <TabsContent value="board"><TaskList scope={scope} board /></TabsContent>
          <TabsContent value="list"><TaskList scope={scope} /></TabsContent>
          {can('tasks.templates.manage') && <TabsContent value="templates"><TemplatesTab /></TabsContent>}
        </Tabs>
      </Card>
      {creating && <TaskDialog onClose={() => setCreating(false)} />}
    </div>
  );
}

export function TaskList({ scope, board, orderId }: { scope: 'mine' | 'all'; board?: boolean; orderId?: string }) {
  const { t } = useTranslation();
  const { dateTime } = useFormat();
  const q = useQuery({ queryKey: ['tasks', scope, orderId], queryFn: () => api<{ items: Task[] }>(`/api/tasks${qs({ scope, orderId })}`) });
  const [open, setOpen] = useState<string | null>(null);
  if (q.isPending) return <TableSkeleton />;
  if (q.isError) return <div className="p-4"><ErrorAlert error={q.error} /></div>;
  if (!q.data.items.length) return <EmptyState title={t('tasks.empty')} />;
  const card = (x: Task) => (
    <button key={x.id} type="button" onClick={() => setOpen(x.id)} className="w-full rounded-md border border-border bg-card p-2 text-start text-sm shadow-sm hover:border-primary" data-testid="task-card">
      <div className="font-medium">{x.title}</div>
      <div className="mt-1 flex flex-wrap gap-1 text-xs">
        <Badge tone={PRIORITY_TONE[x.priority] ?? 'neutral'}>{t(`tasks.priorities.${x.priority}`)}</Badge>
        {x.isMandatory && <Badge tone="berry">{t('events.mandatory')}</Badge>}
        {x.orderReference && <span className="ltr-data text-muted-foreground">{x.orderReference}</span>}
        {x.dueAt && <span className="text-muted-foreground">{dateTime(x.dueAt)}</span>}
      </div>
      {x.assigneeName && <div className="mt-1 text-xs text-muted-foreground">{x.assigneeName}</div>}
    </button>
  );
  return (
    <>
      {board ? (
        <div className="grid gap-3 p-4 md:grid-cols-4" data-testid="task-board">
          {(['todo', 'in_progress', 'waiting', 'completed'] as const).map((st) => (
            <div key={st} className="flex flex-col gap-2 rounded-md bg-muted/40 p-2" data-testid={`col-${st}`}>
              <div className="text-sm font-semibold">{t(`tasks.status.${st}`)} <span className="text-muted-foreground">({q.data.items.filter((x) => x.status === st).length})</span></div>
              {q.data.items.filter((x) => x.status === st).map(card)}
            </div>
          ))}
        </div>
      ) : (
        <Table>
          <THead><TR><TH>{t('tasks.taskTitle')}</TH><TH>{t('tasks.assignee')}</TH><TH>{t('tasks.due')}</TH><TH>{t('tasks.priority')}</TH><TH>{t('common.status')}</TH></TR></THead>
          <TBody>{q.data.items.map((x) => <TR key={x.id} className="cursor-pointer" onClick={() => setOpen(x.id)}><TD>{x.title} {x.isMandatory && <Badge tone="berry">{t('events.mandatory')}</Badge>}</TD><TD>{x.assigneeName ?? '—'}</TD><TD>{dateTime(x.dueAt)}</TD><TD>{t(`tasks.priorities.${x.priority}`)}</TD><TD>{t(`tasks.status.${x.status}`)}</TD></TR>)}</TBody>
        </Table>
      )}
      {open && <TaskDetail id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function TaskDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can, me } = useAuth();
  const { dateTime } = useFormat();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['task', id], queryFn: () => api<{ task: Task & { createdBy: string | null }; checklist: { id: string; label: string; isDone: boolean }[]; comments: { cm: { id: string; body: string; createdAt: string }; name: string | null }[] }>(`/api/tasks/${id}`) });
  const [comment, setComment] = useState('');
  const [error, setError] = useState<unknown>(null);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['task', id] }), qc.invalidateQueries({ queryKey: ['tasks'] })]);
  const act = async (fn: () => Promise<unknown>): Promise<boolean> => { setError(null); try { await fn(); await refresh(); return true; } catch (e) { setError(e); return false; } };
  const mine = q.data?.task.assignedUserId === me?.user.id;
  const canMove = can('tasks.manage') || mine;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={q.data?.task.title ?? ''} className="max-w-2xl">
        {q.isPending ? <TableSkeleton rows={2} /> : q.isError ? <ErrorAlert error={q.error} /> : (
          <div className="flex flex-col gap-3 text-sm">
            {q.data.task.description && <p className="whitespace-pre-wrap">{q.data.task.description}</p>}
            <div className="flex flex-wrap items-center gap-2">
              <NativeSelect className="w-auto" aria-label={t('common.status')} value={q.data.task.status} disabled={!canMove} onChange={(e) => act(() => api(`/api/tasks/${id}`, { method: 'PATCH', body: { status: e.target.value } }))}>
                {TASK_STATUSES.map((s) => <option key={s} value={s}>{t(`tasks.status.${s}`)}</option>)}
              </NativeSelect>
              {q.data.task.isMandatory && <Badge tone="berry">{t('tasks.mandatory')}</Badge>}
            </div>
            {q.data.checklist.length > 0 && <ul className="flex flex-col gap-1">{q.data.checklist.map((c) => <li key={c.id}><button type="button" className="flex items-center gap-2" disabled={!canMove} onClick={() => act(() => api(`/api/task-checklist-items/${c.id}/toggle`, { method: 'POST' }))}>{c.isDone ? <CheckSquare className="size-4 text-success" /> : <Square className="size-4" />}{c.label}</button></li>)}</ul>}
            <div className="flex flex-col gap-1"><span className="font-semibold">{t('tasks.comments')}</span>{q.data.comments.map((c) => <div key={c.cm.id} className="rounded bg-muted/40 p-2"><span className="text-xs text-muted-foreground">{c.name} · {dateTime(c.cm.createdAt)}</span><p>{c.cm.body}</p></div>)}</div>
            <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api(`/api/tasks/${id}/comments`, { method: 'POST', body: { body: comment } }))) setComment(''); }}>
              <Input aria-label={t('tasks.addComment')} placeholder={t('tasks.addComment')} value={comment} onChange={(e) => setComment(e.target.value)} required />
              <Button type="submit" size="sm">{t('common.add')}</Button>
            </form>
            {error !== null && <ErrorAlert error={error} />}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function TaskDialog({ orderId, onClose }: { orderId?: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const qc = useQueryClient();
  const people = useAssignees(can('tasks.manage'));
  const [f, setF, clearDraft, restored] = useDraft(`task-new-${orderId ?? 'general'}`, { title: '', description: '', priority: 'normal', assignedUserId: '', dueAt: '', isMandatory: false, checklist: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('tasks.new')}>
        <form className="flex flex-col gap-3" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError(null);
          try { await api('/api/tasks', { method: 'POST', body: { title: f.title, description: f.description || undefined, priority: f.priority, assignedUserId: f.assignedUserId || null, orderId: orderId ?? null, isMandatory: f.isMandatory, dueAt: f.dueAt ? new Date(f.dueAt).toISOString() : null, kind: orderId ? 'event' : 'general', checklist: f.checklist.split('\n').map((x) => x.trim()).filter(Boolean) } }); await qc.invalidateQueries({ queryKey: ['tasks'] }); clearDraft(); onClose(); }
          catch (err) { setError(err); } finally { setBusy(false); }
        }}>
          {restored && <p className="text-xs text-muted-foreground" data-testid="draft-restored">{t('drafts.restored')}</p>}
          <Field id="tk-t" label={t('tasks.taskTitle')}><Input id="tk-t" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required minLength={2} /></Field>
          <Field id="tk-d" label={t('tasks.description')}><Textarea id="tk-d" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="tk-p" label={t('tasks.priority')}><NativeSelect id="tk-p" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>{TASK_PRIORITIES.map((p) => <option key={p} value={p}>{t(`tasks.priorities.${p}`)}</option>)}</NativeSelect></Field>
            <Field id="tk-due" label={t('tasks.due')}><Input id="tk-due" type="datetime-local" dir="ltr" value={f.dueAt} onChange={(e) => setF({ ...f, dueAt: e.target.value })} /></Field>
            {can('tasks.manage') && <Field id="tk-a" label={t('tasks.assignee')}><NativeSelect id="tk-a" value={f.assignedUserId} onChange={(e) => setF({ ...f, assignedUserId: e.target.value })}><option value="">{t('tasks.mine')}</option>{people.data?.users.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}</NativeSelect></Field>}
          </div>
          <Field id="tk-c" label={t('tasks.checklist')}><Textarea id="tk-c" value={f.checklist} onChange={(e) => setF({ ...f, checklist: e.target.value })} /></Field>
          {can('tasks.manage') && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-berry" checked={f.isMandatory} onChange={(e) => setF({ ...f, isMandatory: e.target.checked })} />{t('tasks.mandatory')}</label>}
          {error !== null && <ErrorAlert error={error} />}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button><Button type="submit" loading={busy}>{t('common.save')}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TemplatesTab() {
  const { t } = useTranslation();
  const localized = useLocalized();
  const qc = useQueryClient();
  const people = useAssignees(true);
  const q = useQuery({ queryKey: ['wf-templates'], queryFn: () => api<{ items: { id: string; triggerStatus: string; titleAr: string; titleEn: string; assigneeRoleId: string | null; isMandatory: boolean; isActive: boolean; dueOffsetMinutes: number }[] }>('/api/workflow-task-templates') });
  const [f, setF] = useState({ triggerStatus: 'scheduled', titleAr: '', titleEn: '', assigneeRoleId: '', dueOffsetMinutes: '0', isMandatory: false });
  const [error, setError] = useState<unknown>(null);
  return (
    <div className="flex flex-col gap-4 p-4">
      <form className="grid gap-2 sm:grid-cols-6 sm:items-end" onSubmit={async (e) => { e.preventDefault(); setError(null); try { await api('/api/workflow-task-templates', { method: 'POST', body: { ...f, assigneeRoleId: f.assigneeRoleId || null, dueOffsetMinutes: Number(f.dueOffsetMinutes) } }); await qc.invalidateQueries({ queryKey: ['wf-templates'] }); setF({ ...f, titleAr: '', titleEn: '' }); } catch (err) { setError(err); } }}>
        <Field id="wf-s" label={t('tasks.trigger')}><NativeSelect id="wf-s" value={f.triggerStatus} onChange={(e) => setF({ ...f, triggerStatus: e.target.value })}>{OPERATIONAL_STATUSES.map((s) => <option key={s} value={s}>{t(`status.order.${s}`)}</option>)}</NativeSelect></Field>
        <Field id="wf-ar" label={t('carts.nameAr')}><Input id="wf-ar" value={f.titleAr} onChange={(e) => setF({ ...f, titleAr: e.target.value })} required /></Field>
        <Field id="wf-en" label={t('carts.nameEn')}><Input id="wf-en" dir="ltr" value={f.titleEn} onChange={(e) => setF({ ...f, titleEn: e.target.value })} required /></Field>
        <Field id="wf-r" label={t('tasks.assigneeRole')}><NativeSelect id="wf-r" value={f.assigneeRoleId} onChange={(e) => setF({ ...f, assigneeRoleId: e.target.value })}><option value="">—</option>{people.data?.roles.map((r) => <option key={r.id} value={r.id}>{localized(r)}</option>)}</NativeSelect></Field>
        <Field id="wf-o" label={t('tasks.dueOffset')}><Input id="wf-o" dir="ltr" inputMode="numeric" value={f.dueOffsetMinutes} onChange={(e) => setF({ ...f, dueOffsetMinutes: e.target.value })} /></Field>
        <div className="flex flex-col gap-2"><label className="flex items-center gap-2 text-xs"><input type="checkbox" className="accent-berry" checked={f.isMandatory} onChange={(e) => setF({ ...f, isMandatory: e.target.checked })} />{t('events.mandatory')}</label><Button type="submit" size="sm"><Plus /> {t('common.add')}</Button></div>
      </form>
      {error !== null && <ErrorAlert error={error} />}
      {q.data && (q.data.items.length === 0 ? <EmptyState title={t('common.none')} /> : (
        <Table>
          <THead><TR><TH>{t('tasks.trigger')}</TH><TH>{t('tasks.taskTitle')}</TH><TH>{t('tasks.assigneeRole')}</TH><TH /></TR></THead>
          <TBody>{q.data.items.map((x) => <TR key={x.id}><TD>{t(`status.order.${x.triggerStatus}`)}</TD><TD>{localized({ nameAr: x.titleAr, nameEn: x.titleEn })} {x.isMandatory && <Badge tone="berry">{t('events.mandatory')}</Badge>}</TD><TD>{(() => { const r = people.data?.roles.find((r) => r.id === x.assigneeRoleId); return r ? localized(r) : '—'; })()}</TD><TD><AsyncButton size="sm" variant="ghost" action={async () => { await api(`/api/workflow-task-templates/${x.id}`, { method: 'PATCH', body: { isActive: !x.isActive } }); await qc.invalidateQueries({ queryKey: ['wf-templates'] }); }}>{x.isActive ? t('carts.active') : t('users.status.inactive')}</AsyncButton></TD></TR>)}</TBody>
        </Table>
      ))}
    </div>
  );
}
