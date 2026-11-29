import { getTableColumns, sql, type SQL, type Table } from 'drizzle-orm';

/**
 * Nested rows in ONE query (Step 2): `json_build_object` of every column of a table, with each value sent as text
 * (except booleans and JSON) so that `decodeRow` can apply Drizzle's own decoders — dates, numerics and timestamps
 * come out exactly as a normal `select` would return them.
 */
export function jsonColumns(table: Table, alias: string): SQL {
  const cols = Object.entries(getTableColumns(table));
  const parts = cols.map(([key, col]) => {
    const ref = sql.raw(`"${alias}"."${col.name}"`);
    const value = col.dataType === 'boolean' || col.dataType === 'json' ? ref : sql`${ref}::text`;
    return sql`${key}::text, ${value}`;
  });
  return sql`json_build_object(${sql.join(parts, sql`, `)})`;
}

export function decodeRow<T extends Table>(table: T, raw: Record<string, unknown>): T['$inferSelect'] {
  const out: Record<string, unknown> = {};
  for (const [key, col] of Object.entries(getTableColumns(table))) {
    const v = raw[key];
    out[key] = v === null || v === undefined ? null : col.dataType === 'boolean' || col.dataType === 'json' ? v : col.mapFromDriverValue(v);
  }
  return out as T['$inferSelect'];
}
