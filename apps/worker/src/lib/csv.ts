import type { Context } from 'hono';
import type { AppEnv } from '../env';
import { audit } from './audit';
import { forbidden } from './errors';
import { hasPermission } from '@dj/shared';

type Cell = string | number | boolean | null | undefined;

/** Spreadsheet formula injection guard: cells starting with = + - @ (or tab/CR) are prefixed with an apostrophe. */
export function csvCell(v: Cell): string {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** UTF-8 with BOM so Excel opens Arabic text correctly; CRLF line endings. */
export function toCsv(headers: string[], rows: Cell[][]): string {
  return `\uFEFF${[headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/**
 * `?format=csv` on a report: needs the report's own key (already enforced by the route) AND `reports.export`.
 * Every export is audited.
 */
export async function maybeCsv(c: Context<AppEnv>, report: string, headers: string[], rows: () => Cell[][]): Promise<Response | null> {
  if (c.req.query('format') !== 'csv') return null;
  if (!hasPermission(c.get('auth').actor, 'reports.export')) throw forbidden('FORBIDDEN', { permission: 'reports.export' });
  const body = toCsv(headers, rows());
  await audit(c, { action: 'report.exported', entityType: 'report', metadata: { report, rows: body.split('\r\n').length - 2, query: c.req.query() } });
  return new Response(body, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${report}-${new Date().toISOString().slice(0, 10)}.csv"`, 'Cache-Control': 'no-store' } });
}
