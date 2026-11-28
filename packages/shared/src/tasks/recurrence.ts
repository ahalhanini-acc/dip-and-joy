import { businessDate, zonedLocalToIso } from '../datetime/datetime';

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;

/**
 * Next occurrence (at `hour`:00 Asia/Amman) strictly after `after` for a small RRULE subset:
 * FREQ=DAILY · FREQ=WEEKLY[;BYDAY=MO,TH] · FREQ=MONTHLY[;BYMONTHDAY=n] (clamped to the month's last day).
 */
export function nextOccurrence(rrule: string, after: Date, hour = 8): Date {
  const parts = Object.fromEntries(rrule.split(';').map((p) => p.split('=') as [string, string]));
  const freq = parts.FREQ;
  const byDay = parts.BYDAY ? parts.BYDAY.split(',') : null;
  const byMonthDay = parts.BYMONTHDAY ? Number(parts.BYMONTHDAY) : null;
  const start = businessDate(after);
  const [y0, m0, d0] = start.split('-').map(Number) as [number, number, number];
  for (let i = 0; i < 400; i++) {
    const day = new Date(Date.UTC(y0, m0 - 1, d0 + i));
    const ymd = day.toISOString().slice(0, 10);
    let match = false;
    if (freq === 'DAILY') match = true;
    else if (freq === 'WEEKLY') match = byDay ? byDay.includes(DAYS[day.getUTCDay()]!) : day.getUTCDay() === new Date(Date.UTC(y0, m0 - 1, d0)).getUTCDay();
    else if (freq === 'MONTHLY') {
      const last = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate();
      const target = Math.min(byMonthDay ?? d0, last);
      match = day.getUTCDate() === target;
    }
    if (!match) continue;
    const at = new Date(zonedLocalToIso(`${ymd}T${String(hour).padStart(2, '0')}:00`));
    if (at > after) return at;
  }
  throw new Error(`no occurrence for ${rrule}`);
}
