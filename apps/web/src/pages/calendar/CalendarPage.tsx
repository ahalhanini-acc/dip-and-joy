import { businessDate, zonedLocalToIso } from '@dj/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { StatusBadge } from '@/components/data/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorAlert, Skeleton } from '@/components/ui/feedback';
import { PageHeader } from '@/components/ui/page-header';
import { api, qs } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useFormat, useLocalized } from '@/lib/format';
import { cn } from '@/lib/utils';

interface CalEvent { orderId: string; reference: string; status: string; customerName: string; venueName: string | null; city: string | null; start: string; end: string; eventDate: string }
interface Avail { cartTypes: { id: string; nameAr: string; nameEn: string }[]; days: Record<string, Record<string, { total: number; booked: number; free: number }>> }
interface CalRes { id: string; status: string; purpose: string; startsAt: string; endsAt: string; resourceLabel: string | null; orderId: string | null }

/** Week starts on Saturday (common in Jordan) — see DECISIONS-FOR-REVIEW. */
const WEEK_START = 6;
/** Cart types listed in the day panel before "show all". */
const TYPES_SHOWN = 6;

function addDays(ymd: string, n: number) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function CalendarPage() {
  const { t, i18n } = useTranslation();
  const { time, timeZone } = useFormat();
  const today = businessDate(new Date(), timeZone);
  const [params] = useSearchParams();
  const initial = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') ?? '') ? params.get('date')! : today;
  const [month, setMonth] = useState(initial.slice(0, 7));
  const [selected, setSelected] = useState(initial);

  const grid = useMemo(() => {
    const first = `${month}-01`;
    const dow = new Date(`${first}T12:00:00Z`).getUTCDay();
    const start = addDays(first, -((dow - WEEK_START + 7) % 7));
    return Array.from({ length: 42 }, (_, i) => addDays(start, i));
  }, [month]);
  const from = zonedLocalToIso(`${grid[0]}T00:00`, timeZone);
  const to = zonedLocalToIso(`${addDays(grid[41]!, 1)}T00:00`, timeZone);
  const q = useQuery({ queryKey: ['calendar', from, to], queryFn: () => api<{ events: CalEvent[]; reservations: CalRes[] }>(`/api/calendar${qs({ from, to })}`) });
  const { can } = useAuth();
  const localized = useLocalized();
  const showAvail = can('calendar.availability.view');
  const [allTypes, setAllTypes] = useState(false);
  const avail = useQuery({ queryKey: ['calendar-availability', from, to], queryFn: () => api<Avail>(`/api/calendar/cart-availability${qs({ from, to })}`), enabled: showAvail });
  /** Free units that day across all cart types, and whether any type is fully booked. */
  const freeOn = (d: string) => {
    const row = avail.data?.days[d];
    if (!row) return null;
    const vals = Object.values(row);
    if (!vals.length) return null;
    return { free: vals.reduce((n, v) => n + v.free, 0), total: vals.reduce((n, v) => n + v.total, 0), anyFull: vals.some((v) => v.free === 0) };
  };

  const byDay = useMemo(() => {
    const map = new Map<string, { events: CalEvent[]; blocks: CalRes[] }>();
    const slot = (d: string) => map.get(d) ?? (map.set(d, { events: [], blocks: [] }), map.get(d)!);
    for (const e of q.data?.events ?? []) slot(businessDate(e.start, timeZone)).events.push(e);
    for (const r of q.data?.reservations ?? []) {
      let d = businessDate(r.startsAt, timeZone);
      const last = businessDate(r.endsAt, timeZone);
      for (let i = 0; i < 31 && d <= last; i++, d = addDays(d, 1)) slot(d).blocks.push(r);
    }
    return map;
  }, [q.data, timeZone]);

  const locale = i18n.language === 'en' ? 'en-JO-u-nu-latn' : 'ar-JO-u-nu-latn';
  const monthLabel = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-15T12:00:00Z`));
  const weekdays = grid.slice(0, 7).map((d) => new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`)));
  const shift = (n: number) => { const d = new Date(`${month}-15T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); setMonth(d.toISOString().slice(0, 7)); };
  const day = byDay.get(selected) ?? { events: [], blocks: [] };
  /** Cart types for the selected day, busiest first (fully booked on top), so the important ones are never folded away. */
  const dayTypes = (avail.data?.cartTypes ?? [])
    .map((ct) => ({ ct, v: avail.data?.days[selected]?.[ct.id] }))
    .filter((x): x is { ct: Avail['cartTypes'][number]; v: { total: number; booked: number; free: number } } => !!x.v)
    .sort((a, b) => Number(a.v.free > 0) - Number(b.v.free > 0) || b.v.booked - a.v.booked || localized(a.ct).localeCompare(localized(b.ct)));
  const rtl = i18n.dir() === 'rtl';

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('calendar.title')}
        subtitle={t('calendar.subtitle')}
        actions={
          <div className="flex items-center gap-2">
            <Button size="icon-sm" variant="outline" onClick={() => shift(-1)} aria-label={t('calendar.prev')}>{rtl ? <ChevronRight /> : <ChevronLeft />}</Button>
            <span className="min-w-36 text-center font-semibold">{monthLabel}</span>
            <Button size="icon-sm" variant="outline" onClick={() => shift(1)} aria-label={t('calendar.next')}>{rtl ? <ChevronLeft /> : <ChevronRight />}</Button>
            <Button size="sm" variant="secondary" onClick={() => { setMonth(today.slice(0, 7)); setSelected(today); }}>{t('calendar.today')}</Button>
          </div>
        }
      />
      {q.isError && <ErrorAlert error={q.error} onRetry={() => q.refetch()} />}
      {q.isPending ? <Skeleton className="h-96" /> : (
        <Card className="overflow-x-auto">
          <div className="grid min-w-[42rem] grid-cols-7" role="grid" aria-label={monthLabel} data-testid="calendar-grid">
            {weekdays.map((w) => <div key={w} className="border-b border-border px-2 py-2 text-center text-xs font-semibold text-muted-foreground" role="columnheader">{w}</div>)}
            {grid.map((d) => {
              const info = byDay.get(d);
              const inMonth = d.startsWith(month);
              return (
                <button
                  key={d}
                  type="button"
                  role="gridcell"
                  aria-selected={d === selected}
                  onClick={() => setSelected(d)}
                  className={cn('flex min-h-24 cursor-pointer flex-col gap-1 border-b border-e border-border p-1.5 text-start align-top transition-colors hover:bg-rose/30', !inMonth && 'bg-muted/40 text-muted-foreground', d === selected && 'ring-2 ring-inset ring-primary')}
                  data-date={d}
                >
                  <span className={cn('text-xs tabular-nums', d === today && 'inline-flex size-6 items-center justify-center rounded-full bg-primary text-primary-foreground')}>{Number(d.slice(8))}</span>
                  {info?.events.slice(0, 2).map((e) => <span key={e.orderId} className="truncate rounded bg-rose/70 px-1 text-[11px] text-berry-dark">{time(e.start)} {e.customerName}</span>)}
                  {info && info.events.length > 2 && <span className="text-[11px] text-muted-foreground">{t('calendar.more', { n: info.events.length - 2 })}</span>}
                  {info?.blocks.some((b) => b.purpose !== 'event') && <span className="truncate rounded bg-warning-soft px-1 text-[11px] text-wood-dark">{t('purpose.maintenance')}</span>}
                  {(() => {
                    const a = freeOn(d);
                    if (!a) return null;
                    return (
                      <span data-testid="cart-availability" className={cn('mt-auto truncate rounded px-1 text-[11px] tabular-nums', a.free === 0 ? 'bg-danger-soft text-danger' : a.anyFull ? 'bg-warning-soft text-wood-dark' : 'bg-pistachio/30 text-ink')}>
                        {t('calendar.freeCarts', { free: a.free, total: a.total })}
                      </span>
                    );
                  })()}
                </button>
              );
            })}
          </div>
        </Card>
      )}
      {showAvail && dayTypes.length > 0 && (
        <Card>
          <CardHeader><CardTitle>{t('calendar.availability')} · <span className="ltr-data">{selected}</span></CardTitle></CardHeader>
          <CardContent>
            <ul className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {dayTypes.slice(0, allTypes ? undefined : TYPES_SHOWN).map(({ ct, v }) => {
                return (
                  <li key={ct.id} className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2">
                    <span className="font-medium">{localized(ct)}</span>
                    <span className={cn('tabular-nums', v.free === 0 ? 'font-semibold text-danger' : 'text-muted-foreground')}>{v.free === 0 ? t('calendar.fullyBooked') : t('calendar.freeCarts', { free: v.free, total: v.total })}</span>
                  </li>
                );
              })}
            </ul>
            {dayTypes.length > TYPES_SHOWN && (
              <Button size="sm" variant="ghost" className="mt-2" onClick={() => setAllTypes(!allTypes)}>
                {allTypes ? t('calendar.fewerTypes') : t('calendar.allTypes', { n: dayTypes.length })}
              </Button>
            )}
          </CardContent>
        </Card>
      )}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>{t('calendar.events')} · <span className="ltr-data">{selected}</span></CardTitle></CardHeader>
          <CardContent>
            {day.events.length === 0 ? <p className="text-sm text-muted-foreground">{t('calendar.noItems')}</p> : (
              <ul className="flex flex-col divide-y divide-border">
                {day.events.map((e) => (
                  <li key={e.orderId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <Link to={`/orders/${e.orderId}`} className="font-medium text-berry hover:underline">{e.customerName}</Link>
                    <span className="text-xs text-muted-foreground">{time(e.start)} – {time(e.end)} · {[e.venueName, e.city].filter(Boolean).join(' · ')}</span>
                    <StatusBadge kind="order" status={e.status} />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>{t('calendar.blocks')}</CardTitle></CardHeader>
          <CardContent>
            {day.blocks.length === 0 ? <p className="text-sm text-muted-foreground">{t('calendar.noItems')}</p> : (
              <ul className="flex flex-col divide-y divide-border">
                {day.blocks.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span className="ltr-data font-medium">{r.resourceLabel ?? '—'}</span>
                    <span className="text-xs text-muted-foreground">{time(r.startsAt)} – {time(r.endsAt)} · {t(`purpose.${r.purpose}`)}</span>
                    <StatusBadge kind="reservation" status={r.status} />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
