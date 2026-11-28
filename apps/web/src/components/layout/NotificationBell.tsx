import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { api } from '@/lib/api';
import { useFormat, useLocalized } from '@/lib/format';
import { cn } from '@/lib/utils';
import { AsyncButton } from '@/components/ui/async-button';

interface Notification { id: string; type: string; titleAr: string; titleEn: string; entityType: string | null; entityId: string | null; readAt: string | null; createdAt: string }

const LINK: Record<string, (id: string) => string> = { order: (id) => `/orders/${id}`, invoice: (id) => `/invoices/${id}`, inquiry: () => '/inquiries', task: () => '/my-work', complaint: () => '/feedback', feedback: () => '/feedback', product: () => '/inventory' };

/** In-app notification centre (own notifications only; polled every minute). */
export function NotificationBell() {
  const { t } = useTranslation();
  const { dateTime } = useFormat();
  const localized = useLocalized();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => api<{ items: Notification[]; unread: number }>('/api/notifications'), refetchInterval: 60_000 });
  const unread = q.data?.unread ?? 0;
  const go = async (n: Notification) => {
    setOpen(false);
    if (!n.readAt) { await api(`/api/notifications/${n.id}/read`, { method: 'POST' }); await qc.invalidateQueries({ queryKey: ['notifications'] }); }
    const to = n.entityType && n.entityId && LINK[n.entityType]?.(n.entityId);
    if (to) navigate(to);
  };
  return (
    <div className="relative">
      <button type="button" className="relative cursor-pointer rounded-md p-2 hover:bg-muted" aria-label={t('notif.open', { n: unread })} aria-expanded={open} onClick={() => setOpen(!open)} data-testid="notification-bell">
        <Bell className="size-5" />
        {unread > 0 && <span className="absolute -end-0.5 -top-0.5 min-w-5 rounded-full bg-primary px-1 text-center text-[11px] font-bold leading-5 text-primary-foreground" data-testid="notification-count">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="absolute end-0 top-11 z-40 w-80 max-w-[90vw] rounded-lg border border-border bg-card shadow-lg" role="dialog" aria-label={t('notif.title')}>
          <div className="flex items-center justify-between border-b border-border p-3">
            <span className="font-semibold">{t('notif.title')}</span>
            {unread > 0 && <AsyncButton size="sm" variant="ghost" action={async () => { await api('/api/notifications/read-all', { method: 'POST' }); await qc.invalidateQueries({ queryKey: ['notifications'] }); }}>{t('notif.markAll')}</AsyncButton>}
          </div>
          <ul className="max-h-96 overflow-auto">
            {!q.data?.items.length && <li className="p-4 text-sm text-muted-foreground">{t('notif.empty')}</li>}
            {q.data?.items.map((n) => (
              <li key={n.id}>
                <button type="button" onClick={() => go(n)} className={cn('w-full cursor-pointer border-b border-border p-3 text-start text-sm hover:bg-muted', !n.readAt && 'bg-rose/40 font-medium')}>
                  {localized({ nameAr: n.titleAr, nameEn: n.titleEn })}
                  <span className="block text-xs font-normal text-muted-foreground">{dateTime(n.createdAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
