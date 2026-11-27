import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquarePlus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState, ErrorAlert, TableSkeleton } from '@/components/ui/feedback';
import { Field, NativeSelect, Textarea } from '@/components/ui/input';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat } from '@/lib/format';

interface Log { id: string; channel: string; direction: string; summary: string; occurredAt: string; userName: string | null }

/** Communication history for a customer / inquiry / order, with quick logging (communications.* keys). */
export function CommunicationsPanel({ customerId, inquiryId, orderId }: { customerId?: string | null; inquiryId?: string | null; orderId?: string | null }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { dateTime } = useFormat();
  const qc = useQueryClient();
  const key = ['comms', customerId, inquiryId, orderId];
  const q = useQuery({ queryKey: key, queryFn: () => api<{ items: Log[] }>(`/api/communications${qs({ customerId, inquiryId, orderId })}`), enabled: can('communications.view') });
  const [form, setForm] = useState({ channel: 'whatsapp', direction: 'inbound', summary: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  if (!can('communications.view')) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('comms.title')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {can('communications.create') && (
          <form
            className="grid gap-3 rounded-md border border-dashed border-input p-3 md:grid-cols-[auto_auto_1fr_auto] md:items-end"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                await api('/api/communications', { method: 'POST', body: { ...form, customerId: customerId ?? undefined, inquiryId: inquiryId ?? undefined, orderId: orderId ?? undefined } });
                setForm({ ...form, summary: '' });
                await qc.invalidateQueries({ queryKey: key });
              } catch (err) {
                setError(err);
              } finally {
                setBusy(false);
              }
            }}
          >
            <Field id="comm-channel" label={t('comms.channel')}>
              <NativeSelect id="comm-channel" value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })}>
                {['whatsapp', 'phone', 'instagram', 'email', 'in_person', 'website', 'other'].map((c) => (
                  <option key={c} value={c}>{t(`channel.${c}`)}</option>
                ))}
              </NativeSelect>
            </Field>
            <Field id="comm-direction" label={t('comms.direction')}>
              <NativeSelect id="comm-direction" value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value })}>
                {['inbound', 'outbound', 'internal_note'].map((d) => (
                  <option key={d} value={d}>{t(`direction.${d}`)}</option>
                ))}
              </NativeSelect>
            </Field>
            <Field id="comm-summary" label={t('comms.summary')}>
              <Textarea id="comm-summary" value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} className="min-h-10" maxLength={4000} />
            </Field>
            <Button type="submit" variant="secondary" loading={busy} disabled={form.summary.trim().length < 2}>
              <MessageSquarePlus /> {t('comms.add')}
            </Button>
          </form>
        )}
        {error !== null && <ErrorAlert error={error} />}
        {q.isPending ? (
          <TableSkeleton rows={2} />
        ) : q.isError ? (
          <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
        ) : q.data.items.length === 0 ? (
          <EmptyState title={t('comms.empty')} />
        ) : (
          <ol className="flex flex-col gap-3">
            {q.data.items.map((l) => (
              <li key={l.id} className="flex flex-col gap-1 border-s-2 border-rose ps-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge tone="outline">{t(`channel.${l.channel}`)}</Badge>
                  <Badge tone={l.direction === 'internal_note' ? 'neutral' : 'berry'}>{t(`direction.${l.direction}`)}</Badge>
                  <span>{dateTime(l.occurredAt)}</span>
                  {l.userName && <span>· {l.userName}</span>}
                </div>
                <p className="whitespace-pre-wrap text-sm">{l.summary}</p>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
